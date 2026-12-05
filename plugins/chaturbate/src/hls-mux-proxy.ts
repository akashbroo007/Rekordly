/**
 * HlsMuxProxy — gives ffmpeg a master playlist it can actually record with
 * audio on Chaturbate's LLHLS.
 *
 * Background: Chaturbate's LLHLS master splits audio into separate
 * EXT-X-MEDIA renditions; every video chunklist carries VIDEO ONLY. The old
 * extractStream collapsed the master to the best video-only variant, so
 * recordings had no sound.
 *
 * The master URL itself is NOT directly usable by ffmpeg: the edge serves
 * `llhls.m3u8?token=…` only to browser-fingerprinted clients (verified:
 * Node's TLS fetch gets 200, ffmpeg gets 403 on the master while the variant
 * chunklists it serves `?session=…` record fine). So this proxy fetches the
 * master once through Node, picks the best video variant plus the audio
 * rendition matching that variant's AUDIO group, and serves a tiny
 * synthesized master playlist locally. ffmpeg fetches both CDN chunklists
 * directly and muxes video+audio — no headless browser needed.
 */
import * as http from 'http';
import * as https from 'https';
import type { AddressInfo } from 'net';

/** ponytail: idle auto-stop — ffmpeg is the only consumer; quiet = recording over. */
const DEFAULT_IDLE_TIMEOUT_MS = 90_000;

export interface HlsMuxProxyOptions {
  logger?: { debug: (m: string) => void };
  /** How long the proxy tolerates zero requests before stopping itself. */
  idleTimeoutMs?: number;
  /** Called when the idle watchdog stops the proxy (self-termination). */
  onIdleStop?: () => void;
}

interface SynthPlaylist {
  audioUrl?: string;
  bandwidth: number;
  videoUrl: string;
}

export class HlsMuxProxy {
  private server: http.Server | null = null;
  private synth: SynthPlaylist | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private lastRequestAt = Date.now();
  private readonly idleTimeoutMs: number;
  private readonly onIdleStop: (() => void) | null;
  private readonly log: (m: string) => void;

  constructor(
    private readonly masterUrl: string,
    private readonly headers: Record<string, string>,
    opts: HlsMuxProxyOptions = {},
  ) {
    this.log = opts.logger?.debug ?? (() => {});
    this.idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.onIdleStop = opts.onIdleStop ?? null;
  }

  /** Fetch the upstream master, build the synth playlist, start serving. */
  async start(): Promise<void> {
    this.synth = await this.buildSynth();
    this.server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));

    this.lastRequestAt = Date.now();
    this.idleTimer = setInterval(() => {
      if (Date.now() - this.lastRequestAt < this.idleTimeoutMs) return;
      this.log(`hls-mux-proxy: idle for ${Math.round(this.idleTimeoutMs / 1000)}s — stopping (recording likely ended)`);
      this.onIdleStop?.();
      void this.stop().catch(() => undefined);
    }, 15_000);
    this.idleTimer.unref?.();
  }

  /** Local master playlist URL to hand to ffmpeg / the player relay. */
  get url(): string {
    const addr = this.server?.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}/index.m3u8`;
  }

  /** Never pins a heavy resource — the registry cap must not count it. */
  holdsBrowser(): boolean {
    return false;
  }

  lastActivityAt(): number {
    return this.lastRequestAt;
  }

  async stop(): Promise<void> {
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.idleTimer = null;
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  // ---- upstream master ----------------------------------------------------

  private httpGet(url: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const mod = new URL(url).protocol === 'https:' ? https : http;
      const req = mod.get(url, { headers: this.headers, timeout: 15_000 }, (res) => {
        if ((res.statusCode ?? 500) >= 300 && res.statusCode! < 400 && res.headers.location) {
          res.resume();
          resolve(this.httpGet(new URL(res.headers.location, url).toString()));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf-8') }));
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('timeout'));
      });
    });
  }

  private async buildSynth(): Promise<SynthPlaylist> {
    const res = await this.httpGet(this.masterUrl);
    if (res.status !== 200 || !res.body) {
      throw new Error(`hls-mux-proxy: master fetch failed (${res.status})`);
    }
    const lines = res.body.split('\n').map((l) => l.trim());
    const audioUriByGroup = new Map<string, string>();
    for (const line of lines) {
      if (!line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) continue;
      const group = line.match(/GROUP-ID="([^"]+)"/)?.[1];
      const uri = line.match(/URI="([^"]+)"/)?.[1];
      if (group && uri) audioUriByGroup.set(group, uri);
    }
    let bestBw = -1;
    let bestVariant: string | null = null;
    let bestAudioGroup: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.startsWith('#EXT-X-STREAM-INF:')) continue;
      const bw = parseInt(lines[i]!.match(/BANDWIDTH=(\d+)/)?.[1] ?? '0', 10);
      const audioGroup = lines[i]!.match(/AUDIO="([^"]+)"/)?.[1] ?? null;
      const uri = lines[i + 1];
      if (!uri || uri.startsWith('#')) continue;
      if (bw > bestBw) {
        bestBw = bw;
        bestVariant = uri;
        bestAudioGroup = audioGroup;
      }
    }
    if (bestVariant === null) {
      throw new Error('hls-mux-proxy: no variant in master');
    }
    const audioUri = bestAudioGroup !== null ? audioUriByGroup.get(bestAudioGroup) : undefined;
    return {
      bandwidth: bestBw,
      videoUrl: new URL(bestVariant, this.masterUrl).toString(),
      audioUrl: audioUri !== undefined ? new URL(audioUri, this.masterUrl).toString() : undefined,
    };
  }

  // ---- local server -------------------------------------------------------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      this.lastRequestAt = Date.now();
      if ((req.url ?? '/').startsWith('/index.m3u8')) {
        const s = this.synth;
        if (s === null) {
          res.writeHead(503).end();
          return;
        }
        const lines = ['#EXTM3U', '#EXT-X-VERSION:6'];
        if (s.audioUrl !== undefined) {
          lines.push(
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="' + s.audioUrl + '"',
          );
          lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${s.bandwidth},CODECS="avc1.64002a,mp4a.40.2",AUDIO="aud"`);
        } else {
          lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${s.bandwidth},CODECS="avc1.64002a,mp4a.40.2"`);
        }
        lines.push(s.videoUrl);
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(lines.join('\n') + '\n');
        return;
      }
      res.writeHead(404).end();
    } catch (e) {
      this.log(`hls-mux-proxy: handler error: ${e}`);
      try {
        res.writeHead(502).end();
      } catch {
        /* ignore */
      }
    }
  }
}

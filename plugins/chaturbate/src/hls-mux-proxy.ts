/**
 * HlsMuxProxy — gives ffmpeg a Chaturbate LLHLS stream it can record, with audio.
 *
 * Two problems it solves:
 *
 * 1. Chaturbate's LLHLS master splits audio into separate EXT-X-MEDIA
 *    renditions; every video chunklist carries VIDEO ONLY. Collapsing the
 *    master to the best video-only variant recorded silent files.
 *
 * 2. The live CDN (*.live.mmcdn.com) serves live media only over HTTP/2.
 *    Every HTTP/1.1 request — master playlist, chunklists, init and media
 *    segments — gets "403 w3: Forbidden", whatever the headers, cookies, IP
 *    family or user agent. ffmpeg is HTTP/1.1-only, so it cannot fetch
 *    anything from the edge directly.
 *
 * So this proxy carries the WHOLE stream: ffmpeg speaks plain HTTP/1.1 to
 * 127.0.0.1, and the proxy fetches every playlist and segment from the CDN
 * over a reused per-origin HTTP/2 session. It synthesizes a master with the
 * best video variant plus its audio rendition, and rewrites every URI in the
 * relayed playlists so ffmpeg keeps talking to this proxy.
 */
import * as http from 'http';
import * as http2 from 'http2';
import type { AddressInfo } from 'net';

/** ponytail: idle auto-stop — ffmpeg is the only consumer; quiet = recording over. */
const DEFAULT_IDLE_TIMEOUT_MS = 90_000;

const UPSTREAM_TIMEOUT_MS = 15_000;
/** Redirect hops before giving up on a CDN URL. */
const MAX_REDIRECTS = 5;
/** Only the Chaturbate live CDN is ever relayed — never an open relay. */
const ALLOWED_UPSTREAM_HOST = /(^|\.)mmcdn\.com$/i;
/**
 * Large HTTP/2 flow-control windows: a slowly drained video segment otherwise
 * exhausts the shared connection window and starves the parallel audio stream
 * (the edge resets it with NGHTTP2_PROTOCOL_ERROR after ~4s with 0 bytes).
 */
const HTTP2_INITIAL_WINDOW_SIZE = 16 * 1024 * 1024;
const HTTP2_LOCAL_WINDOW_SIZE = 32 * 1024 * 1024;
/**
 * ffmpeg keeps its connection alive between segments; a short local timeout
 * closed the socket mid-recording ("End of file").
 */
const KEEP_ALIVE_TIMEOUT_MS = 120_000;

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

interface UpstreamResponse {
  status: number;
  headers: http2.IncomingHttpHeaders;
  body: Buffer;
  /** URL that produced this response (after redirects) — base for URI resolution. */
  url: string;
}

/**
 * The site's request headers, safe to send over HTTP/2: lower-case names, and
 * NO Cookie (browsers don't send site cookies to the CDN, and it isn't needed).
 */
function normalizeUpstreamHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    const name = key.toLowerCase();
    if (name === '' || name === 'cookie' || name.startsWith(':')) continue;
    if (value === undefined || value === null) continue;
    out[name] = String(value);
  }
  return out;
}

export class HlsMuxProxy {
  private server: http.Server | null = null;
  private session: http2.ClientHttp2Session | null = null;
  private sessionOrigin: string | null = null;
  private synth: SynthPlaylist | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private lastRequestAt = Date.now();
  private readonly idleTimeoutMs: number;
  private readonly onIdleStop: (() => void) | null;
  private readonly log: (m: string) => void;
  private readonly upstreamHeaders: Record<string, string>;

  constructor(
    private readonly masterUrl: string,
    headers: Record<string, string>,
    opts: HlsMuxProxyOptions = {},
  ) {
    this.upstreamHeaders = normalizeUpstreamHeaders(headers);
    this.log = opts.logger?.debug ?? (() => {});
    this.idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.onIdleStop = opts.onIdleStop ?? null;
  }

  /** Fetch the upstream master, build the synth playlist, start serving. */
  async start(): Promise<void> {
    this.lastRequestAt = Date.now();
    this.synth = await this.buildSynth();
    const server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
    server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 10_000;
    await new Promise<void>((resolve, reject) => {
      const onError = (e: Error): void => reject(e);
      server.once('error', onError);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', onError);
        resolve();
      });
    });
    this.server = server;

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
    const addr = this.server?.address() as AddressInfo | null;
    if (addr === null || typeof addr === 'string') {
      throw new Error('hls-mux-proxy: not started');
    }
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
    this.closeSession();
    const server = this.server;
    this.server = null;
    this.synth = null;
    if (server !== null) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        // idle keep-alive sockets would otherwise hold close() open
        server.closeAllConnections?.();
      });
    }
  }

  // ---- upstream (HTTP/2) --------------------------------------------------

  private closeSession(): void {
    const session = this.session;
    this.session = null;
    this.sessionOrigin = null;
    if (session !== null && !session.closed && !session.destroyed) {
      try {
        session.close();
      } catch {
        /* ignore */
      }
    }
  }

  /** One session per CDN origin, reused for every request; reconnects if gone. */
  private getSession(origin: string): http2.ClientHttp2Session {
    const current = this.session;
    if (current !== null && this.sessionOrigin === origin && !current.closed && !current.destroyed) {
      return current;
    }
    this.closeSession();
    const session = http2.connect(origin, {
      settings: { initialWindowSize: HTTP2_INITIAL_WINDOW_SIZE },
    });
    // setLocalWindowSize needs the connected socket handle, so apply it on
    // 'connect' (before any response data can arrive on this new session).
    session.once('connect', () => {
      try {
        session.setLocalWindowSize(HTTP2_LOCAL_WINDOW_SIZE);
      } catch {
        /* session closed before connect */
      }
    });
    session.on('error', (e: Error) => {
      this.log(`hls-mux-proxy: upstream session error: ${e.message}`);
      if (this.session === session) this.closeSession();
    });
    session.on('close', () => {
      if (this.session === session) {
        this.session = null;
        this.sessionOrigin = null;
      }
    });
    this.session = session;
    this.sessionOrigin = origin;
    return session;
  }

  /** GET `url` over HTTP/2, body buffered; rebuilds a dead session and retries once. */
  private async request(url: string, signal?: AbortSignal): Promise<UpstreamResponse> {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !ALLOWED_UPSTREAM_HOST.test(parsed.hostname)) {
      throw new Error(`hls-mux-proxy: refusing non-CDN upstream ${parsed.host}`);
    }
    const attempt = (): Promise<UpstreamResponse> =>
      new Promise<UpstreamResponse>((resolve, reject) => {
        const session = this.getSession(parsed.origin);
        let settled = false;
        let status = 0;
        let headers: http2.IncomingHttpHeaders = {};
        const chunks: Buffer[] = [];
        const req = session.request({
          ':method': 'GET',
          ':path': parsed.pathname + parsed.search,
          ...this.upstreamHeaders,
        });
        const cleanup = (): void => {
          if (timer !== null) clearTimeout(timer);
          timer = null;
          signal?.removeEventListener('abort', onAbort);
        };
        const fail = (e: Error): void => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(e);
        };
        const onAbort = (): void => {
          req.close(http2.constants.NGHTTP2_CANCEL);
          fail(new Error('local client disconnected'));
        };
        let timer: NodeJS.Timeout | null = setTimeout(() => {
          req.close(http2.constants.NGHTTP2_CANCEL);
          fail(new Error(`timeout after ${UPSTREAM_TIMEOUT_MS}ms`));
        }, UPSTREAM_TIMEOUT_MS);
        timer.unref?.();
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        req.on('response', (h) => {
          status = Number(h[':status'] ?? 0);
          headers = h;
        });
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ status, headers, body: Buffer.concat(chunks), url });
        });
        req.on('error', (e) => fail(e));
        req.on('close', () => {
          if (!settled) fail(new Error('upstream stream closed'));
        });
        req.end();
      });

    try {
      return await attempt();
    } catch (e) {
      if (signal?.aborted) throw e;
      // The edge closes idle HTTP/2 sessions with GOAWAY; a new session carries
      // the retry rather than failing the segment.
      this.closeSession();
      return attempt();
    }
  }

  /** Buffered fetch that follows 3xx redirects (re-checking the CDN host). */
  private async fetchUpstream(url: string, redirects = 0, signal?: AbortSignal): Promise<UpstreamResponse> {
    const res = await this.request(url, signal);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.location;
      if (typeof location === 'string' && redirects < MAX_REDIRECTS) {
        const next = new URL(location, url).toString();
        this.log(`hls-mux-proxy: ${res.status} -> ${next.split('?')[0]}`);
        return this.fetchUpstream(next, redirects + 1, signal);
      }
    }
    return res;
  }

  private async buildSynth(): Promise<SynthPlaylist> {
    const res = await this.fetchUpstream(this.masterUrl);
    const body = res.body.toString('utf-8');
    if (res.status !== 200 || !body) {
      this.log(`hls-mux-proxy: master fetch failed (${res.status}) body="${body.slice(0, 120)}"`);
      throw new Error(`hls-mux-proxy: master fetch failed (${res.status})`);
    }
    const lines = body.split('\n').map((l) => l.trim());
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
      videoUrl: this.relayUrl(new URL(bestVariant, this.masterUrl).toString()),
      audioUrl: audioUri !== undefined ? this.relayUrl(new URL(audioUri, this.masterUrl).toString()) : undefined,
    };
  }

  // ---- relay routes -------------------------------------------------------

  /**
   * /f/<base64url(upstream URL)>/<original file name> — ffmpeg's HLS demuxer
   * rejects segment URLs without an allowed extension (.m4s, .mp4, …), so the
   * original file name stays as the last path segment.
   */
  private relayUrl(absolute: string): string {
    const path = new URL(absolute).pathname;
    const rawName = path.slice(path.lastIndexOf('/') + 1);
    const name = /^[A-Za-z0-9._-]+$/.test(rawName) && rawName !== '.' && rawName !== '..' ? rawName : 'segment.bin';
    return `/f/${Buffer.from(absolute, 'utf-8').toString('base64url')}/${name}`;
  }

  private decodeRelayTarget(pathname: string): string | null {
    const match = pathname.match(/^\/f\/([A-Za-z0-9_-]+)\//);
    if (!match?.[1]) return null;
    try {
      const url = Buffer.from(match[1], 'base64url').toString('utf-8');
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !ALLOWED_UPSTREAM_HOST.test(parsed.hostname)) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  /** Point every playlist URI (plain lines and URI="..." attributes) at the relay. */
  private rewritePlaylist(body: string, baseUrl: string): string {
    const resolve = (uri: string): string => this.relayUrl(new URL(uri, baseUrl).toString());
    return body
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (trimmed === '') return line;
        if (!trimmed.startsWith('#')) return resolve(trimmed);
        return line.replace(/URI="([^"]+)"/g, (_all: string, uri: string) => `URI="${resolve(uri)}"`);
      })
      .join('\n');
  }

  private synthMaster(s: SynthPlaylist): string {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:6'];
    if (s.audioUrl !== undefined) {
      lines.push(
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="' +
          s.audioUrl +
          '"',
      );
      lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${s.bandwidth},CODECS="avc1.64002a,mp4a.40.2",AUDIO="aud"`);
    } else {
      lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${s.bandwidth},CODECS="avc1.64002a,mp4a.40.2"`);
    }
    lines.push(s.videoUrl);
    return lines.join('\n') + '\n';
  }

  // ---- local server -------------------------------------------------------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      this.lastRequestAt = Date.now();
      const pathname = (req.url ?? '/').split('?')[0] ?? '/';
      if (pathname === '/index.m3u8') {
        const s = this.synth;
        if (s === null) {
          res.writeHead(503).end();
          return;
        }
        const body = Buffer.from(this.synthMaster(s), 'utf-8');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Content-Length': String(body.length),
          'Cache-Control': 'no-cache',
        });
        res.end(body);
        return;
      }
      const target = pathname.startsWith('/f/') ? this.decodeRelayTarget(pathname) : null;
      if (target === null) {
        res.writeHead(404).end();
        return;
      }
      await this.relay(target, res);
    } catch (e) {
      this.log(`hls-mux-proxy: handler error: ${e}`);
      try {
        if (!res.headersSent) res.writeHead(502).end();
        else res.destroy();
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Fetch one upstream URL (playlist or segment) over HTTP/2, buffer it fully,
   * then answer with an exact Content-Length. Playlists are rewritten so every
   * URI points back at this proxy.
   */
  private async relay(target: string, res: http.ServerResponse): Promise<void> {
    const controller = new AbortController();
    // Cancel the upstream fetch when the local response closes before it
    // finished (ffmpeg stopped or seeked). Do NOT listen to the request's
    // 'close' event: for a GET it can fire as soon as the request is read and
    // would cut every relay short.
    const onClose = (): void => {
      if (!res.writableFinished) controller.abort();
    };
    res.once('close', onClose);

    let upstream: UpstreamResponse;
    try {
      upstream = await this.fetchUpstream(target, 0, controller.signal);
    } catch (e) {
      res.removeListener('close', onClose);
      this.log(`hls-mux-proxy: relay failed (${target.split('?')[0]}): ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent && !res.destroyed) res.writeHead(502).end();
      return;
    }
    res.removeListener('close', onClose);
    if (res.destroyed || res.writableEnded) return;

    if (upstream.status !== 200) {
      this.log(`hls-mux-proxy: relay ${target.split('?')[0]} -> ${upstream.status}`);
      res.writeHead(upstream.status >= 400 ? upstream.status : 502).end();
      return;
    }

    const pathname = new URL(target).pathname.toLowerCase();
    const contentType = String(upstream.headers['content-type'] ?? '');
    const isPlaylist = contentType.toLowerCase().includes('mpegurl') || pathname.endsWith('.m3u8');

    if (isPlaylist) {
      const body = Buffer.from(this.rewritePlaylist(upstream.body.toString('utf-8'), upstream.url), 'utf-8');
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-cache',
      });
      res.end(body);
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType || 'application/octet-stream',
      'Content-Length': String(upstream.body.length),
      'Cache-Control': 'no-store',
    });
    res.end(upstream.body);
  }
}

import * as http from 'http';
import type { AddressInfo } from 'net';
import { createHash } from 'node:crypto';
import type { Session } from 'electron';
import type { Logger } from '@rekordly/shared';
import { fetchPlaylistBody } from './renditions';

/**
 * MOUFLON playlist proxy — makes Stripchat's real (non-advert) HLS
 * recordable by ffmpeg.
 *
 * Background (verified live, 2026-12): real playlists tag every segment with
 * `#EXT-X-MOUFLON:URI:<obfuscated-uri>` while the actual URI line is a dummy
 * (`…/media.mp4`). The web player deobfuscates in JS; plain ffmpeg 404s on
 * every segment. This proxy serves ffmpeg a cleaned playlist: on each request
 * it re-fetches the upstream (signed, session-cookies) playlist, decodes the
 * obfuscated segment URIs in pure Node, and rewrites them to absolute CDN
 * URLs. ffmpeg then fetches the decoded segment URLs directly (verified
 * anonymously-fetchable, 200 video/mp4).
 *
 * Deobfuscation algorithm (mirrors plugins/stripchat/src/mouflon-cipher.ts,
 * itself confirmed against StreaMonitor / kesamom/stripchat_mouflon):
 *   second-to-last `_`-part of the obfuscated URI = base64(reversed bytes)
 *   XOR SHA-256(pdkey); the decoded part must contain the same sequence
 *   number as the obfuscated one (self-verification rejects wrong keys).
 *
 * TODO(decision): session-capture carries only the SEED pdkey map (copied
 * from the plugin). The plugin additionally scrapes the MMP player bundles
 * for unknown keys and can fall back to a headless browser; here a unknown
 * pdkey simply degrades to "cannot record this playlist" (proxy refuses),
 * which is safer than recording garbage. If Stripchat rotates keys, update
 * the seed map (or port the scraper) here.
 */

/** Community-tracked pkey -> pdkey pairs (source: kesamom/stripchat_mouflon). */
const SEED_PDKEYS: Record<string, string> = {
  Zokee2OhPh9kugh4: 'Quean4cai9boJa5a',
  Zeechoej4aleeshi: 'ubahjae7goPoodi6',
  Ook7quaiNgiyuhai: 'EQueeGh2kaewa3ch',
  Fq6m2TO2ZeBkRPm9: 'xb6di1NF9EFXHUwb',
  GrRncsoByZmsiT6L: 'NigHYyOD9l4rvAEb',
  '1Dzcc6OjP73LKbtI': 'Y64UVwX5RrIWnOLp',
  N2oLovTIXb0o28Uj: 'ABE7Sj8jh3oPM2ae',
  NTK9aqcLmNFMWrpQ: 'tOcYOap4Ty1l9Jzb',
  '7uUnbD0jMCB9GH32': 'lzCQ6QBTnLpB0zMF',
  Ohi7eTRBpkAuML0l: 'kExe29N2sLFrHGqu',
  OLzu7QlySkG2fVRn: 'CsovScFH9VirSJ4Z',
};

const OBFS_URI_TAG = /^#EXT-X-MOUFLON:URI:(.+)$/;
const PSCH_TAG = /#EXT-X-MOUFLON:PSCH:v2:([A-Za-z0-9+/=]+)/;
/** ffmpeg re-reads the playlist every ~targetDuration; 60s quiet = done. */
const IDLE_STOP_MS = 60_000;

/** Decode one MOUFLON v2 URI; null when malformed or the key is wrong. */
export function decodeMouflonUri(uri: string, pdkey: string): string | null {
  const parts = uri.split('_');
  if (parts.length < 3) return null;
  const encodedPart = parts[parts.length - 2]!;
  if (encodedPart.length < 8) return null;
  try {
    const reversed = encodedPart.split('').reverse().join('');
    const data = Buffer.from(reversed + '==', 'base64');
    if (data.length === 0) return null;
    const hash = createHash('sha256').update(pdkey, 'utf-8').digest();
    const out = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i]! ^ hash[i % hash.length]!;
    const decoded = out.toString('utf-8');
    // A correct decryption is a printable URL fragment; anything else means
    // the key was wrong.
    if (!/^[\x21-\x7e]+$/.test(decoded)) return null;
    return uri.replace(encodedPart, decoded);
  } catch {
    return null;
  }
}

/** Sequence number from a stripchat segment URI (`…_<seq>_<token>_<ts>.mp4`). */
function seqOf(uri: string): string | null {
  return uri.match(/_(\d{2,})_[^_]+(?:\/[^_]+)?_(\d+)\.mp4/)?.[1] ?? uri.match(/_(\d{2,})_/)?.[1] ?? null;
}

/**
 * Serves ONE session's playlist. `wrap(url)` decides whether the URL is
 * MOUFLON-obfuscated (fetches its body once) and, if so, returns a local
 * ffmpeg-ready URL; otherwise null (plain playlist — ffmpeg reads it direct).
 */
export class MouflonProxy {
  private server: http.Server | null = null;
  private port: number | null = null;
  private upstream: string | null = null;
  private stopped = false;
  private idleTimer: NodeJS.Timeout | null = null;
  private pdkeyWarned = false;

  constructor(
    private readonly deps: { session: Session; logger: Logger },
  ) {}

  /** Local URL wrapping `url`, or null when no wrapping is needed/possible. */
  async wrap(url: string): Promise<string | null> {
    if (this.stopped) return null;
    const body = await fetchPlaylistBody(this.deps.session, url);
    if (body === null) {
      this.deps.logger.warn({ url: redact(url) }, 'mouflon: could not read playlist body to check obfuscation');
      return null;
    }
    if (!OBFS_URI_TAG.test(body)) return null; // plain playlist — ffmpeg handles it directly

    const pkey = new URL(url).searchParams.get('pkey') ?? body.match(PSCH_TAG)?.[1] ?? null;
    const pdkey = pkey !== null ? (SEED_PDKEYS[pkey] ?? null) : null;
    if (pdkey === null) {
      if (!this.pdkeyWarned) {
        this.pdkeyWarned = true;
        this.deps.logger.warn(
          { pkey: pkey !== null ? `${pkey.slice(0, 4)}…` : null },
          'mouflon: no pdkey for this pkey — playlist cannot be deobfuscated (seed map needs updating)',
        );
      }
      return null;
    }
    // Self-verify: at least one URI must decode with matching seq before we
    // commit ffmpeg to the proxy.
    let verified = false;
    for (const line of body.split('\n')) {
      const m = line.match(OBFS_URI_TAG);
      if (m === null) continue;
      const decoded = decodeMouflonUri(m[1]!.trim(), pdkey);
      if (decoded !== null && seqOf(decoded) === seqOf(m[1]!.trim())) {
        verified = true;
        break;
      }
    }
    if (!verified) {
      this.deps.logger.warn({ url: redact(url) }, 'mouflon: obfuscation decode failed self-verification — not wrapping');
      return null;
    }

    const started = await this.ensureServer();
    if (!started) return null;
    this.upstream = url;
    return `http://127.0.0.1:${this.port}/playlist.m3u8`;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.idleTimer !== null) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    const server = this.server;
    this.server = null;
    this.port = null;
    if (server !== null) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private async ensureServer(): Promise<boolean> {
    if (this.server !== null) return true;
    try {
      const server = http.createServer((req, res) => {
        void this.handle(req, res);
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
      });
      this.server = server;
      this.port = (server.address() as AddressInfo).port;
      this.touchIdle();
      this.idleTimer = setInterval(() => {
        if (Date.now() - this.lastRequestAt > IDLE_STOP_MS) {
          this.deps.logger.debug('mouflon: idle — stopping proxy server');
          void this.stop();
        }
      }, 15_000);
      this.idleTimer.unref?.();
      return true;
    } catch (err) {
      this.deps.logger.warn({ err }, 'mouflon: local proxy server failed to start');
      return false;
    }
  }

  private lastRequestAt = Date.now();

  private touchIdle(): void {
    this.lastRequestAt = Date.now();
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.touchIdle();
    if (this.upstream === null || req.url === undefined || !req.url.endsWith('.m3u8')) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const body = await fetchPlaylistBody(this.deps.session, this.upstream);
    if (body === null || body.includes('#EXT-X-MOUFLON-ADVERT') || body.includes('#EXT-X-ENDLIST') || body.includes('#EXT-X-PLAYLIST-TYPE:VOD')) {
      // Upstream dead or swapped to the promo loop — ffmpeg exits on the
      // failed reload and the session's restart gate handles the rest.
      res.statusCode = 503;
      res.end();
      return;
    }
    const pkey = new URL(this.upstream).searchParams.get('pkey') ?? body.match(PSCH_TAG)?.[1] ?? null;
    const pdkey = pkey !== null ? (SEED_PDKEYS[pkey] ?? null) : null;
    if (pdkey === null) {
      res.statusCode = 503;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.end(this.rewrite(body, this.upstream, pdkey));
  }

  /** Drop MOUFLON tag lines; replace the dummy URI that follows each with the decoded absolute URL. */
  private rewrite(body: string, upstream: string, pdkey: string): string {
    const out: string[] = [];
    let pending: string | null = null;
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      if (line === '') {
        continue;
      }
      const tag = line.match(OBFS_URI_TAG);
      if (tag !== null) {
        pending = decodeMouflonUri(tag[1]!.trim(), pdkey);
        if (pending === null) {
          this.deps.logger.debug('mouflon: a segment URI failed to decode — dropping it from the served playlist');
        }
        continue;
      }
      if (pending !== null && !line.startsWith('#')) {
        if (pending !== null) out.push(pending);
        pending = null;
        continue;
      }
      // Absolutize relative URIs (init map and any plain relative segment).
      if (line.startsWith('#EXT-X-MAP')) {
        out.push(line.replace(/URI="([^"]+)"/, (_, uri: string) => `URI="${absolutize(uri, upstream)}"`));
        continue;
      }
      if (!line.startsWith('#') && !/^https?:/i.test(line)) {
        out.push(absolutize(line, upstream));
        continue;
      }
      out.push(line);
    }
    return `${out.join('\n')}\n`;
  }
}

function absolutize(uri: string, base: string): string {
  if (/^https?:/i.test(uri)) return uri;
  try {
    return new URL(uri, base).toString();
  } catch {
    return uri;
  }
}

/** Query strings carry signed tokens — never into logs. */
function redact(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '<url>';
  }
}

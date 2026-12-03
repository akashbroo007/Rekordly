import type { Session } from 'electron';
import type { Logger } from '@rekordly/shared';
import { redactUrl } from './embedded-view';

/**
 * Manifest interception on the embedded view's partition.
 *
 * Watches every request for `.m3u8`/`.mpd` playlists (by URL pattern AND by
 * response content-type — many sites serve `/hls/xyz/playlist` with no
 * extension) and keeps the NEWEST full URL per host, query string included:
 * access tokens rotate, so "newest wins" is the only rule that survives a
 * player restart or a rung change. Nothing is ever cancelled — the browser
 * player must keep working; we only observe.
 *
 * Tokens never reach filenames or logs (`redactUrl` strips the query).
 */

const URL_PATTERN =
  /\.m3u8(\?|$)|\.mpd(\?|$)|\.m3u(\?|$)|\/playlist(\?|$)|\/manifest(\?|$)|\/master(\?|$)/i;

const MANIFEST_CONTENT_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/dash+xml',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/mpegurl',
  'vnd.apple.mpegurl',
]);

export interface ObservedManifest {
  url: string;
  /** Full URL host (tokens live in the query, which we never log). */
  host: string;
  at: number;
  contentType: string | null;
}

export class ManifestInterceptor {
  private attached = false;
  /** Newest manifest per host. */
  private readonly newestByHost = new Map<string, ObservedManifest>();
  private newest: ObservedManifest | null = null;

  constructor(
    private readonly session: Session,
    private readonly logger: Logger,
  ) {}

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    const filter = { urls: ['*://*/*'] };

    this.session.webRequest.onHeadersReceived(filter, (details, callback) => {
      const type = (details.responseHeaders?.['content-type'] ?? details.responseHeaders?.['Content-Type'] ?? [undefined])[0];
      if (typeof type === 'string' && MANIFEST_CONTENT_TYPES.has(type.split(';')[0]!.trim().toLowerCase())) {
        this.record(details.url, type);
      }
      callback({}); // never interfere — the player must keep playing
    });

    // URL-pattern pass: catches playlists served with wrong/missing content types.
    this.session.webRequest.onCompleted(filter, (details) => {
      if (details.url.match(URL_PATTERN)) {
        this.record(details.url, null);
      }
    });

    this.logger.info('manifest interceptor attached');
  }

  private record(url: string, contentType: string | null): void {
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      return;
    }
    const observed: ObservedManifest = { url, host, at: Date.now(), contentType };
    this.newestByHost.set(host, observed);
    this.newest = observed;
    this.logger.debug({ host, contentType, url: redactUrl(url) }, 'manifest observed');
  }

  /** Newest manifest, optionally filtered to one host. */
  getNewest(host?: string): ObservedManifest | null {
    if (host === undefined) return this.newest;
    return this.newestByHost.get(host) ?? null;
  }

  /** Newest manifest that arrived after `sinceMs`. */
  getNewestSince(sinceMs: number, host?: string): ObservedManifest | null {
    const found = this.getNewest(host);
    return found !== null && found.at >= sinceMs ? found : null;
  }

  /** All hosts that produced a manifest within the last `maxAgeMs`. */
  activeHosts(maxAgeMs: number): string[] {
    const cutoff = Date.now() - maxAgeMs;
    const hosts: string[] = [];
    for (const [host, observed] of this.newestByHost) {
      if (observed.at >= cutoff) hosts.push(host);
    }
    return hosts;
  }

  forget(): void {
    this.newestByHost.clear();
    this.newest = null;
  }
}

import type { Session, WebContents } from 'electron';
import type { Logger } from '@rekordly/shared';
import { captureLog, isCaptureDebug, logUrl } from './capture-log';
import { RenditionHarvester } from './renditions';
import type { RenditionHarvest } from './renditions';

/**
 * Manifest interception on the embedded view's partition — THREE sources,
 * any one firing is sufficient:
 *
 *  1. webRequest — `.m3u8`/`.mpd` URL matcher AND content-type matcher.
 *     Chrome match patterns are scheme://host/path; wildcards belong in the
 *     PATH, never the host (`*://*.m3u8*` is invalid and silently matches
 *     nothing — the bug this file fixes).
 *  2. `Network.responseReceived` via `webContents.debugger` — catches
 *     playlists served with no `.m3u8` in the URL, keyed on MIME type.
 *  3. a preload `PerformanceObserver` streaming resource entries over IPC.
 *
 * Keeps the NEWEST full URL per host (tokens rotate; newest wins) and hands
 * every observed playlist to the rendition harvester. Nothing is cancelled —
 * the browser player must keep working; we only observe.
 */

/** Correct match patterns: wildcards in the path position only. */
const MANIFEST_URL_FILTER = ['*://*/*.m3u8*', '*://*/*.mpd*'] as const;
const ALL_URLS_FILTER = ['*://*/*'] as const;

const URL_PATTERN =
  /\.m3u8(\?|$)|\.mpd(\?|$)|\.m3u(\?|$)|\/playlist(\?|$)|\/manifest(\?|$)|\/master(\?|$)/i;

const MANIFEST_CONTENT_TYPES = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/dash+xml',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/mpegurl',
  'vnd.apple.mpegurl',
];

export interface ObservedManifest {
  url: string;
  host: string;
  at: number;
  contentType: string | null;
  source: 'webrequest-url' | 'webrequest-content-type' | 'debugger' | 'perf-observer';
}

export class ManifestInterceptor {
  private attached = false;
  private readonly newestByHost = new Map<string, ObservedManifest>();
  private newest: ObservedManifest | null = null;
  private readonly harvesters = new Map<string, RenditionHarvester>();
  private readonly harvests = new Map<string, RenditionHarvest | null>();
  private readonly debuggedTargets = new WeakSet<WebContents>();
  /** Newest LIVE harvest per host — a live result must never be shadowed by a later ad-variant harvest. */
  private readonly liveHarvests = new Map<string, { url: string; at: number; blurred: boolean; seen: string[] }>();

  constructor(
    private readonly session: Session,
    private readonly logger: Logger,
  ) {}

  attach(): void {
    if (this.attached) return;
    this.attached = true;

    // 1a. URL matcher — corrected patterns (wildcards in the path only).
    this.session.webRequest.onCompleted({ urls: [...MANIFEST_URL_FILTER] }, (details) => {
      if (details.url.match(URL_PATTERN) || details.url.match(/\.m3u8|\.mpd/i)) {
        this.record(details.url, null, 'webrequest-url');
      }
    });

    // 1b. content-type matcher — same corrected filter set.
    this.session.webRequest.onHeadersReceived({ urls: [...MANIFEST_URL_FILTER] }, (details, callback) => {
      const headerList = details.responseHeaders ?? {};
      const type =
        headerList['content-type']?.[0] ?? headerList['Content-Type']?.[0] ?? undefined;
      if (typeof type === 'string' && MANIFEST_CONTENT_TYPES.includes(type.split(';')[0]!.trim().toLowerCase())) {
        this.record(details.url, type, 'webrequest-content-type');
      }
      callback({}); // never interfere — the player must keep playing
    });

    // Startup assertion: a no-op onBeforeRequest that proves the partition is
    // observable. With CAPTURE_DEBUG=1 it logs EVERY request URL so a dead
    // filter is visible in capture.log instead of silent.
    this.session.webRequest.onBeforeRequest({ urls: [...ALL_URLS_FILTER] }, (details, callback) => {
      if (isCaptureDebug) {
        logUrl('request', details.url);
      }
      callback({}); // pure observation — nothing is ever blocked
    });

    captureLog(`interceptor attached (filters=${MANIFEST_URL_FILTER.join(' ')}, debug=${String(isCaptureDebug)})`);
    this.logger.info({ filters: MANIFEST_URL_FILTER }, 'manifest interceptor attached');
  }

  /** 2. debugger source — Network.responseReceived by MIME type. */
  observeWebContents(wc: WebContents): void {
    if (this.debuggedTargets.has(wc)) return;
    this.debuggedTargets.add(wc);
    try {
      wc.debugger.attach('1.3');
    } catch (err) {
      this.logger.debug({ err }, 'debugger already attached');
    }
    try {
      void wc.debugger.sendCommand('Network.enable');
    } catch (err) {
      this.logger.warn({ err }, 'Network.enable failed');
    }
    wc.debugger.on('message', (_event, method, params) => {
      if (method !== 'Network.responseReceived') return;
      const response = (params as { response?: { url?: string; mimeType?: string } } | undefined)?.response;
      if (response === undefined || response.url === undefined) return;
      const mime = (response.mimeType ?? '').toLowerCase();
      if (MANIFEST_CONTENT_TYPES.some((t) => mime.includes(t.split('/')[1] ?? '\u0000')) || mime.includes('mpegurl') || mime.includes('dash')) {
        this.record(response.url, response.mimeType ?? null, 'debugger');
      }
    });
    wc.debugger.on('detach', (_event, reason) => {
      this.logger.warn({ reason }, 'debugger detached — re-attaching on next navigation');
      this.debuggedTargets.delete(wc);
    });
  }

  /** 3. preload PerformanceObserver entries arrive here. */
  recordFromPerfObserver(urls: string[]): void {
    for (const url of urls) {
      if (url.match(/\.m3u8|\.mpd/i)) {
        this.record(url, null, 'perf-observer');
      }
    }
  }

  /** Central recording point: newest-wins + capture.log + rendition harvest. */
  record(url: string, contentType: string | null, source: ObservedManifest['source']): void {
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      return;
    }
    const observed: ObservedManifest = { url, host, at: Date.now(), contentType, source };
    this.newestByHost.set(host, observed);
    this.newest = observed;
    logUrl(`manifest ${source}`, url);
    this.logger.debug({ host, source, contentType, url: redactUrl(url) }, 'manifest observed');

    // BUG 3: harvest renditions from every intercepted playlist.
    let harvester = this.harvesters.get(host);
    if (harvester === undefined) {
      harvester = new RenditionHarvester(this.session, this.logger);
      this.harvesters.set(host, harvester);
    }
    const harvesterRef = harvester;
    void harvesterRef
      .process(url)
      .then((harvest: RenditionHarvest | null) => {
        this.harvests.set(host, harvest);
        if (harvest !== null && harvest.chosenUrl !== null) {
          this.liveHarvests.set(host, {
            url: harvest.chosenUrl,
            at: harvest.at,
            blurred: harvest.blurred,
            seen: harvest.seen,
          });
          logUrl('harvest', harvest.chosenUrl);
        }
      })
      .catch((err) => this.logger.debug({ err }, 'rendition harvest failed'));
  }

  forget(): void {
    this.newestByHost.clear();
    this.newest = null;
    this.harvests.clear();
    this.liveHarvests.clear();
  }

  private pick(host?: string): { url: string; host: string; at: number; blurred: boolean; seen: string[]; advertOnly: boolean } | null {
    const raw: ObservedManifest | null =
      host !== undefined ? (this.newestByHost.get(host) ?? null) : this.newest;
    // Harvest state is PER-URL-HOST: a verdict for the edge-hls master host
    // (all-advert, since the master only lists unblurred variants) must never
    // leak onto the media-hls host whose blurred media playlist is live.
    const rawHost = raw?.host;
    const harvest: RenditionHarvest | null =
      host !== undefined
        ? (this.harvests.get(host) ?? null)
        : rawHost !== undefined
          ? (this.harvests.get(rawHost) ?? null)
          : null;
    let live: { url: string; at: number; blurred: boolean; seen: string[] } | undefined;
    if (host !== undefined) {
      live = this.liveHarvests.get(host);
    } else {
      live = rawHost !== undefined ? this.liveHarvests.get(rawHost) : undefined;
      if (live === undefined) {
        // No live harvest for the newest URL's host — any fresh live surface
        // anywhere is still a valid ladder answer.
        live = [...this.liveHarvests.values()].sort((a, b) => b.at - a.at)[0];
      }
    }

    // A LIVE harvest outranks everything — a later ad-variant harvest must
    // never shadow a real feed that was verified moments ago.
    if (live !== undefined) {
      return {
        url: live.url,
        host: host ?? raw?.host ?? '',
        at: live.at,
        blurred: live.blurred,
        seen: live.seen,
        advertOnly: false,
      };
    }
    if (raw !== null && raw !== undefined) {
      return {
        url: raw.url,
        host: raw.host,
        at: raw.at,
        blurred: false,
        seen: harvest?.seen ?? [],
        // The harvest for THIS url's host saw candidates but chose none live —
        // the CDN is serving the promo loop through every rendition URL
        // (dummy-video case). A verdict from another host must not leak here.
        advertOnly: harvest?.advertOnly ?? false,
      };
    }
    return null;
  }

  /** Newest (harvest-preferred) manifest for a host, or across all hosts. */
  getNewest(host?: string): { url: string; host: string; blurred: boolean; seen: string[]; advertOnly: boolean } | null {
    return this.pick(host);
  }

  /** Newest manifest that arrived (or was harvested) after `sinceMs`. */
  getNewestSince(sinceMs: number, host?: string): { url: string; host: string; blurred: boolean; seen: string[]; advertOnly: boolean } | null {
    const found = this.pick(host);
    return found !== null && found.at >= sinceMs ? found : null;
  }

  activeHosts(maxAgeMs: number): string[] {
    const cutoff = Date.now() - maxAgeMs;
    const hosts: string[] = [];
    for (const [host, observed] of this.newestByHost) {
      if (observed.at >= cutoff) hosts.push(host);
    }
    return hosts;
  }
}

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<unparseable url>';
  }
}

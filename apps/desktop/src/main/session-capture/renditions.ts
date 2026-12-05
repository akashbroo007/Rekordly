import type { Session } from 'electron';
import type { Logger } from '@rekordly/shared';

/**
 * Rendition harvesting (BUG 3).
 *
 * On every intercepted playlist body:
 *  1. parse `#EXT-X-RENDITION-REPORT:URI=…`
 *  2. build the candidate ladder — report URIs, STREAM-INF variants,
 *     resolution substitutions, and (for blurred URLs) their UNBLURRED
 *     counterparts at every height. The intercepted URL itself competes as
 *     a candidate. Rank: highest non-blurred first, then highest blurred —
 *     so an entitled session upgrades to the real feed automatically while
 *     an unentitled one falls back to the blurred preview.
 *  3. copy the best that classifies LIVE
 *  4. the report URI is used VERBATIM — it deliberately omits
 *     `*HLS*msn`/`_HLS_part` continuation params
 *  5. when the query is lost, recover `pkey` from
 *     `#EXT-X-MOUFLON:PSCH:v2:<pkey>` and re-attach it
 */

export interface RenditionCandidate {
  url: string;
  /** Height in pixels when the URI/RESOLUTION carries it (1080 from 1920x1080 or 1080p). */
  resolution: number | null;
  blurred: boolean;
  source: 'report' | 'stream-inf' | 'substitution' | 'playlist';
}

export interface RenditionHarvest {
  /** Best probed LIVE URL (verbatim), or null when nothing served a live stream. */
  chosenUrl: string | null;
  chosenBlurred: boolean;
  chosenResolution: number | null;
  seen: string[];
  /** True when the chosen URI contains `_blurred`. */
  blurred: boolean;
  /**
   * True when candidates existed but EVERY one resolved to the promo/ad VOD
   * (stripchat's CDN 302s ALL rendition URLs — blurred and not — to the
   * `/cpa/` loop whenever the real stream is unavailable to a spectator).
   * Recording that would capture the dummy video, never the show.
   */
  advertOnly: boolean;
  at: number;
}

const PROBE_TIMEOUT_MS = 3_000;

/**
 * Live-vs-dummy classification of a playlist body. A live cam feed is ALWAYS
 * a sliding-window live playlist; the promo loop is a VOD that answers 200
 * through the very same rendition URLs, so the status code alone is useless.
 * Same rules the stripchat plugin applies (plugins/stripchat/src/index.ts).
 */
export interface PlaylistClassification {
  live: boolean;
  /** `#EXT-X-MOUFLON-ADVERT` tag, or the final (post-redirect) URL is the /cpa/ loop. */
  advert: boolean;
  /** `#EXT-X-PLAYLIST-TYPE:VOD` or `#EXT-X-ENDLIST` — a finished loop, not a live window. */
  vod: boolean;
  /** Post-redirect final URL, when known. */
  finalUrl: string | null;
}

export async function classifyPlaylist(
  session: Session,
  url: string,
): Promise<PlaylistClassification | null> {
  try {
    const response = await session.fetch(url, {
      headers: await probeHeaders(session, url),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (response.status !== 200) return null;
    const body = await response.text();
    if (!body.startsWith('#EXTM3U')) return null;
    const finalUrl = response.url;
    const advert = body.includes('#EXT-X-MOUFLON-ADVERT') || finalUrl.includes('/cpa/');
    const vod = body.includes('#EXT-X-PLAYLIST-TYPE:VOD') || body.includes('#EXT-X-ENDLIST');
    return { live: !advert && !vod, advert, vod, finalUrl };
  } catch {
    return null;
  }
}

/**
 * Probe headers that mirror what the embedded player itself sends — cookies
 * from the partition (entitlement). NO Referer: Electron's network service
 * cancels main-process requests that set a cross-origin Referer header
 * ('invalid referrer'), and the CDN's entitlement rides on the signed pkey
 * in the URL, not on the referer (verified by probe).
 */
async function probeHeaders(session: Session, url: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'User-Agent': browserUserAgent() };
  try {
    const cookies = (await session.cookies.get({ url: new URL(url).origin })).map((c) => ({
      name: c.name,
      value: c.value,
    }));
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    if (cookieHeader !== '') headers['Cookie'] = cookieHeader;
  } catch {
    /* cookie jar unreadable — probe continues without it */
  }
  return headers;
}
const RESOLUTION_LADDER = [2160, 1440, 1080, 720, 480, 360, 240] as const;
const PROCESS_TTL_MS = 5_000;

export class RenditionHarvester {
  private inflight = new Map<string, Promise<RenditionHarvest | null>>();
  private recent = new Map<string, { at: number; result: RenditionHarvest | null }>();

  constructor(
    private readonly session: Session,
    private readonly logger: Logger,
  ) {}

  /** Parses + probes one playlist URL. Deduped per URL within the TTL. */
  process(url: string): Promise<RenditionHarvest | null> {
    const cached = this.recent.get(url);
    if (cached !== undefined && Date.now() - cached.at < PROCESS_TTL_MS) {
      return Promise.resolve(cached.result);
    }
    const running = this.inflight.get(url);
    if (running !== undefined) return running;

    const promise = this.harvest(url)
      .then((result) => {
        this.recent.set(url, { at: Date.now(), result });
        return result;
      })
      .finally(() => {
        this.inflight.delete(url);
      });
    this.inflight.set(url, promise);
    return promise;
  }

  private async harvest(url: string): Promise<RenditionHarvest | null> {
    const body = await fetchPlaylistBody(this.session, url);
    if (body === null) return null;

    const seen: string[] = [];
    const candidates: RenditionCandidate[] = [];

    // 1. RENDITION-REPORT URIs — used VERBATIM (they omit *HLS*msn/_HLS_part).
    for (const match of body.matchAll(/#EXT-X-RENDITION-REPORT[^\n]*URI="([^"]+)"/g)) {
      const abs = absolutize(url, match[1]!);
      if (abs === null) continue;
      seen.push(abs);
      candidates.push({
        url: abs,
        resolution: resolutionFromUri(abs),
        blurred: abs.includes('_blurred'),
        source: 'report',
      });
    }

    // STREAM-INF blocks (some masters carry resolutions the reports don't).
    for (const match of body.matchAll(/#EXT-X-STREAM-INF[^\n]*\n([^\n#][^\n]*)/g)) {
      const abs = absolutize(url, match[1]!.trim());
      if (abs === null) continue;
      seen.push(abs);
      const resMatch = match[0]!.match(/RESOLUTION=(\d+)x(\d+)/);
      candidates.push({
        url: abs,
        resolution: resMatch !== null ? Number(resMatch[2]) : resolutionFromUri(abs),
        blurred: abs.includes('_blurred'),
        source: 'stream-inf',
      });
    }

    // 3b. substitution ladders.
    //  - from a resolution-token URL: every other ladder height (blurred stays
    //    blurred, since the `_blurred` suffix follows the res token)
    //  - from a bare `<id>.m3u8` URL: `<id>_<height>p.m3u8` (group/party
    //    masters name their source variant BARE)
    //  - from a blurred URL ALSO its UNBLURRED counterparts at every height:
    //    entitlement (a ticket, an opened show) is session-specific and only
    //    a live probe can tell — if any unblurred tier answers, the ranking
    //    (non-blurred first) upgrades the surface automatically; when they
    //    403/404, the blurred preview is the honest fallback.
    const currentRes = resolutionFromUri(url);
    const isBlurredUrl = url.includes('_blurred');
    const pushCandidate = (candidateUrl: string, resolution: number | null): void => {
      if (candidateUrl === url || seen.includes(candidateUrl)) return;
      seen.push(candidateUrl);
      candidates.push({
        url: candidateUrl,
        resolution,
        blurred: candidateUrl.includes('_blurred'),
        source: 'substitution',
      });
    };
    if (currentRes !== null) {
      for (const height of RESOLUTION_LADDER) {
        if (height !== currentRes) pushCandidate(url.replace(/(\d{3,4})p/, `${height}p`), height);
      }
      if (isBlurredUrl) {
        const unblurred = url.replace('_blurred', '');
        for (const height of RESOLUTION_LADDER) {
          pushCandidate(unblurred.replace(/(\d{3,4})p/, `${height}p`), height);
        }
      }
    } else if (/(^|\/)\d+\.m3u8/.test(url)) {
      for (const height of RESOLUTION_LADDER) {
        pushCandidate(url.replace(/\.m3u8/, `_${height}p.m3u8`), height);
      }
    }

    // The intercepted URL itself competes as a candidate (source
    // 'playlist'): media playlists often carry no RENDITION-REPORT lines
    // (stripchat's blurred preview has none) — and a blurred URL ranks
    // below its unblurred counterparts, so the probe order IS the upgrade
    // order: unblurred ladder first, blurred preview last.
    candidates.push({ url, resolution: currentRes, blurred: isBlurredUrl, source: 'playlist' });

    // 2. rank: highest non-blurred, then highest blurred. Probes settle ties.
    const ranked = candidates.sort((a, b) => {
      if (a.blurred !== b.blurred) return a.blurred ? 1 : -1;
      const ra = a.resolution ?? 0;
      const rb = b.resolution ?? 0;
      return rb - ra;
    });

    // 3. probe in rank order and copy the best LIVE one — a 200 alone is not
    // enough: the promo ad VOD answers 200 through the same rendition URLs.
    // Reject advert/VOD bodies (this is the dummy-video fix).
    let chosenUrl: string | null = null;
    let chosen: RenditionCandidate | null = null;
    let probed = 0;
    let allAdvert = true;
    for (const candidate of ranked) {
      const classification = await classifyPlaylist(this.session, candidate.url);
      if (classification === null) continue;
      probed++;
      if (classification.live) {
        chosen = candidate;
        chosenUrl = candidate.url;
        allAdvert = false;
        break;
      }
      if (!classification.advert && !classification.vod) allAdvert = false;
    }

    // 5. pkey recovery when the query is lost.
    const pkey = extractPkey(body);
    if (pkey !== null && chosenUrl !== null && !hasQuery(chosenUrl)) {
      chosenUrl = appendPkey(chosenUrl, pkey);
    }

    const harvest: RenditionHarvest = {
      chosenUrl,
      chosenBlurred: chosen?.blurred ?? false,
      chosenResolution: chosen?.resolution ?? currentRes,
      seen,
      blurred: chosenUrl !== null && chosenUrl.includes('_blurred'),
      advertOnly: probed > 0 && allAdvert,
      at: Date.now(),
    };
    this.logger.debug(
      { candidates: ranked.length, chosenResolution: harvest.chosenResolution, blurred: harvest.blurred },
      'rendition harvest complete',
    );
    return harvest;
  }
}

/** GET a playlist body through the partition (cookies ride along). */
export async function fetchPlaylistBody(session: Session, url: string): Promise<string | null> {
  try {
    // ses.fetch runs on the partition's own cookie jar and network stack.
    const response = await session.fetch(url, {
      headers: await probeHeaders(session, url),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (response.status !== 200) return null;
    const text = await response.text();
    return text.startsWith('#EXTM3U') ? text : null;
  } catch {
    return null;
  }
}

export function extractPkey(playlistBody: string): string | null {
  // #EXT-X-MOUFLON:PSCH:v2:<pkey>
  const match = playlistBody.match(/#EXT-X-MOUFLON:PSCH:v2:([A-Za-z0-9+/=]+)/);
  return match !== null ? match[1]! : null;
}

function absolutize(base: string, uri: string): string | null {
  try {
    return new URL(uri, base).toString();
  } catch {
    return null;
  }
}

function resolutionFromUri(uri: string): number | null {
  const p = uri.match(/(\d{3,4})p/);
  if (p !== null) return Number(p[1]);
  const r = uri.match(/(\d+)x(\d+)/);
  return r !== null ? Number(r[2]) : null;
}

function hasQuery(url: string): boolean {
  try {
    return new URL(url).search !== '';
  } catch {
    return false;
  }
}

function appendPkey(url: string, pkey: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}pkey=${pkey}`;
}

export function browserUserAgent(): string {
  const chromeMajor = process.versions.chrome?.split('.')[0] ?? '126';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
}

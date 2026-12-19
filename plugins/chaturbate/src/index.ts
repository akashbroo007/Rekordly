import type {
  AuthStatus,
  CreatorInfo,
  CreatorMetadata,
  CreatorSearchResult,
  HealthStatus,
  LiveStatus,
  Plugin,
  PluginContext,
  PluginSettingValues,
  PluginStatus,
  SettingDef,
  StreamObject,
} from '@rekordly/plugin-sdk';
import * as https from 'https';
import * as http from 'http';
import manifest from '../manifest.json';
import { HlsMuxProxy } from './hls-mux-proxy';
import { ProxyRegistry } from '@rekordly/plugin-sdk';

const status: PluginStatus = { state: 'installed' };

let ctx: PluginContext | null = null;

// ponytail: one local mux proxy per creator — extractStream replaces its own
// entry and the idle watchdog reaps dead ones. Cap never counts them (they
// hold no browser) but a hard ceiling still bounds runaway extraction loops.
const MAX_ACTIVE_PROXIES = 2;
const activeProxies = new ProxyRegistry<HlsMuxProxy>(MAX_ACTIVE_PROXIES);

const BASE = 'https://www.cht.xxx';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// ponytail: cookie jar lives in memory only, reset on app restart
let cookieJar: Record<string, string> = {};

const SETTINGS_SCHEMA: Record<string, SettingDef> = {
  cookies: {
    type: 'password',
    label: 'Session cookies',
    description: 'Browser cookies for authentication (paste "cookie" header value from DevTools).',
    defaultValue: '',
  },
  userAgent: {
    type: 'text',
    label: 'User-Agent',
    description: 'Browser User-Agent string sent with requests.',
    defaultValue: UA,
  },
};

function getCookieString(): string {
  return Object.entries(cookieJar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function parseCookies(setCookies: string[] | undefined): void {
  if (!setCookies) return;
  for (const raw of setCookies) {
    const first = raw.split(';')[0];
    if (!first) continue;
    const pair = first.trim();
    const eq = pair.indexOf('=');
    if (eq > 0) {
      cookieJar[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
  }
}

function getUserAgent(): string {
  const v = ctx?.settings.get('userAgent');
  return typeof v === 'string' ? v : UA;
}

interface HttpResult {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

// ponytail: simple recursive redirect follower, cap at 5 hops
function httpGet(
  url: string,
  headers: Record<string, string> = {},
  hops = 0,
): Promise<HttpResult> {
  if (hops > 5) return Promise.reject(new Error('Too many redirects'));
  ctx?.logger.debug(`chaturbate: GET ${url}`);
  return new Promise((resolve, reject) => {
    const mod = new URL(url).protocol === 'https:' ? https : http;
    const reqHeaders: Record<string, string> = {
      'User-Agent': getUserAgent(),
      Accept: '*/*',
      ...headers,
    };
    const cookieStr = getCookieString();
    if (cookieStr) reqHeaders['Cookie'] = cookieStr;

    const req = mod.get(url, { headers: reqHeaders, timeout: 15_000 }, (res) => {
      parseCookies(res.headers['set-cookie']);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        const next = new URL(res.headers.location, url).toString();
        ctx?.logger.debug(`chaturbate: ${status} -> redirect to ${next}`);
        res.resume();
        resolve(httpGet(next, headers, hops + 1));
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf-8');
        ctx?.logger.debug(`chaturbate: ${status} ${body.length} bytes from ${url}`);
        resolve({ status, body, headers: res.headers });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
  });
}

interface RoomData {
  room_status?: string;
  slug?: string;
  display_name?: string;
  subject?: string;
  room_title?: string;
  num_viewers?: number;
}

// ponytail: Chaturbate embeds room data as \u0022-escaped JSON in window.initialRoomDossier
// The dossier value is a JSON string containing another JSON object - double-encoded.
function parseDossier(raw: string): Record<string, unknown> | null {
  try {
    // Step 1: decode the outer JSON string (handles \u0022, \u002D, etc.)
    const decoded = JSON.parse(`"${raw}"`) as string;
    // Step 2: parse the inner JSON object
    return JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function unescapeDossier(s: string): string {
  return s
    .replace(/\\u0022/g, '"')
    .replace(/\\u002D/g, '-')
    .replace(/\\u002F/g, '/')
    .replace(/\\u003D/g, '=')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003A/g, ':')
    .replace(/\\n/g, '\n')
    .replace(/\\\\/g, '\\');
}

function extractRoomData(html: string): RoomData | null {
  // Primary: parse window.initialRoomDossier (Unicode-escaped JSON string)
  const dossierMatch = html.match(
    /window\.initialRoomDossier\s*=\s*"((?:[^"\\]|\\.)*)"/,
  );
  if (dossierMatch?.[1]) {
    const data = parseDossier(dossierMatch[1]);
    if (data) {
      ctx?.logger.debug(`chaturbate: parsed dossier - status=${data['room_status']} viewers=${data['num_viewers']} title=${data['room_title']}`);
      return {
        room_status: data['room_status'] as string | undefined,
        slug: (data['slug'] as string | undefined) ?? undefined,
        display_name: (data['display_name'] as string | undefined) ?? undefined,
        subject: (data['room_title'] as string | undefined) ?? undefined,
        room_title: (data['room_title'] as string | undefined) ?? undefined,
        num_viewers:
          typeof data['num_viewers'] === 'number'
            ? (data['num_viewers'] as number)
            : undefined,
      };
    }
    ctx?.logger.debug('chaturbate: dossier parse failed');
  }

  // Fallback: raw JSON object in HTML (older format)
  const jsonMatch = html.match(/({[^{}]*"room_status"[^{}]*})/);
  if (jsonMatch?.[1]) {
    try {
      ctx?.logger.debug('chaturbate: using raw JSON fallback');
      return JSON.parse(jsonMatch[1]) as RoomData;
    } catch {
      /* ignore */
    }
  }

  // Fallback: individual field regexes on unescaped content
  const decoded = unescapeDossier(html);
  const statusMatch = decoded.match(/"room_status"\s*:\s*"(\w+)"/);
  const slugMatch = decoded.match(/"slug"\s*:\s*"([^"]+)"/);
  const nameMatch = decoded.match(/"display_name"\s*:\s*"([^"]+)"/);
  const titleMatch = decoded.match(/"(?:room_title|subject)"\s*:\s*"([^"]*?)"/);
  const viewersMatch = decoded.match(/"num_viewers"\s*:\s*(\d+)/);
  if (statusMatch?.[1]) {
    ctx?.logger.debug(`chaturbate: regex fallback - status=${statusMatch[1]}`);
    return {
      room_status: statusMatch[1],
      slug: slugMatch?.[1],
      display_name: nameMatch?.[1],
      subject: titleMatch?.[1],
      room_title: titleMatch?.[1],
      num_viewers: viewersMatch?.[1] ? parseInt(viewersMatch[1], 10) : undefined,
    };
  }
  ctx?.logger.debug('chaturbate: no room data found in page');
  return null;
}

function extractMasterUrl(html: string): string | null {
  const dossierMatch = html.match(
    /window\.initialRoomDossier\s*=\s*"((?:[^"\\]|\\.)*)"/,
  );
  if (dossierMatch?.[1]) {
    const decoded = unescapeDossier(dossierMatch[1]);
    const hlsMatch = decoded.match(/"(https?:\/\/[^"]+\.m3u8[^"]*)"/);
    if (hlsMatch?.[1]) {
      ctx?.logger.debug(`chaturbate: master URL from dossier: ${hlsMatch[1].substring(0, 80)}...`);
      return hlsMatch[1];
    }
  }
  const hlsMatch = html.match(/"(https?:\/\/[^"]+\.m3u8[^"]*)"/);
  if (hlsMatch?.[1]) {
    ctx?.logger.debug(`chaturbate: master URL from raw HTML: ${hlsMatch[1].substring(0, 80)}...`);
  } else {
    ctx?.logger.debug('chaturbate: no stream URL found');
  }
  return hlsMatch?.[1] ?? null;
}

// ponytail: Chaturbate's LLHLS master splits audio into separate
// EXT-X-MEDIA renditions — every video chunklist carries VIDEO ONLY, so
// collapsing to the best variant recorded silent files. When the master
// declares an AUDIO group, hand the MASTER URL to consumers: ffmpeg's HLS
// demuxer and hls.js both resolve the AUDIO= rendition automatically. Only
// collapse to the best-bandwidth variant when the playlist is self-contained
// (legacy muxed variants that carry audio inline).
async function resolveStreamUrl(masterUrl: string): Promise<string> {
  const res = await httpGet(masterUrl);
  if (res.status !== 200 || !res.body) {
    ctx?.logger.debug(`chaturbate: failed to fetch master m3u8 (${res.status}), using master URL`);
    return masterUrl;
  }

  if (/EXT-X-MEDIA:TYPE=AUDIO/.test(res.body)) {
    ctx?.logger.debug('chaturbate: master has separate audio rendition, returning master URL');
    return masterUrl;
  }

  const lines = res.body.split('\n').map((l) => l.trim());
  let bestBandwidth = -1;
  let bestUrl = '';
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]?.startsWith('#EXT-X-STREAM-INF:')) continue;
    const url = lines[i + 1];
    if (!url || url.startsWith('#')) continue;
    const bwMatch = lines[i]!.match(/BANDWIDTH=(\d+)/);
    const bw = bwMatch ? parseInt(bwMatch[1]!, 10) : 0;
    if (bw > bestBandwidth) {
      bestBandwidth = bw;
      bestUrl = url.startsWith('http') ? url : new URL(url, masterUrl).toString();
    }
  }

  if (bestUrl) {
    ctx?.logger.debug(`chaturbate: resolved variant ${bestBandwidth}bps: ${bestUrl.substring(0, 80)}...`);
    return bestUrl;
  }
  ctx?.logger.debug('chaturbate: no variant found in m3u8, using master URL');
  return masterUrl;
}

function extractLoggedInUser(html: string): string | undefined {
  const m = html.match(/"username"\s*:\s*"([^"]+)"/);
  return m?.[1];
}

// ponytail: only truly public rooms are recordable. 'private'/'group' rooms
// have no publicly-accessible HLS playlist, so reporting them as live made
// the app show "Live" while any recording attempt would fail. Treat them
// as offline globally (badges, monitoring, auto-record all use this).
function isLiveStatus(s: string | undefined): boolean {
  return s === 'public';
}

function htmlToCreatorInfo(username: string, roomData: RoomData | null, html: string): CreatorInfo {
  const live = isLiveStatus(roomData?.room_status);
  const decoded = unescapeDossier(html);
  const avatarMatch = decoded.match(/"profile_image_url"\s*:\s*"([^"]+)"/);
  return {
    id: `chaturbate:${username}`,
    username,
    displayName: roomData?.display_name ?? username,
    avatarUrl: avatarMatch?.[1],
    profileUrl: `${BASE}/${username}/`,
    bio: roomData?.subject ?? roomData?.room_title,
    isLive: live,
    liveUrl: live ? `${BASE}/${username}/` : undefined,
  };
}

// ponytail: many room pages don't carry "profile_image_url" (the photo
// renders separately for a lot of broadcasters) — probe CB's static avatar
// CDN as a fallback. A wrong guess never matters: misses are ignored and the
// UI's avatar component falls back to initials when nothing resolves.
async function probeAvatarUrl(username: string): Promise<string | undefined> {
  const cdn = 'https://img.stream.highwebmedia.com/avatars';
  for (const ext of ['jpg', 'png']) {
    const url = `${cdn}/${encodeURIComponent(username)}.${ext}`;
    try {
      const res = await httpGet(url);
      const contentType = String(res.headers['content-type'] ?? '');
      if (res.status === 200 && contentType.startsWith('image/')) {
        return url;
      }
    } catch {
      /* probe failures stay quiet */
    }
  }
  return undefined;
}

const ROUTE_PATHS = new Set([
  'api', 'auth', 'terms', 'privacy', 'tags', 'discover', 'following',
  'accounts', 'security', 'billingsupport', 'law_enforcement', 'jobs',
  'contest', 'affiliates', 'v2apps', 'sitemap', 'swag',
]);

function parseRoomList(html: string): CreatorInfo[] {
  const decoded = unescapeDossier(html);
  const creators: CreatorInfo[] = [];
  const roomPattern = /"slug"\s*:\s*"([^"]+)".*?"display_name"\s*:\s*"([^"]*)".*?"room_status"\s*:\s*"(\w+)"/gs;
  let match;
  while ((match = roomPattern.exec(decoded)) !== null) {
    const slug = match[1] ?? '';
    const displayName = match[2] || slug;
    const roomStatus = match[3] ?? '';
    const live = isLiveStatus(roomStatus);
    creators.push({
      id: `chaturbate:${slug}`,
      username: slug,
      displayName,
      profileUrl: `${BASE}/${slug}/`,
      isLive: live,
      liveUrl: live ? `${BASE}/${slug}/` : undefined,
    });
  }
  return creators;
}

function parseSearchResults(html: string): CreatorInfo[] {
  const decoded = unescapeDossier(html);
  const creators: CreatorInfo[] = [];
  const seen = new Set<string>();
  const linkPattern = /href="\/([^"/]+)\/"[^>]*>.*?"room_status"\s*:\s*"(\w+)"/gs;
  let match;
  while ((match = linkPattern.exec(decoded)) !== null) {
    const slug = match[1] ?? '';
    const roomStatus = match[2] ?? '';
    if (seen.has(slug)) continue;
    seen.add(slug);
    const live = isLiveStatus(roomStatus);
    creators.push({
      id: `chaturbate:${slug}`,
      username: slug,
      displayName: slug,
      profileUrl: `${BASE}/${slug}/`,
      isLive: live,
      liveUrl: live ? `${BASE}/${slug}/` : undefined,
    });
  }
  if (creators.length === 0) {
    const simplePattern = /href="\/([a-zA-Z0-9_-]+)\/"/g;
    while ((match = simplePattern.exec(decoded)) !== null) {
      const slug = match[1] ?? '';
      if (seen.has(slug) || ROUTE_PATHS.has(slug)) continue;
      seen.add(slug);
      creators.push({
        id: `chaturbate:${slug}`,
        username: slug,
        displayName: slug,
        profileUrl: `${BASE}/${slug}/`,
      });
    }
  }
  return creators;
}

// ponytail: identifiers may arrive as a full profile URL (bulk import, older
// app builds). Extract the room slug from whatever form we get.
function extractUsername(identifier: string): string {
  const raw = identifier.replace(/^chaturbate:/, '').trim();
  if (/^https?:\/\//i.test(raw)) {
    try {
      const seg = new URL(raw).pathname.split('/').filter(Boolean)[0];
      if (seg) return seg;
    } catch {
      /* keep raw */
    }
  }
  return raw;
}

const plugin: Plugin = {
  manifest,

  get status(): PluginStatus {
    return status;
  },

  capabilities: {
    auth: {
      async getStatus(): Promise<AuthStatus> {
        const cookieStr = getCookieString();
        if (!cookieStr) return { authenticated: false };
        try {
          const res = await httpGet(`${BASE}/`);
          const hasSession = res.body.includes('Logout') || res.body.includes('logout');
          return {
            authenticated: hasSession,
            username: hasSession ? extractLoggedInUser(res.body) : undefined,
          };
        } catch {
          return { authenticated: false };
        }
      },
      async login(credentials?: Record<string, string>): Promise<void> {
        const cookieHeader = credentials?.['cookie'];
        if (!cookieHeader) {
          throw new Error('Provide cookies via the "cookie" field (paste your browser cookie header value).');
        }
        cookieJar = {};
        for (const part of cookieHeader.split(';')) {
          const eqIdx = part.indexOf('=');
          if (eqIdx > 0) {
            cookieJar[part.slice(0, eqIdx).trim()] = part.slice(eqIdx + 1).trim();
          }
        }
        ctx?.logger.info('chaturbate: cookies loaded');
      },
      async logout(): Promise<void> {
        cookieJar = {};
        ctx?.logger.info('chaturbate: cookies cleared');
      },
    },

    creatorSearch: {
      async search(query): Promise<CreatorSearchResult> {
        const q = query.query.trim();
        const limit = query.limit ?? 10;
        if (!q) {
          try {
            const res = await httpGet(`${BASE}/`);
            return { creators: parseRoomList(res.body).slice(0, limit), total: limit };
          } catch {
            return { creators: [], total: 0 };
          }
        }
        try {
          const res = await httpGet(`${BASE}/search/?q=${encodeURIComponent(q)}`);
          const creators = parseSearchResults(res.body).slice(0, limit);
          return { creators, total: creators.length };
        } catch {
          try {
            const creator = await plugin.capabilities.creatorSearch!.getCreator(q);
            return { creators: creator ? [creator] : [], total: creator ? 1 : 0 };
          } catch {
            return { creators: [], total: 0 };
          }
        }
      },
      async getCreator(identifier): Promise<CreatorInfo | null> {
        const username = extractUsername(identifier);
        try {
          const res = await httpGet(`${BASE}/${username}/`);
          if (res.status === 404) return null;
          const roomData = extractRoomData(res.body);
          const creator = htmlToCreatorInfo(username, roomData, res.body);
          return creator.avatarUrl !== undefined
            ? creator
            : { ...creator, avatarUrl: await probeAvatarUrl(username) };
        } catch {
          return null;
        }
      },
    },

    liveDetection: {
      async getLiveStatus(identifier): Promise<LiveStatus> {
        const username = extractUsername(identifier);
        ctx?.logger.debug(`chaturbate: checking live status for ${username}`);
        try {
          const res = await httpGet(`${BASE}/${username}/`);
          if (res.status === 404) {
            ctx?.logger.debug(`chaturbate: ${username} not found (404)`);
            return { isLive: false };
          }
          if (res.status !== 200) {
            // ponytail: 403/5xx = edge refusing us right now — neither live
            // nor ended. A plain offline answer flipped LIVE creators to
            // offline on every network blip (badge flapping + auto-record
            // stop), so say `unknown` and let the host keep state + retry.
            ctx?.logger.warn(`chaturbate: ${username} check degraded (HTTP ${res.status}) — host will retry`);
            return { isLive: false, unknown: true };
          }
          const roomData = extractRoomData(res.body);
          if (roomData === null || roomData.room_status === undefined) {
            // ponytail: a 200 WITHOUT room data is a challenge/interstitial
            // page, not a definitive room state — degraded, same as above.
            ctx?.logger.warn(`chaturbate: ${username} check degraded (no room data) — host will retry`);
            return { isLive: false, unknown: true };
          }
          const live = isLiveStatus(roomData.room_status);
          ctx?.logger.debug(`chaturbate: ${username} room_status=${roomData.room_status} isLive=${live}`);
          if (!live) return { isLive: false };
          const masterUrl = extractMasterUrl(res.body);
          const streamUrl = masterUrl ? await resolveStreamUrl(masterUrl) : null;
          return {
            isLive: true,
            title: roomData?.subject ?? roomData?.room_title ?? `${username} is live`,
            viewerCount: roomData?.num_viewers,
            streamUrl: streamUrl ?? undefined,
          };
        } catch (e) {
          // ponytail: transport failure (timeout, TLS reset, DNS) — degraded,
          // NOT offline. The old plain-offline answer made the live badge flap
          // off whenever the site blipped.
          ctx?.logger.warn(`chaturbate: ${username} check degraded (site unreachable) — host will retry: ${e}`);
          return { isLive: false, unknown: true };
        }
      },
    },

    streamExtraction: {
      async extractStream(identifier): Promise<StreamObject> {
        const username = extractUsername(identifier);
        ctx?.logger.debug(`chaturbate: extracting stream for ${username}`);
        const res = await httpGet(`${BASE}/${username}/`);
        if (res.status === 404) throw new Error(`Room ${username} not found`);
        const roomData = extractRoomData(res.body);
        if (!isLiveStatus(roomData?.room_status)) throw new Error(`${username} is not live`);
        const masterUrl = extractMasterUrl(res.body);
        if (!masterUrl) throw new Error(`Could not extract stream URL for ${username}`);

        const cookies = Object.entries(cookieJar).map(([name, value]) => ({
          name,
          value,
          domain: '.cht.xxx',
          path: '/',
          secure: true,
        }));

        // ponytail: the master's video variants carry NO audio (separate
        // EXT-X-MEDIA renditions), and the live edge now serves EVERYTHING
        // (master, chunklists, segments) only over bare-header HTTP/2 — ffmpeg
        // is HTTP/1.1-only, so any direct CDN URL is refused. The local mux
        // proxy carries the whole stream: it fetches the master over HTTP/2,
        // serves a synthesized master (best video variant + its audio
        // rendition) and relays every playlist/segment ffmpeg asks for.
        const modelKey = username.toLowerCase();
        const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
        const proxy = new HlsMuxProxy(masterUrl, {
          'User-Agent': getUserAgent(),
          Referer: `${BASE}/${username}/`,
          Origin: BASE,
          Accept: '*/*',
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        }, {
          logger: ctx ? { debug: (m: string) => ctx?.logger.debug(m) } : undefined,
          onIdleStop: () => {
            activeProxies.delete(modelKey);
          },
        });
        try {
          await proxy.start();
        } catch (e) {
          void proxy.stop().catch(() => undefined);
          // ponytail: no fallback to a direct CDN URL — the edge 403s ffmpeg's
          // HTTP/1.1 outright, so that path only burns recording retries.
          // Fail loudly with the real reason instead.
          throw new Error(`Chaturbate stream relay could not start: ${e instanceof Error ? e.message : String(e)}`);
        }
        for (const evicted of activeProxies.set(modelKey, proxy)) {
          ctx?.logger.debug(`chaturbate: stopping replaced/evicted proxy for ${evicted.key}`);
          void evicted.proxy.stop().catch(() => undefined);
        }
        const streamUrl = proxy.url;
        ctx?.logger.debug(`chaturbate: stream extracted for ${username}: ${streamUrl.substring(0, 80)}...`);

        return {
          creatorId: `chaturbate:${username}`,
          creatorName: roomData?.display_name ?? username,
          platformId: 'chaturbate',
          title: roomData?.subject ?? roomData?.room_title ?? `${username} live on Chaturbate`,
          streamUrl,
          headers: {
            'User-Agent': getUserAgent(),
            Referer: `${BASE}/${username}/`,
            Origin: BASE,
          },
          cookies,
          qualityOptions: [{ id: 'best', label: 'Best', format: 'hls', isBest: true }],
          metadata: {
            category: 'Chaturbate',
            tags: [roomData?.room_status ?? 'live'],
          },
          startedAt: new Date().toISOString(),
        };
      },
    },

    settings: {
      getSchema(): Record<string, SettingDef> {
        return SETTINGS_SCHEMA;
      },
      async validate(_values: PluginSettingValues) {
        return { valid: true, errors: {} };
      },
    },

    healthCheck: {
      async check(): Promise<HealthStatus> {
        const start = Date.now();
        try {
          const res = await httpGet(`${BASE}/`);
          return {
            healthy: res.status === 200,
            message: res.status === 200 ? 'Chaturbate reachable' : `HTTP ${res.status}`,
            latencyMs: Date.now() - start,
          };
        } catch (e) {
          return { healthy: false, message: String(e) };
        }
      },
    },

    metadata: {
      async getCreatorMetadata(identifier): Promise<CreatorMetadata> {
        const username = extractUsername(identifier);
        try {
          const res = await httpGet(`${BASE}/${username}/`);
          const roomData = extractRoomData(res.body);
          const decoded = unescapeDossier(res.body);
          const avatarMatch = decoded.match(/"profile_image_url"\s*:\s*"([^"]+)"/);
          const bioMatch = decoded.match(/"(?:room_subject|room_title)"\s*:\s*"([^"]*?)"/);
          const followersMatch = decoded.match(/"followers"\s*:\s*(\d+)/);
          return {
            displayName: roomData?.display_name ?? username,
            avatarUrl: avatarMatch?.[1],
            bio: bioMatch?.[1] ?? roomData?.subject ?? roomData?.room_title,
            followerCount: followersMatch?.[1] ? parseInt(followersMatch[1], 10) : undefined,
            website: `${BASE}/${username}/`,
          };
        } catch {
          return { displayName: username };
        }
      },
    },
  },

  async initialize(context: PluginContext): Promise<void> {
    status.state = 'initializing';
    ctx = context;
    context.logger.info('chaturbate: initializing');
    const savedCookies = context.settings.get('cookies');
    if (typeof savedCookies === 'string' && savedCookies.length > 0) {
      for (const part of savedCookies.split(';')) {
        const eqIdx = part.indexOf('=');
        if (eqIdx > 0) {
          cookieJar[part.slice(0, eqIdx).trim()] = part.slice(eqIdx + 1).trim();
        }
      }
      context.logger.info('chaturbate: loaded saved cookies');
    }
    status.state = 'ready';
  },

  async start(): Promise<void> {
    status.state = 'ready';
  },

  async stop(): Promise<void> {
    status.state = 'disabled';
  },

  async cleanup(): Promise<void> {
    for (const { proxy } of activeProxies.clear()) {
      await proxy.stop().catch(() => undefined);
    }
    status.state = 'installed';
    ctx = null;
  },
};

export default plugin;

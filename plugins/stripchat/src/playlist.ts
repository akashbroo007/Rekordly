/**
 * Pure helpers for Stripchat master playlists and signed variant URLs.
 *
 * Main playlist variants carry a NAME (e.g. "source", "1080p", "480p"),
 * RESOLUTION, BANDWIDTH and CODECS. The browser player often picks a lower
 * variant based on its viewport, so the plugin reads the master itself and
 * selects the highest compatible variant.
 */

export interface PlaylistVariant {
  url: string;
  name?: string;
  bandwidth: number;
  codecs?: string;
  resolution?: string;
}

/** Parse an HLS master playlist (EXT-X-STREAM-INF entries). */
export function parseMasterPlaylist(body: string, masterUrl: string): PlaylistVariant[] {
  const lines = body.split(/\r?\n/).map((line) => line.trim());
  const variants: PlaylistVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined || !line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const rawUrl = lines[i + 1];
    if (rawUrl === undefined || rawUrl === '' || rawUrl.startsWith('#')) continue;
    const attrs = line.slice('#EXT-X-STREAM-INF:'.length);
    const bandwidth = parseInt(attrs.match(/BANDWIDTH=(\d+)/)?.[1] ?? '0', 10);
    const codecs = attrs.match(/CODECS="([^"]*)"/)?.[1];
    const resolution = attrs.match(/RESOLUTION=([^\s,]+)/)?.[1];
    const name = attrs.match(/NAME="([^"]*)"/)?.[1];
    const url = /^https?:/i.test(rawUrl) ? rawUrl : new URL(rawUrl, masterUrl).toString();
    variants.push({ url, name, bandwidth, codecs, resolution });
  }
  return variants;
}

function resolutionPixels(resolution: string | undefined): number {
  const match = resolution?.match(/^(\d+)x(\d+)$/);
  if (match === null || match === undefined) return 0;
  return parseInt(match[1]!, 10) * parseInt(match[2]!, 10);
}

/**
 * Rank variants for recording: H.264 first (AV1/HEVC break recording and
 * playback on many systems), then the original "source" stream, then the
 * highest resolution, with bandwidth as the final tie-breaker.
 */
export function variantRankScore(variant: PlaylistVariant): number {
  const codecs = variant.codecs ?? '';
  const codecBonus = /avc1/i.test(codecs)
    ? 1e14
    : /av01|hvc1|hev1/i.test(codecs)
      ? -1e14
      : 0;
  const sourceBonus = variant.name?.toLowerCase() === 'source' ? 1e12 : 0;
  const pixels = resolutionPixels(variant.resolution);
  const nameHeight = parseInt(variant.name?.match(/^(\d{3,4})p$/i)?.[1] ?? '0', 10);
  const resolutionScore = (pixels > 0 ? pixels : nameHeight) * 1e3;
  return codecBonus + sourceBonus + resolutionScore + Math.min(variant.bandwidth, 1e9) / 1e3;
}

/** Extract the pkey query parameter from a signed playlist URL. */
export function parsePkeyFromUrl(url: string): string | null {
  const match = url.match(/[?&]pkey=([^&#]+)/);
  return match?.[1] !== undefined ? decodeURIComponent(match[1]) : null;
}

/** Extract the psch query parameter from a signed playlist URL (default v2). */
export function parsePschFromUrl(url: string): string {
  const match = url.match(/[?&]psch=([^&#]+)/);
  return match?.[1] !== undefined ? decodeURIComponent(match[1]) : 'v2';
}

/** Read the first accepted MOUFLON psch/pkey pair from a master playlist. */
export function parseMasterPkey(body: string): { psch: string; pkey: string } | null {
  const match = body.match(/#EXT-X-MOUFLON:PSCH:([^:\r\n]+):([A-Za-z0-9]+)/);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { psch: match[1], pkey: match[2] };
}

/** Append the signed-playlist query parameters to a variant URL. */
export function signVariantUrl(url: string, pkey: string, psch = 'v2'): string {
  if (/[?&]pkey=/.test(url)) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}psch=${encodeURIComponent(psch)}&pkey=${encodeURIComponent(pkey)}`;
}

function variantLabel(variant: PlaylistVariant): string {
  if (variant.name !== undefined && variant.name !== '' && !/^source$/i.test(variant.name)) {
    return variant.name;
  }
  if (variant.resolution !== undefined) return variant.resolution;
  return `${Math.round(variant.bandwidth / 1000)} kbps`;
}

/** Build host quality options with the selected variant listed first. */
export function qualityOptionsForVariants(
  variants: PlaylistVariant[],
  selected: PlaylistVariant,
): Array<{
  id: string;
  label: string;
  format: string;
  resolution?: string;
  bitrate?: number;
  isBest?: boolean;
}> {
  const ordered = [selected, ...variants.filter((v) => v !== selected)];
  return ordered.map((v, idx) => ({
    id: `variant-${idx}`,
    label: variantLabel(v),
    format: 'hls',
    resolution: v.resolution,
    bitrate: v.bandwidth > 0 ? v.bandwidth : undefined,
    isBest: idx === 0,
  }));
}

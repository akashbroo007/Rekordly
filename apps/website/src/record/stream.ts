export type StreamKind = "hls" | "file";

export interface SourceInfo {
  url: string;
  kind: StreamKind;
  /** Filename stem derived from the link. */
  name: string;
}

/** Trim quotes/whitespace and require a usable http(s) URL. */
export function normalizeStreamUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["'<]+|[>"']+$/g, "");
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * HLS manifests are the norm for live cams/streams; plain media files have
 * a recognisable extension. Anything else is treated as HLS first because
 * that is what a "stream link" almost always is.
 */
export function detectStreamKind(url: string): StreamKind {
  const lower = url.toLowerCase();
  if (/\.m3u8?(\?|#|$)/.test(lower) || /[?&](format|type)=m3u8/.test(lower)) return "hls";
  if (/\.(mp4|m4v|webm|mov|mkv|ogv)(\?|#|$)/.test(lower)) return "file";
  return "hls";
}

export function sanitizeFilenamePart(value: string): string {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 60);
  return cleaned || "stream";
}

export function deriveStreamName(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments.at(-1) ?? "";
    const stem = last.replace(/\.[a-z0-9]{1,6}$/i, "");
    const meaningful = stem && !/^(playlist|index|master|manifest|chunklist|live|stream)$/i.test(stem);
    if (meaningful) return sanitizeFilenamePart(stem);
    if (segments.length > 1) {
      const parent = segments.at(-2) ?? "";
      if (parent && !/^(hls|live|streams?|api)$/i.test(parent)) return sanitizeFilenamePart(parent);
    }
    return sanitizeFilenamePart(parsed.hostname.replace(/^www\./, ""));
  } catch {
    return "stream";
  }
}

export function toSourceInfo(url: string): SourceInfo {
  return { url, kind: detectStreamKind(url), name: deriveStreamName(url) };
}

/**
 * Prefix a request URL with the optional CORS proxy. The proxy is a plain
 * worker that accepts `?url=<absolute stream url>` (see docs/WEB_RECORDER.md).
 */
export function applyProxy(target: string, proxyUrl?: string): string {
  const base = (proxyUrl ?? "").trim();
  if (!base) return target;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target) === false) return target;
  if (/[?&]url=$/.test(base)) return `${base}${encodeURIComponent(target)}`;
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}url=${encodeURIComponent(target)}`;
}

export function formatResolution(width: number, height: number): string {
  if (!width || !height) return "—";
  return `${width}×${height}`;
}

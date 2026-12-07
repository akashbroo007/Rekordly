# Browser recorder (`rekordly.in/record`)

A free, account-less stream recorder that runs entirely in the visitor’s browser.
Paste a direct stream link, press record, and the file is written straight to the
device. There is no backend, no queue, no upload, and no per-minute hosting cost:
the page is part of the existing static `apps/website` deployment.

## What it does

- Plays direct **HLS (`.m3u8`)** streams with `hls.js`, plus native HLS on Safari and
  direct **MP4/WebM/MOV** files with a plain `<video>`.
- Captures the picture through a hidden `<canvas>` (`captureStream`) and the audio
  through Web Audio, then encodes with `MediaRecorder`.
- Encodes VP9/Opus WebM in Chrome/Firefox, and MP4 (H.264/AAC) in Safari.
- Rotates the recorder every 10/30/60 minutes so each part is independently
  playable and memory stays bounded on phones.
- Auto-downloads each finished part (optional) and keeps them listed with
  Save/Delete buttons as an iOS-friendly fallback.
- Keeps the screen awake while recording where the Wake Lock API is available.

## What it cannot do

Only **direct stream URLs** are supported. Turning a page URL into a stream URL
requires server-side extraction (that is what the desktop app’s yt-dlp engine
does) and is deliberately out of scope here, because it would reintroduce a
backend and its costs.

Browsers also enforce CORS for media. A host must return
`Access-Control-Allow-Origin` for the canvas to stay untainted and for `hls.js` to
read the playlist. Links that work in a new tab but fail here are usually blocked
by CORS, expired, or DRM-protected. DRM streams cannot be recorded in any browser.

## Optional free CORS proxy

If a stream host blocks cross-origin playback, deploy one Cloudflare Worker to
your own free account and paste its URL under **Advanced → cross-origin proxy** in
the recorder. The recorder appends `?url=<encoded stream URL>` to every request.

```js
// Cloudflare Worker (module syntax) — deploy once, free tier is 100k req/day.
const ALLOWED_HOSTS = []; // e.g. ["cdn.example.com"]; empty = allow all public hosts

function isBlocked(hostname) {
  if (ALLOWED_HOSTS.length > 0 && !ALLOWED_HOSTS.includes(hostname)) return true;
  return (
    /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.)/i.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
    hostname === "[::1]" ||
    hostname.endsWith(".local")
  );
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: CORS });
    }

    const target = new URL(request.url).searchParams.get("url");
    if (!target) return new Response("Missing ?url=", { status: 400, headers: CORS });

    let upstreamUrl;
    try {
      upstreamUrl = new URL(target);
    } catch {
      return new Response("Bad ?url=", { status: 400, headers: CORS });
    }
    if (!/^https?:$/.test(upstreamUrl.protocol) || isBlocked(upstreamUrl.hostname)) {
      return new Response("Blocked host", { status: 403, headers: CORS });
    }

    const headers = new Headers({ Accept: "*/*" });
    const range = request.headers.get("Range");
    if (range) headers.set("Range", range);

    const upstream = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
      redirect: "follow",
    });

    const out = new Headers(upstream.headers);
    for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"]) {
      out.delete(name);
    }
    for (const [key, value] of Object.entries(CORS)) out.set(key, value);
    out.set("Cache-Control", "public, max-age=10");

    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
```

Deploy: Cloudflare dashboard → **Workers & Pages → Create → Worker**, paste the
code, deploy, then copy the `https://<name>.<account>.workers.dev` URL into the
recorder. The free plan allows 100,000 requests/day; HLS requests one segment every
few seconds, so keep the proxy for occasional use or raise `ALLOWED_HOSTS` to the
specific CDN you record from.

The worker forwards bytes only. It does not store, log, or inspect content beyond
the host check above. If you self-host it, you own the URL and its quota.

## Files

| Path | Role |
| --- | --- |
| `apps/website/src/record/RecordPage.tsx` | Page shell, hero, layout |
| `apps/website/src/record/useRecorder.ts` | State machine: load, record, parts, wake lock |
| `apps/website/src/record/player.ts` | HLS/native playback + proxy loader + error mapping |
| `apps/website/src/record/recorder.ts` | Canvas + Web Audio + MediaRecorder pipeline |
| `apps/website/src/record/stream.ts` | URL normalisation, kind detection, filenames |
| `apps/website/src/record/settings.ts` | Persisted quality/segment/auto-save settings |
| `apps/website/src/record/record.css` | Scoped mobile-first styles |

## Deployment notes

No new hosting is required. The page ships with the existing Cloudflare Pages
build of `apps/website`. `public/_headers` allows `https:` and `blob:` in
`media-src`/`connect-src` and `blob:` workers, which the recorder needs. Keep
`RecordPage` lazy-loaded: `hls.js` is ~450 KB and should not enter the marketing
bundle.

## Legal

The recorder is a neutral tool. Users are responsible for recording only content
they have the right to record and for following each site’s terms of service.

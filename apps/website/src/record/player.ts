import type { ErrorData, LevelLoadedData, LoaderCallbacks, LoaderConfiguration, LoaderContext } from "hls.js";
import { applyProxy, type StreamKind } from "./stream";

export interface PlayerErrorInfo {
  title: string;
  detail: string;
  hint?: string;
}

export interface PlayerHandle {
  destroy(): void;
  isLive(): boolean;
}

export interface AttachStreamOptions {
  video: HTMLVideoElement;
  proxyUrl?: string;
  /** Fatal error after the player was already handed to the UI. */
  onFatal: (error: PlayerErrorInfo) => void;
  onLiveChange?: (live: boolean) => void;
}

export class PlayerSetupError extends Error {
  readonly info: PlayerErrorInfo;

  constructor(info: PlayerErrorInfo) {
    super(info.detail);
    this.name = "PlayerSetupError";
    this.info = info;
  }
}

type HlsConstructor = typeof import("hls.js").default;

function statusCodeOf(data: ErrorData): number | undefined {
  const extended = data as ErrorData & {
    response?: { code?: number };
    networkDetails?: { status?: number };
  };
  return extended.response?.code ?? extended.networkDetails?.status;
}

function describeFatal(data: ErrorData, proxyEnabled: boolean): PlayerErrorInfo {
  const status = statusCodeOf(data);
  const proxyHint = proxyEnabled
    ? "Your proxy did not return the stream — check that the worker is deployed and allows this host."
    : "If the host blocks cross-origin requests (CORS), enable the optional free proxy under Advanced.";
  if (data.type === "networkError") {
    if (status === 404) {
      return {
        title: "Stream not found",
        detail: "The server answered 404 — the link has probably expired or the stream is offline.",
        hint: "Live stream links are short-lived. Copy a fresh link from the site and try again.",
      };
    }
    if (status === 401 || status === 403) {
      return {
        title: "The stream refused this browser",
        detail: `The server answered ${status}. It may require the site’s own session or a referrer header.`,
        hint: proxyHint,
      };
    }
    return {
      title: "Couldn’t reach the stream",
      detail: "The stream server did not answer with playable video.",
      hint: proxyHint,
    };
  }
  if (data.type === "mediaError") {
    return {
      title: "This stream can’t be decoded here",
      detail: "The video uses a codec this browser cannot decode, or it is DRM-protected.",
      hint: "Try Chrome on Android or Safari on iOS. DRM-protected streams can’t be recorded from a browser.",
    };
  }
  return {
    title: "The stream stopped",
    detail: data.error?.message || "The player hit an unrecoverable error.",
    hint: proxyHint,
  };
}

function setSource(video: HTMLVideoElement, src: string): void {
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.crossOrigin = "anonymous";
  video.src = src;
  video.load();
}

async function playSafely(video: HTMLVideoElement): Promise<void> {
  try {
    await video.play();
  } catch {
    video.muted = true;
    try {
      await video.play();
    } catch {
      // Autoplay was blocked entirely; the user can press play on the video.
    }
  }
}

function waitForMetadata(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onLoaded = () => finish(resolve);
    const onError = () =>
      finish(() =>
        reject(
          new PlayerSetupError({
            title: "This link can’t be played here",
            detail:
              "The browser could not load the video. The URL may point at a web page instead of a direct media file.",
            hint: "Paste the direct .mp4 / .webm / .m3u8 address, not the page that contains the player.",
          }),
        ),
      );
    const timer = window.setTimeout(
      () =>
        finish(() =>
          reject(
            new PlayerSetupError({
              title: "The stream is taking too long",
              detail: "No video data arrived within 25 seconds.",
              hint: "Check the link in a new tab. If it opens a page, you need the direct stream address instead.",
            }),
          ),
        ),
      timeoutMs,
    );
    if (video.readyState >= 1) {
      onLoaded();
      return;
    }
    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("error", onError);
  });
}

function createProxyLoader(HlsCtor: HlsConstructor, proxyUrl: string) {
  const BaseLoader = HlsCtor.DefaultConfig.loader;
  class ProxiedLoader extends BaseLoader {
    override load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ): void {
      context.url = applyProxy(context.url, proxyUrl);
      super.load(context, config, callbacks);
    }
  }
  return ProxiedLoader;
}

async function attachHls(
  sourceUrl: string,
  options: AttachStreamOptions,
): Promise<PlayerHandle> {
  const { video, proxyUrl } = options;
  const HlsCtor = (await import("hls.js")).default;
  if (!HlsCtor.isSupported()) {
    return attachNativeHls(sourceUrl, options);
  }
  let live = false;
  let ready = false;
  type HlsConfig = ConstructorParameters<HlsConstructor>[0];
  const config: HlsConfig = {
    enableWorker: true,
    lowLatencyMode: false,
    backBufferLength: 90,
    maxBufferLength: 30,
    manifestLoadingTimeOut: 25_000,
    manifestLoadingMaxRetry: 2,
    levelLoadingTimeOut: 25_000,
    fragLoadingTimeOut: 35_000,
  };
  if (proxyUrl) {
    config.loader = createProxyLoader(HlsCtor, proxyUrl);
  }
  const hls = new HlsCtor(config);
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(
      () =>
        fail(
          new PlayerSetupError({
            title: "The stream is taking too long",
            detail: "The playlist did not load within 25 seconds.",
            hint: proxyUrl
              ? "Check that your proxy worker is reachable."
              : "The host may block cross-origin playback. Try the optional proxy under Advanced.",
          }),
        ),
      25_000,
    );
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(error);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      ready = true;
      resolve();
    };
    hls.on(HlsCtor.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      const info = describeFatal(data, Boolean(proxyUrl));
      if (!ready) {
        fail(new PlayerSetupError(info));
      } else {
        options.onFatal(info);
      }
    });
    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => succeed());
    hls.on(HlsCtor.Events.LEVEL_LOADED, (_event, data: LevelLoadedData) => {
      live = Boolean(data.details?.live);
      options.onLiveChange?.(live);
    });
    hls.loadSource(applyProxy(sourceUrl, proxyUrl));
    hls.attachMedia(video);
  });
  await playSafely(video);
  return {
    destroy() {
      ready = false;
      hls.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
    isLive() {
      return live;
    },
  };
}

async function attachNativeHls(
  sourceUrl: string,
  options: AttachStreamOptions,
): Promise<PlayerHandle> {
  const { video } = options;
  if (!video.canPlayType("application/vnd.apple.mpegurl")) {
    throw new PlayerSetupError({
      title: "HLS isn’t supported in this browser",
      detail: "This browser cannot play .m3u8 streams and has no Media Source support.",
      hint: "Try Chrome, Edge, Firefox, or Safari 17+.",
    });
  }
  // A Worker proxy cannot rewrite relative segment URLs inside a manifest for
  // a native player, so use the direct link here. hls.js (every other browser)
  // supports the proxy; iOS plays through the element’s own HLS stack.
  setSource(video, sourceUrl);
  await waitForMetadata(video, 25_000);
  await playSafely(video);
  return {
    destroy() {
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
    isLive() {
      return !Number.isFinite(video.duration);
    },
  };
}

export async function attachStream(
  url: string,
  kind: StreamKind,
  options: AttachStreamOptions,
): Promise<PlayerHandle> {
  if (kind === "file") {
    const { video } = options;
    setSource(video, applyProxy(url, options.proxyUrl));
    await waitForMetadata(video, 25_000);
    await playSafely(video);
    return {
      destroy() {
        video.pause();
        video.removeAttribute("src");
        video.load();
      },
      isLive() {
        return false;
      },
    };
  }
  return attachHls(url, options);
}

import { useCallback, useEffect, useRef, useState } from "react";
import { attachStream, PlayerSetupError, type PlayerErrorInfo, type PlayerHandle } from "./player";
import {
  EMPTY_SNAPSHOT,
  RecordError,
  StreamRecorder,
  setElementPreviewMuted,
  type RecorderPart,
  type RecorderSnapshot,
  type RecorderStatus,
} from "./recorder";
import { saveBlob } from "./download";
import { QUALITY_OPTIONS, loadSettings, saveSettings, type RecorderSettings } from "./settings";
import {
  normalizeStreamUrl,
  toSourceInfo,
  type SourceInfo,
} from "./stream";

export type LoadPhase = "empty" | "loading" | "ready" | "error";

export interface UiError {
  title: string;
  detail: string;
  hint?: string;
}

export interface RecordedPartView extends RecorderPart {
  url: string;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
};

const DEFAULT_PRESET = { maxWidth: 1280, bitsPerSecond: 2_800_000 };

export function useRecorder() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<PlayerHandle | null>(null);
  const recorderRef = useRef<StreamRecorder | null>(null);
  const partsRef = useRef<RecordedPartView[]>([]);

  const [settings, setSettings] = useState<RecorderSettings>(() => loadSettings());
  const settingsRef = useRef(settings);
  const [url, setUrl] = useState("");
  const [source, setSource] = useState<SourceInfo | null>(null);
  const [phase, setPhase] = useState<LoadPhase>("empty");
  const [error, setError] = useState<UiError | null>(null);
  const [info, setInfo] = useState({ live: false, width: 0, height: 0 });
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [stats, setStats] = useState<RecorderSnapshot>(EMPTY_SNAPSHOT);
  const [parts, setParts] = useState<RecordedPartView[]>([]);
  const [previewMuted, setPreviewMuted] = useState(true);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    partsRef.current = parts;
  }, [parts]);

  const syncInfo = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setInfo((previous) => ({
      live: playerRef.current?.isLive() ?? previous.live,
      width: video.videoWidth,
      height: video.videoHeight,
    }));
  }, []);

  const clearSource = useCallback(() => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) void recorder.stop();
    playerRef.current?.destroy();
    playerRef.current = null;
    setPhase("empty");
    setSource(null);
    setError(null);
    setInfo({ live: false, width: 0, height: 0 });
    setStatus("idle");
    setStats(EMPTY_SNAPSHOT);
  }, []);

  const load = useCallback(
    async (raw: string) => {
      const target = normalizeStreamUrl(raw);
      if (!target) {
        setError({
          title: "That doesn’t look like a stream link",
          detail: "Paste the full stream address, starting with http:// or https://.",
          hint: "It should point at the stream itself — usually a .m3u8 playlist or an .mp4 file.",
        });
        setPhase("error");
        return;
      }
      const video = videoRef.current;
      if (!video) return;

      const recording = recorderRef.current;
      recorderRef.current = null;
      if (recording) await recording.stop();
      playerRef.current?.destroy();
      playerRef.current = null;

      const nextSource = toSourceInfo(target);
      setUrl(target);
      setSource(nextSource);
      setPhase("loading");
      setError(null);
      setInfo({ live: false, width: 0, height: 0 });
      setStats(EMPTY_SNAPSHOT);
      setStatus("idle");
      video.muted = true;
      setPreviewMuted(true);

      try {
        const handle = await attachStream(target, nextSource.kind, {
          video,
          proxyUrl: settingsRef.current.proxyUrl.trim() || undefined,
          onFatal: (fatal: PlayerErrorInfo) => {
            setError(fatal);
            setPhase("error");
            if (recorderRef.current) void recorderRef.current.stop();
          },
          onLiveChange: (live) => setInfo((previous) => ({ ...previous, live })),
        });
        playerRef.current = handle;
        setPhase("ready");
        syncInfo();
      } catch (caught) {
        playerRef.current?.destroy();
        playerRef.current = null;
        const nextError: UiError =
          caught instanceof PlayerSetupError
            ? caught.info
            : {
                title: "Couldn’t load the stream",
                detail: caught instanceof Error ? caught.message : "An unknown error occurred.",
              };
        setError(nextError);
        setPhase("error");
      }
    },
    [syncInfo],
  );

  const retry = useCallback(() => {
    if (source) void load(source.url);
  }, [load, source]);

  const start = useCallback(async () => {
    const video = videoRef.current;
    if (!video || phase !== "ready" || recorderRef.current) return;
    const preset =
      QUALITY_OPTIONS.find((option) => option.value === settings.quality) ??
      QUALITY_OPTIONS[1] ??
      { ...DEFAULT_PRESET, value: 720 as const, label: "720p", note: "" };
    setError(null);
    const recorder = new StreamRecorder({
      video,
      maxWidth: preset.maxWidth,
      videoBitsPerSecond: preset.bitsPerSecond,
      segmentMs: settings.segmentMinutes * 60_000,
      audioOnly: settings.audioOnly,
      fileBase: source?.name ?? "stream",
      monitorMuted: previewMuted,
      onSnapshot: (snapshot) => {
        setStats(snapshot);
        setStatus(snapshot.status);
        if (snapshot.status === "idle" && recorderRef.current === recorder) {
          recorderRef.current = null;
        }
      },
      onPart: (part) => {
        const view: RecordedPartView = { ...part, url: URL.createObjectURL(part.blob) };
        setParts((previous) => {
          const next = [view, ...previous];
          for (const dropped of next.slice(20)) URL.revokeObjectURL(dropped.url);
          return next.slice(0, 20);
        });
        if (settingsRef.current.autoSave) saveBlob(part.blob, part.filename);
      },
      onError: (caught) => {
        setError({
          title: "Recording stopped",
          detail: caught.message,
          hint: caught instanceof RecordError ? caught.hint : undefined,
        });
      },
    });
    recorderRef.current = recorder;
    setStatus("recording");
    try {
      await recorder.start();
    } catch (caught) {
      recorderRef.current = null;
      setStatus("idle");
      setError({
        title: "Couldn’t start recording",
        detail: caught instanceof Error ? caught.message : "An unknown error occurred.",
        hint: caught instanceof RecordError ? caught.hint : undefined,
      });
    }
  }, [phase, previewMuted, settings, source]);

  const pause = useCallback(() => recorderRef.current?.pause(), []);
  const resume = useCallback(() => recorderRef.current?.resume(), []);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    await recorder.stop();
  }, []);

  const toggleMute = useCallback(() => {
    setPreviewMuted((previous) => {
      const next = !previous;
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.setPreviewMuted(next);
      } else if (videoRef.current) {
        setElementPreviewMuted(videoRef.current, next);
      }
      return next;
    });
  }, []);

  const savePart = useCallback((part: RecordedPartView) => {
    saveBlob(part.blob, part.filename);
  }, []);

  const removePart = useCallback((id: string) => {
    setParts((previous) => {
      const target = previous.find((part) => part.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return previous.filter((part) => part.id !== id);
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<RecorderSettings>) => {
    setSettings((previous) => ({ ...previous, ...patch }));
  }, []);

  // Keep the screen awake while a capture is running: browsers throttle or
  // suspend background tabs, which freezes the recorded frame.
  useEffect(() => {
    if (status !== "recording") return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const wakeLock = (navigator as WakeLockNavigator).wakeLock;
        if (!wakeLock) return;
        const next = await wakeLock.request("screen");
        if (cancelled) {
          void next.release();
          return;
        }
        sentinel = next;
      } catch {
        // Wake lock is best-effort (battery saver, unsupported browser).
      }
    };
    void request();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void request();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (sentinel) void sentinel.release().catch(() => undefined);
    };
  }, [status]);

  // Warn before a refresh/tab close would throw away an in-progress capture.
  useEffect(() => {
    if (status !== "recording" && status !== "paused") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "A recording is still in progress.";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [status]);

  // Refresh the resolution badge as the player adapts between levels.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () => syncInfo();
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("resize", update);
    video.addEventListener("durationchange", update);
    return () => {
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("resize", update);
      video.removeEventListener("durationchange", update);
    };
  }, [syncInfo]);

  // A VOD reaching its end should finish and save the capture automatically.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnded = () => {
      const recorder = recorderRef.current;
      if (recorder) void recorder.stop();
    };
    video.addEventListener("ended", onEnded);
    return () => video.removeEventListener("ended", onEnded);
  }, []);

  useEffect(
    () => () => {
      if (recorderRef.current) void recorderRef.current.stop();
      recorderRef.current = null;
      playerRef.current?.destroy();
      playerRef.current = null;
      for (const part of partsRef.current) URL.revokeObjectURL(part.url);
    },
    [],
  );

  return {
    videoRef,
    url,
    setUrl,
    source,
    phase,
    error,
    info,
    status,
    stats,
    parts,
    previewMuted,
    settings,
    updateSettings,
    load,
    retry,
    clearSource,
    start,
    pause,
    resume,
    stop,
    toggleMute,
    savePart,
    removePart,
  };
}

export type RecorderController = ReturnType<typeof useRecorder>;

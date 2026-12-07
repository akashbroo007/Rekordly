export type RecorderStatus = "idle" | "recording" | "paused" | "stopping";

export interface RecorderPart {
  id: string;
  index: number;
  blob: Blob;
  filename: string;
  mimeType: string;
  extension: string;
  durationMs: number;
  width: number;
  height: number;
  audioOnly: boolean;
}

export interface RecorderSnapshot {
  status: RecorderStatus;
  elapsedMs: number;
  bytes: number;
  partCount: number;
  width: number;
  height: number;
  audioOnly: boolean;
}

export interface StreamRecorderOptions {
  video: HTMLVideoElement;
  maxWidth: number;
  videoBitsPerSecond: number;
  segmentMs: number;
  audioOnly: boolean;
  fileBase: string;
  monitorMuted?: boolean;
  onSnapshot?: (snapshot: RecorderSnapshot) => void;
  onPart?: (part: RecorderPart) => void;
  onError?: (error: Error) => void;
}

export class RecordError extends Error {
  readonly hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = "RecordError";
    this.hint = hint;
  }
}

export const EMPTY_SNAPSHOT: RecorderSnapshot = {
  status: "idle",
  elapsedMs: 0,
  bytes: 0,
  partCount: 0,
  width: 0,
  height: 0,
  audioOnly: false,
};

interface AudioGraph {
  context: AudioContext;
  monitor: GainNode;
  capture: MediaStreamAudioDestinationNode;
}

const audioGraphs = new WeakMap<HTMLVideoElement, AudioGraph>();

/**
 * Route the element’s audio through WebAudio once per element. The graph
 * both keeps the preview audible (via `monitor`) and exposes a clean audio
 * track to MediaRecorder via `capture`.
 */
async function ensureAudioGraph(video: HTMLVideoElement): Promise<AudioGraph> {
  let graph = audioGraphs.get(video);
  if (!graph) {
    const AudioContextCtor = window.AudioContext;
    if (!AudioContextCtor) {
      throw new RecordError("Audio capture isn’t supported in this browser.");
    }
    const context = new AudioContextCtor({ latencyHint: "interactive" });
    const source = context.createMediaElementSource(video);
    const monitor = context.createGain();
    const capture = context.createMediaStreamDestination();
    source.connect(monitor);
    monitor.connect(context.destination);
    source.connect(capture);
    graph = { context, monitor, capture };
    audioGraphs.set(video, graph);
  }
  if (graph.context.state === "suspended") {
    await graph.context.resume();
  }
  return graph;
}

/**
 * Adjust the preview monitor after a capture has created the WebAudio graph.
 * Once the element is routed through WebAudio, its own `muted` flag no longer
 * controls the speaker output — the monitor gain does.
 */
export function setElementPreviewMuted(video: HTMLVideoElement, muted: boolean): void {
  const graph = audioGraphs.get(video);
  if (!graph) {
    video.muted = muted;
    return;
  }
  video.muted = false;
  graph.monitor.gain.setTargetAtTime(
    muted ? 0 : 1,
    graph.context.currentTime,
    0.02,
  );
}

const VIDEO_MIME_CANDIDATES = [
  // VP8 first: it starts streaming chunks immediately on every Chromium build.
  // VP9 + an explicit bitrate can sit silent until the recorder is stopped,
  // which leaves the live size and crash-safety of a long part useless.
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm",
];

const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/mp4",
  "audio/webm",
];

function pickMimeType(audioOnly: boolean): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = audioOnly ? AUDIO_MIME_CANDIDATES : VIDEO_MIME_CANDIDATES;
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function extensionFor(mime: string, audioOnly: boolean): string {
  if (mime.includes("mp4")) return audioOnly ? "m4a" : "mp4";
  if (mime.includes("webm")) return "webm";
  return audioOnly ? "m4a" : "webm";
}

function timestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function createId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface Segment {
  recorder: MediaRecorder;
  chunks: Blob[];
  durationMs: number;
}

export class StreamRecorder {
  private readonly options: StreamRecorderOptions;
  private readonly video: HTMLVideoElement;
  private readonly stamp = timestamp(new Date());
  private segment: Segment | null = null;
  private stream: MediaStream | null = null;
  private canvasStream: MediaStream | null = null;
  private graph: AudioGraph | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private frameHandle: number | null = null;
  private frameTimer: number | null = null;
  private lastPaint = 0;
  private ticker: number | null = null;
  private lastTick = 0;
  private partIndex = 0;
  private rotating = false;
  private finishing = false;
  private active = false;
  private mimeType = "";
  private width = 0;
  private height = 0;
  private snapshot: RecorderSnapshot;

  constructor(options: StreamRecorderOptions) {
    this.options = options;
    this.video = options.video;
    this.snapshot = { ...EMPTY_SNAPSHOT, audioOnly: options.audioOnly };
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (typeof MediaRecorder === "undefined") {
      throw new RecordError(
        "This browser has no MediaRecorder support, so it can’t capture video.",
        "On iPhone use Safari 17+; on Android use Chrome.",
      );
    }
    const video = this.video;
    if (!video.videoWidth || !video.videoHeight) {
      throw new RecordError("The preview hasn’t loaded a picture yet. Wait a moment, then press record.");
    }

    // Recording audio needs an unmuted element; the preview can be silenced
    // separately through the monitor gain below.
    video.muted = false;
    video.volume = 1;

    let graph: AudioGraph | null = null;
    try {
      graph = await ensureAudioGraph(video);
    } catch (error) {
      if (this.options.audioOnly) {
        throw new RecordError(
          "Audio capture is unavailable in this browser, so audio-only mode can’t start.",
          "Try video + audio, or a different browser.",
        );
      }
      if (error instanceof Error && error.name === "SecurityError") {
        throw new RecordError(
          "This stream blocks audio access (CORS), so it can’t be recorded.",
          "Use the optional proxy under Advanced, or a stream that allows cross-origin playback.",
        );
      }
    }
    this.graph = graph;
    if (graph) {
      graph.monitor.gain.value = this.options.monitorMuted ? 0 : 1;
    }

    const audioTracks = graph?.capture.stream.getAudioTracks() ?? [];
    let mediaStream: MediaStream;

    if (this.options.audioOnly) {
      if (audioTracks.length === 0) {
        throw new RecordError("No audio track was found for this stream.");
      }
      mediaStream = new MediaStream(audioTracks);
      this.width = 0;
      this.height = 0;
    } else {
      const scale =
        this.options.maxWidth > 0 ? Math.min(1, this.options.maxWidth / video.videoWidth) : 1;
      this.width = Math.max(2, Math.round((video.videoWidth * scale) / 2) * 2);
      this.height = Math.max(2, Math.round((video.videoHeight * scale) / 2) * 2);

      const canvas = document.createElement("canvas");
      canvas.width = this.width;
      canvas.height = this.height;
      const context = canvas.getContext("2d", { alpha: false, desynchronized: true });
      if (!context) {
        throw new RecordError("Canvas capture isn’t available in this browser.");
      }
      context.drawImage(video, 0, 0, this.width, this.height);
      // A tainted canvas means the media was played without CORS approval;
      // captureStream would throw later with a much less useful message.
      try {
        context.getImageData(0, 0, 1, 1);
      } catch {
        throw new RecordError(
          "This stream blocks cross-origin capture, so the browser will not let it be recorded.",
          "The stream host must send CORS headers. The optional proxy under Advanced can add them.",
        );
      }
      this.canvas = canvas;
      this.context = context;
      this.canvasStream = canvas.captureStream(30);
      mediaStream = new MediaStream([...this.canvasStream.getVideoTracks(), ...audioTracks]);
      this.drawFrame();
    }

    this.stream = mediaStream;
    this.mimeType = pickMimeType(this.options.audioOnly);
    this.active = true;
    this.snapshot = {
      status: "recording",
      elapsedMs: 0,
      bytes: 0,
      partCount: 0,
      width: this.width,
      height: this.height,
      audioOnly: this.options.audioOnly,
    };
    this.lastTick = performance.now();
    this.beginSegment();
    this.ticker = window.setInterval(this.tick, 250);
    // requestAnimationFrame stops in background tabs, which would leave the
    // canvas stream without new frames and stall MediaRecorder. This timer
    // keeps painting at a reduced rate so a minimised tab keeps recording.
    this.frameTimer = window.setInterval(this.drawFallback, 200);
    this.emit();
  }

  pause(): void {
    if (!this.segment || this.snapshot.status !== "recording") return;
    try {
      this.segment.recorder.pause();
    } catch {
      return;
    }
    this.snapshot.status = "paused";
    this.emit();
  }

  resume(): void {
    if (!this.segment || this.snapshot.status !== "paused") return;
    try {
      this.segment.recorder.resume();
    } catch {
      return;
    }
    this.lastTick = performance.now();
    this.snapshot.status = "recording";
    this.emit();
  }

  setPreviewMuted(muted: boolean): void {
    if (this.graph) {
      this.graph.monitor.gain.setTargetAtTime(
        muted ? 0 : 1,
        this.graph.context.currentTime,
        0.02,
      );
    }
  }

  async stop(): Promise<void> {
    if (!this.active) return;
    this.finishing = true;
    this.snapshot.status = "stopping";
    this.emit();
    const segment = this.segment;
    if (segment && segment.recorder.state !== "inactive") {
      try {
        segment.recorder.stop();
      } catch {
        this.finish();
      }
    } else {
      this.finish();
    }
  }

  getSnapshot(): RecorderSnapshot {
    return this.snapshot;
  }

  private paintFrame = (): void => {
    if (!this.context || !this.canvas || this.video.readyState < 2) return;
    try {
      this.context.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      this.lastPaint = performance.now();
    } catch {
      // A transient decode gap — keep the last good frame.
    }
  };

  private drawFrame = (): void => {
    this.paintFrame();
    if (!this.active) return;
    this.frameHandle = window.requestAnimationFrame(this.drawFrame);
  };

  private drawFallback = (): void => {
    if (!this.active) return;
    if (performance.now() - this.lastPaint > 400) this.paintFrame();
  };

  private tick = (): void => {
    if (!this.active) return;
    const now = performance.now();
    const delta = now - this.lastTick;
    this.lastTick = now;
    if (this.snapshot.status === "recording") {
      this.snapshot.elapsedMs += delta;
      if (this.segment) this.segment.durationMs += delta;
      const limit = this.options.segmentMs;
      if (!this.rotating && limit > 0 && this.segment && this.segment.durationMs >= limit) {
        this.rotating = true;
        try {
          this.segment.recorder.stop();
        } catch {
          this.rotating = false;
        }
      }
    }
    this.emit();
  };

  private beginSegment(): void {
    if (!this.stream) return;
    const recorderOptions: MediaRecorderOptions = {};
    if (this.mimeType) recorderOptions.mimeType = this.mimeType;
    if (!this.options.audioOnly) {
      recorderOptions.videoBitsPerSecond = this.options.videoBitsPerSecond;
    }
    recorderOptions.audioBitsPerSecond = 128_000;
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(this.stream, recorderOptions);
    } catch {
      recorder = new MediaRecorder(this.stream);
      this.mimeType = recorder.mimeType || this.mimeType;
    }
    const segment: Segment = { recorder, chunks: [], durationMs: 0 };
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size > 0) {
        segment.chunks.push(event.data);
        this.snapshot.bytes += event.data.size;
        this.emit();
      }
    });
    recorder.addEventListener("error", (event) => {
      const error = (event as unknown as { error?: DOMException }).error;
      this.fail(new RecordError(error?.message || "The recorder stopped unexpectedly."));
    });
    recorder.addEventListener("stop", () => this.completeSegment(segment));
    this.segment = segment;
    try {
      recorder.start(1000);
    } catch (error) {
      this.fail(error instanceof Error ? error : new RecordError("The recorder could not start."));
      return;
    }
    this.snapshot.status = "recording";
  }

  private completeSegment(segment: Segment): void {
    if (this.segment !== segment) return;
    this.segment = null;
    const mimeType = segment.recorder.mimeType || this.mimeType || "video/webm";
    const blob = new Blob(segment.chunks, { type: mimeType });
    segment.chunks.length = 0;
    if (blob.size > 0) {
      this.partIndex += 1;
      const multiPart = this.options.segmentMs > 0 || this.partIndex > 1;
      const suffix = multiPart ? `-part${String(this.partIndex).padStart(2, "0")}` : "";
      const extension = extensionFor(mimeType, this.options.audioOnly);
      const filename = `${this.options.fileBase}-${this.stamp}${suffix}.${extension}`;
      const part: RecorderPart = {
        id: createId(),
        index: this.partIndex,
        blob,
        filename,
        mimeType,
        extension,
        durationMs: Math.round(segment.durationMs),
        width: this.width,
        height: this.height,
        audioOnly: this.options.audioOnly,
      };
      this.snapshot.partCount = this.partIndex;
      this.options.onPart?.(part);
    }
    if (this.active && !this.finishing) {
      this.rotating = false;
      this.beginSegment();
    } else {
      this.finish();
    }
  }

  private fail(error: Error): void {
    this.options.onError?.(error);
    void this.stop();
  }

  private finish(): void {
    if (!this.active) return;
    this.active = false;
    this.rotating = false;
    if (this.ticker !== null) {
      window.clearInterval(this.ticker);
      this.ticker = null;
    }
    if (this.frameHandle !== null) {
      window.cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
    }
    if (this.frameTimer !== null) {
      window.clearInterval(this.frameTimer);
      this.frameTimer = null;
    }
    this.canvasStream?.getTracks().forEach((track) => track.stop());
    this.canvasStream = null;
    this.stream = null;
    this.canvas = null;
    this.context = null;
    this.snapshot.status = "idle";
    this.emit();
  }

  private emit(): void {
    this.options.onSnapshot?.({ ...this.snapshot });
  }
}

export interface RecorderSettings {
  /** Max output width in px; 0 keeps the source resolution. */
  quality: 0 | 480 | 720 | 1080;
  /** Split the capture into independently downloadable parts. 0 = one file. */
  segmentMinutes: 0 | 10 | 30 | 60;
  /** Record only the audio track (much smaller files). */
  audioOnly: boolean;
  /** Start downloading each finished part immediately. */
  autoSave: boolean;
  /** Optional CORS proxy prefix, e.g. https://my-worker.workers.dev */
  proxyUrl: string;
  /** Keep the preview silent while recording (capture audio is unaffected). */
  previewMuted: boolean;
}

export interface QualityOption {
  value: RecorderSettings["quality"];
  label: string;
  note: string;
  maxWidth: number;
  bitsPerSecond: number;
}

export const QUALITY_OPTIONS: readonly QualityOption[] = [
  { value: 480, label: "480p", note: "Data saver", maxWidth: 854, bitsPerSecond: 1_200_000 },
  { value: 720, label: "720p", note: "Balanced", maxWidth: 1280, bitsPerSecond: 2_800_000 },
  { value: 1080, label: "1080p", note: "Sharp", maxWidth: 1920, bitsPerSecond: 5_000_000 },
  { value: 0, label: "Source", note: "No downscale", maxWidth: 0, bitsPerSecond: 8_000_000 },
];

export const SEGMENT_OPTIONS: readonly { value: RecorderSettings["segmentMinutes"]; label: string }[] = [
  { value: 0, label: "One file" },
  { value: 10, label: "10 min" },
  { value: 30, label: "30 min" },
  { value: 60, label: "60 min" },
];

export const DEFAULT_SETTINGS: RecorderSettings = {
  quality: 720,
  segmentMinutes: 30,
  audioOnly: false,
  autoSave: true,
  proxyUrl: "",
  previewMuted: true,
};

const STORAGE_KEY = "rekordly.web-recorder.settings.v1";

function isQuality(value: unknown): value is RecorderSettings["quality"] {
  return value === 0 || value === 480 || value === 720 || value === 1080;
}

function isSegment(value: unknown): value is RecorderSettings["segmentMinutes"] {
  return value === 0 || value === 10 || value === 30 || value === 60;
}

export function loadSettings(): RecorderSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_SETTINGS;
    const record = parsed as Record<string, unknown>;
    return {
      quality: isQuality(record.quality) ? record.quality : DEFAULT_SETTINGS.quality,
      segmentMinutes: isSegment(record.segmentMinutes)
        ? record.segmentMinutes
        : DEFAULT_SETTINGS.segmentMinutes,
      audioOnly: typeof record.audioOnly === "boolean" ? record.audioOnly : DEFAULT_SETTINGS.audioOnly,
      autoSave: typeof record.autoSave === "boolean" ? record.autoSave : DEFAULT_SETTINGS.autoSave,
      proxyUrl: typeof record.proxyUrl === "string" ? record.proxyUrl : "",
      previewMuted:
        typeof record.previewMuted === "boolean" ? record.previewMuted : DEFAULT_SETTINGS.previewMuted,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: RecorderSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode / quota — settings just do not persist.
  }
}

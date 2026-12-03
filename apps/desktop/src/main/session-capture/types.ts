import type { ConsentDecisionDto, CaptureRungDto, RoomStateDto, ViewerRoleDto } from '@rekordly/shared/contracts';

export type { CaptureRungDto, RoomStateDto, ViewerRoleDto, ConsentDecisionDto };
export type Rung = CaptureRungDto;
export type RoomState = RoomStateDto;
export type ViewerRole = ViewerRoleDto;
export type ConsentDecision = ConsentDecisionDto;

// TODO(decision): constants over settings for v1 — the feature must ship with
// sane, discoverable behavior; knobs move into Settings only after real use.
/** Room-state poll cadence (ms). */
export const POLL_INTERVAL_MS = 15_000;
/** How long an armed probe waits for intercepted manifests before falling to R5/R6 (ms). */
export const ARM_PROBE_MS = 20_000;
/** Segment length (s) — 30-minute parts, each finalized through the library path. */
export const SEGMENT_SECONDS = 30 * 60;
/** Stop everything when free space on the output drive drops below this. */
export const DISK_FLOOR_BYTES = 2 * 1024 ** 3;
/** Performer offline this long → stop recording. */
export const OFFLINE_STOP_MINUTES = 10;
/** Gap between a capture child dying and its restart attempt (ms). */
export const RESTART_DELAY_MS = 2_000;
/** Consecutive failed restarts before a session is declared failed. */
export const MAX_RESTARTS = 3;
/** Desktop frame rate for R5/R6 (native fps is unknowable; shares are ~30). */
export const SCREEN_FPS = 30;

/** A performer the app holds and watches. */
export interface CaptureTarget {
  id: string;
  siteHost: string;
  roomUrl: string;
  displayName: string;
  enabled: boolean;
  addedAt: string;
}

/** How a target's last watcher probe classified the room. */
export interface TargetRuntime {
  state: RoomState;
  checkedAt: number;
  offlineSince: number | null;
}

/** One marker in a recording's sidecar. */
export interface CaptureMarker {
  type:
    | 'rung-change'
    | 'gap'
    | 'loop'
    | 'segment'
    | 'offline-stop'
    | 'disk-floor'
    | 'black-frames'
    | 'advert-detected';
  /** Epoch ms when the marker was appended. */
  at: number;
  note?: string;
}

export interface RungHistoryEntry {
  rung: Rung;
  at: number;
  note?: string;
}

export interface CaptureConsent {
  decision: ConsentDecision;
  askedAt: string;
  /** Bump when the disclosure script changes so re-asking is traceable. */
  scriptVersion: 1;
}

/** Sidecar JSON written next to every finalized capture (`<file>.rekordly.json`). */
export interface CaptureSidecar {
  version: 1;
  feature: 'session-capture';
  site: string;
  creator: string;
  consent: { decision: ConsentDecision; askedAt: string | null; scriptVersion: number };
  viewerRole: ViewerRole;
  rungHistory: RungHistoryEntry[];
  /** Rung that produced the primary file. */
  rung: Rung;
  manifestHost: string | null;
  /** BUG 3: rendition harvest outcome for the session. */
  renditions: { seen: string[]; chosen: string | null; blurred: boolean; advertOnly: boolean };
  durationSeconds: number | null;
  codec: { video: string | null; audio: string | null; resolution: string | null } | null;
  parts: Array<{ file: string; rung: Rung; note?: string }>;
  markers: CaptureMarker[];
}

/** Everything the recorder needs to start one part. */
export interface PartStartOptions {
  rung: Rung;
  viewerRole: ViewerRole;
  site: string;
  creator: string;
  /** HLS/DASH manifest URL for R1–R4 (query string with access tokens included). */
  manifestUrl?: string;
  /** Referer/Origin for the manifest + segment requests. */
  pageUrl: string;
  /** ffmpeg gdigrab input descriptor for R5/R6 (e.g. `desktop` or `title=...`). */
  screenInput?: {
    kind: 'screen' | 'window';
    name: string;
    /** BUG 2b: physical-pixel crop of the embedded view (R6 must not contain the taskbar). */
    crop?: { offsetX: number; offsetY: number; width: number; height: number };
  };
  /** dshow loopback audio device name, when Windows offers one (R5/R6). */
  loopbackAudio?: string | null;
  cookies?: Array<{ name: string; value: string; domain?: string }>;
  partIndex: number;
  partPath: string;
}

/** Result of probing the acquisition ladder for a target. */
export interface LadderProbeResult {
  rung: Rung | null;
  manifestUrl: string | null;
  manifestHost: string | null;
}

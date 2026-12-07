import { Circle, Pause, Play, Smartphone, Square } from "lucide-react";
import { formatBitrate, formatBytes, formatDuration } from "./download";
import type { RecorderSnapshot, RecorderStatus } from "./recorder";
import { QUALITY_OPTIONS, SEGMENT_OPTIONS, type RecorderSettings } from "./settings";
import type { LoadPhase } from "./useRecorder";

interface RecorderCardProps {
  phase: LoadPhase;
  status: RecorderStatus;
  stats: RecorderSnapshot;
  settings: RecorderSettings;
  onChangeSettings: (patch: Partial<RecorderSettings>) => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

const STATUS_LABEL: Record<RecorderStatus, string> = {
  idle: "Idle",
  recording: "Recording",
  paused: "Paused",
  stopping: "Saving",
};

function partLabel(count: number): string {
  if (count === 0) return "Nothing captured yet";
  return `${count} part${count === 1 ? "" : "s"} captured`;
}

export function RecorderCard({
  phase,
  status,
  stats,
  settings,
  onChangeSettings,
  onStart,
  onPause,
  onResume,
  onStop,
}: RecorderCardProps) {
  const idle = status === "idle";
  const running = status === "recording" || status === "paused";
  const stopping = status === "stopping";
  const locked = !idle;
  const needsStream = idle && phase !== "ready";
  const preset =
    QUALITY_OPTIONS.find((option) => option.value === settings.quality) ?? QUALITY_OPTIONS[1];

  return (
    <section className="rec-capture" aria-labelledby="rec-capture-title">
      <header className="rec-capture-head">
        <div>
          <h2 id="rec-capture-title">Capture</h2>
          <p>{running ? "Recording on this device — nothing is uploaded." : "Record the loaded stream."}</p>
        </div>
        <span className={`rec-status is-${status}`}>
          <span className="rec-status-dot" aria-hidden="true" />
          {STATUS_LABEL[status]}
        </span>
      </header>

      <div className="rec-timer-block">
        <span className="rec-timer" aria-live="off">
          {formatDuration(stats.elapsedMs)}
        </span>
        <span className="rec-timer-caption">{partLabel(stats.partCount)}</span>
      </div>

      <dl className="rec-stats">
        <div>
          <dt>Size</dt>
          <dd>{formatBytes(stats.bytes)}</dd>
        </div>
        <div>
          <dt>Bitrate</dt>
          <dd>{formatBitrate(stats.bytes, stats.elapsedMs)}</dd>
        </div>
        <div>
          <dt>Output</dt>
          <dd>{stats.audioOnly ? "Audio" : stats.height > 0 ? `${stats.height}p` : "—"}</dd>
        </div>
      </dl>

      <div className="rec-actions">
        {idle || stopping ? (
          <button
            type="button"
            className="rec-record-button"
            onClick={onStart}
            disabled={needsStream || stopping}
          >
            <span className="rec-record-dot" aria-hidden="true" />
            {stopping ? "Saving…" : "Start recording"}
          </button>
        ) : (
          <button type="button" className="rec-stop-button" onClick={onStop}>
            <Square size={16} fill="currentColor" aria-hidden="true" />
            Stop &amp; save
          </button>
        )}
        {status === "recording" && (
          <button type="button" className="rec-secondary-button" onClick={onPause}>
            <Pause size={16} aria-hidden="true" />
            Pause
          </button>
        )}
        {status === "paused" && (
          <button type="button" className="rec-secondary-button" onClick={onResume}>
            <Play size={16} aria-hidden="true" />
            Resume
          </button>
        )}
      </div>

      {needsStream && (
        <p className="rec-inline-note">
          <Circle size={10} fill="currentColor" aria-hidden="true" />
          Load a stream above to unlock recording.
        </p>
      )}

      <div className="rec-settings">
        <div className="rec-setting">
          <div className="rec-setting-label">
            <span>Quality</span>
            <small>{preset?.note ?? "Balanced"}</small>
          </div>
          <div className="rec-chips" role="group" aria-label="Output quality">
            {QUALITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="rec-chip"
                aria-pressed={settings.quality === option.value}
                disabled={locked}
                onClick={() => onChangeSettings({ quality: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rec-setting">
          <div className="rec-setting-label">
            <span>Save as parts</span>
            <small>Smaller files, lower memory use</small>
          </div>
          <div className="rec-chips" role="group" aria-label="Part length">
            {SEGMENT_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="rec-chip"
                aria-pressed={settings.segmentMinutes === option.value}
                disabled={locked}
                onClick={() => onChangeSettings({ segmentMinutes: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rec-toggle-row">
          <div className="rec-setting-label">
            <span>Audio only</span>
            <small>Skip the video track</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.audioOnly}
            aria-label="Record audio only"
            className="rec-switch"
            disabled={locked}
            onClick={() => onChangeSettings({ audioOnly: !settings.audioOnly })}
          >
            <span />
          </button>
        </div>

        <div className="rec-toggle-row">
          <div className="rec-setting-label">
            <span>Auto-save parts</span>
            <small>Download each part as it finishes</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoSave}
            aria-label="Auto-save finished parts"
            className="rec-switch"
            disabled={locked}
            onClick={() => onChangeSettings({ autoSave: !settings.autoSave })}
          >
            <span />
          </button>
        </div>
      </div>

      <p className="rec-inline-note">
        <Smartphone size={14} aria-hidden="true" />
        Keep this tab in front and the screen on while recording — browsers throttle
        background tabs.
      </p>
    </section>
  );
}

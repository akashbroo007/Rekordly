import { useEffect, useState, type RefObject } from "react";
import {
  AlertTriangle,
  Loader2,
  MonitorPlay,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatResolution } from "./stream";
import type { LoadPhase, UiError } from "./useRecorder";

interface PlayerCardProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  phase: LoadPhase;
  info: { live: boolean; width: number; height: number };
  error: UiError | null;
  muted: boolean;
  recording: boolean;
  sourceName: string | null;
  onToggleMute: () => void;
  onRetry: () => void;
}

export function PlayerCard({
  videoRef,
  phase,
  info,
  error,
  muted,
  recording,
  sourceName,
  onToggleMute,
  onRetry,
}: PlayerCardProps) {
  const [paused, setPaused] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () => setPaused(video.paused);
    update();
    video.addEventListener("play", update);
    video.addEventListener("pause", update);
    video.addEventListener("loadeddata", update);
    return () => {
      video.removeEventListener("play", update);
      video.removeEventListener("pause", update);
      video.removeEventListener("loadeddata", update);
    };
  }, [videoRef]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video || phase !== "ready") return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  const failed = phase === "error" && error;

  return (
    <div
      className={`rec-player${recording ? " is-recording" : ""}`}
      data-phase={phase}
    >
      <video
        ref={videoRef}
        className="rec-video"
        playsInline
        preload="metadata"
        onClick={togglePlay}
        aria-label="Stream preview"
      />

      {phase === "empty" && (
        <div className="rec-player-cover">
          <span className="rec-cover-icon">
            <MonitorPlay size={26} aria-hidden="true" />
          </span>
          <strong>Your stream plays here</strong>
          <p>Load a direct link, then record it straight to your device.</p>
        </div>
      )}

      {phase === "loading" && (
        <div className="rec-player-cover rec-player-loading">
          <Loader2 size={26} className="rec-spin" aria-hidden="true" />
          <strong>Connecting to the stream…</strong>
          <p>Reading the playlist and negotiating a quality level.</p>
        </div>
      )}

      {failed && (
        <div className="rec-player-cover rec-player-failed" role="alert">
          <span className="rec-cover-icon is-warning">
            <AlertTriangle size={24} aria-hidden="true" />
          </span>
          <strong>{error.title}</strong>
          <p>{error.detail}</p>
          {error.hint && <p className="rec-cover-hint">{error.hint}</p>}
          <button type="button" className="rec-secondary-button" onClick={onRetry}>
            <RefreshCw size={16} aria-hidden="true" />
            Try again
          </button>
        </div>
      )}

      {phase === "ready" && (
        <>
          <div className="rec-player-top">
            <span className={`rec-badge${info.live ? " is-live" : ""}`}>
              {info.live ? (
                <>
                  <span className="rec-live-dot" aria-hidden="true" />
                  LIVE
                </>
              ) : (
                "VOD"
              )}
            </span>
            <div className="rec-player-top-right">
              {recording && (
                <span className="rec-badge is-recording">
                  <span className="rec-live-dot" aria-hidden="true" />
                  REC
                </span>
              )}
              <span className="rec-badge">{formatResolution(info.width, info.height)}</span>
            </div>
          </div>

          <div className="rec-player-bottom">
            <button
              type="button"
              className="rec-icon-button"
              onClick={onToggleMute}
              aria-label={muted ? "Unmute preview" : "Mute preview"}
              aria-pressed={!muted}
            >
              {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            {sourceName && <span className="rec-player-name">{sourceName}</span>}
          </div>

          {paused && (
            <button
              type="button"
              className="rec-player-play"
              onClick={togglePlay}
              aria-label="Play the stream"
            >
              <Play size={24} fill="currentColor" />
            </button>
          )}
        </>
      )}
    </div>
  );
}

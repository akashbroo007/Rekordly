import { CircleDollarSign, Github, ShieldCheck, Smartphone } from "lucide-react";
import { useSeo } from "../lib/seo";
import { formatBytes, formatDuration } from "./download";
import { HelpSection } from "./HelpSection";
import { PartsCard } from "./PartsCard";
import { PlayerCard } from "./PlayerCard";
import { RecorderCard } from "./RecorderCard";
import { SourceCard } from "./SourceCard";
import { useRecorder } from "./useRecorder";
import "./record.css";

export default function RecordPage() {
  useSeo({
    title: "Browser Stream Recorder — Record a Stream in Your Browser",
    description:
      "Free browser-based stream recorder. Paste a direct HLS or MP4 link, press record, and save the video to your phone or computer. No install, no account, no upload — the capture runs on your device.",
    path: "/record",
  });

  const {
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
  } = useRecorder();

  const clear = () => {
    setUrl("");
    clearSource();
  };

  return (
    <>
      <div className="rec">
        <header className="rec-hero">
          <span className="rec-eyebrow">
            <span className="rec-eyebrow-dot" aria-hidden="true" />
            Browser recorder · free &amp; open source
          </span>
          <h1 className="rec-title">
            Record a stream
            <br />
            <span>right in your browser.</span>
          </h1>
          <p className="rec-lede">
            Paste a stream link, press record, and save the video to your device. No
            install, no account, no server — the capture runs on your phone or laptop,
            so it costs nothing to keep online.
          </p>
          <ul className="rec-points">
            <li>
              <ShieldCheck size={15} aria-hidden="true" />
              100% on-device
            </li>
            <li>
              <Smartphone size={15} aria-hidden="true" />
              Works on mobile
            </li>
            <li>
              <CircleDollarSign size={15} aria-hidden="true" />
              $0 to run
            </li>
            <li>
              <a href="https://github.com/akashbroo007/Rekordly" target="_blank" rel="noreferrer">
                <Github size={15} aria-hidden="true" />
                Open source
              </a>
            </li>
          </ul>
        </header>

        <SourceCard
          url={url}
          onUrlChange={setUrl}
          onLoad={(override) => void load(override ?? url)}
          onClear={clear}
          loading={phase === "loading"}
          hasSource={source !== null}
          proxyUrl={settings.proxyUrl}
          onProxyChange={(value) => updateSettings({ proxyUrl: value })}
          error={phase === "error" && !source ? error : null}
        />

        <div className="rec-workspace">
          <PlayerCard
            videoRef={videoRef}
            phase={phase}
            info={info}
            error={source ? error : null}
            muted={previewMuted}
            recording={status === "recording" || status === "paused"}
            sourceName={source?.name ?? null}
            onToggleMute={toggleMute}
            onRetry={retry}
          />

          <RecorderCard
            phase={phase}
            status={status}
            stats={stats}
            settings={settings}
            onChangeSettings={updateSettings}
            onStart={() => void start()}
            onPause={pause}
            onResume={resume}
            onStop={() => void stop()}
          />
        </div>

        <PartsCard parts={parts} onSave={savePart} onDelete={removePart} />
        <HelpSection />
      </div>

      {status !== "idle" && (
        <div className="rec-dock" role="status" aria-live="polite">
          <span className="rec-dock-dot" aria-hidden="true" />
          <span className="rec-dock-time">{formatDuration(stats.elapsedMs)}</span>
          <span className="rec-dock-size">{formatBytes(stats.bytes)}</span>
          <button
            type="button"
            className="rec-dock-stop"
            onClick={() => void stop()}
            disabled={status === "stopping"}
          >
            {status === "stopping" ? "Saving…" : "Stop & save"}
          </button>
        </div>
      )}
    </>
  );
}

import { AlertTriangle, ChevronDown, Link2, Loader2, Play, Settings2, X } from "lucide-react";
import type { UiError } from "./useRecorder";

const SAMPLE_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";
const PROXY_GUIDE =
  "https://github.com/akashbroo007/Rekordly/blob/main/docs/WEB_RECORDER.md#optional-free-cors-proxy";

interface SourceCardProps {
  url: string;
  onUrlChange: (value: string) => void;
  onLoad: (override?: string) => void;
  onClear: () => void;
  loading: boolean;
  hasSource: boolean;
  proxyUrl: string;
  onProxyChange: (value: string) => void;
  error: UiError | null;
}

export function SourceCard({
  url,
  onUrlChange,
  onLoad,
  onClear,
  loading,
  hasSource,
  proxyUrl,
  onProxyChange,
  error,
}: SourceCardProps) {
  return (
    <section className="rec-source" aria-labelledby="rec-source-title">
      <div className="rec-source-head">
        <div>
          <h2 id="rec-source-title">Paste a stream link</h2>
          <p>Direct playlist or video file — no account, no sign-in.</p>
        </div>
        {hasSource && (
          <button type="button" className="rec-ghost-button" onClick={onClear}>
            Clear
          </button>
        )}
      </div>

      <form
        className="rec-source-form"
        onSubmit={(event) => {
          event.preventDefault();
          onLoad();
        }}
      >
        <label className="rec-label" htmlFor="rec-url">
          Stream link
        </label>
        <div className="rec-source-row">
          <div className="rec-input">
            <Link2 size={18} aria-hidden="true" />
            <input
              id="rec-url"
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              placeholder="https://example.com/live/stream.m3u8"
              value={url}
              onChange={(event) => onUrlChange(event.target.value)}
              disabled={loading}
            />
            {url && !loading && (
              <button
                type="button"
                className="rec-input-clear"
                onClick={onClear}
                aria-label="Clear the link"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button type="submit" className="rec-primary-button" disabled={loading || !url.trim()}>
            {loading ? (
              <Loader2 size={18} className="rec-spin" aria-hidden="true" />
            ) : (
              <Play size={18} aria-hidden="true" />
            )}
            <span>{loading ? "Connecting" : "Load stream"}</span>
          </button>
        </div>

        <p className="rec-hint">
          The link must point at the stream itself (usually a <code>.m3u8</code> or
          <code>.mp4</code> file), not at the page that contains the player. Live links
          often expire after a few minutes.
        </p>

        {error && (
          <div className="rec-error" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div>
              <strong>{error.title}</strong>
              <p>{error.detail}</p>
              {error.hint && <p className="rec-error-hint">{error.hint}</p>}
            </div>
          </div>
        )}

        <details className="rec-advanced">
          <summary>
            <Settings2 size={15} aria-hidden="true" />
            <span>Advanced · cross-origin proxy</span>
            <ChevronDown size={15} className="rec-advanced-chevron" aria-hidden="true" />
          </summary>
          <div className="rec-advanced-body">
            <label className="rec-label" htmlFor="rec-proxy">
              Proxy URL (optional)
            </label>
            <input
              id="rec-proxy"
              className="rec-text-input"
              type="url"
              inputMode="url"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="https://rekordly-proxy.your-name.workers.dev"
              value={proxyUrl}
              onChange={(event) => onProxyChange(event.target.value)}
            />
            <p>
              Some hosts refuse cross-origin playback (CORS), which blocks browser
              recording. A single-file Cloudflare Worker fixes that on the free tier —
              you host it once, it costs nothing. Applied on the next load.
            </p>
            <a href={PROXY_GUIDE} target="_blank" rel="noreferrer">
              Worker setup guide ↗
            </a>
          </div>
        </details>

        <p className="rec-sample">
          No stream link handy?
          <button type="button" onClick={() => onLoad(SAMPLE_STREAM)} disabled={loading}>
            Try a sample stream
          </button>
        </p>
      </form>
    </section>
  );
}

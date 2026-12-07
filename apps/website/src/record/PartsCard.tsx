import { Download, Film, Music, Trash2 } from "lucide-react";
import { formatBytes, formatDuration } from "./download";
import type { RecordedPartView } from "./useRecorder";

interface PartsCardProps {
  parts: RecordedPartView[];
  onSave: (part: RecordedPartView) => void;
  onDelete: (id: string) => void;
}

export function PartsCard({ parts, onSave, onDelete }: PartsCardProps) {
  if (parts.length === 0) return null;
  const total = parts.reduce((sum, part) => sum + part.blob.size, 0);

  return (
    <section className="rec-parts" aria-labelledby="rec-parts-title">
      <header className="rec-parts-head">
        <div>
          <h2 id="rec-parts-title">This session</h2>
          <p>
            {parts.length} file{parts.length === 1 ? "" : "s"} · {formatBytes(total)}
          </p>
        </div>
      </header>
      <ul className="rec-parts-list">
        {parts.map((part) => (
          <li key={part.id}>
            <span className="rec-part-icon" aria-hidden="true">
              {part.audioOnly ? <Music size={17} /> : <Film size={17} />}
            </span>
            <div className="rec-part-info">
              <strong title={part.filename}>{part.filename}</strong>
              <small>
                {formatDuration(part.durationMs)} · {formatBytes(part.blob.size)} ·
                {" "}
                {part.extension.toUpperCase()}
                {part.width > 0 ? ` · ${part.width}×${part.height}` : ""}
              </small>
            </div>
            <button
              type="button"
              className="rec-icon-button"
              onClick={() => onSave(part)}
              aria-label={`Save ${part.filename}`}
              title="Save again"
            >
              <Download size={17} />
            </button>
            <button
              type="button"
              className="rec-icon-button is-danger"
              onClick={() => onDelete(part.id)}
              aria-label={`Remove ${part.filename}`}
              title="Remove from this tab"
            >
              <Trash2 size={17} />
            </button>
          </li>
        ))}
      </ul>
      <p className="rec-inline-note">
        Recordings live in this tab until you close it. Save anything you want to keep.
      </p>
    </section>
  );
}

import { access } from 'node:fs/promises';
import type { Logger } from '@rekordly/shared';
import type { RecordingRepo, DownloadQueueRepo } from '@rekordly/database';

/**
 * ponytail: files can be deleted or moved outside the app (file manager,
 * backup to an external drive, disk cleanup). The database keeps the rows in
 * that case — the Library shows dead cards and dashboard numbers never change.
 * These helpers reconcile the database with what is actually on disk.
 *
 * Recordings are soft-hidden, NEVER hard-deleted: a row whose file is missing
 * gets `missing_at` set, so the Library hides it but the metadata (title,
 * tags, notes, watch progress) survives. When the file comes back the same
 * pass clears `missing_at` and the recording is playable again.
 *
 * NEVER blocking: every read handler (Library list, dashboard recent, counts)
 * used to run one synchronous existsSync PER library row on the Electron main
 * thread before answering — with a few hundred recordings each poll froze the
 * window for hundreds of ms. Now: async existence checks, throttled to one
 * reconcile per RECONCILE_MIN_INTERVAL_MS, fire-and-forget.
 */

const RECONCILE_MIN_INTERVAL_MS = 60_000;

/** Statuses whose row is owned by an active job — never hide those. */
const ACTIVE_STATUSES = new Set([
  'queued',
  'preparing',
  'recording',
  'paused',
  'verifying',
  'processing',
  'stopping',
]);

const recordingsState = newPruneState();
const downloadsState = newPruneState();

interface PruneState {
  lastRunAt: number;
  inflight: Promise<void> | null;
}

function newPruneState(): PruneState {
  return { lastRunAt: 0, inflight: null };
}

/** True when the prune never ran or errored — always resolve quietly. */
async function fileMissing(path: string): Promise<boolean> {
  try {
    await access(path);
    return false;
  } catch {
    return true;
  }
}

/**
 * One full reconcile pass over every recording row (including hidden ones):
 * - file missing → set `missing_at` (row stays in the DB, hidden from Library)
 * - file back → clear `missing_at` (row visible/playable again)
 * Always resolves; failures only log.
 */
export async function reconcileRecordingFiles(repo: RecordingRepo, logger: Logger): Promise<void> {
  try {
    const recordings = repo.listAllRecordings();
    const now = new Date().toISOString();
    for (const rec of recordings) {
      // Rows without a path (or active captures) have no file to check.
      if (!rec.filePath || rec.filePath.length === 0) continue;
      if (ACTIVE_STATUSES.has(rec.status) && rec.missingAt == null) continue;
      const missing = await fileMissing(rec.filePath);
      if (missing) {
        if (rec.missingAt == null) {
          repo.markRecordingMissing(rec.id, now);
          logger.info(
            { recordingId: rec.id, filePath: rec.filePath },
            'recording file missing — hidden from library (row kept)',
          );
        }
      } else if (rec.missingAt != null) {
        repo.clearRecordingMissing(rec.id);
        logger.info(
          { recordingId: rec.id, filePath: rec.filePath },
          'recording file found again — restored to library',
        );
      }
    }
  } catch (error) {
    logger.warn({ error }, 'failed to reconcile missing recordings');
  }
}

export function reconcileRecordings(repo: RecordingRepo, logger: Logger): void {
  if (Date.now() - recordingsState.lastRunAt < RECONCILE_MIN_INTERVAL_MS) return;
  recordingsState.lastRunAt = Date.now();
  if (recordingsState.inflight !== null) return;
  recordingsState.inflight = reconcileRecordingFiles(repo, logger).finally(() => {
    recordingsState.inflight = null;
  });
}

export function pruneMissingDownloads(repo: DownloadQueueRepo, logger: Logger): void {
  if (Date.now() - downloadsState.lastRunAt < RECONCILE_MIN_INTERVAL_MS) return;
  downloadsState.lastRunAt = Date.now();
  if (downloadsState.inflight !== null) return;
  downloadsState.inflight = (async () => {
    try {
      const items = repo.list('completed');
      for (const item of items) {
        if (item.filePath && item.filePath.length > 0 && (await fileMissing(item.filePath))) {
          repo.remove(item.id);
          logger.info(
            { downloadId: item.id, filePath: item.filePath },
            'pruned download whose file was deleted externally',
          );
        }
      }
    } catch (error) {
      logger.warn({ error }, 'failed to prune missing downloads');
    } finally {
      downloadsState.inflight = null;
    }
  })();
}

import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import type { Logger } from '@rekordly/shared';
import type { RecordingRecord, RecordingRepo } from '@rekordly/database';
import { reconcileRecordingFiles } from './media-sync';

const MEDIA_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.avi', '.mov', '.flv', '.wmv', '.m4v', '.ts', '.mpg', '.mpeg']);

export interface FolderScanResult {
  imported: number;
  relinked: number;
  skipped: number;
  errors: string[];
}

/**
 * ponytail: scan the recordings output folder for media files not yet in the
 * library and import them. A file whose name matches a hidden/missing row
 * (the user copied it back or moved it inside the folder) RE-LINKS that row
 * instead of importing a duplicate — title, tags, notes and progress stay.
 */
export async function scanRecordingsFolder(
  repo: RecordingRepo,
  logger: Logger,
  recordingsDir: string,
): Promise<FolderScanResult> {
  const result: FolderScanResult = { imported: 0, relinked: 0, skipped: 0, errors: [] };

  if (!recordingsDir || !existsSync(recordingsDir)) {
    result.errors.push('Recordings folder does not exist or is not configured.');
    return result;
  }

  // Clear missing markers for files that already came back to their old path.
  await reconcileRecordingFiles(repo, logger);

  // Every row (hidden and visible) so relinking and duplicate checks see all.
  const existingRecordings = repo.listAllRecordings();
  const existingPaths = new Set<string>();
  const relinkCandidates = new Map<string, RecordingRecord[]>();

  for (const rec of existingRecordings) {
    if (rec.filePath) existingPaths.add(rec.filePath);
    const fileName = rec.fileName ?? (rec.filePath ? basename(rec.filePath) : null);
    if (!fileName) continue;
    const fileGone = !rec.filePath || rec.filePath.length === 0 || !existsSync(rec.filePath);
    if (!fileGone) continue;
    const key = fileName.toLowerCase();
    const list = relinkCandidates.get(key) ?? [];
    list.push(rec);
    relinkCandidates.set(key, list);
  }

  const mediaFiles = findMediaFiles(recordingsDir);

  for (const filePath of mediaFiles) {
    if (existingPaths.has(filePath)) {
      result.skipped++;
      continue;
    }

    const fileName = basename(filePath);
    try {
      const stat = statSync(filePath);
      const relink = relinkCandidates.get(fileName.toLowerCase())?.shift();
      if (relink !== undefined) {
        repo.updateRecording(relink.id, {
          fileName,
          filePath,
          sizeBytes: stat.size,
          missingAt: null,
        });
        existingPaths.add(filePath);
        result.relinked++;
        continue;
      }

      const platformId = inferPlatformFromPath(filePath, recordingsDir);
      const now = new Date().toISOString();

      repo.createRecording({
        id: crypto.randomUUID(),
        title: fileName.replace(extname(fileName), ''),
        platformId,
        fileName,
        filePath,
        status: 'completed',
        sizeBytes: stat.size,
        isFavorite: false,
        createdAt: now,
        updatedAt: now,
      });
      existingPaths.add(filePath);
      result.imported++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      result.errors.push(`Failed to import ${filePath}: ${msg}`);
      logger.warn({ filePath, error: msg }, 'failed to import media file during folder scan');
    }
  }

  logger.info(
    { imported: result.imported, relinked: result.relinked, skipped: result.skipped, errors: result.errors.length },
    'folder scan completed',
  );
  return result;
}

/** Recursively find all media files in a directory. */
function findMediaFiles(dir: string): string[] {
  const results: string[] = [];
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...findMediaFiles(fullPath));
      } else if (entry.isFile() && MEDIA_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        results.push(fullPath);
      }
    }
  } catch {
    // Directory unreadable — skip
  }
  return results;
}

/** Infer platform ID from the folder structure (e.g., "twitch" from path/to/twitch/creator/file.mp4). */
function inferPlatformFromPath(filePath: string, basePath: string): string {
  const rel = relative(basePath, filePath);
  const parts = rel.split(/[\\/]/);
  // First segment after base is typically the platformId
  return parts.length > 1 ? parts[0]! : 'unknown';
}

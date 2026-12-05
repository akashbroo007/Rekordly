import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import type { Logger } from '@rekordly/shared';
import type { RecordingRepo, RecordingRecord } from '@rekordly/database';
import type { FfmpegService } from '@rekordly/core';
import type { CaptureSidecar } from './types';
import { sidecarPathFor, writeSidecar } from './sidecar';

/**
 * Session finalization — parts become library entries through the EXISTING
 * recording-repo import path, so tags, search, notes and the storage manager
 * apply unchanged.
 *
 * MUXING: R1–R3 parts are `.mkv` (mkv absorbs discontinuities and crash
 * truncation). On stop EVERY part is remuxed to `.mp4` with
 * `-movflags +faststart` and imported as its own entry — part 1 is the
 * primary, later parts become linked "(part N — rung Rx)" entries. There is
 * no concat step to fail and no fragmented-mp4 recovery dance: a truncated
 * mkv is still a valid file up to its last cluster.
 */

export interface FinalizeDeps {
  logger: Logger;
  recordingRepo: RecordingRepo;
  ffmpeg: FfmpegService;
}

export interface FinalizeResult {
  primaryPath: string;
  recordingIds: string[];
}

/**
 * Returns null when the session recorded nothing usable (zero-byte parts,
 * nothing written) — a normal outcome for an arm that never captured, not
 * an error.
 */
export async function finalizeSession(
  deps: FinalizeDeps,
  sessionDir: string,
  sidecar: CaptureSidecar,
  baseName: string,
): Promise<FinalizeResult | null> {
  const parts = sidecar.parts.filter((p) => {
    if (!existsSync(p.file)) return false;
    try {
      return statSync(p.file).size > 0;
    } catch {
      return false;
    }
  });
  if (parts.length === 0) {
    deps.logger.info({ creator: sidecar.creator }, 'session captured nothing — skipping library import');
    return null;
  }

  // Remux every part to player-friendly mp4 (faststart). mkv parts get a
  // full `-c copy` remux; mp4 parts get normalized the same way.
  const finalNames: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const finalName =
      i === 0
        ? join(sessionDir, `${baseName}.mp4`)
        : join(sessionDir, `${baseName} (part ${i + 1} — rung ${part.rung}).mp4`);
    await deps.ffmpeg.remux(part.file, finalName, { format: 'mp4' });
    if (part.file !== finalName && existsSync(part.file)) unlinkSync(part.file);
    finalNames.push(finalName);
  }
  const primaryPath = finalNames[0]!;

  // Primary sidecar: full session history at the final file.
  sidecar.parts = parts.map((p, i) => ({ file: basename(finalNames[i]!), rung: p.rung }));
  writeSidecar(primaryPath, sidecar);

  const ids = importEntry(deps, primaryPath, sidecar, baseName, null);

  // Linked part entries: parts 2..n keep their own file + copied sidecar so
  // search/tags/storage apply unchanged.
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i]!;
    const partSidecar: CaptureSidecar = {
      ...sidecar,
      rung: part.rung,
      parts: [{ file: basename(finalNames[i]!), rung: part.rung }],
      markers: sidecar.markers,
    };
    writeSidecar(finalNames[i]!, partSidecar);
    const extraIds = importEntry(
      deps,
      finalNames[i]!,
      partSidecar,
      `${baseName} (part ${i + 1} — rung ${part.rung})`,
      ids[0] ?? null,
    );
    ids.push(...extraIds);
  }

  deps.logger.info({ recordingIds: ids.length, primaryPath: basename(primaryPath) }, 'session capture finalized');
  return { primaryPath, recordingIds: ids };
}

/** Boot-time orphan recovery: a killed process leaves valid truncated parts. */
export async function recoverOrphanedSessions(
  deps: FinalizeDeps,
  sessionsRoot: string,
): Promise<number> {
  if (!existsSync(sessionsRoot)) return 0;
  let recovered = 0;
  for (const entry of readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(sessionsRoot, entry.name);
    const partFiles = readdirSync(dir).filter((f) => /^part\d+\.(mkv|mp4)$/i.test(f));
    if (partFiles.length === 0) continue;
    const anySidecar = readdirSync(dir).some((f) => f.endsWith('.rekordly.json'));
    if (anySidecar) continue; // already finalized

    try {
      const sidecar = emptySidecar(entry.name);
      const parts = partFiles
        .sort(naturalPartOrder)
        .map((f) => ({ file: join(dir, f), rung: /\.mkv$/i.test(f) ? ('R1' as const) : ('R6' as const) }));
      sidecar.parts = parts;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const result = await finalizeSession(deps, dir, sidecar, `recovered_${entry.name}_${stamp}`);
      if (result !== null) recovered++;
    } catch (err) {
      deps.logger.warn({ dir: entry.name, err }, 'orphan recovery failed for one session');
    }
  }
  if (recovered > 0) deps.logger.info({ recovered }, 'orphaned session capture files recovered');
  return recovered;
}

export function emptySidecar(dirName: string): CaptureSidecar {
  return {
    version: 1,
    feature: 'session-capture',
    site: dirName.split('__')[0] ?? 'unknown',
    creator: dirName.split('__')[1] ?? dirName,
    consent: { decision: 'ask-later', askedAt: null, scriptVersion: 0 },
    viewerRole: 'spectator',
    rungHistory: [],
    rung: 'R1',
    manifestHost: null,
    renditions: { seen: [], chosen: null, blurred: false, advertOnly: false },
    durationSeconds: null,
    codec: null,
    parts: [],
    markers: [],
  };
}

function naturalPartOrder(a: string, b: string): number {
  const na = Number(a.match(/\d+/)?.[0] ?? 0);
  const nb = Number(b.match(/\d+/)?.[0] ?? 0);
  return na - nb;
}

/** Creates the library row through the recording repo (the scan-folder path). */
function importEntry(
  deps: FinalizeDeps,
  filePath: string,
  sidecar: CaptureSidecar,
  title: string,
  sourceRecordingId: string | null,
): string[] {
  const stat = statSync(filePath);
  const id = randomUUID();
  const now = new Date().toISOString();
  const record: RecordingRecord = {
    id,
    title,
    platformId: sidecar.site,
    fileName: basename(filePath),
    filePath,
    status: 'completed',
    sizeBytes: stat.size,
    notes: sidecarNote(sidecar),
    isFavorite: false,
    sourceRecordingId,
    createdAt: now,
    updatedAt: now,
  };
  deps.recordingRepo.createRecording(record);
  return [id];
}

/** Short, searchable notes line from the sidecar — the library row's memory. */
function sidecarNote(sidecar: CaptureSidecar): string {
  const rungs = sidecar.rungHistory.map((h) => h.rung).join('→') || sidecar.rung;
  const renditions =
    sidecar.renditions.chosen !== null
      ? ` rend=${sidecar.renditions.chosen.split('/').pop()?.split('?')[0] ?? 'chosen'}${sidecar.renditions.blurred ? ' blurred' : ''}`
      : '';
  return `[session-capture] site=${sidecar.site} rung=${rungs} viewer_role=${sidecar.viewerRole} consent=${sidecar.consent.decision}${sidecar.manifestHost !== null ? ` manifest=${sidecar.manifestHost}` : ''}${renditions}`;
}

/** Guard against double-import from the generic folder scan. */
export function isSidecarOwned(filePath: string): boolean {
  return existsSync(sidecarPathFor(filePath));
}

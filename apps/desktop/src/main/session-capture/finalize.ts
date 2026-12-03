import { randomUUID } from 'node:crypto';
import { renameSync, existsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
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
 * One part  → that file IS the final recording.
 * Many parts, identical parameters (the usual R1→R2 case on one site):
 *           → lossless concat (`-c copy`) into ONE file — the rung change
 *             lands in the same physical file, with the rung-change marker
 *             in the sidecar.
 * Many parts, differing parameters (preview loop vs room feed):
 *           → part 1 is the primary entry; later parts become linked
 *             "(part N — rung Rx)" entries. Nothing is re-encoded; the
 *             sidecar of every entry carries the full session history.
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

export async function finalizeSession(
  deps: FinalizeDeps,
  sessionDir: string,
  sidecar: CaptureSidecar,
  baseName: string,
): Promise<FinalizeResult> {
  const parts = sidecar.parts.filter((p) => existsSync(p.file));
  if (parts.length === 0) {
    throw new Error('No recoverable part files for this session');
  }

  const finalPath = join(sessionDir, `${baseName}.mp4`);

  let primaryPath: string;
  let merged = false;
  if (parts.length === 1) {
    primaryPath = renamePart(parts[0]!.file, finalPath);
  } else {
    const params = await Promise.all(parts.map((p) => probeParams(deps.ffmpeg, p.file)));
    const first = params[0] ?? null;
    const allMatch = params.slice(1).every((p) => sameParams(first, p ?? null));
    if (allMatch) {
      // Identical parameters (the usual one-site case): the rung change lands
      // in the SAME physical file via lossless concat.
      primaryPath = await concatLossless(deps, parts.map((p) => p.file), finalPath);
      for (const p of parts) {
        if (p.file !== finalPath && existsSync(p.file)) unlinkSync(p.file);
      }
      merged = true;
    } else {
      // Parameter change across the rung switch — keep parts as separate
      // entries; sidecars document the session for all of them.
      primaryPath = renamePart(parts[0]!.file, finalPath);
    }
  }

  // Primary sidecar: full session history at the final file. When the parts
  // were merged (or part 1 renamed into the final), the parts list collapses
  // to the one physical file that exists.
  sidecar.parts = merged || primaryPath === finalPath
    ? [{ file: basename(finalPath), rung: parts[0]!.rung, note: merged ? `${parts.length} parts merged losslessly` : undefined }]
    : parts.map((p) => ({ file: basename(p.file), rung: p.rung }));
  writeSidecar(primaryPath, sidecar);

  const ids = importEntry(deps, primaryPath, sidecar, baseName, null);

  // Linked part entries (parameter change path): parts 2..n keep their own
  // file + a copied sidecar so search/tags/storage apply unchanged.
  if (parts.length > 1 && !merged) {
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i]!;
      if (!existsSync(part.file)) continue;
      const partSidecar: CaptureSidecar = {
        ...sidecar,
        rung: part.rung,
        parts: [{ file: basename(part.file), rung: part.rung }],
        markers: sidecar.markers,
      };
      const extraIds = importEntry(deps, part.file, partSidecar, `${baseName} (part ${i + 1} — rung ${part.rung})`, ids[0] ?? null);
      ids.push(...extraIds);
    }
  }

  deps.logger.info({ recordingIds: ids.length, primaryPath: basename(primaryPath) }, 'session capture finalized');
  return { primaryPath, recordingIds: ids };
}

/** Boot-time orphan recovery: a killed process leaves playable fragmented mp4s. */
export async function recoverOrphanedSessions(
  deps: FinalizeDeps,
  sessionsRoot: string,
): Promise<number> {
  if (!existsSync(sessionsRoot)) return 0;
  const { readdirSync } = await import('node:fs');
  let recovered = 0;
  for (const entry of readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(sessionsRoot, entry.name);
    const partFiles = readdirSync(dir).filter((f) => /^part\d+\.mp4$/i.test(f));
    if (partFiles.length === 0) continue;
    const anySidecar = readdirSync(dir).some((f) => f.endsWith('.rekordly.json'));
    if (anySidecar) continue; // already finalized

    try {
      const sidecar = emptySidecar(entry.name);
      const parts = partFiles
        .sort(naturalPartOrder)
        .map((f) => ({ file: join(dir, f), rung: 'R6' as const }));
      sidecar.parts = parts;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await finalizeSession(deps, dir, sidecar, `recovered_${entry.name}_${stamp}`);
      recovered++;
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
    rung: 'R6',
    manifestHost: null,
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

function renamePart(from: string, to: string): string {
  if (existsSync(to)) unlinkSync(to);
  renameSync(from, to);
  return to;
}

interface ProbeParams {
  video: string | null;
  audio: string | null;
  resolution: string | null;
}

function sameParams(a: ProbeParams | null, b: ProbeParams | null): boolean {
  if (a === null || b === null) return false;
  return a.video === b.video && a.audio === b.audio && a.resolution === b.resolution;
}

async function probeParams(ffmpeg: FfmpegService, file: string): Promise<ProbeParams | null> {
  try {
    const meta = await ffmpeg.getMetadata(file);
    return {
      video: meta.videoCodec ?? null,
      audio: meta.audioCodec ?? null,
      resolution: meta.resolution ?? null,
    };
  } catch {
    return null;
  }
}

async function concatLossless(deps: FinalizeDeps, files: string[], outputPath: string): Promise<string> {
  const listPath = `${outputPath}.concat.txt`;
  writeFileSync(listPath, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
  try {
    await deps.ffmpeg.concat(listPath, outputPath);
    return outputPath;
  } finally {
    try {
      unlinkSync(listPath);
    } catch {
      /* best-effort cleanup */
    }
  }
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
  return `[session-capture] site=${sidecar.site} rung=${rungs} viewer_role=${sidecar.viewerRole} consent=${sidecar.consent.decision}${sidecar.manifestHost !== null ? ` manifest=${sidecar.manifestHost}` : ''}`;
}

/** Guard against double-import from the generic folder scan. */
export function isSidecarOwned(filePath: string): boolean {
  return existsSync(sidecarPathFor(filePath));
}

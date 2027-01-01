import type { Logger } from '@rekordly/shared';
import type { RecordingRecord, RecordingRepo } from '@rekordly/database';

export interface FakeRecordingRepo {
  rows: Map<string, RecordingRecord>;
  removedIds: string[];
  visibleRecordings(): RecordingRecord[];
}

/**
 * In-memory RecordingRepo for main-process tests. Mirrors the repo's visibility
 * rules (hidden when missing_at is set, or a completed row with no file path).
 */
export function createFakeRepo(initial: RecordingRecord[] = []): RecordingRepo & FakeRecordingRepo {
  const rows = new Map<string, RecordingRecord>();
  for (const row of initial) rows.set(row.id, { ...row });
  const removedIds: string[] = [];

  const visible = (): RecordingRecord[] =>
    [...rows.values()].filter(
      (r) =>
        r.missingAt == null &&
        !(r.status === 'completed' && (!r.filePath || r.filePath.length === 0)),
    );

  const repo = {
    rows,
    removedIds,
    visibleRecordings(): RecordingRecord[] {
      return visible();
    },
    createRecording(recording: RecordingRecord): void {
      rows.set(recording.id, { ...recording });
    },
    updateRecording(id: string, patch: Partial<RecordingRecord>): void {
      const existing = rows.get(id);
      if (existing !== undefined) rows.set(id, { ...existing, ...patch });
    },
    removeRecording(id: string): void {
      removedIds.push(id);
      rows.delete(id);
    },
    markRecordingMissing(id: string, missingAt: string): void {
      const existing = rows.get(id);
      if (existing !== undefined) rows.set(id, { ...existing, missingAt });
    },
    clearRecordingMissing(id: string): void {
      const existing = rows.get(id);
      if (existing !== undefined) rows.set(id, { ...existing, missingAt: null });
    },
    listRecordings(limit?: number): RecordingRecord[] {
      const list = visible();
      return limit !== undefined ? list.slice(0, limit) : list;
    },
    listAllRecordings(limit?: number): RecordingRecord[] {
      const all = [...rows.values()];
      return limit !== undefined ? all.slice(0, limit) : all;
    },
    getRecording(id: string): RecordingRecord | undefined {
      return rows.get(id);
    },
  };
  return repo as unknown as RecordingRepo & FakeRecordingRepo;
}

export function makeRecording(
  overrides: Partial<RecordingRecord> & { id: string; filePath: string },
): RecordingRecord {
  const now = new Date().toISOString();
  return {
    title: overrides.id,
    platformId: 'test',
    fileName: overrides.filePath.split(/[\\/]/).pop(),
    status: 'completed',
    isFavorite: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function fakeLogger(): Logger {
  const noop = (): void => undefined;
  return { info: noop, warn: noop, error: noop, debug: noop, trace: noop, fatal: noop } as unknown as Logger;
}

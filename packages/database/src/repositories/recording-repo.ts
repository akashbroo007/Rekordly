import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { and, asc, count, desc, eq, isNotNull, isNull, like, ne, or, sql, inArray, type SQL } from 'drizzle-orm';
import { collectionRecordings, recordingJobs, recordings, recordingTags, tags } from '../schema';

export interface RecordingJobRecord {
  id: string;
  creatorId?: string | null;
  pluginId: string;
  streamUrl: string;
  title: string;
  platformId: string;
  thumbnail?: string | null;
  quality?: string | null;
  /** ponytail: stream variant picked at start ('vr'/'2d') — kept for re-extractions. */
  streamType?: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  bytesDownloaded: number;
  speed: number;
  eta: number;
  percent: number;
  error?: string | null;
  /** ponytail: OS pid of the active downloader child (orphan adoption). */
  pid?: number | null;
  filePath?: string | null;
  thumbnailPath?: string | null;
  verified: boolean;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
}

export interface RecordingRecord {
  id: string;
  creatorId?: string | null;
  jobId?: string | null;
  title: string;
  platformId: string;
  fileName?: string | null;
  filePath?: string | null;
  thumbnailPath?: string | null;
  status: string;
  quality?: string | null;
  resolution?: string | null;
  /** ponytail: stream variant ('vr'/'2d') — drives the player's VR controls. */
  streamType?: string | null;
  sizeBytes?: number | null;
  durationSeconds?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  bitrate?: number | null;
  fps?: number | null;
  notes?: string | null;
  isFavorite: boolean;
  /** ponytail: built-in editor — source recording id for non-destructive edits. */
  sourceRecordingId?: string | null;
  /** ponytail: built-in editor — JSON-encoded edit history. */
  editHistory?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  /** ponytail: set when the file was not found on disk; rows stay in the DB but are hidden from the Library. */
  missingAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LibrarySortField = 'title' | 'createdAt' | 'startedAt' | 'durationSeconds' | 'sizeBytes' | 'platformId' | 'resolution';
export type SortDirection = 'asc' | 'desc';

export interface LibraryFilters {
  search?: string;
  pluginId?: string;
  resolution?: string;
  minDuration?: number;
  maxDuration?: number;
  minSize?: number;
  maxSize?: number;
  status?: string;
  isFavorite?: boolean;
  collectionId?: string;
  tagIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  /** ponytail: Edited tab — true = editor outputs only, false = originals only. */
  isEdited?: boolean;
}

export interface LibrarySort {
  field: LibrarySortField;
  direction: SortDirection;
}

export interface RecordingRepo {
  createJob(job: RecordingJobRecord): void;
  updateJob(id: string, patch: Partial<RecordingJobRecord>): void;
  removeJob(id: string): void;
  listJobs(status?: string): RecordingJobRecord[];
  getJob(id: string): RecordingJobRecord | undefined;
  createRecording(recording: RecordingRecord): void;
  updateRecording(id: string, patch: Partial<RecordingRecord>): void;
  removeRecording(id: string): void;
  /** Mark a row as missing on disk without deleting it (hidden, restorable). */
  markRecordingMissing(id: string, missingAt: string): void;
  /** Clear the missing marker once the file is back on disk. */
  clearRecordingMissing(id: string): void;
  /** Visible recordings only: hides missing rows and completed rows with no file path. */
  listRecordings(limit?: number): RecordingRecord[];
  /** Every row, including hidden/missing ones — for reconcile, scans and resume lookups. */
  listAllRecordings(limit?: number): RecordingRecord[];
  countByStatus(): Record<string, number>;
  recentRecordings(limit: number): RecordingRecord[];
  getRecording(id: string): RecordingRecord | undefined;
  searchLibrary(filters: LibraryFilters, sort: LibrarySort, offset: number, limit: number): RecordingRecord[];
  countLibrary(filters: LibraryFilters): number;
  setFavorite(id: string, favorite: boolean): void;
  setNotes(id: string, notes: string | null): void;
  createTag(name: string, color?: string): void;
  renameTag(id: string, name: string): void;
  removeTag(id: string): void;
  listTags(): typeof tags.$inferSelect[];
  addTagToRecording(recordingId: string, tagId: string): void;
  removeTagFromRecording(recordingId: string, tagId: string): void;
  listRecordingTags(recordingId: string): typeof tags.$inferSelect[];
  bulkSetFavorite(ids: string[], favorite: boolean): void;
  bulkAddTag(ids: string[], tagId: string): void;
  bulkRemoveTag(ids: string[], tagId: string): void;
  bulkDelete(ids: string[]): void;
  bulkMoveToCollection(ids: string[], collectionId: string): void;
  /** ponytail: per-creator library aggregates for the Creators details dialog. */
  statsByCreator(creatorId: string): CreatorRecordingStats;
}

export interface CreatorRecordingStats {
  recordingCount: number;
  totalDurationSeconds: number;
  totalSizeBytes: number;
  lastRecordedAt?: string | null;
}

export function createRecordingRepo(orm: BetterSQLite3Database): RecordingRepo {
  const now = (): string => new Date().toISOString();

  return {
    createJob(job: RecordingJobRecord): void {
      orm.insert(recordingJobs).values(job).run();
    },

    updateJob(id: string, patch: Partial<RecordingJobRecord>): void {
      orm.update(recordingJobs).set(patch).where(eq(recordingJobs.id, id)).run();
    },

    removeJob(id: string): void {
      orm.delete(recordingJobs).where(eq(recordingJobs.id, id)).run();
    },

    listJobs(status?: string): RecordingJobRecord[] {
      const query = orm.select().from(recordingJobs);
      if (status !== undefined) {
        return query.where(eq(recordingJobs.status, status)).all();
      }
      return query.all();
    },

    getJob(id: string): RecordingJobRecord | undefined {
      return orm.select().from(recordingJobs).where(eq(recordingJobs.id, id)).get();
    },

    createRecording(recording: RecordingRecord): void {
      orm.insert(recordings).values(recording).run();
    },

    updateRecording(id: string, patch: Partial<RecordingRecord>): void {
      orm
        .update(recordings)
        .set({ ...patch, updatedAt: now() })
        .where(eq(recordings.id, id))
        .run();
    },

    removeRecording(id: string): void {
      orm.delete(recordings).where(eq(recordings.id, id)).run();
    },

    markRecordingMissing(id: string, missingAt: string): void {
      orm.update(recordings).set({ missingAt }).where(eq(recordings.id, id)).run();
    },

    clearRecordingMissing(id: string): void {
      orm.update(recordings).set({ missingAt: null }).where(eq(recordings.id, id)).run();
    },

    listRecordings(limit?: number): RecordingRecord[] {
      const query = orm
        .select()
        .from(recordings)
        .where(visibleRecordingWhere())
        .orderBy(desc(recordings.startedAt));
      return (limit !== undefined ? query.limit(limit) : query).all();
    },

    listAllRecordings(limit?: number): RecordingRecord[] {
      const query = orm.select().from(recordings).orderBy(desc(recordings.startedAt));
      return (limit !== undefined ? query.limit(limit) : query).all();
    },

    countByStatus(): Record<string, number> {
      const rows = orm
        .select({ status: recordings.status, count: count() })
        .from(recordings)
        .where(visibleRecordingWhere())
        .groupBy(recordings.status)
        .all();
      const result: Record<string, number> = {};
      for (const row of rows) {
        result[row.status] = row.count;
      }
      return result;
    },

    recentRecordings(limit: number): RecordingRecord[] {
      return orm
        .select()
        .from(recordings)
        .where(visibleRecordingWhere())
        .orderBy(desc(recordings.startedAt))
        .limit(limit)
        .all();
    },

    getRecording(id: string): RecordingRecord | undefined {
      return orm.select().from(recordings).where(eq(recordings.id, id)).get();
    },

    searchLibrary(filters: LibraryFilters, sort: LibrarySort, offset: number, limit: number): RecordingRecord[] {
      const where = buildLibraryWhere(filters);
      const orderClause = buildSortClause(sort);
      return orm.select().from(recordings).where(where).orderBy(orderClause).limit(limit).offset(offset).all();
    },

    countLibrary(filters: LibraryFilters): number {
      const where = buildLibraryWhere(filters);
      const result = orm.select({ count: count() }).from(recordings).where(where).get();
      return result?.count ?? 0;
    },

    setFavorite(id: string, favorite: boolean): void {
      orm.update(recordings).set({ isFavorite: favorite, updatedAt: now() }).where(eq(recordings.id, id)).run();
    },

    setNotes(id: string, notes: string | null): void {
      orm.update(recordings).set({ notes, updatedAt: now() }).where(eq(recordings.id, id)).run();
    },

    createTag(name: string, color?: string): void {
      orm.insert(tags).values({ id: crypto.randomUUID(), name, color, createdAt: now() }).onConflictDoNothing().run();
    },

    renameTag(id: string, name: string): void {
      orm.update(tags).set({ name }).where(eq(tags.id, id)).run();
    },

    removeTag(id: string): void {
      orm.delete(tags).where(eq(tags.id, id)).run();
    },

    listTags(): typeof tags.$inferSelect[] {
      return orm.select().from(tags).orderBy(tags.name).all();
    },

    addTagToRecording(recordingId: string, tagId: string): void {
      orm.insert(recordingTags).values({ recordingId, tagId }).onConflictDoNothing().run();
    },

    removeTagFromRecording(recordingId: string, tagId: string): void {
      orm.delete(recordingTags).where(and(eq(recordingTags.recordingId, recordingId), eq(recordingTags.tagId, tagId))).run();
    },

    listRecordingTags(recordingId: string): typeof tags.$inferSelect[] {
      const rows = orm
        .select({ tag: tags })
        .from(recordingTags)
        .innerJoin(tags, eq(recordingTags.tagId, tags.id))
        .where(eq(recordingTags.recordingId, recordingId))
        .all();
      return rows.map((row) => row.tag);
    },

    bulkSetFavorite(ids: string[], favorite: boolean): void {
      if (ids.length === 0) return;
      orm.update(recordings).set({ isFavorite: favorite, updatedAt: now() }).where(inArray(recordings.id, ids)).run();
    },

    bulkAddTag(ids: string[], tagId: string): void {
      if (ids.length === 0) return;
      const values = ids.map((recordingId) => ({ recordingId, tagId }));
      orm.insert(recordingTags).values(values).onConflictDoNothing().run();
    },

    bulkRemoveTag(ids: string[], tagId: string): void {
      if (ids.length === 0) return;
      orm.delete(recordingTags).where(and(inArray(recordingTags.recordingId, ids), eq(recordingTags.tagId, tagId))).run();
    },

    bulkDelete(ids: string[]): void {
      if (ids.length === 0) return;
      orm.delete(recordings).where(inArray(recordings.id, ids)).run();
    },

    bulkMoveToCollection(ids: string[], collectionId: string): void {
      if (ids.length === 0) return;
      const values = ids.map((recordingId) => ({ collectionId, recordingId }));
      orm.insert(collectionRecordings).values(values).onConflictDoNothing().run();
    },

    statsByCreator(creatorId: string): CreatorRecordingStats {
      const row = orm
        .select({
          recordingCount: count(),
          totalDurationSeconds: sql<number>`coalesce(sum(${recordings.durationSeconds}), 0)`,
          totalSizeBytes: sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)`,
          lastRecordedAt: sql<string | null>`max(${recordings.createdAt})`,
        })
        .from(recordings)
        .where(and(eq(recordings.creatorId, creatorId), visibleRecordingWhere()))
        .get();
      return {
        recordingCount: row?.recordingCount ?? 0,
        totalDurationSeconds: Number(row?.totalDurationSeconds ?? 0),
        totalSizeBytes: Number(row?.totalSizeBytes ?? 0),
        lastRecordedAt: row?.lastRecordedAt ?? null,
      };
    },
  };
}

/**
 * Rows the Library/UI may show: not marked missing on disk, and not a
 * completed row whose file path is empty (a dead card that can never play).
 */
function visibleRecordingWhere(): SQL<unknown> {
  return and(
    isNull(recordings.missingAt),
    or(
      ne(recordings.status, 'completed'),
      and(isNotNull(recordings.filePath), ne(recordings.filePath, '')),
    ),
  )!;
}

function buildLibraryWhere(filters: LibraryFilters): SQL<unknown> {
  const conditions: SQL<unknown>[] = [visibleRecordingWhere()];

  if (filters.search) {
    const pattern = `%${filters.search}%`;
    conditions.push(
      or(
        like(recordings.title, pattern),
        like(recordings.fileName, pattern),
        like(recordings.notes, pattern),
        like(recordings.platformId, pattern),
      )!,
    );
  }
  if (filters.pluginId) {
    conditions.push(eq(recordings.platformId, filters.pluginId));
  }
  if (filters.resolution) {
    conditions.push(eq(recordings.resolution, filters.resolution));
  }
  if (filters.status) {
    conditions.push(eq(recordings.status, filters.status));
  }
  if (filters.isFavorite !== undefined) {
    conditions.push(eq(recordings.isFavorite, filters.isFavorite));
  }
  // ponytail: "edited" = produced by the built-in editor, i.e. linked to a
  // source recording. Concat outputs count too (they set sourceRecordingId).
  if (filters.isEdited === true) {
    conditions.push(isNotNull(recordings.sourceRecordingId));
  } else if (filters.isEdited === false) {
    conditions.push(isNull(recordings.sourceRecordingId));
  }
  if (filters.minDuration !== undefined) {
    conditions.push(sql`${recordings.durationSeconds} >= ${filters.minDuration}`);
  }
  if (filters.maxDuration !== undefined) {
    conditions.push(sql`${recordings.durationSeconds} <= ${filters.maxDuration}`);
  }
  if (filters.minSize !== undefined) {
    conditions.push(sql`${recordings.sizeBytes} >= ${filters.minSize}`);
  }
  if (filters.maxSize !== undefined) {
    conditions.push(sql`${recordings.sizeBytes} <= ${filters.maxSize}`);
  }
  if (filters.dateFrom) {
    conditions.push(sql`${recordings.createdAt} >= ${filters.dateFrom}`);
  }
  if (filters.dateTo) {
    conditions.push(sql`${recordings.createdAt} <= ${filters.dateTo}`);
  }

  if (conditions.length === 1) return conditions[0]!;
  return and(...conditions)!;
}

/** ponytail: explicit allowlist — dynamic table indexing + raw sql templates
 *  silently degraded to the default order before; this guarantees every
 *  library sort field maps to a real column with a real direction. */
const LIBRARY_SORT_COLUMNS = {
  title: recordings.title,
  createdAt: recordings.createdAt,
  startedAt: recordings.startedAt,
  durationSeconds: recordings.durationSeconds,
  sizeBytes: recordings.sizeBytes,
  platformId: recordings.platformId,
  resolution: recordings.resolution,
} as const;

function buildSortClause(sort: LibrarySort): ReturnType<typeof desc> {
  const column = LIBRARY_SORT_COLUMNS[sort.field];
  if (column === undefined) {
    return desc(recordings.createdAt);
  }
  return sort.direction === 'asc' ? asc(column) : desc(column);
}

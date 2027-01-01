import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reconcileRecordingFiles } from './media-sync';
import { createFakeRepo, fakeLogger, makeRecording } from './fake-recording-repo';

const tempDirs: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('reconcileRecordingFiles', () => {
  it('soft-hides a recording with a missing file without deleting the row', async () => {
    const dir = await tempDir('rekordly-reconcile-');
    const row = makeRecording({ id: 'rec-1', filePath: join(dir, 'gone.mp4'), title: 'Keep me' });
    const repo = createFakeRepo([row]);
    const logger = fakeLogger();

    await reconcileRecordingFiles(repo, logger);

    expect(repo.removedIds).toEqual([]);
    expect(repo.rows.get('rec-1')?.title).toBe('Keep me');
    expect(repo.rows.get('rec-1')?.missingAt).toEqual(expect.any(String));
    expect(repo.visibleRecordings()).toEqual([]);
  });

  it('restores a hidden recording when its file is back', async () => {
    const dir = await tempDir('rekordly-reconcile-');
    const filePath = join(dir, 'back.mp4');
    await writeFile(filePath, 'video');
    const row = makeRecording({ id: 'rec-2', filePath, missingAt: '2026-01-01T00:00:00.000Z' });
    const repo = createFakeRepo([row]);

    await reconcileRecordingFiles(repo, fakeLogger());

    expect(repo.removedIds).toEqual([]);
    expect(repo.rows.get('rec-2')?.missingAt).toBeNull();
    expect(repo.visibleRecordings().map((r) => r.id)).toEqual(['rec-2']);
  });

  it('moves files out to a backup dir and back (integration with real temp dirs)', async () => {
    const recordingsDir = await tempDir('rekordly-recordings-');
    const backupDir = await tempDir('rekordly-backup-');
    const filePath = join(recordingsDir, 'clip.mp4');
    const backupPath = join(backupDir, 'clip.mp4');
    await writeFile(filePath, 'video-bytes');
    const row = makeRecording({ id: 'rec-3', filePath, title: 'Clip title' });
    const repo = createFakeRepo([row]);
    const logger = fakeLogger();

    // File present → stays visible.
    await reconcileRecordingFiles(repo, logger);
    expect(repo.visibleRecordings().map((r) => r.id)).toEqual(['rec-3']);

    // Move out → hidden, row and metadata kept.
    await rename(filePath, backupPath);
    await reconcileRecordingFiles(repo, logger);
    expect(repo.removedIds).toEqual([]);
    expect(repo.visibleRecordings()).toEqual([]);
    expect(repo.rows.get('rec-3')?.title).toBe('Clip title');

    // Move back → visible again.
    await rename(backupPath, filePath);
    await reconcileRecordingFiles(repo, logger);
    expect(repo.rows.get('rec-3')?.missingAt).toBeNull();
    expect(repo.visibleRecordings().map((r) => r.id)).toEqual(['rec-3']);
  });

  it('does not hide a row whose job is still active', async () => {
    const dir = await tempDir('rekordly-reconcile-');
    const row = makeRecording({
      id: 'rec-active',
      filePath: join(dir, 'writing.mp4'),
      status: 'recording',
    });
    const repo = createFakeRepo([row]);

    await reconcileRecordingFiles(repo, fakeLogger());

    expect(repo.rows.get('rec-active')?.missingAt).toBeUndefined();
  });
});

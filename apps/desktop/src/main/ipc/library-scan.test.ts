import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanRecordingsFolder } from './library-scan';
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

describe('scanRecordingsFolder', () => {
  it('relinks a hidden row by filename instead of importing a duplicate', async () => {
    const recordingsDir = await tempDir('rekordly-scan-dir-');
    const backupDir = await tempDir('rekordly-scan-backup-');
    const newPath = join(recordingsDir, 'clip.mp4');
    await writeFile(newPath, 'video-bytes');
    const oldRow = makeRecording({
      id: 'rec-1',
      title: 'My Clip',
      fileName: 'clip.mp4',
      filePath: join(backupDir, 'clip.mp4'),
      missingAt: '2026-01-02T00:00:00.000Z',
    });
    const repo = createFakeRepo([oldRow]);

    const result = await scanRecordingsFolder(repo, fakeLogger(), recordingsDir);

    expect(result.relinked).toBe(1);
    expect(result.imported).toBe(0);
    expect(repo.rows.size).toBe(1);
    const row = repo.rows.get('rec-1');
    expect(row?.title).toBe('My Clip');
    expect(row?.filePath).toBe(newPath);
    expect(row?.missingAt).toBeNull();
    expect(repo.visibleRecordings().map((r) => r.id)).toEqual(['rec-1']);
  });

  it('restores a hidden row whose file returned to its original path', async () => {
    const recordingsDir = await tempDir('rekordly-scan-dir-');
    const filePath = join(recordingsDir, 'returned.mp4');
    await writeFile(filePath, 'video-bytes');
    const row = makeRecording({
      id: 'rec-2',
      filePath,
      missingAt: '2026-01-02T00:00:00.000Z',
    });
    const repo = createFakeRepo([row]);

    const result = await scanRecordingsFolder(repo, fakeLogger(), recordingsDir);

    expect(result.relinked).toBe(0);
    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(1);
    expect(repo.rows.get('rec-2')?.missingAt).toBeNull();
    expect(repo.visibleRecordings().map((r) => r.id)).toEqual(['rec-2']);
  });

  it('imports an orphan media file that matches no row', async () => {
    const recordingsDir = await tempDir('rekordly-scan-dir-');
    const platformDir = join(recordingsDir, 'twitch');
    await mkdir(platformDir, { recursive: true });
    await writeFile(join(platformDir, 'new.mp4'), 'video-bytes');
    const repo = createFakeRepo();

    const result = await scanRecordingsFolder(repo, fakeLogger(), recordingsDir);

    expect(result.imported).toBe(1);
    expect(result.relinked).toBe(0);
    expect(repo.rows.size).toBe(1);
    const created = [...repo.rows.values()][0];
    expect(created?.title).toBe('new');
    expect(created?.platformId).toBe('twitch');
  });
});

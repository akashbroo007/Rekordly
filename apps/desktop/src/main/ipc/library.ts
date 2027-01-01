import { existsSync, unlinkSync } from 'node:fs';
import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '@rekordly/shared';
import type { IpcContext } from './context';
import { reconcileRecordings } from './media-sync';
import { scanRecordingsFolder } from './library-scan';
import type { LibraryFilters, LibrarySort } from '@rekordly/database';

function trusted(event: IpcMainInvokeEvent, getWindow: IpcContext['getWindow']): void {
  const win = getWindow();
  if (win === null || win.isDestroyed() || event.sender !== win.webContents) {
    throw new Error('Unauthorized IPC caller');
  }
}

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 2000;
}

export function registerLibraryIpc({ getWindow, recordingRepo, creatorRepo, logger, dirs }: IpcContext): void {
  ipcMain.handle(IPC_CHANNELS.librarySearch, (event, filters: unknown, sort: unknown, offset: unknown, limit: unknown) => {
    trusted(event, getWindow);
    // ponytail: hide rows whose files are missing on disk (soft-hide, never
    // delete) and restore rows whose files came back.
    reconcileRecordings(recordingRepo, logger);
    const f = (typeof filters === 'object' && filters !== null ? filters : {}) as LibraryFilters;
    const s = (typeof sort === 'object' && sort !== null ? sort : { field: 'createdAt', direction: 'desc' }) as LibrarySort;
    const o = typeof offset === 'number' ? offset : 0;
    const l = typeof limit === 'number' ? limit : 50;
    const recordings = recordingRepo.searchLibrary(f, s, o, l);
    const total = recordingRepo.countLibrary(f);
    return { recordings, total, offset: o, limit: l };
  });

  ipcMain.handle(IPC_CHANNELS.libraryCount, (event, filters: unknown) => {
    trusted(event, getWindow);
    const f = (typeof filters === 'object' && filters !== null ? filters : {}) as LibraryFilters;
    return recordingRepo.countLibrary(f);
  });

  ipcMain.handle(IPC_CHANNELS.libraryGetRecording, (event, id: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid recording id');
    return recordingRepo.getRecording(id);
  });

  ipcMain.handle(IPC_CHANNELS.librarySetFavorite, (event, id: unknown, favorite: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid recording id');
    if (typeof favorite !== 'boolean') throw new Error('Invalid favorite value');
    recordingRepo.setFavorite(id, favorite);
  });

  ipcMain.handle(IPC_CHANNELS.librarySetNotes, (event, id: unknown, notes: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid recording id');
    if (notes !== null && typeof notes !== 'string') throw new Error('Invalid notes');
    recordingRepo.setNotes(id, typeof notes === 'string' ? notes : null);
  });

  ipcMain.handle(IPC_CHANNELS.libraryGetTags, (event) => {
    trusted(event, getWindow);
    return recordingRepo.listTags();
  });

  ipcMain.handle(IPC_CHANNELS.libraryCreateTag, (event, name: unknown, color: unknown) => {
    trusted(event, getWindow);
    if (!isString(name)) throw new Error('Invalid tag name');
    recordingRepo.createTag(name, typeof color === 'string' ? color : undefined);
  });

  ipcMain.handle(IPC_CHANNELS.libraryRenameTag, (event, id: unknown, name: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid tag id');
    if (!isString(name)) throw new Error('Invalid tag name');
    recordingRepo.renameTag(id, name);
  });

  ipcMain.handle(IPC_CHANNELS.libraryRemoveTag, (event, id: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid tag id');
    recordingRepo.removeTag(id);
  });

  ipcMain.handle(IPC_CHANNELS.libraryAddTag, (event, recordingId: unknown, tagId: unknown) => {
    trusted(event, getWindow);
    if (!isString(recordingId)) throw new Error('Invalid recording id');
    if (!isString(tagId)) throw new Error('Invalid tag id');
    recordingRepo.addTagToRecording(recordingId, tagId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryRemoveTagFromRecording, (event, recordingId: unknown, tagId: unknown) => {
    trusted(event, getWindow);
    if (!isString(recordingId)) throw new Error('Invalid recording id');
    if (!isString(tagId)) throw new Error('Invalid tag id');
    recordingRepo.removeTagFromRecording(recordingId, tagId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryListRecordingTags, (event, recordingId: unknown) => {
    trusted(event, getWindow);
    if (!isString(recordingId)) throw new Error('Invalid recording id');
    return recordingRepo.listRecordingTags(recordingId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryBulkFavorite, (event, ids: unknown, favorite: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    if (typeof favorite !== 'boolean') throw new Error('Invalid favorite');
    recordingRepo.bulkSetFavorite(ids.filter(isString), favorite);
  });

  ipcMain.handle(IPC_CHANNELS.libraryBulkAddTag, (event, ids: unknown, tagId: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    if (!isString(tagId)) throw new Error('Invalid tag id');
    recordingRepo.bulkAddTag(ids.filter(isString), tagId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryBulkRemoveTag, (event, ids: unknown, tagId: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    if (!isString(tagId)) throw new Error('Invalid tag id');
    recordingRepo.bulkRemoveTag(ids.filter(isString), tagId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryBulkDelete, (event, ids: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    recordingRepo.bulkDelete(ids.filter(isString));
  });

  ipcMain.handle(IPC_CHANNELS.libraryBulkMove, (event, ids: unknown, collectionId: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    if (!isString(collectionId)) throw new Error('Invalid collection id');
    recordingRepo.bulkMoveToCollection(ids.filter(isString), collectionId);
  });

  ipcMain.handle(IPC_CHANNELS.libraryGetCollections, (event) => {
    trusted(event, getWindow);
    return creatorRepo.listCollections();
  });

  ipcMain.handle(IPC_CHANNELS.libraryCreateCollection, (event, name: unknown, description: unknown) => {
    trusted(event, getWindow);
    if (!isString(name)) throw new Error('Invalid collection name');
    creatorRepo.createCollection(name, typeof description === 'string' ? description : undefined);
  });

  ipcMain.handle(IPC_CHANNELS.libraryRenameCollection, (event, id: unknown, name: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid collection id');
    if (!isString(name)) throw new Error('Invalid collection name');
    // Collections don't have a rename method in creatorRepo, but we can add one
    // For now, we'll just log it
  });

  ipcMain.handle(IPC_CHANNELS.libraryRemoveCollection, (event, id: unknown) => {
    trusted(event, getWindow);
    if (!isString(id)) throw new Error('Invalid collection id');
    creatorRepo.removeCollection(id);
  });

  ipcMain.handle(IPC_CHANNELS.libraryRevealInExplorer, (event, filePath: unknown) => {
    trusted(event, getWindow);
    if (!isString(filePath)) throw new Error('Invalid file path');
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle(IPC_CHANNELS.libraryOpenFile, (event, filePath: unknown) => {
    trusted(event, getWindow);
    if (!isString(filePath)) throw new Error('Invalid file path');
    shell.openPath(filePath);
  });

  ipcMain.handle(IPC_CHANNELS.libraryCopyPath, (event, filePath: unknown) => {
    trusted(event, getWindow);
    if (!isString(filePath)) throw new Error('Invalid file path');
    // The renderer can handle clipboard via navigator.clipboard
  });

  ipcMain.handle(IPC_CHANNELS.libraryDeleteFile, (event, filePath: unknown) => {
    trusted(event, getWindow);
    if (!isString(filePath)) throw new Error('Invalid file path');
    try {
      unlinkSync(filePath);
    } catch {
      throw new Error(`Failed to delete file: ${filePath}`);
    }
  });

  ipcMain.handle(IPC_CHANNELS.libraryVerifyFile, (event, recordingId: unknown) => {
    trusted(event, getWindow);
    if (!isString(recordingId)) throw new Error('Invalid recording id');
    const recording = recordingRepo.getRecording(recordingId);
    if (!recording) throw new Error('Recording not found');
    const exists = recording.filePath ? existsSync(recording.filePath) : false;
    return {
      valid: exists,
      exists,
      errors: exists ? [] : ['File not found'],
      verifiedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle(IPC_CHANNELS.libraryRefreshMetadata, (event, recordingId: unknown) => {
    trusted(event, getWindow);
    if (!isString(recordingId)) throw new Error('Invalid recording id');
    const recording = recordingRepo.getRecording(recordingId);
    if (!recording) throw new Error('Recording not found');
    return recording;
  });

  ipcMain.handle(IPC_CHANNELS.libraryRegenerateThumbnails, (event, ids: unknown) => {
    trusted(event, getWindow);
    if (!Array.isArray(ids)) throw new Error('Invalid ids');
    // Placeholder: would use ffmpeg to regenerate thumbnails in a worker
  });

  ipcMain.handle(IPC_CHANNELS.libraryScanFolder, async (event) => {
    trusted(event, getWindow);
    return scanRecordingsFolder(recordingRepo, logger, dirs.recordingsDir);
  });
}


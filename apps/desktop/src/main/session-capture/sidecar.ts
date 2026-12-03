import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptureMarker, CaptureSidecar } from './types';

/**
 * Sidecar JSON per recording: `<file>.rekordly.json`. Carries everything the
 * library row cannot hold — rung history, manifest host, segment list, gap
 * and loop markers, consent state. Tokens never appear here (manifest URLs
 * are stored host-only).
 */

const SIDECAR_SUFFIX = '.rekordly.json';

export function sidecarPathFor(filePath: string): string {
  return `${filePath}${SIDECAR_SUFFIX}`;
}

export function writeSidecar(filePath: string, sidecar: CaptureSidecar): void {
  writeFileSync(sidecarPathFor(filePath), JSON.stringify(sidecar, null, 2), 'utf8');
}

export function readSidecar(filePath: string): CaptureSidecar | null {
  const path = sidecarPathFor(filePath);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as CaptureSidecar;
    return parsed.version === 1 && parsed.feature === 'session-capture' ? parsed : null;
  } catch {
    return null;
  }
}

export function appendMarker(sidecar: CaptureSidecar, marker: CaptureMarker): void {
  sidecar.markers.push(marker);
}

/** Filesystem-safe creator/site naming — no tokens, no query junk. */
export function sanitizeName(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'unknown'
  );
}

export function sidecarDir(userDataDir: string): string {
  return join(userDataDir, 'session-capture');
}

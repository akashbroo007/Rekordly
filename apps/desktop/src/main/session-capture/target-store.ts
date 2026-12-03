import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '@rekordly/shared';
import type { CaptureTarget, TargetRuntime } from './types';
import { sanitizeName } from './sidecar';

/**
 * Target list — the user adds a performer (URL or handle) and the app holds
 * them. Persisted as JSON under userData (no schema migration for v1;
 * TODO(decision): promote to a DB table when targets gain per-target settings).
 */

interface TargetFile {
  version: 1;
  targets: CaptureTarget[];
}

export class TargetStore {
  private targets: CaptureTarget[] = [];
  private readonly runtime = new Map<string, TargetRuntime>();
  private readonly path: string;

  constructor(
    userDataDir: string,
    private readonly logger: Logger,
  ) {
    const dir = join(userDataDir, 'session-capture');
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, 'targets.json');
    this.load();
  }

  private load(): void {
    try {
      const raw = readFileSync(this.path, 'utf8');
      const parsed = JSON.parse(raw) as TargetFile;
      if (parsed.version === 1 && Array.isArray(parsed.targets)) {
        this.targets = parsed.targets.filter((t) => typeof t?.id === 'string' && typeof t?.roomUrl === 'string');
      }
    } catch {
      /* missing/corrupt store = empty target list */
    }
  }

  private save(): void {
    try {
      writeFileSync(this.path, JSON.stringify({ version: 1, targets: this.targets } satisfies TargetFile, null, 2), 'utf8');
    } catch (err) {
      this.logger.warn({ err }, 'target store save failed');
    }
  }

  /**
   * Adds a performer from a URL or bare handle. URLs give site+room; a bare
   * handle cannot name a site, so it is rejected with a clear error —
   * TODO(decision): a handle-only add needs a default-site setting; v1 asks
   * for the room URL the user already has open.
   */
  add(input: { url: string; displayName?: string }): CaptureTarget {
    const raw = input.url.trim();
    let parsed: URL;
    try {
      parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    } catch {
      throw new Error('Enter a room URL (e.g. https://site.com/performer) or pick "add from open view".');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only http(s) room URLs are supported.');
    }
    const siteHost = parsed.host;
    const handle = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    if (handle === '') {
      throw new Error('The URL must point at a performer room (a path segment is required).');
    }
    const displayName = sanitizeName(input.displayName?.trim() || handle);
    const existing = this.targets.find((t) => t.siteHost === siteHost && t.roomUrl === parsed.toString());
    if (existing !== undefined) return existing;
    const target: CaptureTarget = {
      id: randomUUID(),
      siteHost,
      roomUrl: parsed.toString(),
      displayName,
      enabled: true,
      addedAt: new Date().toISOString(),
    };
    this.targets.push(target);
    this.save();
    return target;
  }

  list(): CaptureTarget[] {
    return [...this.targets];
  }

  get(id: string): CaptureTarget | undefined {
    return this.targets.find((t) => t.id === id);
  }

  remove(id: string): void {
    this.targets = this.targets.filter((t) => t.id !== id);
    this.runtime.delete(id);
    this.save();
  }

  setEnabled(id: string, enabled: boolean): void {
    const target = this.get(id);
    if (target !== undefined) {
      target.enabled = enabled;
      this.save();
    }
  }

  getRuntime(id: string): TargetRuntime {
    return (
      this.runtime.get(id) ?? { state: 'unknown', checkedAt: 0, offlineSince: null }
    );
  }

  setRuntime(id: string, runtime: TargetRuntime): void {
    this.runtime.set(id, runtime);
  }
}

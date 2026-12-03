import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '@rekordly/shared';
import type { ConsentDecision, Rung } from './types';
import { sanitizeName } from './sidecar';

/**
 * Consent — a shipped feature, not a checkbox.
 *
 * Before the FIRST record of a creator the app asks with a verbatim script
 * that discloses the user's non-payer status (and, for R5, the screen share).
 * The answer is persisted per creator: Yes / No / Ask-later. "Declined"
 * creators are skipped in one tap — the watcher never arms them again.
 * Consent state, rung and viewer_role are stamped into the file metadata and
 * the sidecar.
 */

export const SCRIPT_VERSION = 1;

/** Verbatim pre-record disclosure (R1–R4). `{creator}` is replaced. */
export const CONSENT_SCRIPT = [
  'I am not a paying member of this site — I watch from the outside, as a spectator.',
  'With your permission, I would like to record what the site sends to my own screen: the public room feed while it is open, or the free preview feed after it goes private.',
  'The recording stays on my computer as a personal archive. It will not be published, shared, or sold.',
  'You can say no — "no" is saved and I will never record this room again.',
].join(' ');

/** Verbatim disclosure for R5 (external share). `{creator}` is replaced. */
export const CONSENT_SCRIPT_SHARE = [
  'A friend of yours is sharing their screen or tab with me directly, outside the site.',
  'With your permission I would record exactly what they send — one exact copy, kept on my computer as a personal archive. It will not be published, shared, or sold.',
  'You can say no — "no" is saved and I will never record this again.',
].join(' ');

export interface ConsentStoreEntry {
  decision: ConsentDecision;
  askedAt: string;
  scriptVersion: number;
}

interface ConsentFile {
  version: 1;
  /** Key: `<siteHost>|<sanitized creator>`. */
  entries: Record<string, ConsentStoreEntry>;
}

export class ConsentStore {
  private file: ConsentFile = { version: 1, entries: {} };
  private readonly path: string;

  constructor(
    userDataDir: string,
    private readonly logger: Logger,
  ) {
    const dir = join(userDataDir, 'session-capture');
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, 'consent.json');
    this.load();
  }

  private load(): void {
    try {
      const raw = readFileSync(this.path, 'utf8');
      const parsed = JSON.parse(raw) as ConsentFile;
      if (parsed.version === 1 && typeof parsed.entries === 'object' && parsed.entries !== null) {
        this.file = parsed;
      }
    } catch {
      /* missing/corrupt store = no consents yet */
    }
  }

  private save(): void {
    try {
      writeFileSync(this.path, JSON.stringify(this.file, null, 2), 'utf8');
    } catch (err) {
      this.logger.warn({ err }, 'consent store save failed');
    }
  }

  static key(siteHost: string, creator: string): string {
    return `${siteHost}|${sanitizeName(creator.toLowerCase())}`;
  }

  get(siteHost: string, creator: string): ConsentStoreEntry | null {
    return this.file.entries[ConsentStore.key(siteHost, creator)] ?? null;
  }

  set(siteHost: string, creator: string, decision: ConsentDecision): void {
    this.file.entries[ConsentStore.key(siteHost, creator)] = {
      decision,
      askedAt: new Date().toISOString(),
      scriptVersion: SCRIPT_VERSION,
    };
    this.save();
    this.logger.info({ siteHost, creator: sanitizeName(creator), decision }, 'consent recorded');
  }

  /** A creator with a standing "no" is never armed again — one-tap skip. */
  isDeclined(siteHost: string, creator: string): boolean {
    return this.get(siteHost, creator)?.decision === 'no';
  }
}

/** Which disclosure a given rung needs. */
export function consentScriptFor(rung: Rung, creator: string): { script: string; share: boolean } {
  const share = rung === 'R5';
  return {
    script: (share ? CONSENT_SCRIPT_SHARE : CONSENT_SCRIPT).replaceAll('{creator}', creator),
    share,
  };
}

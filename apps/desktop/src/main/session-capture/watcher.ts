import type { Logger } from '@rekordly/shared';
import type { CaptureTarget, RoomState } from './types';
import { POLL_INTERVAL_MS, OFFLINE_STOP_MINUTES } from './types';
import { classifyRoomState } from './ladder';

/**
 * The Watcher — what makes this not just OBS.
 *
 * Polls each enabled target's room through the shared embedded view:
 * loads the page, reads the generic state markers, and emits transitions
 * (public → private is the moment R1 dies and R2 becomes the play).
 * A target that stays offline for M minutes with a live capture is stopped;
 * transitions are surfaced as notifications so the user isn't staring at it.
 *
 * One shared view polls round-robin; the target currently being captured is
 * skipped — its rung health is the capture child's health, not page text.
 */

export interface WatcherDeps {
  logger: Logger;
  listTargets: () => CaptureTarget[];
  /** Loads the room page into the embedded view (detached is fine). */
  loadRoom: (target: CaptureTarget) => Promise<void>;
  /** Reads page text from the embedded view (null = view/load failed). */
  readPageText: () => Promise<string | null>;
  getRuntime: (id: string) => { state: RoomState; offlineSince: number | null };
  setRuntime: (id: string, runtime: { state: RoomState; offlineSince: number | null }) => void;
  isRecording: (id: string) => boolean;
  /** Fired on any public/private/group transition. */
  onTransition: (target: CaptureTarget, from: RoomState, to: RoomState) => void;
  /** Fired when a captured target has been offline long enough to stop. */
  onOfflineExpired: (target: CaptureTarget) => void;
}

export class Watcher {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** Round-robin cursor so one shared view can poll many targets. */
  private cursor = 0;

  constructor(private readonly deps: WatcherDeps) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      void this.pollOnce().catch((err) => {
        this.deps.logger.warn({ err }, 'watcher poll crashed — continuing');
      });
    }, POLL_INTERVAL_MS);
    this.deps.logger.info({ intervalMs: POLL_INTERVAL_MS }, 'watcher started');
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
  }

  get isRunning(): boolean {
    return this.running;
  }

  private async pollOnce(): Promise<void> {
    const targets = this.deps.listTargets().filter((t) => t.enabled);
    if (targets.length === 0) return;
    const target = targets[this.cursor % targets.length]!;
    this.cursor = (this.cursor + 1) % Math.max(1, targets.length);
    if (this.deps.isRecording(target.id)) return;

    await this.deps.loadRoom(target);
    const text = await this.deps.readPageText();
    const newState: RoomState = text !== null ? classifyRoomState(text) : 'unknown';
    const prev = this.deps.getRuntime(target.id);

    // Offline bookkeeping: only a DEFINITIVE offline reading starts the clock.
    let offlineSince = prev.offlineSince;
    if (newState === 'offline') {
      if (offlineSince === null) offlineSince = Date.now();
    } else if (newState !== 'unknown') {
      offlineSince = null;
    }
    this.deps.setRuntime(target.id, { state: newState, offlineSince });

    if (
      (prev.state !== newState && newState !== 'unknown' && prev.state !== 'unknown') ||
      // A target added while a private/group show is ALREADY running has no
      // transition — the first definitive reading IS the arm trigger.
      ((newState === 'private' || newState === 'group') && prev.state === 'unknown')
    ) {
      this.deps.onTransition(target, prev.state, newState);
    }

    if (
      offlineSince !== null &&
      Date.now() - offlineSince > OFFLINE_STOP_MINUTES * 60_000
    ) {
      this.deps.onOfflineExpired(target);
    }
  }
}

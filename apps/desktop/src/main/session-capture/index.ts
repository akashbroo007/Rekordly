import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { desktopCapturer, globalShortcut, ipcMain, type BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@rekordly/shared';
import type { Logger } from '@rekordly/shared';
import type {
  CaptureStatusDto,
  CaptureTargetDto,
  ConsentDecisionDto,
  ScreenSourceDto,
  SessionCaptureEventDto,
} from '@rekordly/shared/contracts';
import type { RecordingRepo } from '@rekordly/database';
import type { FfmpegService, NotificationService } from '@rekordly/core';
import { EmbeddedViewManager } from './embedded-view';
import { ManifestInterceptor } from './manifest-interceptor';
import { classifyRoomState, rungForState, rungLabel } from './ladder';
import { CaptureSession, freeDiskBytes } from './recorder';
import { TargetStore } from './target-store';
import { ConsentStore, consentScriptFor } from './consent';
import { Watcher } from './watcher';
import { finalizeSession, recoverOrphanedSessions } from './finalize';
import { sanitizeName } from './sidecar';
import type {
  CaptureSidecar,
  CaptureTarget,
  PartStartOptions,
  RoomState,
  Rung,
  ViewerRole,
} from './types';
import { ARM_PROBE_MS } from './types';

/**
 * SessionCaptureService — the DVR with a viewfinder.
 *
 * For any target performer the app attempts surfaces in ladder order and
 * records the first that yields live video: R1 public room feed, R2 free
 * private preview, R3 group show, R4 guest access, R5 external share,
 * R6 embedded-view capture. Detection is automatic; the active rung shows
 * in the tray; manual override is always available; the app never stops to
 * ask which rung to use.
 */

export interface SessionCaptureDeps {
  logger: Logger;
  getWindow: () => BrowserWindow | null;
  userDataDir: string;
  recordingsDir: string;
  recordingRepo: RecordingRepo;
  ffmpeg: FfmpegService;
  notifications: NotificationService;
  /** Tray integration: reflects the active rung. */
  onRungChanged: (rung: Rung | null, recording: boolean, label: string) => void;
}

interface PendingConsent {
  requestId: string;
  targetId: string;
  displayName: string;
  script: string;
  share: boolean;
  resolve: (decision: ConsentDecisionDto) => void;
}

export class SessionCaptureService extends EventEmitter<{ event: [SessionCaptureEventDto] }> {
  private readonly view: EmbeddedViewManager;
  private readonly interceptor: ManifestInterceptor;
  private readonly targets: TargetStore;
  private readonly consent: ConsentStore;
  private watcher: Watcher | null = null;
  private session: CaptureSession | null = null;
  private activeTargetId: string | null = null;
  private activeSidecar: CaptureSidecar | null = null;
  private activePartsDir: string | null = null;
  private activeStartedAt: number | null = null;
  private activeBaseName: string | null = null;
  private readonly pendingConsents = new Map<string, PendingConsent>();
  private consentWaiters = new Map<string, Promise<ConsentDecisionDto>>();
  /** Remembered desktopCapturer source for R5 ("remembered source"). */
  private rememberedSource: { id: string; kind: 'screen' | 'window'; name: string } | null = null;
  private ipcAttached = false;
  private hotkeyAttached = false;

  constructor(private readonly deps: SessionCaptureDeps) {
    super();
    this.view = new EmbeddedViewManager({ logger: deps.logger, getWindow: deps.getWindow });
    this.interceptor = new ManifestInterceptor(this.view.getSession(), deps.logger);
    this.interceptor.attach();
    this.targets = new TargetStore(deps.userDataDir, deps.logger);
    this.consent = new ConsentStore(deps.userDataDir, deps.logger);
  }

  /** Called once the app is ready (window exists) — wires IPC, watcher, hotkey. */
  start(): void {
    this.attachIpc();
    this.watcher = new Watcher({
      logger: this.deps.logger,
      listTargets: () => this.targets.list(),
      loadRoom: async (target) => {
        if (this.view.currentRoomUrl !== target.roomUrl) {
          await this.view.loadRoom(target.roomUrl, false);
        }
      },
      readPageText: async () => {
        const wc = this.view.getWebContents();
        if (wc === null) return null;
        try {
          return await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 20000) : ""', true);
        } catch {
          return null;
        }
      },
      getRuntime: (id) => {
        const rt = this.runtimeState.get(id);
        return { state: rt?.state ?? 'unknown', offlineSince: rt?.offlineSince ?? null };
      },
      setRuntime: (id, rt) => {
        this.runtimeState.set(id, { ...rt, checkedAt: Date.now() });
      },
      isRecording: (id) => this.activeTargetId === id && this.session !== null,
      onTransition: (target, from, to) => this.onRoomTransition(target, from, to),
      onOfflineExpired: (target) => {
        if (this.isTargetRecording(target.id)) {
          void this.stopCapture('stream-ended');
          this.deps.notifications.send({
            level: 'info',
            title: 'Session capture stopped',
            message: `${target.displayName} has been offline for a while — the capture was stopped and saved to the Library.`,
          });
        }
      },
    });
    this.watcher.start();

    if (!this.hotkeyAttached) {
      this.hotkeyAttached = true;
      try {
        globalShortcut.register('Control+Alt+R', () => {
          void this.onHotkey();
        });
      } catch (err) {
        this.deps.logger.warn({ err }, 'global hotkey registration failed');
      }
    }

    // Orphan recovery: a killed process leaves playable fragmented .part files.
    const sessionsRoot = this.sessionsRoot();
    void recoverOrphanedSessions(
      { logger: this.deps.logger, recordingRepo: this.deps.recordingRepo, ffmpeg: this.deps.ffmpeg },
      sessionsRoot,
    ).catch((err) => this.deps.logger.warn({ err }, 'session capture orphan recovery failed'));
  }

  /** Per-target room-state from watcher probes (also read by arming). */
  private readonly runtimeState = new Map<string, { state: RoomState; offlineSince: number | null; checkedAt: number }>();

  private sessionsRoot(): string {
    const root = join(this.deps.recordingsDir, 'Session Capture');
    mkdirSync(root, { recursive: true });
    return root;
  }

  // --- IPC ---------------------------------------------------------------

  private attachIpc(): void {
    if (this.ipcAttached) return;
    this.ipcAttached = true;
    const ch = IPC_CHANNELS;

    ipcMain.handle(ch.sessionCaptureGetStatus, () => this.getStatus());
    ipcMain.handle(ch.sessionCaptureListTargets, () => this.listTargetDtos());
    ipcMain.handle(ch.sessionCaptureAddTarget, (_e, input: { url: string; displayName?: string }) => {
      const target = this.targets.add(input);
      return this.toTargetDto(target);
    });
    ipcMain.handle(ch.sessionCaptureRemoveTarget, (_e, id: string) => {
      if (this.isTargetRecording(id)) void this.stopCapture('user');
      this.targets.remove(id);
    });
    ipcMain.handle(ch.sessionCaptureSetTargetEnabled, (_e, id: string, enabled: boolean) => {
      this.targets.setEnabled(id, enabled);
    });
    ipcMain.handle(ch.sessionCaptureOpenRoom, async (_e, id: string) => {
      const target = this.targets.get(id);
      if (target === undefined) throw new Error('Unknown target');
      await this.view.loadRoom(target.roomUrl, true);
    });
    ipcMain.handle(ch.sessionCaptureCloseRoomView, () => this.view.detach());
    ipcMain.handle(ch.sessionCaptureStart, (_e, targetId?: string) => this.startCapture(targetId ?? this.defaultTargetId()));
    ipcMain.handle(ch.sessionCaptureStop, () => this.stopCapture('user'));
    ipcMain.handle(ch.sessionCaptureStartShare, (_e, sourceId?: string) => this.startShareCapture(sourceId));
    ipcMain.handle(ch.sessionCaptureListScreenSources, () => this.listScreenSources());
    ipcMain.handle(ch.sessionCaptureConsentSet, (_e, targetId: string, decision: ConsentDecisionDto) => {
      const target = this.targets.get(targetId);
      if (target === undefined) throw new Error('Unknown target');
      this.consent.set(target.siteHost, target.displayName, decision);
      // Resolve the matching waiter (if any). Ask-later stores the choice but
      // the capture for this attempt is declined — the next arm re-asks.
      for (const [key, pending] of this.pendingConsents) {
        if (pending.targetId === targetId) {
          pending.resolve(decision);
          this.pendingConsents.delete(key);
        }
      }
    });
    ipcMain.on(ch.sessionCaptureEvent, () => {
      /* renderer never sends on the event channel — main pushes only */
    });
  }

  // --- Targets ------------------------------------------------------------

  listTargetDtos(): CaptureTargetDto[] {
    return this.targets.list().map((t) => this.toTargetDto(t));
  }

  private toTargetDto(t: CaptureTarget): CaptureTargetDto {
    const rt = this.runtimeState.get(t.id);
    const consentEntry = this.consent.get(t.siteHost, t.displayName);
    return {
      id: t.id,
      siteHost: t.siteHost,
      roomUrl: t.roomUrl,
      displayName: t.displayName,
      enabled: t.enabled,
      roomState: rt?.state ?? 'unknown',
      rung: this.isTargetRecording(t.id) ? (this.session?.rung ?? null) : null,
      recording: this.isTargetRecording(t.id),
      consent: consentEntry?.decision ?? 'unset',
      addedAt: t.addedAt,
      lastCheckedAt: rt?.checkedAt !== undefined ? new Date(rt.checkedAt).toISOString() : undefined,
    };
  }

  private defaultTargetId(): string | undefined {
    // TODO(decision): manual Start with no explicit target records the room
    // currently loaded in the embedded view; if the view is on nothing, the
    // first enabled target wins. One-click behavior beats a picker dialog.
    const currentHost = this.view.currentRoomHost;
    if (currentHost !== null) {
      const match = this.targets.list().find((t) => t.siteHost === currentHost && t.enabled);
      if (match !== undefined) return match.id;
    }
    return this.targets.list().find((t) => t.enabled)?.id;
  }

  // --- Status -------------------------------------------------------------

  getStatus(): CaptureStatusDto {
    const recording = this.session !== null;
    const target = this.activeTargetId !== null ? this.targets.get(this.activeTargetId) : undefined;
    return {
      recording,
      rung: recording ? (this.session?.rung ?? null) : null,
      targetId: this.activeTargetId,
      displayName: recording ? (target?.displayName ?? 'Screen share') : null,
      viewerRole: recording ? (this.activeSidecar?.viewerRole ?? null) : null,
      startedAt: this.activeStartedAt,
      elapsedSeconds: recording ? this.session?.elapsedSeconds ?? 0 : 0,
      partIndex: recording ? (this.activeSidecar?.parts.length ?? 0) : 0,
      outputPath: this.activePartsDir,
      pendingConsent:
        this.pendingConsents.size > 0
          ? (() => {
              const pending = [...this.pendingConsents.values()][this.pendingConsents.size - 1]!;
              return {
                requestId: pending.requestId,
                targetId: pending.targetId,
                displayName: pending.displayName,
                script: pending.script,
                share: pending.share,
              };
            })()
          : null,
    };
  }

  private isTargetRecording(id: string): boolean {
    return this.session !== null && this.activeTargetId === id;
  }

  /** Fresh state probe used at arm time (the watcher may not have seen the room yet). */
  private async probeRoomState(target: CaptureTarget): Promise<RoomState> {
    try {
      const wc = this.view.getWebContents();
      if (wc === null) return 'unknown';
      const text = await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 20000) : ""', true);
      const state = classifyRoomState(text);
      this.runtimeState.set(target.id, { state, offlineSince: state === 'offline' ? Date.now() : null, checkedAt: Date.now() });
      return state;
    } catch {
      return 'unknown';
    }
  }

  private emitEvent(type: SessionCaptureEventDto['type'], extra: Partial<SessionCaptureEventDto> = {}): void {
    const event: SessionCaptureEventDto = { type, timestamp: new Date().toISOString(), ...extra };
    this.emit('event', event);
  }

  // --- Consent ------------------------------------------------------------

  /**
   * Resolves consent for a target, asking (renderer prompt) when needed.
   * Standing "no" short-circuits; "ask-later"/unset waits for an answer —
   * auto-arm holds armed until the user answers rather than recording
   * silently past a question they haven't seen.
   */
  private async ensureConsent(target: CaptureTarget, rung: Rung): Promise<ConsentDecisionDto | 'blocked'> {
    const existing = this.consent.get(target.siteHost, target.displayName);
    if (existing?.decision === 'no') return 'blocked';
    if (existing?.decision === 'yes') return 'yes';

    const { script, share } = consentScriptFor(rung, target.displayName);
    const waiterKey = `${target.id}:${rung}`;
    let waiter = this.consentWaiters.get(waiterKey);
    if (waiter === undefined) {
      waiter = new Promise<ConsentDecisionDto>((resolve) => {
        const pending: PendingConsent = {
          requestId: waiterKey,
          targetId: target.id,
          displayName: target.displayName,
          script,
          share,
          resolve,
        };
        this.pendingConsents.set(waiterKey, pending);
        this.emitEvent('consent-requested', { targetId: target.id, message: script });
        this.deps.notifications.send({
          level: 'warn',
          title: 'Permission needed',
          message: `Rekordly needs an answer before recording ${target.displayName} for the first time. Open the Session Capture page.`,
        });
      });
      this.consentWaiters.set(waiterKey, waiter);
    }
    const decision = await waiter;
    this.consentWaiters.delete(waiterKey);
    // "Ask later" is not a green light — decline this attempt but leave the
    // store on 'ask-later' so the next arm asks again (never silent).
    if (decision === 'ask-later') return 'blocked';
    return decision === 'no' ? 'blocked' : 'yes';
  }

  // --- Capture lifecycle ---------------------------------------------------

  /**
   * Arms and records: probe R1–R3 by intercepting manifests on our partition;
   * if a manifest appears within the arm window, record it at the rung the
   * room state implies; if none appears, fall to R6 (embedded-view capture).
   * Never stops to ask which rung — the ladder decides.
   */
  async startCapture(targetId?: string): Promise<CaptureStatusDto> {
    if (this.session !== null) throw new Error('A capture is already running');
    const target = targetId !== undefined ? this.targets.get(targetId) : this.targets.get(this.defaultTargetId() ?? '');
    if (target === undefined) throw new Error('No target to capture — add a performer first');

    // Consent gate (see ensureConsent). TODO(decision): the prompt currently
    // renders on the Session Capture page (plus a desktop notification) — a
    // global toast is the follow-up once the toast store gains action buttons.
    const provisionalState = this.runtimeState.get(target.id)?.state ?? 'unknown';
    const provisionalRung = rungForState(provisionalState) ?? 'R1';
    const consentDecision = await this.ensureConsent(target, provisionalRung);
    if (consentDecision === 'blocked') {
      throw new Error(`${target.displayName} has not granted permission — the target is skipped.`);
    }
    const viewerRole: ViewerRole = provisionalRung === 'R4' ? 'guest' : 'spectator';

    // Arm: make sure the room page is running in the view (detached is fine).
    this.interceptor.forget();
    const sinceArm = Date.now();
    await this.view.loadRoom(target.roomUrl, false);

    // Probe window: wait for the player's manifests.
    let manifest: { url: string; host: string } | null = null;
    const deadline = Date.now() + ARM_PROBE_MS;
    while (Date.now() < deadline) {
      const found = this.interceptor.getNewestSince(sinceArm, target.siteHost);
      if (found !== null) {
        manifest = { url: found.url, host: found.host };
        break;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 500);
        timer.unref?.();
      });
    }

    // Fresh read after the room has been loading during the probe window.
    const state = (await this.probeRoomState(target)) !== 'unknown'
      ? this.runtimeState.get(target.id)!.state
      : provisionalState;
    const rung: Rung = manifest !== null ? (rungForState(state) ?? 'R1') : 'R6';

    if (manifest === null) {
      // R6 fallback — the view must be visible for desktopCapturer.
      this.view.attach();
    }

    await this.launchSession({ target, rung, manifestUrl: manifest?.url ?? null, manifestHost: manifest?.host ?? null, viewerRole });
    return this.getStatus();
  }

  private async launchSession(init: {
    target: CaptureTarget;
    rung: Rung;
    manifestUrl: string | null;
    manifestHost: string | null;
    viewerRole: ViewerRole;
    screenSource?: { id: string; kind: 'screen' | 'window'; name: string };
  }): Promise<void> {
    const { target, rung, manifestUrl, manifestHost, viewerRole } = init;
    const dirName = `${sanitizeName(target.siteHost)}__${sanitizeName(target.displayName)}`;
    const partsDir = join(this.sessionsRoot(), dirName);
    mkdirSync(partsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.activeBaseName = `${sanitizeName(target.displayName)}_${stamp}`;
    this.activePartsDir = partsDir;
    this.activeStartedAt = Date.now();
    this.activeTargetId = init.target.id;

    const sidecar: CaptureSidecar = {
      version: 1,
      feature: 'session-capture',
      site: target.siteHost,
      creator: target.displayName,
      consent: {
        decision: this.consent.get(target.siteHost, target.displayName)?.decision ?? 'ask-later',
        askedAt: this.consent.get(target.siteHost, target.displayName)?.askedAt ?? null,
        scriptVersion: 1,
      },
      viewerRole,
      rungHistory: [{ rung, at: Date.now() }],
      rung,
      manifestHost,
      durationSeconds: null,
      codec: null,
      parts: [],
      markers: [],
    };
    this.activeSidecar = sidecar;

    const cookies = await this.view.getSession().cookies.get({});
    const startOptions: PartStartOptions = {
      rung,
      viewerRole,
      site: target.siteHost,
      creator: target.displayName,
      manifestUrl: manifestUrl ?? undefined,
      pageUrl: target.roomUrl,
      screenInput: init.screenSource
        ? { kind: init.screenSource.kind, name: init.screenSource.name }
        : rung === 'R6'
          ? // TODO(decision): gdigrab can only target windows by exact title
            // and the app's frameless window title is a blank space — v1 R6
            // captures the primary display while the room view is attached
            // fullscreen (visually correct: chrome, loop, watermark, all of
            // it — technically the worst, as the ladder expects).
            { kind: 'screen', name: 'desktop' }
          : undefined,
      cookies,
      partIndex: 1,
      partPath: '',
    };

    const session = new CaptureSession({
      logger: this.deps.logger,
      partsDir,
      sidecar,
      startOptions,
      getFreshManifest: (currentRung) => {
        if (currentRung === 'R5' || currentRung === 'R6') return null;
        const found = this.interceptor.getNewest(target.siteHost);
        return found !== null ? { url: found.url, host: found.host } : null;
      },
      getFreeDiskBytes: (dir) => freeDiskBytes(dir),
      onSidecarUpdate: (updated) => {
        this.activeSidecar = updated;
      },
    });
    this.session = session;

    session.on('rungChanged', (from, to) => {
      this.deps.logger.info({ from, to }, 'session capture rung changed');
      this.deps.onRungChanged(to, true, rungLabel(to));
      this.emitEvent('rung-changed', { rung: to, message: `${rungLabel(from)} → ${rungLabel(to)}` });
    });
    session.on('stopped', (reason) => {
      void this.finalizeActive(reason);
    });
    session.on('partStarted', () => {
      this.emitEvent('started', { rung: session.rung });
    });

    // R6: the recorded window is our own; make sure it is actually on screen.
    if (rung === 'R6') this.view.attach();

    await session.start();
    this.deps.onRungChanged(rung, true, rungLabel(rung));
    this.emitEvent('started', { targetId: target.id, rung });
    this.deps.notifications.send({
      level: 'info',
      title: 'Session capture started',
      message: `${target.displayName} — recording via ${rungLabel(rung)} (${rung}).`,
    });
  }

  /** R5: record an incoming external share 1:1 (remembered source by default). */
  async startShareCapture(sourceId?: string): Promise<CaptureStatusDto> {
    if (this.session !== null) throw new Error('A capture is already running');
    const sources = await this.listScreenSources();
    const picked =
      (sourceId !== undefined ? sources.find((s) => s.id === sourceId) : undefined) ??
      (this.rememberedSource !== null
        ? sources.find((s) => s.id === this.rememberedSource!.id)
        : undefined) ??
      sources[0];
    if (picked === undefined) throw new Error('No screen or window sources available');
    this.rememberedSource = { id: picked.id, kind: picked.kind, name: picked.name };

    // R5 involves another human's screen: the share disclosure applies.
    const shareName = sanitizeName(picked.name) || 'screen share';
    const consentDecision = await this.ensureConsent(
      { id: 'share', siteHost: picked.kind === 'screen' ? 'screen' : 'window', roomUrl: picked.name, displayName: shareName, enabled: true, addedAt: new Date().toISOString() },
      'R5',
    );
    if (consentDecision === 'blocked') throw new Error('Recording the share was declined.');

    const pseudoTarget: CaptureTarget = {
      id: `share:${picked.id}`,
      siteHost: picked.kind === 'screen' ? 'screen' : 'window',
      roomUrl: picked.name,
      displayName: shareName,
      enabled: true,
      addedAt: new Date().toISOString(),
    };
    await this.launchSession({
      target: pseudoTarget,
      rung: 'R5',
      manifestUrl: null,
      manifestHost: null,
      viewerRole: 'cowatch',
      screenSource: { id: picked.id, kind: picked.kind, name: picked.name },
    });
    return this.getStatus();
  }



  async listScreenSources(): Promise<ScreenSourceDto[]> {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 0, height: 0 },
    });
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith('screen:') ? ('screen' as const) : ('window' as const),
    }));
  }

  async stopCapture(reason: 'user' | 'stream-ended' = 'user'): Promise<void> {
    if (this.session === null) return;
    await this.session.stop(reason);
  }

  /** Called from the session's own 'stopped' event — writes the library rows. */
  private async finalizeActive(reason: string): Promise<void> {
    const session = this.session;
    const sidecar = this.activeSidecar;
    const partsDir = this.activePartsDir;
    const baseName = this.activeBaseName;
    const targetId = this.activeTargetId;
    this.session = null;
    this.activeTargetId = null;
    this.activeStartedAt = null;
    this.deps.onRungChanged(null, false, '');
    this.emitEvent('stopped', { message: reason });

    if (session === null || sidecar === null || partsDir === null || baseName === null) return;
    if (targetId !== null && targetId.startsWith('share:')) {
      this.view.detach();
    }
    sidecar.durationSeconds = session.elapsedSeconds;
    try {
      await finalizeSession(
        { logger: this.deps.logger, recordingRepo: this.deps.recordingRepo, ffmpeg: this.deps.ffmpeg },
        partsDir,
        sidecar,
        baseName,
      );
      this.deps.notifications.send({
        level: 'info',
        title: 'Session capture saved',
        message: `${sidecar.creator} — saved to the Library (${sidecar.rungHistory.map((h) => h.rung).join('→')}).`,
      });
    } catch (err) {
      this.deps.logger.error({ err }, 'session capture finalize failed');
      this.deps.notifications.send({
        level: 'error',
        title: 'Session capture could not be saved',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
    this.activeSidecar = null;
    this.activePartsDir = null;
    this.activeBaseName = null;
  }

  // --- Watcher plumbing -----------------------------------------------------

  private async onRoomTransition(target: CaptureTarget, from: RoomState, to: RoomState): Promise<void> {
    this.deps.logger.info({ creator: target.displayName, from, to }, 'room transition');
    this.emitEvent('room-state', { targetId: target.id, message: `${from} → ${to}` });
    this.deps.notifications.send({
      level: 'info',
      title: 'Room changed',
      message: `${target.displayName}: ${from} → ${to}.`,
    });

    if (this.isTargetRecording(target.id)) {
      // Surface churn is normal: hop rungs mid-record into the same session.
      const nextRung = rungForState(to);
      if (nextRung !== null && this.session !== null && nextRung !== this.session.rung) {
        await this.session.switchRung(nextRung, `${from} → ${to}`);
      }
      return;
    }

    // Auto-arm on transition to private: R2 becomes the play the moment R1 dies.
    if (to === 'private' || to === 'group') {
      try {
        await this.startCapture(target.id);
      } catch (err) {
        this.deps.logger.warn({ err, creator: target.displayName }, 'auto-arm failed');
      }
    }
  }

  /** Ctrl+Alt+R: stop if recording; otherwise record the view's surface or the incoming share. */
  private async onHotkey(): Promise<void> {
    try {
      if (this.session !== null) {
        await this.stopCapture('user');
        return;
      }
      // No site open (view on nothing / unknown host) and a share incoming → R5.
      const host = this.view.currentRoomHost;
      const hasTarget = host !== null && this.targets.list().some((t) => t.siteHost === host);
      if (hasTarget) {
        await this.startCapture();
      } else {
        await this.startShareCapture();
      }
    } catch (err) {
      this.deps.logger.warn({ err }, 'hotkey capture toggle failed');
    }
  }

  destroy(): void {
    this.watcher?.stop();
    if (globalShortcut.isRegistered('Control+Alt+R')) {
      globalShortcut.unregister('Control+Alt+R');
    }
    if (this.session !== null) {
      void this.session.stop('shutdown');
    }
    this.view.destroy();
  }
}

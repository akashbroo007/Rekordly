import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { statfs } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { ExternalBinary } from '@rekordly/recorder';
import type { Logger } from '@rekordly/shared';
import type { CaptureMarker, CaptureSidecar, PartStartOptions, Rung } from './types';
import {
  DISK_FLOOR_BYTES,
  MAX_RESTARTS,
  RESTART_DELAY_MS,
  SCREEN_FPS,
  SEGMENT_SECONDS,
} from './types';

/**
 * Capture engine for one recording session.
 *
 * R1–R4: `ffmpeg -c copy` straight off the intercepted manifest — a perfect
 * copy of whatever the site already sent to this machine, no re-encode, ever.
 * R5/R6: ffmpeg gdigrab of the shared screen or our own view; that path is
 * already a re-encode of the source (a share IS a re-encode), and NVENC
 * CQP 18 keeps it visually 1:1.
 *
 * Segments are 30-minute wall-clock parts. Each part is a fragmented mp4
 * (`+frag_keyframe+empty_moov`) so a killed process leaves a playable,
 * recoverable file — boot-time orphan recovery finalizes these.
 * Mid-record 403/expiry restarts into the next part of the same session with
 * a gap marker in the sidecar. TODO(decision): "resume same file" is
 * implemented as same-session parts — fragmented mp4 cannot append across a
 * new init segment, and every container that can (mkv concat with parameter
 * changes) risks the `-c copy` guarantee the ladder is built on.
 */

const ffmpeg = new ExternalBinary('ffmpeg');

export type SessionStopReason = 'user' | 'stream-ended' | 'duration-cap' | 'disk-floor' | 'failed' | 'shutdown';

export interface CaptureSessionEvents {
  partStarted: [partIndex: number, partPath: string];
  partFinished: [partIndex: number, partPath: string];
  marker: [marker: CaptureMarker];
  rungChanged: [from: Rung, to: Rung];
  stopped: [reason: SessionStopReason];
}

export interface CaptureSessionOptions {
  logger: Logger;
  /** Directory holding this session's part files. */
  partsDir: string;
  sidecar: CaptureSidecar;
  startOptions: PartStartOptions;
  /** Re-grab the freshest manifest for this surface (token rotation, expiry). */
  getFreshManifest: (rung: Rung) => { url: string; host: string } | null;
  getFreeDiskBytes: (dir: string) => Promise<number | null>;
  onSidecarUpdate: (sidecar: CaptureSidecar) => void;
}

export function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export class CaptureSession extends EventEmitter<CaptureSessionEvents> {
  private child: ChildProcessWithoutNullStreams | null = null;
  /** Gate so an intentional part rotation is not misread as a crashed capture. */
  private rotating = false;
  private stopped = false;
  private restarts = 0;
  private partIndex: number;
  private startedAt = Date.now();
  private currentRung: Rung;
  private segmentTimer: NodeJS.Timeout | null = null;
  private diskTimer: NodeJS.Timeout | null = null;
  private activePartPath: string | null = null;

  constructor(private readonly options: CaptureSessionOptions) {
    super();
    this.partIndex = options.startOptions.partIndex;
    this.currentRung = options.startOptions.rung;
  }

  get rung(): Rung {
    return this.currentRung;
  }

  get isRunning(): boolean {
    return !this.stopped;
  }

  get elapsedSeconds(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }

  async start(): Promise<void> {
    await this.launchPart();
    this.segmentTimer = setInterval(() => {
      void this.rotateSegment('duration-cap');
    }, SEGMENT_SECONDS * 1000);
    this.diskTimer = setInterval(() => {
      void this.checkDiskFloor();
    }, 60_000);
  }

  /** Mid-record rung change: same session, new part, sidecar marker. */
  async switchRung(to: Rung, note?: string): Promise<void> {
    if (to === this.currentRung || this.stopped) return;
    // A manifest rung needs a manifest: refuse a hop the surface cannot feed
    // (no intercepted manifest = nothing to `-c copy` from).
    const manifestRung = to !== 'R5' && to !== 'R6';
    if (manifestRung && this.options.startOptions.manifestUrl === undefined) return;
    const from = this.currentRung;
    this.currentRung = to;
    this.options.startOptions.rung = to;
    this.options.sidecar.rungHistory.push({ rung: to, at: Date.now(), note });
    this.options.onSidecarUpdate(this.options.sidecar);
    this.emit('rungChanged', from, to);
    await this.rotateSegment('rung-change', note);
  }

  async stop(reason: SessionStopReason = 'user'): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.segmentTimer !== null) clearInterval(this.segmentTimer);
    if (this.diskTimer !== null) clearInterval(this.diskTimer);
    this.segmentTimer = null;
    this.diskTimer = null;
    await this.finishChildGracefully();
    this.options.sidecar.markers.push({ type: markerForReason(reason), at: Date.now(), note: reason });
    this.options.onSidecarUpdate(this.options.sidecar);
    this.emit('stopped', reason);
  }

  private partPath(index: number): string {
    return join(this.options.partsDir, `part${index}.mp4`);
  }

  private async launchPart(): Promise<void> {
    const opts = this.options.startOptions;
    const partPath = this.partPath(this.partIndex);
    this.activePartPath = partPath;
    this.options.sidecar.rungHistory.push({
      rung: this.currentRung,
      at: Date.now(),
      note: `part ${this.partIndex}`,
    });
    this.options.onSidecarUpdate(this.options.sidecar);

    const isScreen = this.currentRung === 'R5' || this.currentRung === 'R6';
    if (!isScreen && opts.manifestUrl === undefined) {
      this.options.logger.error({ rung: this.currentRung }, 'session capture has no manifest for a manifest rung');
      await this.stop('failed');
      return;
    }
    const args = isScreen ? this.screenArgs(opts, partPath) : this.manifestArgs(opts, partPath);
    this.options.logger.info(
      { rung: this.currentRung, part: this.partIndex, input: isScreen ? opts.screenInput?.kind : 'manifest' },
      'session capture part starting',
    );

    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.spawn(args);
    } catch (err) {
      this.options.logger.error({ err }, 'session capture spawn failed');
      await this.stop('failed');
      return;
    }
    this.child = child;
    this.emit('partStarted', this.partIndex, partPath);

    child.stderr.on('data', (chunk: Buffer) => {
      // Kept short and token-free (query strings never appear in ffmpeg errors).
      const line = String(chunk).trim();
      if (line !== '') this.options.logger.debug({ part: this.partIndex }, `ffmpeg: ${line.slice(0, 300)}`);
    });
    child.on('close', (code) => {
      if (this.child !== child) return;
      this.child = null;
      void this.onChildClosed(code ?? -1);
    });
  }

  private async onChildClosed(code: number): Promise<void> {
    if (this.activePartPath !== null) {
      this.emit('partFinished', this.partIndex, this.activePartPath);
      this.options.sidecar.parts.push({ file: this.activePartPath, rung: this.currentRung });
      this.options.onSidecarUpdate(this.options.sidecar);
      this.activePartPath = null;
    }
    if (this.stopped || this.rotating) return;

    // Non-zero exit while the session is live = the surface died
    // (403/expiry/disconnect). Re-grab and resume as the next part.
    if (code !== 0) {
      this.restarts++;
      if (this.restarts > MAX_RESTARTS) {
        this.options.logger.warn({ restarts: this.restarts }, 'session capture gave up after repeated failures');
        await this.stop('failed');
        return;
      }
      await sleep(RESTART_DELAY_MS);
      if (this.stopped) return;
      const fresh = this.options.getFreshManifest(this.currentRung);
      if (fresh !== null) {
        this.options.startOptions.manifestUrl = fresh.url;
      }
      this.options.sidecar.markers.push({
        type: 'gap',
        at: Date.now(),
        note: `capture child exited (${code}); ${fresh !== null ? 're-grabbed newest manifest' : 'retrying same surface'}`,
      });
      this.options.onSidecarUpdate(this.options.sidecar);
      this.partIndex++;
      await this.launchPart();
    }
  }

  private async rotateSegment(reason: 'duration-cap' | 'rung-change', note?: string): Promise<void> {
    if (this.stopped || this.rotating) return;
    this.rotating = true;
    try {
      await this.finishChildGracefully();
      this.options.sidecar.markers.push({
        type: reason === 'rung-change' ? 'rung-change' : 'segment',
        at: Date.now(),
        note,
      });
      this.options.onSidecarUpdate(this.options.sidecar);
      this.partIndex++;
      await this.launchPart();
    } finally {
      this.rotating = false;
    }
  }

  private async checkDiskFloor(): Promise<void> {
    if (this.stopped) return;
    try {
      const free = await this.options.getFreeDiskBytes(this.options.partsDir);
      if (free !== null && free < DISK_FLOOR_BYTES) {
        this.options.logger.warn({ freeBytes: free }, 'session capture stopped — disk floor hit');
        await this.stop('disk-floor');
      }
    } catch {
      /* disk probes must never kill a healthy capture */
    }
  }

  private async finishChildGracefully(): Promise<void> {
    const child = this.child;
    if (child === null) return;
    this.child = null;
    await new Promise<void>((resolve) => {
      const done = (): void => resolve();
      child.once('close', done);
      // ffmpeg finalizes the fragmented mp4 only on an orderly 'q'.
      try {
        child.stdin.write('q');
      } catch {
        child.kill();
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
      }, 5_000);
      killTimer.unref?.();
    });
  }

  /** ffmpeg args for an intercepted HLS/DASH manifest — `-c copy`, no re-encode. */
  private manifestArgs(opts: PartStartOptions, partPath: string): string[] {
    let headers = `User-Agent: ${browserUserAgent()}\r\nReferer: ${opts.pageUrl}\r\nOrigin: ${originOf(opts.pageUrl)}\r\n`;
    if (opts.cookies !== undefined && opts.cookies.length > 0) {
      const cookieHeader = opts.cookies
        .filter((c) => c.domain === undefined || opts.pageUrl.includes(c.domain.replace(/^\./, '')))
        .map((c) => `${c.name}=${c.value}`)
        .join('; ');
      if (cookieHeader !== '') headers += `Cookie: ${cookieHeader}\r\n`;
    }
    return [
      '-hide_banner',
      '-loglevel', 'warning',
      '-protocol_whitelist', 'file,http,https,tcp,tls',
      '-headers', headers,
      '-i', opts.manifestUrl ?? '',
      '-map', '0',
      '-c', 'copy',
      '-bsf:a', 'aac_adtstoasc',
      ...metadataArgs(opts),
      '-f', 'mp4',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
      '-y',
      partPath,
    ];
  }

  /** ffmpeg args for R5/R6 desktop capture — native res/fps, NVENC CQP 18. */
  private screenArgs(opts: PartStartOptions, partPath: string): string[] {
    const input = opts.screenInput ?? { kind: 'screen' as const, name: 'desktop' };
    const inputArgs: string[] = ['-f', 'gdigrab', '-framerate', String(SCREEN_FPS), '-draw_mouse', '1'];
    if (input.kind === 'window') {
      inputArgs.push('-i', `title=${input.name}`);
    } else {
      inputArgs.push('-i', 'desktop');
    }
    const audioDevice = detectLoopbackAudioDevice();
    const audioArgs =
      audioDevice !== null
        ? ['-f', 'dshow', '-i', `audio=${audioDevice}`, '-c:a', 'aac', '-b:a', '160k']
        : [];
    return [
      '-hide_banner',
      '-loglevel', 'warning',
      ...inputArgs,
      ...audioArgs,
      '-c:v', 'h264_nvenc',
      '-rc', 'constqp',
      '-qp', '18',
      '-preset', 'p5',
      '-pix_fmt', 'yuv420p',
      ...metadataArgs(opts),
      '-f', 'mp4',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
      '-y',
      partPath,
    ];
  }

  private spawn(args: string[]): ChildProcessWithoutNullStreams {
    const binary = ffmpeg.resolve();
    if (binary === null) {
      throw new Error('ffmpeg not found on PATH — session capture cannot start');
    }
    return spawn(binary, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams;
  }
}

function markerForReason(reason: SessionStopReason): CaptureMarker['type'] {
  switch (reason) {
    case 'disk-floor':
      return 'disk-floor';
    case 'stream-ended':
      return 'offline-stop';
    default:
      return 'segment';
  }
}

function metadataArgs(opts: PartStartOptions): string[] {
  const safe = (value: string): string => value.replace(/[\r\n]/g, ' ');
  return [
    '-metadata', `site=${safe(opts.site)}`,
    '-metadata', `creator=${safe(opts.creator)}`,
    '-metadata', 'consent=yes',
    '-metadata', `rung=${opts.rung}`,
    '-metadata', `viewer_role=${opts.viewerRole}`,
  ];
}

/**
 * Screen-capture audio on Windows needs a loopback device (dshow). Probed
 * once per process; absent on most machines — video-only then, recorded in
 * the sidecar. TODO(decision): Electron's getUserMedia desktop loopback is
 * the guaranteed-audio path but forces MediaRecorder (no NVENC); v1 keeps
 * NVENC and takes loopback audio only when the OS offers it.
 */
let loopbackAudioDevice: string | null | undefined;
function detectLoopbackAudioDevice(): string | null {
  if (loopbackAudioDevice !== undefined) return loopbackAudioDevice;
  loopbackAudioDevice = null;
  try {
    const binary = ffmpeg.resolve();
    if (binary === null) return null;
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    const out = execFileSync(binary, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    const combined = `${out}`;
    // dshow device listing lands on stderr in some builds; execFileSync throws
    // on non-zero exit, so fall back to a spawn-based probe next tick if empty.
    const match = combined.match(/"(virtual-audio-capturer|.*Stereo Mix.*)"/i);
    if (match !== null) loopbackAudioDevice = match[1]!;
  } catch (err: unknown) {
    // ffmpeg exits non-zero after listing; stderr carries the device list.
    const stderr = err instanceof Error && 'stderr' in err ? String((err as { stderr?: unknown }).stderr) : '';
    const match = stderr.match(/"(virtual-audio-capturer|.*Stereo Mix.*)"/i);
    if (match !== null) loopbackAudioDevice = match[1]!;
  }
  return loopbackAudioDevice;
}

export function browserUserAgent(): string {
  const chromeMajor = process.versions.chrome?.split('.')[0] ?? '126';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
}

function originOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).origin;
  } catch {
    return '';
  }
}

/** Free bytes on the drive hosting `dir` (null when the OS will not say). */
export async function freeDiskBytes(dir: string): Promise<number | null> {
  try {
    const stats = await statfs(dir);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

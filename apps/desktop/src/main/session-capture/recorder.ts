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
 * Segments are 30-minute wall-clock parts. R1–R3 write `.mkv` — matroska
 * absorbs discontinuities and crash truncation, so a killed process leaves a
 * valid file up to its last cluster and finalize remuxes each part to mp4
 * (+faststart) with no concat step. R5/R6 keep fragmented mp4. Mid-record
 * 403/expiry restarts into the next part of the same session with a gap
 * marker in the sidecar.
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
  /**
   * Liveness gate: a manifest URL only counts when its body is a live
   * playlist. The promo/ad VOD answers 200 through the same rendition URLs
   * whenever the real stream is unavailable — recording it captures the
   * dummy video, never the show.
   */
  verifyLiveManifest: (url: string) => Promise<boolean>;
  /**
   * MOUFLON wrapper (stripchat): given a live manifest URL, returns a local
   * ffmpeg-ready playlist URL when the upstream is obfuscated, or null when
   * it reads as-is. Applied AFTER the liveness gate, on every part launch.
   */
  wrapManifestUrl?: (url: string) => Promise<string | null>;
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
  private loopbackAudio: string | null | undefined;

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
    // Tokens rotate — a fresh surface always starts from a fresh URL.
    if (manifestRung) {
      const fresh = this.options.getFreshManifest(to);
      if (fresh !== null) this.options.startOptions.manifestUrl = fresh.url;
    }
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
    this.pushMarker({ type: markerForReason(reason), at: Date.now(), note: reason });
    this.emit('stopped', reason);
  }

  private partPath(index: number): string {
    // MUXING: manifest rungs write .mkv (absorbs discontinuities and crash
    // truncation; remuxed to mp4+faststart on finalize). Screen rungs keep
    // fragmented mp4 (gdigrab output has no discontinuities to absorb).
    const ext = this.currentRung === 'R5' || this.currentRung === 'R6' ? 'mp4' : 'mkv';
    return join(this.options.partsDir, `part${index}.${ext}`);
  }

  private async launchPart(): Promise<void> {
    const opts = this.options.startOptions;
    const partPath = this.partPath(this.partIndex);
    if (this.loopbackAudio === undefined && (this.currentRung === 'R5' || this.currentRung === 'R6')) {
      this.loopbackAudio = await probeLoopbackAudioDevice();
    }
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
    if (!isScreen && opts.manifestUrl !== undefined) {
      // Dummy-video gate: never spawn ffmpeg onto the promo loop. If the
      // launch URL is the ad, try the freshest intercepted manifest once;
      // if that is the ad too, the surface is not being served — stop.
      let live = await this.options.verifyLiveManifest(opts.manifestUrl);
      if (!live) {
        const fresh = this.options.getFreshManifest(this.currentRung);
        if (fresh !== null && (await this.options.verifyLiveManifest(fresh.url))) {
          opts.manifestUrl = fresh.url;
          live = true;
        }
      }
      if (!live) {
        this.options.logger.warn({ rung: this.currentRung }, 'manifest is the promo/ad VOD — refusing to record the dummy');
        this.pushMarker({
          type: 'advert-detected',
          at: Date.now(),
          note: 'playlist resolved to the promo/ad VOD — nothing recorded from this surface',
        });
        await this.stop('stream-ended');
        return;
      }
      // MOUFLON (stripchat): real playlists hide every segment URI behind a
      // `#EXT-X-MOUFLON:URI:` tag with a dummy URI line — ffmpeg 404s on all
      // of them. The proxy serves a deobfuscated playlist instead. wrap()
      // returns null for plain playlists; a null return leaves the URL as-is.
      const wrapped = await this.options.wrapManifestUrl?.(opts.manifestUrl);
      if (wrapped !== undefined && wrapped !== null) {
        opts.manifestUrl = wrapped;
      }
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

  /** BUG 2 post-flight: mean luma of an R6 part's first second. */
  private async checkPartLuma(partPath: string): Promise<void> {
    if (this.currentRung !== 'R6') return;
    const yavg = await meanLuma(this.options.logger, partPath);
    if (yavg !== null && yavg < 8) {
      this.pushMarker({
        type: 'black-frames',
        at: Date.now(),
        note: `part ${this.partIndex} mean luma ${yavg.toFixed(1)} < 8 — GPU-composited surface likely black`,
      });
      this.options.logger.warn({ partPath, yavg }, 'R6 part is black — suggest --disable-gpu in settings');
    }
  }

  private async onChildClosed(code: number): Promise<void> {
    if (this.activePartPath !== null) {
      this.emit('partFinished', this.partIndex, this.activePartPath);
      this.options.sidecar.parts.push({ file: this.activePartPath, rung: this.currentRung });
      this.options.onSidecarUpdate(this.options.sidecar);
      void this.checkPartLuma(this.activePartPath).catch(() => undefined);
      this.activePartPath = null;
    }
    if (this.stopped || this.rotating) return;

    // ANY close while the session is live = the surface ended — non-zero for
    // 403/expiry/disconnect, but ALSO code 0: a live feed that flipped to the
    // promo/ad VOD is copied to its ENDLIST and ffmpeg exits CLEANLY (the
    // old code ignored clean exits and left a zombie session). Re-grab and
    // resume as the next part; the launchPart liveness gate rejects the ad.
    {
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
      this.pushMarker({
        type: 'gap',
        at: Date.now(),
        note: `capture child exited (${code}); ${fresh !== null ? 're-grabbed newest manifest' : 'retrying same surface'}`,
      });
      this.partIndex++;
      await this.launchPart();
    }
  }

  private pushMarker(marker: CaptureMarker): void {
    this.options.sidecar.markers.push(marker);
    this.options.onSidecarUpdate(this.options.sidecar);
    this.emit('marker', marker);
  }

  private async rotateSegment(reason: 'duration-cap' | 'rung-change', note?: string): Promise<void> {
    if (this.stopped || this.rotating) return;
    this.rotating = true;
    try {
      await this.finishChildGracefully();
      this.pushMarker({
        type: reason === 'rung-change' ? 'rung-change' : 'segment',
        at: Date.now(),
        note,
      });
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

  /** ffmpeg args for an intercepted HLS/DASH manifest — `-c copy` into mkv. */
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
      ...metadataArgs(opts),
      '-f', 'matroska',
      '-y',
      partPath,
    ];
  }

  /** ffmpeg args for R5/R6 desktop capture — native res/fps, NVENC CQP 18. */
  private screenArgs(opts: PartStartOptions, partPath: string): string[] {
    const input = opts.screenInput ?? { kind: 'screen' as const, name: 'desktop' };
    const inputArgs: string[] = ['-f', 'gdigrab', '-framerate', String(SCREEN_FPS), '-draw_mouse', '1'];
    // BUG 2b: scope the grab to the view's physical-pixel rectangle — the
    // taskbar and every other app stay out of R6 files.
    if (input.crop !== undefined) {
      inputArgs.push(
        '-offset_x', String(input.crop.offsetX),
        '-offset_y', String(input.crop.offsetY),
        '-video_size', `${input.crop.width}x${input.crop.height}`,
      );
    }
    if (input.kind === 'window') {
      inputArgs.push('-i', `title=${input.name}`);
    } else {
      inputArgs.push('-i', 'desktop');
    }
    // AUDIO: bundled loopback path — prefer the virtual-audio-capturer dshow
    // device when present; when absent the UI documents the one-line driver
    // install instead of silently producing video-only.
    const audioDevice = this.loopbackAudio ?? null;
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
 * AUDIO: probed once per process (async — never block the main thread).
 * Prefer `virtual-audio-capturer`; Stereo Mix only as a last resort.
 */
let loopbackAudioDevice: string | null | undefined;
export async function probeLoopbackAudioDevice(): Promise<string | null> {
  if (loopbackAudioDevice !== undefined) return loopbackAudioDevice;
  loopbackAudioDevice = null;
  try {
    const result = await ffmpeg.run(['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { timeoutMs: 10_000 });
    // dshow listing exits non-zero and prints devices to stderr.
    const combined = `${result.stderr}\n${result.stdout}`;
    // Prefer virtual-audio-capturer explicitly; Stereo Mix is a last resort.
    const vAC = combined.match(/"(virtual-audio-capturer)"/i);
    const stereoMix = combined.match(/"([^"]*Stereo Mix[^"]*)"/i);
    loopbackAudioDevice = vAC?.[1] ?? stereoMix?.[1] ?? null;
  } catch {
    /* no dshow / no ffmpeg — video-only, surfaced in the UI */
  }
  return loopbackAudioDevice;
}

/** BUG 2 post-flight: mean luma (0–255) of the first second of a part. */
async function meanLuma(logger: Logger, file: string): Promise<number | null> {
  try {
    const result = await ffmpeg.run(
      [
        '-t', '1',
        '-i', file,
        '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-',
        '-f', 'null',
        '-',
      ],
      { timeoutMs: 30_000 },
    );
    const values: number[] = [];
    for (const match of result.stdout.matchAll(/lavfi\.signalstats\.YAVG=([\d.]+)/g)) {
      values.push(Number(match[1]));
    }
    if (values.length === 0) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
  } catch (err) {
    logger.debug({ err }, 'luma probe failed');
    return null;
  }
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

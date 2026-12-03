import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Dedicated capture.log — the DONE criterion reads "capture.log shows
 * intercepted m3u8 URLs". Written under userData/logs. With CAPTURE_DEBUG=1
 * full URLs (tokens included — it is an explicit debug mode) and every
 * request seen by the partition assertion are logged; without it only
 * redacted URLs land here.
 */

const DEBUG = process.env.CAPTURE_DEBUG === '1';

let logPath: string | null = null;

export function initCaptureLog(logsDir: string): void {
  try {
    mkdirSync(logsDir, { recursive: true });
    logPath = join(logsDir, 'capture.log');
  } catch {
    logPath = null;
  }
}

export function captureLog(line: string): void {
  if (logPath === null) return;
  try {
    appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`, 'utf8');
  } catch {
    /* a dead log file must never break interception */
  }
}

export function logUrl(prefix: string, url: string): void {
  captureLog(`${prefix} ${DEBUG ? url : redactForLog(url)}`);
}

/** Query strings carry access tokens — redact unless CAPTURE_DEBUG=1. */
function redactForLog(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<unparseable>';
  }
}

export const isCaptureDebug = DEBUG;

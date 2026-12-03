import { ipcRenderer } from 'electron';

/**
 * Preload for the embedded session-capture view — BUG 1 source 3.
 *
 * Streams resource entries matching playlist URLs (m3u8/mpd) to the main
 * process, so interception still fires even when both the webRequest URL
 * matcher and the debugger source somehow miss. Any one of the three
 * sources firing is sufficient.
 */

const PLAYLIST_PATTERN = /\.m3u8|\.mpd/i;

try {
  const observer = new PerformanceObserver((list) => {
    const urls: string[] = [];
    for (const entry of list.getEntries()) {
      if (PLAYLIST_PATTERN.test(entry.name)) {
        urls.push(entry.name);
      }
    }
    if (urls.length > 0) {
      try {
        ipcRenderer.send('session-capture:perf-manifests', urls);
      } catch {
        /* channel closed mid-navigation — next batch retries */
      }
    }
  });
  observer.observe({ type: 'resource', buffered: true });
} catch {
  /* PerformanceObserver unsupported — the other two sources cover it */
}

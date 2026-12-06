# Changelog

All notable changes to the Rekordly desktop app. Versions follow the GitHub release tags (`v<version>`); the release notes for each tag are extracted from the matching section below.

## 1.1.5

### Fixed

- **A requested 15-minute recording could save a 7-minute file when the CDN was degraded.** A verified session (chaturbate 2026-12-06) delivered media at ~half realtime — plus a platform outage swallowed ~3 minutes of recovery wait — so a wall-clock duration cap stopped the capture right as the network was still serving, and the user got whatever media fit in the wall window instead of what they asked for. The duration cap is now **media-based**: it fires when ffmpeg's own media timeline reaches the requested length, letting the capture legitimately take longer in wall time on a slow network (bounded by a 30-minute safety net; genuine stream endings and stall recovery still finalize normally). Each restarted generation carries the **remaining** media budget, so re-resolve continuity can't inflate the length either. Validated end-to-end with a real 15-minute recording of a live model: 15:01 wall → 15:01 saved media (547 MB), zero gaps.

## 1.1.4

### Fixed

- **Chaturbate recordings died during site slowdowns instead of recovering.** When chaturbate's edge/CDN stopped serving a session mid-recording (or the site itself slowed down — a verified ~22 minute window where *every* request timed out while the broadcast kept running), the stall watchdog correctly tore the stalled capture down, but the recovery path then killed the whole recording: a degraded (site-unreachable) live check was misread as "broadcast over". Degraded checks are now never treated as offline during mid-recording re-resolution — only a definitive offline answer ends the recording — and the recovery loop keeps retrying the extraction for up to 30 minutes while the platform is unreachable, continuing in a new part the moment it answers. If the stream genuinely ends during the wait, what was captured is still saved normally. Long recordings now survive transient site outages and finish automatically instead of failing.

## 1.1.3

### Fixed

- **Chaturbate recordings had no sound.** Chaturbate's LLHLS splits audio into separate renditions — every video playlist carries video only, and the recorder was fed one of those video-only playlists. The plugin now fetches the real master playlist (which only browser-fingerprinted clients can reach — ffmpeg gets 403 on it) and serves a synthesized master (video variant + matching audio rendition) through a tiny local proxy; ffmpeg then records and muxes both streams. The in-app player gets audio too. *(#2)*
- **Pasting a profile URL when adding a creator broke live detection.** Only YouTube and Twitch had URL-cleaning; every other platform saved the whole URL (e.g. `https://www.cht.xxx/blissdilley/`) as the creator ID, so every profile lookup and live check hit a junk URL — "No profile found" and permanently offline. URLs are now cleaned to the username for all platforms, and the Chaturbate plugin also accepts URL-shaped identifiers (existing creators self-heal, no re-add needed).
- **Live status flapped / stalled.** Two monitoring fixes: the scheduler now counts in-flight checks against its concurrency cap (a burst of hung checks used to move every monitor into "checking" and stall the whole monitor for 10+ minutes — a creator added mid-stall waited 10m41s for its first check), and every live check has a 90s hard ceiling after which it's treated as degraded instead of wedging the queue forever. Chaturbate checks now report "unreachable" (unknown) instead of offline on transport errors and challenge pages, so a network blip no longer flips a live creator to offline.

## 1.1.2

### Fixed

- **Window opens off-screen ("running in the taskbar but the window never appears")** — closing Rekordly while it was minimized saved Windows' parked off-screen window coordinates (e.g. −25600 px); every later launch restored the window outside the monitor. The saved position is now validated against the connected displays on both save and load, and the focus/restore path pulls an off-screen window back onto the screen. **Existing affected installs self-heal on the first launch of this version — no reinstall or manual file cleanup needed.** (Background recording was never affected; only the window.)

## 1.1.1

### Fixed

- **Stripchat recordings captured the site's promo loop as a dummy video.** Check-time stream URLs are never recordable (unsigned paths serve the promo loop); the plugin's `extractStream` is now the only URL source, record-start always re-resolves through it fresh, and degraded (site-unreachable) checks can no longer start a recording from a stale cached URL.
- Record-start hardening: typed transport/model-not-found errors, WAF blocks no longer mark live creators offline, cam-API 403 falls back to the room page's inline `__PRELOADED_STATE__` data, VR extraction unchanged.

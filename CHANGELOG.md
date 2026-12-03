# Changelog

All notable changes to the Rekordly desktop app. Versions follow the GitHub release tags (`v<version>`); the release notes for each tag are extracted from the matching section below.

## 1.1.2

### Fixed

- **Window opens off-screen ("running in the taskbar but the window never appears")** — closing Rekordly while it was minimized saved Windows' parked off-screen window coordinates (e.g. −25600 px); every later launch restored the window outside the monitor. The saved position is now validated against the connected displays on both save and load, and the focus/restore path pulls an off-screen window back onto the screen. **Existing affected installs self-heal on the first launch of this version — no reinstall or manual file cleanup needed.** (Background recording was never affected; only the window.)

## 1.1.1

### Fixed

- **Stripchat recordings captured the site's promo loop as a dummy video.** Check-time stream URLs are never recordable (unsigned paths serve the promo loop); the plugin's `extractStream` is now the only URL source, record-start always re-resolves through it fresh, and degraded (site-unreachable) checks can no longer start a recording from a stale cached URL.
- Record-start hardening: typed transport/model-not-found errors, WAF blocks no longer mark live creators offline, cam-API 403 falls back to the room page's inline `__PRELOADED_STATE__` data, VR extraction unchanged.

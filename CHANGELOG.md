# Changelog

All notable changes to the Rekordly desktop app. Versions follow the GitHub release tags (`v<version>`); the release notes for each tag are extracted from the matching section below (`scripts/extractReleaseNotes.mjs` matches the exact `## <version>` heading). This is the single changelog — history back to 0.1.0 lives here too.

## 1.1.7

_Released 2027-01-01._

### Fixed

- **Moving recording files away no longer destroys your Library entries ([#5](https://github.com/akashbroo007/Rekordly/issues/5)).** The startup reconcile pass used to **hard-delete** the database row of every recording whose file was missing from disk. Copying files to a backup or external drive and launching the app permanently removed them from the Library — copying the files back brought nothing back, because the metadata was gone. Now a missing file only marks the row as hidden (`missing_at`) and keeps everything: title, creator, tags, notes, watch progress. When the file returns to its original path, the next reconcile pass clears the marker and the recording is visible and playable again automatically. Completed rows with no file path are also hidden instead of showing up as dead cards that silently fail to play.
- **Folder scan now re-links recordings instead of importing duplicates.** Scanner results gained a `relinked` count (shown in the "Folder Scan Complete" toast). A file found in the recordings folder whose name matches a hidden/missing row is linked back to that row — same metadata, no duplicate card — and orphan files are still imported as before.
- **Recording resume reuses the existing row.** Reviving a recording whose row was hidden no longer creates a second Library entry.
- **Stripchat now records the highest compatible resolution ([#6](https://github.com/akashbroo007/Rekordly/issues/6)).** The plugin recorded whatever variant the headless browser player happened to request, and its small viewport usually made that 720p — even when 1080p or "Best" was selected, so a file named 1080p contained 1280x720 video. The plugin now fetches the stream's master playlist itself, ranks its variants (H.264 preferred — AV1/HEVC break recording and playback on many systems — then the original `source` stream, then highest resolution, then bandwidth), signs the best variant with the captured `pkey`/`psch`, and verifies it really is a live media playlist before recording. The other variants are exposed as quality options, so the chosen quality is what actually gets recorded.

### Changed

- Database migration `0014_recording_missing_marker` adds `recordings.missing_at` (applied automatically on first launch; existing installs self-migrate).
- Added test suites (Vitest) for the Library reconcile/re-link behavior (`apps/desktop/src/main/ipc/media-sync.test.ts`, `library-scan.test.ts`) and for Stripchat master-playlist variant selection (`plugins/stripchat/src/playlist.test.ts`).

## 1.1.6

_Released 2026-12-19._

### Fixed

- **Tango plugin failed to install with "Failed to load plugin entry" ([#3](https://github.com/akashbroo007/Rekordly/issues/3)).** The app copies an installed plugin folder without its `node_modules`, so a plugin that needs `@rekordly/plugin-sdk` could not find it at load time. The plugin loader now supplies the app's own SDK to every plugin, so a folder install works with no bundled dependencies. The Tango download (`tango-0.1.0.zip`) is also rebuilt as one self-contained file. **Reinstall Tango from the zip or folder to replace an old broken copy.**
- **Chaturbate recordings failed with 403 ([#4](https://github.com/akashbroo007/Rekordly/issues/4)).** Chaturbate's live CDN now serves the stream only over HTTP/2, and ffmpeg cannot fetch over HTTP/2. The local stream proxy now relays the whole stream — master playlist, media playlists and segments — from the CDN over HTTP/2 to ffmpeg over local HTTP. Audio and video stay in one file. The proxy failure path now throws a clear error instead of retrying an unusable direct CDN URL.
- Plugin load error messages now include the reason in brackets, e.g. `Failed to load plugin entry: ... (Cannot find module './http')`, so a broken plugin is easier to diagnose.

### Changed

- Documentation links now point to the single root [`CHANGELOG.md`](CHANGELOG.md). The duplicate changelog and agent notes under `docs/` are removed.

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

## 1.1.0

_Released 2026-10-25._

### Added

- Master "Record All Live": one click records every creator that is live
  right now. Lives in the Creators page header (with the live count), the
  + New menu and the command palette. Reuses the per-creator Record dialog's
  option model — stream type, quality, duration, split — with a checklist of
  the live creators (creators already recording render locked out). The batch
  starts sequentially with per-creator progress and outcomes (started /
  skipped / failed); one creator failing never aborts the rest, and a VR
  stream-type pick never reaches plugins without VR support.
- The "record this creator now" path now shares one implementation across
  the Record dialog, Telegram taps and the batch, closing the missing
  duplicate-session guard on the dialog's IPC path.

### Fixed

- Stop / Cancel no longer freezes the app: capture tree kills run through an
  async taskkill with a handle-kill deadline fallback (the old sync kill
  blocked the main thread per cancel — "Stop All" on N recordings stacked N
  blocking kills).
- App-suspension blocker held while any capture is recording/preparing —
  Windows no longer suspends the laptop under running recordings; suspend
  and resume are logged, and the new event-loop lag probe classifies
  suspension-sized drifts.
- Background plumbing errors no longer pop Electron's fatal dialog —
  uncaughtException / unhandledRejection nets log and continue; stdin EPIPE
  on already-stopped capture and download children is handled.
- Add Creator is idempotent against double-submits (the plugin_id +
  external_id unique race used to surface a raw constraint error).
- Storage sync and prune walks moved off the main loop; resource monitors
  drop to a 10s cadence with a single active recording (was 5s); ffprobe
  container names are comma-trimmed and thumbnail/frame extraction errors
  report the stderr tail instead of the banner.

## 1.0.1

_Released 2026-10-22._

### Fixed

- Settings → Recording: editing the recording-only controls (output directory,
  default quality, max concurrent, retries, thumbnails, metadata, verify,
  naming template) no longer left the Save button permanently disabled —
  the dirty check ignored the recording settings draft. Edits made before the
  settings loaded are also no longer silently dropped.

## 1.0.0

_Released 2026-10-21._

The first stable release. Rekordly is feature-complete for its core
mission — record livestreams, monitor creators, organize the library,
manage downloads, uploads, and plugins — and hardened for daily use.

### Added

- Redesigned app shell: a new top bar with status chips (recording,
  monitoring, disk space, updater — materializing only while relevant),
  a quick-search trigger, a New button, and a Help menu replaces the
  old toolbar.
- Sidebar refinement: accent-bar active state, static count badges,
  Settings pinned above the bottom hairline.
- OLED true-black dark theme: pure neutral-gray surfaces above
  #000000, WCAG-AA-checked text ramp, and disciplined accent use
  (primary button, active nav, progress, focus ring only).
- A shared dropdown system in the UI kit — select, multi-select,
  combobox, and menus on a custom listbox core — replaces every native
  select; a typecheck gate (check-native-selects.mjs) keeps native
  selects out of the renderer.
- Privacy modes card in Settings alongside the page-toolbar toggle.

### Fixed

- Menus, selects, and popovers opened inside modal dialogs no longer
  treat panel clicks as outside-dismissals or render the dialog inert
  (workspace overrides pin a single copy of
  react-dismissable-layer/react-focus-scope).

### Changed

- Website: hero animation cleanup, refreshed 404 page, content and
  style touch-ups.

## 0.2.0

_Released 2026-10-19._

### Added

- Dedicated Downloads page: an add-download bar, grouped rows with
  pause/resume/retry, a filterable summary strip, and an "Open in library"
  handover that lands on the Library's Downloads tab and plays the finished
  file in the built-in player.
- Privacy mode: a one-toggle blur across the Library, Recordings, and Uploads
  pages (thumbnails, titles, failure reasons, share links) for safe screen
  sharing; the toggle lives in every page toolbar.
- Tango Live (tango.me) plugin — the first Marketplace-only plugin. Ships as a
  self-contained zip from rekordly.in instead of riding inside the installer;
  the site marketplace gains Bundled/Marketplace filters and install-a-zip
  steps.
- Bundled plugins can declare an icon (`manifest.icon`); the Plugins page
  tile/card/row render the plugin's own logo through the local media protocol
  instead of a favicon chain.
- In-app bug reporting, a GitHub-driven public roadmap, and Pro licensing
  (website v1 reboot shipped mid-cycle and nests in this release).
- The update notification's "What's new" button now opens the matching
  release-notes page on GitHub.

### Changed

- Website SEO/content refresh: sharper titles and descriptions ("Free Stream &
  Cam Site Recorder for Windows"), keyword FAQs, new blog posts, navbar
  reorder, sitemap update.

## 0.1.1 – 0.1.4

_Interim patch releases, 2026._

- Platform plugin expansion (including the Camsoda plugin) and the platform
  guides shipped across these patch releases.
- Recorder: fragmented-MP4 HLS (segments named `*.hls.fmp4`) is now accepted by
  the direct-ffmpeg capture path (`-extension_picky 0`); ffmpeg's HLS demuxer
  previously rejected such segment URLs before reading a single segment.
  Generic capability — no platform knowledge involved. Shipped with the
  vendored-ffmpeg blank-recording fixes in v0.1.4.
- Full per-version details live on the GitHub Releases page:
  https://github.com/akashbroo007/Rekordly/releases

## 0.1.0

_Released 2026-08-01._

### Added

- Dashboard with real-time stats
- Creator management with CRUD, tags, collections, import/export
- Plugin system with SDK, loader, and example plugin
- Monitoring engine with scheduler and browser pool
- Recording engine with yt-dlp and FFmpeg integration
- Library with 4 view modes, search, sort, filtering
- Download manager with queue, pause/resume/retry
- Upload manager with provider registration
- Settings with categorized sections (General, Appearance, Recording, Downloads, Plugins, Notifications, Performance, Developer)
- Analytics dashboard with charts and statistics
- Logs viewer with search, filtering, and log levels
- Active recordings page with progress tracking
- Notification center with real-time events
- Command palette (Ctrl+K)
- Custom title bar and sidebar
- Status bar with system stats
- Dark theme
- Electron Builder packaging (Windows installer + portable)
- Auto-update service architecture
- SQLite database with Drizzle ORM
- Typed IPC between renderer and main process

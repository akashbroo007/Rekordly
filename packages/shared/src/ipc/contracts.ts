/**
 * Typed IPC contract between renderer (preload bridge) and main process.
 * Every call is typed; the renderer never touches Electron APIs directly.
 */

import type { StreamObject } from '../stream';
export type { StreamObject } from '../stream';

export const IPC_CHANNELS = {
  appGetInfo: 'app:get-info',
  appGetSystemStats: 'app:get-system-stats',
  appGetProcessStats: 'app:get-process-stats',
  appGetNetworkStats: 'app:get-network-stats',
  appGetHardwareProfile: 'app:get-hardware-profile',
  appGetPaths: 'app:get-paths',
  appOpenPath: 'app:open-path',
  appOpenUrl: 'app:open-url',
  appExtractFrame: 'app:extract-frame',
  appCopyImage: 'app:copy-image',
  appSaveImage: 'app:save-image',
  appGetMediaInfo: 'app:get-media-info',
  appFindSubtitle: 'app:find-subtitle',
  appPickSubtitle: 'app:pick-subtitle',
  appProbeNetworkStream: 'app:probe-network-stream',
  logsWrite: 'logs:write',
  logsList: 'logs:list',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:is-maximized',
  windowMaximizedChanged: 'window:maximized-changed',

  settingsGetAll: 'settings:get-all',
  settingsSet: 'settings:set',
  settingsReset: 'settings:reset',
  settingsValidate: 'settings:validate',
  settingsImport: 'settings:import',
  settingsExport: 'settings:export',

  pluginsList: 'plugins:list',
  pluginsEnable: 'plugins:enable',
  pluginsDisable: 'plugins:disable',
  pluginsRemove: 'plugins:remove',
  pluginsUpdate: 'plugins:update',
  pluginsInstall: 'plugins:install',
  pluginsDiagnostics: 'plugins:diagnostics',
  pluginsHealth: 'plugins:health',
  pluginsSettingsGet: 'plugins:settings-get',
  pluginsSettingsSchema: 'plugins:settings-schema',
  pluginsSettingsSet: 'plugins:settings-set',
  pluginsEvent: 'plugins:event',

  notificationsList: 'notifications:list',
  notificationsMarkRead: 'notifications:mark-read',
  notificationsMarkAllRead: 'notifications:mark-all-read',
  notificationsUnreadCount: 'notifications:unread-count',
  notificationsDismiss: 'notifications:dismiss',
  notificationsEvent: 'notifications:event',

  creatorsList: 'creators:list',
  creatorsGet: 'creators:get',
  creatorsCreate: 'creators:create',
  creatorsUpdate: 'creators:update',
  creatorsRemove: 'creators:remove',
  creatorsSearch: 'creators:search',
  /** ponytail: upstream profile lookup (displayName/avatar) via the plugin. */
  creatorsLookup: 'creators:lookup',
  creatorsSetFavorite: 'creators:set-favorite',
  creatorsSetAutoRecord: 'creators:set-auto-record',
  creatorsSetUseProxy: 'creators:set-use-proxy',
  proxyGetStatus: 'proxy:get-status',
  proxyStart: 'proxy:start',
  proxyTest: 'proxy:test',
  proxyGetNetworkMode: 'proxy:get-network-mode',
  proxyEvent: 'proxy:event',
  creatorsGetTags: 'creators:get-tags',
  creatorsCreateTag: 'creators:create-tag',
  creatorsRemoveTag: 'creators:remove-tag',
  creatorsRenameTag: 'creators:rename-tag',
  creatorsAddTag: 'creators:add-tag',
  creatorsRemoveTagFromCreator: 'creators:remove-tag-from-creator',
  creatorsListCreatorTags: 'creators:list-creator-tags',
  creatorsGetCollections: 'creators:get-collections',
  creatorsCreateCollection: 'creators:create-collection',
  creatorsRemoveCollection: 'creators:remove-collection',
  creatorsExportJson: 'creators:export-json',
  creatorsExportCsv: 'creators:export-csv',
  creatorsImportJson: 'creators:import-json',
  creatorsImportCsv: 'creators:import-csv',
  creatorsBulkFavorite: 'creators:bulk-favorite',
  creatorsBulkSetAutoRecord: 'creators:bulk-set-auto-record',
  creatorsBulkRemove: 'creators:bulk-remove',
  creatorsBulkAddTag: 'creators:bulk-add-tag',
  creatorsGetAllTagAssignments: 'creators:get-all-tag-assignments',
  creatorsStats: 'creators:stats',

  recordingsList: 'recordings:list',
  recordingsRecent: 'recordings:recent',
  recordingsCountByStatus: 'recordings:count-by-status',

  monitoringStart: 'monitoring:start',
  monitoringStop: 'monitoring:stop',
  monitoringPause: 'monitoring:pause',
  monitoringResume: 'monitoring:resume',
  monitoringGetStatus: 'monitoring:get-status',
  monitoringGetJobs: 'monitoring:get-jobs',
  monitoringGetDashboard: 'monitoring:get-dashboard',
  monitoringAddCreator: 'monitoring:add-creator',
  monitoringRemoveCreator: 'monitoring:remove-creator',
  monitoringEvent: 'monitoring:event',

  recordingStart: 'recording:start',
  recordingStartForCreator: 'recording:start-for-creator',
  recordingStartAllLive: 'recording:start-all-live',
  recordingPause: 'recording:pause',
  recordingResume: 'recording:resume',
  recordingCancel: 'recording:cancel',
  recordingRetry: 'recording:retry',
  recordingRestart: 'recording:restart',
  recordingRemoveJob: 'recording:remove-job',
  recordingClearFailed: 'recording:clear-failed',
  recordingGetJobs: 'recording:get-jobs',
  recordingGetSettings: 'recording:get-settings',
  recordingSetSettings: 'recording:set-settings',
  recordingEvent: 'recording:event',

  dashboardGetStats: 'dashboard:get-stats',

  // --- Library (Phase 8) ---
  librarySearch: 'library:search',
  libraryCount: 'library:count',
  libraryGetRecording: 'library:get-recording',
  librarySetFavorite: 'library:set-favorite',
  librarySetNotes: 'library:set-notes',
  libraryGetTags: 'library:get-tags',
  libraryCreateTag: 'library:create-tag',
  libraryRenameTag: 'library:rename-tag',
  libraryRemoveTag: 'library:remove-tag',
  libraryAddTag: 'library:add-tag',
  libraryRemoveTagFromRecording: 'library:remove-tag-from-recording',
  libraryListRecordingTags: 'library:list-recording-tags',
  libraryBulkFavorite: 'library:bulk-favorite',
  libraryBulkAddTag: 'library:bulk-add-tag',
  libraryBulkRemoveTag: 'library:bulk-remove-tag',
  libraryBulkDelete: 'library:bulk-delete',
  libraryBulkMove: 'library:bulk-move',
  libraryGetCollections: 'library:get-collections',
  libraryCreateCollection: 'library:create-collection',
  libraryRenameCollection: 'library:rename-collection',
  libraryRemoveCollection: 'library:remove-collection',
  libraryRevealInExplorer: 'library:reveal-in-explorer',
  libraryOpenFile: 'library:open-file',
  libraryCopyPath: 'library:copy-path',
  libraryDeleteFile: 'library:delete-file',
  libraryVerifyFile: 'library:verify-file',
  libraryRefreshMetadata: 'library:refresh-metadata',
  libraryRegenerateThumbnails: 'library:regenerate-thumbnails',
  libraryScanFolder: 'library:scan-folder',

  // --- Editor (built-in trim/cut/concat, Phase 10) ---
  editorTrim: 'editor:trim',
  editorCut: 'editor:cut',
  editorConcat: 'editor:concat',
  editorTimeline: 'editor:timeline',
  editorExtractAudio: 'editor:extract-audio',
  editorDetectSilence: 'editor:detect-silence',
  editorCancelExport: 'editor:cancel-export',
  editorExportProgress: 'editor:export-progress',

  // --- Downloads (Phase 9) ---
  downloadsList: 'downloads:list',
  downloadsGet: 'downloads:get',
  downloadsAdd: 'downloads:add',
  downloadsRemove: 'downloads:remove',
  downloadsPause: 'downloads:pause',
  downloadsResume: 'downloads:resume',
  downloadsCancel: 'downloads:cancel',
  downloadsRetry: 'downloads:retry',
  downloadsSetPriority: 'downloads:set-priority',
  downloadsPauseAll: 'downloads:pause-all',
  downloadsResumeAll: 'downloads:resume-all',
  downloadsClearCompleted: 'downloads:clear-completed',
  downloadsClearFailed: 'downloads:clear-failed',
  downloadsRetryAll: 'downloads:retry-all',
  downloadsCountByStatus: 'downloads:count-by-status',
  downloadsBulkRemove: 'downloads:bulk-remove',
  downloadsBulkRetry: 'downloads:bulk-retry',
  downloadsProbe: 'downloads:probe',
  downloadsEvent: 'downloads:event',

  // --- Uploads (Phase 9) ---
  uploadsList: 'uploads:list',
  uploadsGet: 'uploads:get',
  uploadsAdd: 'uploads:add',
  uploadsRemove: 'uploads:remove',
  uploadsPause: 'uploads:pause',
  uploadsResume: 'uploads:resume',
  uploadsCancel: 'uploads:cancel',
  uploadsRetry: 'uploads:retry',
  uploadsClearCompleted: 'uploads:clear-completed',
  uploadsClearFailed: 'uploads:clear-failed',
  uploadsCountByStatus: 'uploads:count-by-status',
  uploadsPickFile: 'uploads:pick-file',
  uploadsProviders: 'uploads:providers',
  uploadsProvidersMeta: 'uploads:providers-meta',
  uploadsTestProvider: 'uploads:test-provider',
  uploadsConnectGoogleDrive: 'uploads:connect-google-drive',
  uploadsEvent: 'uploads:event',

  pushTest: 'push:test',
  pushDetectTelegramChatId: 'push:detect-telegram-chat-id',

  automationRunForRecording: 'automation:run-for-recording',

  // --- In-app updates (electron-updater via GitHub Releases) ---
  updatesGetStatus: 'updates:get-status',
  updatesCheck: 'updates:check',
  updatesDownload: 'updates:download',
  updatesInstall: 'updates:install',
  updatesEvent: 'updates:event',

  // --- Session Capture (DVR with a viewfinder) ---
  sessionCaptureGetStatus: 'session-capture:get-status',
  sessionCaptureListTargets: 'session-capture:list-targets',
  sessionCaptureAddTarget: 'session-capture:add-target',
  sessionCaptureRemoveTarget: 'session-capture:remove-target',
  sessionCaptureSetTargetEnabled: 'session-capture:set-target-enabled',
  sessionCaptureOpenRoom: 'session-capture:open-room',
  sessionCaptureCloseRoomView: 'session-capture:close-room-view',
  sessionCaptureStart: 'session-capture:start',
  sessionCaptureStop: 'session-capture:stop',
  sessionCaptureStartShare: 'session-capture:start-share',
  sessionCaptureListScreenSources: 'session-capture:list-screen-sources',
  sessionCaptureConsentSet: 'session-capture:consent-set',
  sessionCaptureGetGpuMode: 'session-capture:get-gpu-mode',
  sessionCaptureSetGpuMode: 'session-capture:set-gpu-mode',
  sessionCaptureEvent: 'session-capture:event',

  // --- Storage (Phase 9) ---
  storageGetStats: 'storage:get-stats',
  storageScan: 'storage:scan',
  storageCleanup: 'storage:cleanup',
  storageGetLargestRecordings: 'storage:get-largest-recordings',
  storageGetLargestFolders: 'storage:get-largest-folders',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  electron: string;
  chrome: string;
  node: string;
}

// --- App: image/frame helpers (player screenshots) ---------------------------

export interface AppExtractFrameRequestDto {
  filePath: string;
  seconds: number;
}

export interface AppExtractFrameResultDto {
  /** `data:image/png;base64,…` — full-resolution PNG of the frame. */
  dataUrl: string;
}

export interface AppCopyImageRequestDto {
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…`. */
  dataUrl: string;
}

export interface AppSaveImageRequestDto {
  dataUrl: string;
  suggestedName: string;
}

export interface AppSaveImageResultDto {
  canceled: boolean;
  filePath?: string | null;
}

/** Probed media facts for the player's stats-for-nerds overlay. */
export interface AppMediaInfoDto {
  duration: number;
  resolution: string;
  videoCodec: string;
  audioCodec: string;
  bitrate: number;
  fps: number;
}

export interface AppSubtitleResultDto {
  /** `data:text/vtt;base64,…` — SRT sidecars are converted to VTT. */
  dataUrl: string;
}

/** Result of the user picking a subtitle file through the native open dialog. */
export interface AppPickSubtitleResultDto {
  canceled: boolean;
  /** Original file name ("movie.en.srt") for the track label. */
  fileName?: string;
  /** `data:text/vtt;base64,…` — .srt/.ass/.vtt uploads are normalized to VTT. */
  dataUrl?: string;
  /** True when the file came in as a plain-text subtitle (converted client-side). */
  converted?: boolean;
}

/** Player-side probe of a network stream URL (VLC "Open Network Stream"). */
export interface NetworkStreamProbeDto {
  /** 'hls' = .m3u8 playlist (needs the MSE player), 'direct' = plain progressive media. */
  engine: 'hls' | 'direct';
  title?: string;
  /** True when the playlist/manifest looks like a live stream (EVENT playlist, no ENDLIST). */
  live?: boolean;
  /** MIME type of the probe response, when reported. */
  contentType?: string;
}

export interface SystemStats {
  cpuUsage: number;
  memoryRss: number;
  memoryTotal: number;
  /** Free bytes on the drive hosting the recordings vault (null when unavailable). */
  diskFreeBytes: number | null;
  /** Total bytes of that drive (null when unavailable). */
  diskTotalBytes: number | null;
  /** CPU usage of child processes (yt-dlp/ffmpeg) as percentage. */
  childCpuUsage: number;
  /** Memory RSS of child processes in bytes. */
  childMemoryBytes: number;
  /** Number of active recording jobs (queued/preparing/recording/paused). */
  activeRecordings: number;
  /** Network download speed in bytes/s. */
  networkDownloadSpeed: number;
  /** Network upload speed in bytes/s. */
  networkUploadSpeed: number;
}

/** Per-child-process resource metrics. */
export interface ChildProcessStats {
  pid: number;
  type: 'yt-dlp' | 'ffmpeg' | 'chromium';
  cpuPercent: number;
  memoryBytes: number;
}

/** Aggregated child process metrics. */
export interface ProcessStats {
  totalCpuPercent: number;
  totalMemoryBytes: number;
  processCount: number;
  processes: ChildProcessStats[];
}

/** Network bandwidth metrics. */
export interface NetworkStats {
  downloadSpeed: number;
  uploadSpeed: number;
}

/** Overall hardware capability tier detected on first launch. */
export type HardwareTier = 'low' | 'moderate' | 'high';

/** Auto-detected machine profile used to recommend Low-Resource Mode. */
export interface HardwareProfileDto {
  cpuModel: string;
  cpuCores: number;
  totalMemoryBytes: number;
  /** Physical disk medium of the recordings drive, when detectable. */
  diskType: 'ssd' | 'hdd' | 'unknown';
  freeDiskBytes: number;
  tier: HardwareTier;
  /** True when the machine would benefit from Low-Resource Mode. */
  recommendedLowResourceMode: boolean;
}

/** Main-process managed directory layout (File Storage). */
export interface AppPaths {
  userData: string;
  logsDir: string;
  recordingsDir: string;
  cacheDir: string;
  tempDir: string;
  pluginsDir: string;
  dbPath: string;
}

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  scope: string;
  level: LogLevel;
  message: string;
  time: number;
  data?: Record<string, unknown>;
}

// --- Settings ---------------------------------------------------------------

export interface AppSettings {
  recordingsDir: string;
  checkIntervalSeconds: number;
  theme: 'dark' | 'light';
  notificationsEnabled: boolean;
  desktopNotificationsEnabled: boolean;
  logLevel: LogLevel;
  /** Master kill-switch: pauses ALL auto-recording (per-creator flags stay). */
  autoRecordPaused: boolean;
  /** Skip auto-recording when free disk space drops below this (GB, 0 = off). */
  autoRecordMinFreeDiskGb: number;
  /** Whether the storage warning on first auto-record enable was acknowledged. */
  autoRecordWarningAcknowledged: boolean;
  /** Split auto-recordings into parts every N minutes (0 = single file). */
  autoRecordSegmentMinutes: number;
  /** Hide to the system tray instead of quitting when the window is closed. */
  closeToTray: boolean;
  /** Start with the main window hidden (monitoring runs in the background). */
  startMinimized: boolean;
  /** Launch Rekordly automatically on system login. */
  launchAtStartup: boolean;
  /** Show a notification when a recording completes successfully. */
  notifyCompletion: boolean;
  /** Show a notification when a recording fails. */
  notifyFailures: boolean;
  /** Show warnings and non-critical notifications. */
  notifyWarnings: boolean;
  /** How long toast notifications stay visible (ms). */
  toastDurationMs: number;
  /** Maximum number of simultaneous generic downloads. */
  maxConcurrentDownloads: number;
  /** Maximum number of simultaneous cloud uploads. */
  maxConcurrentUploads: number;
  /** Global download speed cap in bytes/s. 0 = unlimited. */
  downloadBandwidthLimit: number;
  /** Root folder for generic downloads; each website gets its own subfolder. */
  downloadsDir: string;
  /** Caps recordings/downloads to 1 concurrent job and disables UI animations. */
  lowResourceMode: boolean;
  /** Whether the first-launch welcome + guided tour has been completed. */
  onboardingCompleted: boolean;
  /** ponytail: latched once any creator's secure-proxy flag is enabled —
   * controls the conditional "Secure Proxy" nav item. Visibility only. */
  secureProxyUsed: boolean;
  /**
   * ponytail: compression preset for quality-selected recordings (the
   * background transcode that produces "(480p)" files). 'quality' favors
   * fidelity, 'size' trades a little quality for much smaller files.
   */
  recordingCompression: 'quality' | 'balanced' | 'size';
  /** Upload provider configuration (credentials, defaults). */
  uploadProviders: UploadProvidersSettings;
  /**
   * Push notifications to phone/chat apps — "X is live, recording started"
   * on the user's phone. Discord webhook and/or Telegram bot chat.
   */
  pushNotifications: PushNotificationsSettings;
  /**
   * Post-recording automation: a simple ordered pipeline applied to every
   * finished recording — tag it, compress it, move it, upload it, delete it.
   */
  autoActions: AutoActionsSettings;
}

export interface PushNotificationsSettings {
  /** Master switch for all push channels. */
  enabled: boolean;
  /** Push when a monitored creator goes live. */
  notifyOnLive: boolean;
  /** Push when a recording starts (auto or manual). */
  notifyOnRecordingStarted: boolean;
  /** Push when a recording finishes successfully. */
  notifyOnCompleted: boolean;
  /** Push when a recording fails. */
  notifyOnFailed: boolean;
  /** Push when a cloud upload finishes. */
  notifyOnUploadCompleted: boolean;
  /** Discord incoming-webhook URL. Empty = channel disabled. */
  discordWebhookUrl: string;
  /** Telegram bot token from @BotFather. Empty = channel disabled. */
  telegramBotToken: string;
  /** Telegram chat id (@userinfobot, or the numeric id from a test push). */
  telegramChatId: string;
}

/**
 * Post-recording automation. Steps run in a fixed, safe order:
 * tag → compress → move → upload → delete-after-upload.
 * Every step is independently optional.
 */
export interface AutoActionsSettings {
  /** Master switch — nothing runs when false. */
  enabled: boolean;
  /** Automatically add this tag to new recordings (empty = skip). */
  tagNewRecordings: string;
  /** Re-encode finished recordings to save space (0 = skip). */
  compress: {
    enabled: boolean;
    /** Only compress files larger than this (MB). */
    minSizeMb: number;
  };
  /** Move finished recordings into this folder (empty = skip). */
  moveToFolder: string;
  /** Upload every finished recording to this provider id (empty = skip). */
  uploadProviderId: string;
  /** Delete the local file once its upload completes (needs an upload target). */
  deleteAfterUpload: boolean;
}

export interface UploadProvidersSettings {
  defaultProvider: string;
  gofile?: { enabled: boolean; token?: string };
  mixdrop?: { enabled: boolean; email?: string; apiKey?: string };
  'google-drive'?: { enabled: boolean; clientId?: string; clientSecret?: string; refreshToken?: string };
  catbox?: { enabled: boolean; userhash?: string };
}

export interface SettingsValidationResult {
  valid: boolean;
  errors: string[];
}

// --- Secure Proxy -------------------------------------------------------------

export interface ProxyStatusDto {
  state: 'idle' | 'downloading' | 'connecting' | 'active' | 'error';
  message?: string;
}

export interface ProxyTestResultDto {
  /** Apparent public IP as seen through the proxy exit node. */
  ip: string;
  /** Round-trip time of the probe in milliseconds. */
  latencyMs: number;
}

export interface ProxyNetworkModeDto {
  /** A system-level VPN (e.g. Cloudflare WARP) is active on this machine. */
  systemVpnDetected: boolean;
  /** Product name when identified (e.g. "Cloudflare WARP"). */
  product?: string;
}

// --- Plugins ----------------------------------------------------------------

export type PluginStateDto =
  | 'installed'
  | 'loading'
  | 'loaded'
  | 'initializing'
  | 'ready'
  | 'error'
  | 'disabled'
  | 'uninstalled';

export interface PluginErrorDto {
  code: string;
  message: string;
}

export interface PluginHealthDto {
  healthy: boolean;
  message?: string;
  latencyMs?: number;
  checkedAt?: string;
}

export interface PluginInfoDto {
  id: string;
  name: string;
  version: string;
  description?: string;
  author: string;
  license?: string;
  homepage?: string;
  setupHint?: string;
  /** Loadable URL of the plugin's bundled icon (sf-media://…), undefined when none. */
  iconUrl?: string;
  minAppVersion: string;
  state: PluginStateDto;
  enabled: boolean;
  /** Declared stream variants (e.g. ["2d","vr"]) — >1 renders the Record dialog's stream type dropdown. */
  streamTypes?: string[];
  capabilities: string[];
  permissionsRequested: string[];
  permissionsGranted: string[];
  health?: PluginHealthDto;
  lastError?: PluginErrorDto;
  installedAt: string;
  updatedAt: string;
}

export type PluginEventTypeDto =
  | 'loaded'
  | 'enabled'
  | 'disabled'
  | 'failed'
  | 'updated'
  | 'installed'
  | 'removed'
  | 'unloaded'
  | 'health-changed';

export interface PluginEventDto {
  type: PluginEventTypeDto;
  pluginId: string;
  version?: string;
  error?: PluginErrorDto;
  healthy?: boolean;
}

export interface SettingDefDto {
  key: string;
  type: 'text' | 'password' | 'number' | 'boolean' | 'select' | 'guide';
  label: string;
  description?: string;
  defaultValue?: string | number | boolean;
  options?: readonly { value: string; label: string }[];
  required?: boolean;
  /** Ordered instructions rendered for settings of type 'guide'. */
  steps?: readonly string[];
}

export interface PluginDiagnosticsDto {
  id: string;
  state: PluginStateDto;
  version: string;
  entry: string;
  installPath: string;
  dataDir: string;
  healthy: boolean;
  lastError?: PluginErrorDto;
  lastHealthCheck?: string;
}

// --- Creators ---------------------------------------------------------------

export interface CreatorDto {
  id: string;
  pluginId: string;
  externalId: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  profileUrl?: string | null;
  isFavorite: boolean;
  /** ponytail: per-creator auto-record opt-in — the engine records this
   * creator's live sessions without manual action when true. */
  autoRecord: boolean;
  /** Quality used for this creator's auto-recordings ('best' | '1080p' | …). */
  autoRecordQuality: string;
  /** ponytail: per-creator secure-proxy opt-in — routes this creator's
   * plugin traffic and recording through the host's embedded proxy. */
  useProxy: boolean;
  notes?: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorTagDto {
  id: string;
  name: string;
  color?: string | null;
  createdAt: string;
}

/** ponytail: plugin-provided profile snapshot for the Add Creator form —
 * autofills displayName/username and carries the real avatar/profile url. */
export interface CreatorLookupDto {
  displayName: string;
  username: string;
  avatarUrl?: string | null;
  profileUrl?: string | null;
  bio?: string | null;
  followerCount?: number | null;
}

/** ponytail: per-creator library aggregates for the details dialog. */
export interface CreatorStatsDto {
  recordingCount: number;
  totalDurationSeconds: number;
  totalSizeBytes: number;
  lastRecordedAt?: string | null;
}

export interface CollectionDto {
  id: string;
  name: string;
  description?: string | null;
  createdAt: string;
}

export interface CreatorImportItem {
  pluginId: string;
  externalId: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  profileUrl?: string | null;
  notes?: string | null;
  tags?: string[];
}

// --- Monitoring -------------------------------------------------------------

export type MonitoringStateDto =
  | 'queued'
  | 'waiting'
  | 'checking'
  | 'live'
  | 'offline'
  | 'paused'
  | 'retrying'
  | 'failed'
  | 'disabled';

export interface MonitoringJobDto {
  id: string;
  creatorId: string;
  pluginId: string;
  state: MonitoringStateDto;
  priority: number;
  intervalMs: number;
  nextCheckAt: number;
  lastCheckAt?: number;
  lastResult?: MonitoringCheckResultDto;
  attempts: number;
  maxAttempts: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MonitoringCheckResultDto {
  isLive: boolean;
  title?: string;
  thumbnail?: string;
  viewerCount?: number;
  streamUrl?: string;
  startedAt?: string;
  checkedAt: string;
  durationMs: number;
}

export interface MonitoringDashboardDto {
  currentlyChecking: number;
  queuedJobs: number;
  liveCreators: number;
  offlineCreators: number;
  averageCheckDurationMs: number;
  nextScheduledCheck: number;
  totalJobs: number;
  activeJobs: number;
  failedJobs: number;
}

export type MonitoringEventTypeDto =
  | 'creator-checked'
  | 'creator-live'
  | 'creator-offline'
  | 'plugin-error'
  | 'authentication-failed'
  | 'retry-scheduled'
  | 'worker-started'
  | 'worker-stopped'
  | 'scheduler-started'
  | 'scheduler-stopped'
  | 'stats-updated';

export interface MonitoringEventDto {
  type: MonitoringEventTypeDto;
  creatorId?: string;
  pluginId?: string;
  jobId?: string;
  isLive?: boolean;
  error?: string;
  data?: {
    isLive: boolean;
    title?: string;
    thumbnail?: string;
    viewerCount?: number;
    streamUrl?: string;
    startedAt?: string;
    checkedAt: string;
    durationMs: number;
  };
  timestamp: string;
}

// --- Recordings -------------------------------------------------------------

export interface RecordingDto {
  id: string;
  creatorId?: string | null;
  jobId?: string | null;
  title: string;
  platformId: string;
  fileName?: string | null;
  filePath?: string | null;
  thumbnailPath?: string | null;
  status: string;
  quality?: string | null;
  resolution?: string | null;
  /** ponytail: stream variant ('vr'/'2d') — drives the player's VR controls. */
  streamType?: string | null;
  sizeBytes?: number | null;
  durationSeconds?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  bitrate?: number | null;
  fps?: number | null;
  notes?: string | null;
  isFavorite: boolean;
  /** ponytail: built-in editor — id of the recording this row was cut from (null for originals). */
  sourceRecordingId?: string | null;
  /** ponytail: built-in editor — JSON-encoded edit history. */
  editHistory?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecordingJobDto {
  id: string;
  creatorId?: string | null;
  pluginId: string;
  streamUrl: string;
  title: string;
  platformId: string;
  thumbnail?: string | null;
  quality?: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  bytesDownloaded: number;
  speed: number;
  eta: number;
  percent: number;
  error?: string | null;
  filePath?: string | null;
  thumbnailPath?: string | null;
  verified: boolean;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
}

export type RecordingEventTypeDto =
  | 'recording-queued'
  | 'recording-started'
  | 'recording-paused'
  | 'recording-resumed'
  | 'recording-completed'
  | 'recording-failed'
  | 'recording-cancelled'
  | 'recording-finalized'
  | 'verification-started'
  | 'verification-completed'
  | 'recording-segment-finished'
  /** ponytail: batch "Record All Live" heartbeat while starting many streams. */
  | 'record-all-progress';

export interface RecordingEventDto {
  type: RecordingEventTypeDto;
  jobId?: string;
  recordingId?: string;
  error?: string;
  /** Event-specific payload for the emitting handler. */
  data?: Record<string, unknown>;
  timestamp: string;
}

export interface RecordingSettingsDto {
  outputDir: string;
  defaultQuality: string;
  maxConcurrent: number;
  bandwidthLimit: number;
  retryCount: number;
  retryDelay: number;
  verifyEnabled: boolean;
  thumbnailEnabled: boolean;
  metadataEnabled: boolean;
  namingTemplate: string;
}

// --- Record All Live (master batch record) -----------------------------------

/**
 * ponytail: options for the batch "Record All Live" start — the SAME model as
 * the per-creator Record dialog (quality / duration / split / stream type),
 * applied to every selected creator. Only streamType is per-plugin-limited:
 * the main process validates the pick against each plugin's manifest and
 * falls back to 'auto' for plugins that don't declare it.
 */
export interface RecordAllLiveOptionsDto {
  durationMinutes?: number;
  quality?: string;
  segmentMinutes?: number;
  /** Stream variant pick (e.g. 'vr'); applied only to plugins that declare it. */
  streamType?: string;
  /** Explicit creator selection from the dialog checklist; omit = every live creator. */
  creatorIds?: string[];
}

/** Why a candidate was not started. */
export type RecordAllLiveSkipReasonDto =
  | 'offline-at-start'
  | 'already-recording'
  | 'no-stream-url'
  | 'not-found';

export interface RecordAllLiveOutcomeDto {
  creatorId: string;
  displayName: string;
  /** Skip reason, or the error message when the start itself failed. */
  reason?: string;
}

export interface RecordAllLiveStartedOutcomeDto {
  creatorId: string;
  displayName: string;
  jobId?: string;
}

export interface RecordAllLiveResultDto {
  started: RecordAllLiveStartedOutcomeDto[];
  skipped: RecordAllLiveOutcomeDto[];
  failed: RecordAllLiveOutcomeDto[];
}

/** Heartbeat payload for batch starts (`recordingEvent`, type `record-all-progress`). */
export interface RecordAllLiveProgressDto {
  done: number;
  total: number;
  started: number;
  skipped: number;
  failed: number;
  lastDisplayName?: string;
  lastOutcome?: 'started' | 'skipped' | 'failed';
  lastReason?: string;
}

// --- Dashboard --------------------------------------------------------------

export interface DashboardStats {
  totalCreators: number;
  totalRecordings: number;
  totalPlugins: number;
  /** Combined storage: recordings + completed downloads. */
  totalStorageBytes: number;
  recordingStorageBytes: number;
  downloadStorageBytes: number;
  successfulRecordings: number;
  failedRecordings: number;
  activeJobs: number;
  liveCreators: number;
  /**
   * ponytail: full recording-job outcome counts (completed / failed /
   * cancelled / …). The library only ever holds finished files, so failed
   * sessions were invisible to analytics — these are the real attempts.
   */
  jobStatusCounts: Record<string, number>;
}

// --- Notifications ----------------------------------------------------------

export interface NotificationDto {
  id: number;
  time: number;
  level: LogLevel;
  title: string;
  message: string;
  read: boolean;
  data?: Record<string, unknown>;
}

// --- Library (Phase 8) ------------------------------------------------------

export type LibrarySortFieldDto = 'title' | 'createdAt' | 'startedAt' | 'durationSeconds' | 'sizeBytes' | 'platformId' | 'resolution';
export type SortDirectionDto = 'asc' | 'desc';

export interface LibraryFiltersDto {
  search?: string;
  pluginId?: string;
  resolution?: string;
  minDuration?: number;
  maxDuration?: number;
  minSize?: number;
  maxSize?: number;
  status?: string;
  isFavorite?: boolean;
  collectionId?: string;
  tagIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  /**
   * ponytail: Edited tab — true = only editor outputs (source_recording_id
   * IS NOT NULL), false = only originals. Omit = both (back-compat).
   */
  isEdited?: boolean;
}

export interface LibrarySortDto {
  field: LibrarySortFieldDto;
  direction: SortDirectionDto;
}

export interface LibrarySearchResultDto {
  recordings: RecordingDto[];
  total: number;
  offset: number;
  limit: number;
}

// --- Session Capture (DVR with a viewfinder) ---------------------------------

/**
 * Acquisition ladder rung — the surface a capture is actually reading.
 * R1 public room feed · R2 free private preview · R3 group/party show ·
 * R4 guest access (behaves as R1/R3) · R5 external screen share ·
 * R6 last-resort capture of our own embedded view.
 */
export type CaptureRungDto = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6';

/** Generic room-state classification from the watcher's page/text probes. */
export type RoomStateDto = 'public' | 'private' | 'group' | 'offline' | 'unknown';

/** Who the app believes it is in the room, stamped into file metadata. */
export type ViewerRoleDto = 'spectator' | 'guest' | 'payer' | 'cowatch';

/** Per-creator persisted consent for the disclosure script. */
export type ConsentDecisionDto = 'yes' | 'no' | 'ask-later';

export interface CaptureTargetDto {
  id: string;
  /** Site host the room lives on (no scheme, no path, no tokens). */
  siteHost: string;
  /** Full room URL the embedded view loads. */
  roomUrl: string;
  displayName: string;
  enabled: boolean;
  roomState: RoomStateDto;
  /** Rung of the active/last capture for this target (null = never armed). */
  rung: CaptureRungDto | null;
  recording: boolean;
  consent: ConsentDecisionDto | 'unset';
  addedAt: string;
  lastCheckedAt?: string;
}

export interface CaptureStatusDto {
  recording: boolean;
  rung: CaptureRungDto | null;
  targetId: string | null;
  displayName: string | null;
  viewerRole: ViewerRoleDto | null;
  startedAt: number | null;
  elapsedSeconds: number;
  partIndex: number;
  outputPath: string | null;
  /** Bundled loopback audio availability for R5/R6 ('missing' → UI documents the driver). */
  screenAudio: 'available' | 'missing' | 'unknown';
  /** Consent request awaiting an answer in the renderer (null = none). */
  pendingConsent: { requestId: string; targetId: string; displayName: string; script: string; share: boolean } | null;
}

export type SessionCaptureEventTypeDto =
  | 'armed'
  | 'started'
  | 'rung-changed'
  | 'stopped'
  | 'failed'
  | 'consent-requested'
  | 'room-state';

export interface SessionCaptureEventDto {
  type: SessionCaptureEventTypeDto;
  targetId?: string;
  rung?: CaptureRungDto;
  message?: string;
  timestamp: string;
}

export interface ScreenSourceDto {
  id: string;
  name: string;
  kind: 'screen' | 'window';
}

export interface StorageStatsDto {
  totalRecordings: number;
  totalSizeBytes: number;
  /** Free disk space in bytes; null when the filesystem stats are unreadable. */
  availableBytes: number | null;
  /** Total disk capacity in bytes; null when the filesystem stats are unreadable. */
  totalBytes: number | null;
  cacheSizeBytes: number;
  logSizeBytes: number;
  tempSizeBytes: number;
  largestRecordings: { id: string; title: string; sizeBytes: number; filePath: string }[];
  largestFolders: { path: string; sizeBytes: number; fileCount: number }[];
}

// --- Editor (built-in trim/cut/concat, Phase 10) ----------------------------

/** Trim a single [startSeconds, endSeconds) window into a new library entry. */
export interface EditorTrimRequestDto {
  recordingId: string;
  startSeconds: number;
  endSeconds: number;
  /** Frame-accurate re-encode instead of fast stream copy. */
  accurate?: boolean;
  /**
   * Client-generated operation id — lets the renderer cancel this specific
   * export via `editor.cancelExport` and match its progress events.
   */
  opId?: string;
}

/** Remove `cuts` ranges; the kept segments are joined into a new entry. */
export interface EditorCutRequestDto {
  recordingId: string;
  cuts: { startSeconds: number; endSeconds: number }[];
  /** Frame-accurate re-encode instead of fast stream copy. */
  accurate?: boolean;
  /** Client-generated operation id (see EditorTrimRequestDto). */
  opId?: string;
}

/** Join recordings (in order) into a new library entry. */
export interface EditorConcatRequestDto {
  recordingIds: string[];
  title?: string;
}

/** Build (or fetch cached) filmstrip + waveform images for the editor timeline. */
export interface EditorTimelineRequestDto {
  /** Library recording — the common case (editor panel). */
  recordingId?: string;
  /**
   * ponytail: bare file path variant — the video player wants hover
   * previews for library recordings AND downloads (no recording row), so
   * the cache is keyed by file, not by recording. Exactly one of
   * recordingId/filePath must be provided.
   */
  filePath?: string;
  /** Approximate filmstrip cell count — clamped server-side to 8–60. */
  thumbCount?: number;
  /** False to skip the (slower) waveform pass — the player only needs frames. */
  includeWaveform?: boolean;
}

export interface EditorTimelineDto {
  /** sf-media:// URL of the filmstrip image (cells laid out left→right in time order). */
  stripUrl: string;
  /** sf-media:// URL of the whole-file waveform PNG, or null when the source has no audio. */
  waveformUrl: string | null;
  thumbCount: number;
}

/** Extract the (optionally ranged) audio track into a new library entry. */
export interface EditorExtractAudioRequestDto {
  recordingId: string;
  format: 'mp3' | 'm4a';
  startSeconds?: number;
  endSeconds?: number;
  /** Client-generated operation id (see EditorTrimRequestDto). */
  opId?: string;
}

/** One quiet span (dead air) detected in the source audio. */
export interface EditorSilenceSpanDto {
  startSeconds: number;
  endSeconds: number;
}

export interface EditorDetectSilenceRequestDto {
  /** Library recording (editor panel) — or a bare file path (player). */
  recordingId?: string;
  filePath?: string;
  /** Loudness threshold in dB (default -40). */
  thresholdDb?: number;
  /** Minimum span length in seconds. */
  minSeconds?: number;
}

/** Progress event for a running editor export (matched by opId). */
export interface EditorExportProgressDto {
  opId: string;
  /** Processed output seconds. */
  seconds: number;
  /** 0–100 when the total length is known. */
  percent?: number;
}

export interface EditorCancelExportRequestDto {
  opId: string;
}

// --- Downloads (Phase 9) ----------------------------------------------------

export interface DownloadQueueItemDto {
  id: string;
  url: string;
  destination: string;
  fileName: string;
  title?: string | null;
  pluginId?: string | null;
  creatorId?: string | null;
  status: string;
  /** Which engine performed the transfer: 'http' (direct file) or 'ytdlp' (site extraction). */
  engine: string;
  /** Extract audio only (MP3) instead of the full video (yt-dlp engine). */
  audioOnly: boolean;
  /** Requested quality: 'best' or a height like '1080p'. */
  quality: string;
  priority: number;
  bytesDownloaded: number;
  totalBytes: number;
  speed: number;
  eta: number;
  percent: number;
  retries: number;
  maxRetries: number;
  error?: string | null;
  /** Absolute path of the finished file (or partial .part file while downloading). */
  filePath?: string | null;
  /** Absolute path of the downloaded thumbnail image (when available). */
  thumbnailPath?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Result of probing a download URL for available qualities. */
export interface DownloadProbeResultDto {
  /** Which engine will handle this URL: direct file or site extraction. */
  engine: 'http' | 'ytdlp';
  title?: string;
  durationSeconds?: number;
  /** Available qualities, best first. For direct files this is a single entry. */
  formats: { value: string; label: string }[];
}

export type DownloadEventTypeDto =
  | 'download-queued'
  | 'download-started'
  | 'download-progress'
  | 'download-paused'
  | 'download-resumed'
  | 'download-completed'
  | 'download-failed'
  | 'download-cancelled'
  | 'download-retried';

export interface DownloadEventDto {
  type: DownloadEventTypeDto;
  downloadId: string;
  percent?: number;
  speed?: number;
  eta?: number;
  error?: string;
  timestamp: string;
}

// --- Uploads (Phase 9) ------------------------------------------------------

export interface UploadQueueItemDto {
  id: string;
  recordingId?: string | null;
  providerId: string;
  sourcePath: string;
  destinationPath?: string | null;
  status: string;
  priority: number;
  bytesUploaded: number;
  totalBytes: number;
  speed: number;
  eta: number;
  percent: number;
  retries: number;
  maxRetries: number;
  error?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type UploadEventTypeDto =
  | 'upload-queued'
  | 'upload-started'
  | 'upload-progress'
  | 'upload-completed'
  | 'upload-failed'
  | 'upload-cancelled'
  | 'upload-paused'
  | 'upload-resumed';

export interface UploadEventDto {
  type: UploadEventTypeDto;
  uploadId: string;
  percent?: number;
  speed?: number;
  eta?: number;
  error?: string;
  timestamp: string;
}

export interface UploadProviderDto {
  id: string;
  name: string;
  authenticated: boolean;
  healthy: boolean;
}

export interface UploadProviderMetaDto {
  id: string;
  name: string;
  description: string;
  requiresAccount: boolean;
  requiresApiKey: boolean;
  maxFileSize: number | null;
  storageQuota: string;
  downloadSpeed: 'unthrottled' | 'throttled';
  fileExpiry: string;
  adsOnDownload: boolean;
  pros: string[];
  cons: string[];
  setupInstructions: string[];
}

export interface ProviderCredentialsDto {
  email?: string;
  apiKey?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  token?: string;
  userhash?: string;
}

export interface ProviderConnectResultDto {
  ok: boolean;
  error?: string;
}

export interface FileVerificationResultDto {
  valid: boolean;
  exists: boolean;
  checksum?: string;
  errors: string[];
  verifiedAt: string;
}

// --- In-app updates (electron-updater) ---------------------------------------

export interface UpdateStatusDto {
  state:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  /** Newest release version when state is 'available'/'downloading'/'downloaded'. */
  version?: string;
  /** 0–100 download progress (state 'downloading'). */
  downloadPercent?: number;
  error?: string;
  /**
   * ponytail: electron-updater can only self-update the packaged NSIS
   * build — dev runs and the portable exe cannot (portable has no install
   * location to patch). False there, so the UI never asks the user to
   * "update" something that cannot.
   */
  supported: boolean;
}

/** The surface exposed to the renderer through the preload bridge. */
export interface DesktopApi {
  app: {
    getInfo(): Promise<AppInfo>;
    getSystemStats(): Promise<SystemStats>;
    getProcessStats(): Promise<ProcessStats>;
    getNetworkStats(): Promise<NetworkStats>;
    getPaths(): Promise<AppPaths>;
    /** Open a file or directory with the OS default handler (Explorer/Finder). */
    openPath(path: string): Promise<string>;
    /** Open an http/https URL in the default browser (gate CTAs etc.). */
    openUrl(url: string): Promise<void>;
    /** Detects CPU/RAM/disk profile and recommends Low-Resource Mode when weak. */
    getHardwareProfile(): Promise<HardwareProfileDto>;
    /** Grab a full-resolution frame from a local video file as a PNG data URL. */
    extractFrame(request: AppExtractFrameRequestDto): Promise<AppExtractFrameResultDto>;
    /** Write an image data URL to the OS clipboard. */
    copyImage(request: AppCopyImageRequestDto): Promise<void>;
    /** Ask the user where to save an image data URL (native Save dialog). */
    saveImage(request: AppSaveImageRequestDto): Promise<AppSaveImageResultDto>;
    /** Probe codecs/resolution/bitrate for the stats overlay. */
    getMediaInfo(request: { filePath: string }): Promise<AppMediaInfoDto>;
    /** Find a .srt/.vtt sidecar next to the video; returns a VTT data URL or null. */
    findSubtitle(request: { filePath: string }): Promise<AppSubtitleResultDto | null>;
    /** Native file picker for subtitle uploads; returns a VTT data URL or canceled. */
    pickSubtitle(): Promise<AppPickSubtitleResultDto>;
    /** Head-HTTP probe of a stream URL — detects HLS playlists vs direct media + liveness. */
    probeNetworkStream(request: { url: string }): Promise<NetworkStreamProbeDto>;
  };
  windowControls: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<boolean>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
    onMaximizedChanged(callback: (maximized: boolean) => void): () => void;
  };
  logs: {
    write(entry: LogEntry): Promise<void>;
    list(limit?: number): Promise<LogEntry[]>;
  };
  settings: {
    getAll(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
    reset(): Promise<AppSettings>;
    validate(values: unknown): Promise<SettingsValidationResult>;
    /** Opens a file picker; returns the imported settings or null on cancel. */
    importFromFile(): Promise<AppSettings | null>;
    /** Opens a save dialog; returns false on cancel. */
    exportToFile(): Promise<boolean>;
  };
  plugins: {
    list(): Promise<PluginInfoDto[]>;
    enable(id: string): Promise<PluginInfoDto>;
    disable(id: string): Promise<PluginInfoDto>;
    remove(id: string): Promise<void>;
    update(id: string): Promise<PluginInfoDto>;
    /** Opens a directory picker for a plugin folder; returns null on cancel. */
    installFromDirectory(): Promise<PluginInfoDto | null>;
    getDiagnostics(id: string): Promise<PluginDiagnosticsDto>;
    getHealth(id: string): Promise<PluginHealthDto>;
    getSettings(id: string): Promise<Record<string, unknown>>;
    getSettingsSchema(id: string): Promise<SettingDefDto[]>;
    setSettings(id: string, values: Record<string, unknown>): Promise<void>;
    onEvent(callback: (event: PluginEventDto) => void): () => void;
  };
  notifications: {
    list(): Promise<NotificationDto[]>;
    markRead(id: number): Promise<void>;
    markAllRead(): Promise<void>;
    unreadCount(): Promise<number>;
    dismiss(id: number): Promise<void>;
    onNotification(callback: (notification: NotificationDto) => void): () => void;
  };
  creators: {
    list(): Promise<CreatorDto[]>;
    get(id: string): Promise<CreatorDto | undefined>;
    create(data: {
      pluginId: string;
      externalId: string;
      username: string;
      displayName: string;
      avatarUrl?: string | null;
      profileUrl?: string | null;
      autoRecord?: boolean;
      autoRecordQuality?: string;
      useProxy?: boolean;
      notes?: string | null;
    }): Promise<CreatorDto>;
    update(id: string, patch: Partial<CreatorDto>): Promise<void>;
    remove(id: string): Promise<void>;
    search(query: string): Promise<CreatorDto[]>;
    /**
     * ponytail: resolve a creator's upstream profile (real display name +
     * avatar) via the platform plugin; null when the plugin cannot answer.
     */
    lookup(pluginId: string, externalId: string): Promise<CreatorLookupDto | null>;
    setFavorite(id: string, favorite: boolean): Promise<void>;
    setAutoRecord(id: string, enabled: boolean): Promise<void>;
    setUseProxy(id: string, enabled: boolean): Promise<void>;
    getTags(): Promise<CreatorTagDto[]>;
    createTag(name: string, color?: string): Promise<void>;
    removeTag(id: string): Promise<void>;
    renameTag(id: string, name: string): Promise<void>;
    addTag(creatorId: string, tagId: string): Promise<void>;
    removeTagFromCreator(creatorId: string, tagId: string): Promise<void>;
    listCreatorTags(creatorId: string): Promise<CreatorTagDto[]>;
    getCollections(): Promise<CollectionDto[]>;
    createCollection(name: string, description?: string): Promise<void>;
    removeCollection(id: string): Promise<void>;
    exportJson(): Promise<string>;
    exportCsv(): Promise<string>;
    importJson(data: string): Promise<{ imported: number; errors: string[] }>;
    importCsv(data: string): Promise<{ imported: number; errors: string[] }>;
    bulkFavorite(ids: string[], favorite: boolean): Promise<void>;
    bulkSetAutoRecord(ids: string[], enabled: boolean): Promise<void>;
    bulkRemove(ids: string[]): Promise<void>;
    bulkAddTag(ids: string[], tagId: string): Promise<void>;
    /** All tag assignments at once: creatorId -> its tags (for filtering/cards). */
    getAllTagAssignments(): Promise<Record<string, CreatorTagDto[]>>;
    /** Library aggregates (count/duration/size/last recorded) for one creator. */
    stats(creatorId: string): Promise<CreatorStatsDto>;
  };
  proxy: {
    getStatus(): Promise<ProxyStatusDto>;
    /** Manual (re)start — the Retry button / error recovery path. */
    start(): Promise<void>;
    /** Probe through the active proxy: exit IP + round-trip latency. */
    test(): Promise<ProxyTestResultDto>;
    /** Best-effort system VPN detection for the Secure Proxy page banner. */
    getNetworkMode(): Promise<ProxyNetworkModeDto>;
    onEvent(callback: (status: ProxyStatusDto) => void): () => void;
  };
  recordings: {
    list(limit?: number): Promise<RecordingDto[]>;
    recent(limit: number): Promise<RecordingDto[]>;
    countByStatus(): Promise<Record<string, number>>;
  };
  library: {
    search(filters: LibraryFiltersDto, sort: LibrarySortDto, offset: number, limit: number): Promise<LibrarySearchResultDto>;
    count(filters: LibraryFiltersDto): Promise<number>;
    getRecording(id: string): Promise<RecordingDto | undefined>;
    setFavorite(id: string, favorite: boolean): Promise<void>;
    setNotes(id: string, notes: string | null): Promise<void>;
    getTags(): Promise<CreatorTagDto[]>;
    createTag(name: string, color?: string): Promise<void>;
    renameTag(id: string, name: string): Promise<void>;
    removeTag(id: string): Promise<void>;
    addTag(recordingId: string, tagId: string): Promise<void>;
    removeTagFromRecording(recordingId: string, tagId: string): Promise<void>;
    listRecordingTags(recordingId: string): Promise<CreatorTagDto[]>;
    bulkFavorite(ids: string[], favorite: boolean): Promise<void>;
    bulkAddTag(ids: string[], tagId: string): Promise<void>;
    bulkRemoveTag(ids: string[], tagId: string): Promise<void>;
    bulkDelete(ids: string[]): Promise<void>;
    bulkMove(ids: string[], collectionId: string): Promise<void>;
    getCollections(): Promise<CollectionDto[]>;
    createCollection(name: string, description?: string): Promise<void>;
    renameCollection(id: string, name: string): Promise<void>;
    removeCollection(id: string): Promise<void>;
    revealInExplorer(filePath: string): Promise<void>;
    openFile(filePath: string): Promise<void>;
    copyPath(filePath: string): Promise<void>;
    deleteFile(filePath: string): Promise<void>;
    verifyFile(recordingId: string): Promise<FileVerificationResultDto>;
    refreshMetadata(recordingId: string): Promise<RecordingDto>;
    regenerateThumbnails(ids: string[]): Promise<void>;
    /** Scan the recordings output folder and import any media files not yet in the library. */
    scanFolder(): Promise<{ imported: number; skipped: number; errors: string[] }>;
  };
  editor: {
    /** Trim a selection into a new library entry (original untouched). */
    trim(request: EditorTrimRequestDto): Promise<RecordingDto>;
    /** Remove segments and join the rest into a new library entry. */
    cut(request: EditorCutRequestDto): Promise<RecordingDto>;
    /** Combine recordings in order into a new library entry. */
    concat(request: EditorConcatRequestDto): Promise<RecordingDto>;
    /** Cached filmstrip + waveform images for the editor timeline. */
    timeline(request: EditorTimelineRequestDto): Promise<EditorTimelineDto>;
    /** Extract the (optionally ranged) audio track into a new library entry. */
    extractAudio(request: EditorExtractAudioRequestDto): Promise<RecordingDto>;
    /** Detect quiet spans (dead air) in the source audio. */
    detectSilence(request: EditorDetectSilenceRequestDto): Promise<EditorSilenceSpanDto[]>;
    /** Kill a running export started with the given opId. */
    cancelExport(request: EditorCancelExportRequestDto): Promise<void>;
    onExportProgress(callback: (event: EditorExportProgressDto) => void): () => void;
  };
  monitoring: {
    start(): Promise<void>;
    stop(): Promise<void>;
    pause(creatorId: string): Promise<void>;
    resume(creatorId: string): Promise<void>;
    getStatus(): Promise<{ running: boolean; uptime: number }>;
    getJobs(): Promise<MonitoringJobDto[]>;
    getDashboard(): Promise<MonitoringDashboardDto>;
    addCreator(creatorId: string, pluginId: string, intervalMs?: number): Promise<MonitoringJobDto>;
    removeCreator(creatorId: string): Promise<void>;
    onEvent(callback: (event: MonitoringEventDto) => void): () => void;
  };
  recording: {
    start(stream: StreamObject): Promise<string>;
    startForCreator(
      creatorId: string,
      options?: {
        durationMinutes?: number;
        quality?: string;
        segmentMinutes?: number;
        /** ponytail: per-recording stream variant pick (plugin-defined, e.g. 'vr'). */
        streamType?: string;
      },
    ): Promise<string>;
    /**
     * ponytail: batch "Record All Live" — starts a recording for every
     * selected creator that is live right now (omit `creatorIds` = all live),
     * applying the same options model as `startForCreator` to each. One
     * creator failing never aborts the batch; outcomes come back split into
     * started / skipped / failed.
     */
    startAllLive(options?: RecordAllLiveOptionsDto): Promise<RecordAllLiveResultDto>;
    pause(jobId: string): Promise<void>;
    resume(jobId: string): Promise<void>;
    cancel(jobId: string): Promise<void>;
    retry(jobId: string): Promise<void>;
    restart(jobId: string): Promise<void>;
    /** Removes a finished (failed/completed/cancelled) job from the queue history. */
    removeJob(jobId: string): Promise<void>;
    /** Removes every failed job. Returns the number removed. */
    clearFailed(): Promise<number>;
    getJobs(): Promise<RecordingJobDto[]>;
    getSettings(): Promise<RecordingSettingsDto>;
    setSettings(settings: Partial<RecordingSettingsDto>): Promise<RecordingSettingsDto>;
    onEvent(callback: (event: RecordingEventDto) => void): () => void;
  };
  dashboard: {
    getStats(): Promise<DashboardStats>;
  };
  downloads: {
    list(status?: string): Promise<DownloadQueueItemDto[]>;
    get(id: string): Promise<DownloadQueueItemDto | undefined>;
    add(item: { url: string; destination: string; fileName: string; title?: string; pluginId?: string; creatorId?: string; priority?: number; audioOnly?: boolean; quality?: string }): Promise<DownloadQueueItemDto>;
    /** Inspects a URL and returns the qualities actually available for it. */
    probe(url: string): Promise<DownloadProbeResultDto>;
    remove(id: string): Promise<void>;
    pause(id: string): Promise<void>;
    resume(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    retry(id: string): Promise<void>;
    setPriority(id: string, priority: number): Promise<void>;
    pauseAll(): Promise<void>;
    resumeAll(): Promise<void>;
    clearCompleted(): Promise<void>;
    clearFailed(): Promise<void>;
    retryAll(): Promise<void>;
    countByStatus(): Promise<Record<string, number>>;
    bulkRemove(ids: string[]): Promise<void>;
    bulkRetry(ids: string[]): Promise<void>;
    onEvent(callback: (event: DownloadEventDto) => void): () => void;
  };
  uploads: {
    list(status?: string): Promise<UploadQueueItemDto[]>;
    get(id: string): Promise<UploadQueueItemDto | undefined>;
    add(item: { recordingId?: string; providerId: string; sourcePath: string; destinationPath?: string; priority?: number }): Promise<UploadQueueItemDto>;
    remove(id: string): Promise<void>;
    pause(id: string): Promise<void>;
    resume(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    retry(id: string): Promise<void>;
    clearCompleted(): Promise<void>;
    clearFailed(): Promise<void>;
    countByStatus(): Promise<Record<string, number>>;
    pickFile(): Promise<string | null>;
    providers(): Promise<UploadProviderDto[]>;
    providersMeta(): Promise<UploadProviderMetaDto[]>;
    testProvider(id: string): Promise<boolean>;
    connectGoogleDrive(clientId: string, clientSecret: string): Promise<ProviderConnectResultDto>;
    onEvent(callback: (event: UploadEventDto) => void): () => void;
  };
  storage: {
    getStats(): Promise<StorageStatsDto>;
    scan(): Promise<StorageStatsDto>;
    cleanup(options: { cache?: boolean; temp?: boolean; logs?: boolean }): Promise<void>;
    getLargestRecordings(limit: number): Promise<{ id: string; title: string; sizeBytes: number; filePath: string }[]>;
    getLargestFolders(limit: number): Promise<{ path: string; sizeBytes: number; fileCount: number }[]>;
  };
  push: {
    /**
     * Sends a test message through every configured push channel.
     * Runs even when the master switch is off; per-channel results carry
     * the failure reason so the UI can show exactly what went wrong.
     */
    test(): Promise<{
      discord: { ok: boolean; error?: string };
      telegram: { ok: boolean; error?: string };
    }>;
    /**
     * Reads the bot's recent Telegram messages and returns the chat ids
     * seen, most recent first ("Detect chat ID" in Settings).
     */
    detectTelegramChatId(token: string): Promise<string[]>;
  };
  automation: {
    /** Manually runs the automation pipeline for one recording. */
    runForRecording(recordingId: string): Promise<{ ran: string[]; errors: string[] }>;
  };
  sessionCapture: {
    getStatus(): Promise<CaptureStatusDto>;
    listTargets(): Promise<CaptureTargetDto[]>;
    addTarget(input: { url: string; displayName?: string }): Promise<CaptureTargetDto>;
    removeTarget(id: string): Promise<void>;
    setTargetEnabled(id: string, enabled: boolean): Promise<void>;
    /** Loads (or reloads) the performer's room in the embedded view. */
    openRoom(id: string): Promise<void>;
    /** Detaches the embedded room view from the window. */
    closeRoomView(): Promise<void>;
    /** Starts a capture: given target, or whatever surface the view offers. */
    start(targetId?: string): Promise<CaptureStatusDto>;
    stop(): Promise<void>;
    /** R5 — pick a screen/window source and record it 1:1. */
    startShare(sourceId?: string): Promise<CaptureStatusDto>;
    listScreenSources(): Promise<ScreenSourceDto[]>;
    /** Persists a consent answer made outside the prompt flow. */
    setConsent(targetId: string, decision: ConsentDecisionDto): Promise<void>;
    /** R6 black-frames fallback — full GPU off, applied after restart. */
    getGpuMode(): Promise<'default' | 'gpu-off'>;
    setGpuMode(mode: 'default' | 'gpu-off'): Promise<void>;
    onEvent(callback: (event: SessionCaptureEventDto) => void): () => void;
  };
  updates: {
    /** Last known update state (also pushed via onEvent). */
    getStatus(): Promise<UpdateStatusDto>;
    /** Runs a fresh GitHub-Releases check. Nothing downloads automatically. */
    check(): Promise<UpdateStatusDto>;
    /** Downloads the pending update (state must be 'available'). */
    download(): Promise<void>;
    /** Restarts the app and applies a downloaded update. */
    install(): Promise<void>;
    onEvent(callback: (status: UpdateStatusDto) => void): () => void;
  };
}

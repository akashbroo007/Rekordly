import { join } from 'node:path';
import { WebContentsView, session, type Session, type WebContentsView as WebContentsViewType, type BrowserWindow } from 'electron';
import type { Logger } from '@rekordly/shared';

/**
 * Embedded browser view — the capture surface.
 *
 * One WebContentsView on a PERSISTENT partition (`persist:session-capture`)
 * that survives relaunches: once the user logs into a site, the session
 * cookie jar keeps them logged in across launches (R1–R4 need a logged-in,
 * non-paying view of the room).
 *
 * The view does NOT need to be visible or attached for manifest interception
 * (R1–R3) — loading the room page in a detached view is enough for the site's
 * player to run and emit playlists. Visibility is only required for R6, where
 * the view is attached to the window and recorded through desktopCapturer.
 */

export const SESSION_PARTITION = 'persist:session-capture';

export interface EmbeddedViewOptions {
  logger: Logger;
  getWindow: () => BrowserWindow | null;
  /** Fired once per created view so sources can observe the webContents. */
  onWebContents?: (wc: Electron.WebContents) => void;
}

export class EmbeddedViewManager {
  private view: WebContentsViewType | null = null;
  /** Host of the page currently loaded (best-effort, tracked on navigation). */
  private currentHost: string | null = null;
  /** URL of the page currently loaded. */
  private currentUrl: string | null = null;

  constructor(private readonly options: EmbeddedViewOptions) {}

  /** The persistent session all interception runs on. */
  getSession(): Session {
    return session.fromPartition(SESSION_PARTITION);
  }

  /** Lazily creates the view. Detached by default — interception needs only this. */
  ensureView(): WebContentsViewType {
    if (this.view !== null && !this.view.webContents.isDestroyed()) return this.view;
    const view = new WebContentsView({
      webPreferences: {
        partition: SESSION_PARTITION,
        contextIsolation: true,
        sandbox: false, // TODO(decision): sandbox:false — the view must behave exactly like a normal browser tab (some cam players break under sandboxed iframes); it loads remote content only.
        nodeIntegration: false,
        webSecurity: true,
        autoplayPolicy: 'no-user-gesture-required',
        // BUG 1 source 3: the PerformanceObserver preload streams resource
        // entries to main as a third interception path.
        preload: join(__dirname, '../preload/capture.js'),
      },
    });
    const wc = view.webContents;
    this.options.onWebContents?.(wc);
    wc.setWindowOpenHandler(({ url }) => {
      // Keep the view on the room; external links die silently.
      this.options.logger.debug({ url: redactUrl(url) }, 'embedded view blocked window.open');
      return { action: 'deny' };
    });
    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url;
      try {
        this.currentHost = new URL(url).host;
      } catch {
        this.currentHost = null;
      }
    });
    wc.on('did-fail-load', (_e, code, desc, url) => {
      this.options.logger.warn({ code, desc, url: redactUrl(url) }, 'embedded view load failed');
    });
    // Escape hides the view.
    wc.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        this.detach();
      }
    });
    this.view = view;
    return view;
  }

  /** Loads (or reloads) a room URL into the view, attaching it if `attach` is set. */
  async loadRoom(url: string, attach = true): Promise<void> {
    const view = this.ensureView();
    if (attach) this.attach();
    try {
      await view.webContents.loadURL(url);
      this.options.logger.info({ url: redactUrl(url) }, 'embedded view loaded room');
    } catch (err) {
      this.options.logger.warn({ err, url: redactUrl(url) }, 'embedded view loadURL rejected (page may keep loading)');
    }
  }

  /** Attaches the view to the main window, filling its content area (R6 needs visible frames). */
  attach(): void {
    const win = this.options.getWindow();
    if (win === null || win.isDestroyed()) return;
    const view = this.ensureView();
    if (win.contentView.children.includes(view)) return;
    win.contentView.addChildView(view);
    this.resizeToWindow(win);
    // Keep bounds in sync while attached.
    if (!this.resizeHandler) {
      this.resizeHandler = (): void => {
        const w = this.options.getWindow();
        if (w !== null && !w.isDestroyed()) this.resizeToWindow(w);
      };
      win.on('resize', this.resizeHandler);
    }
  }

  detach(): void {
    const win = this.options.getWindow();
    if (this.view !== null && win !== null && !win.isDestroyed()) {
      if (win.contentView.children.includes(this.view)) {
        win.contentView.removeChildView(this.view);
      }
    }
    if (this.resizeHandler && win !== null && !win.isDestroyed()) {
      win.off('resize', this.resizeHandler);
      this.resizeHandler = null;
    }
  }

  isAttached(): boolean {
    const win = this.options.getWindow();
    return (
      this.view !== null &&
      win !== null &&
      !win.isDestroyed() &&
      win.contentView.children.includes(this.view)
    );
  }

  private resizeHandler: (() => void) | null = null;

  private resizeToWindow(win: BrowserWindow): void {
    if (this.view === null) return;
    const [w = 0, h = 0] = win.getContentSize();
    this.view.setBounds({ x: 0, y: 0, width: w, height: h });
  }

  getWebContents(): Electron.WebContents | null {
    if (this.view === null || this.view.webContents.isDestroyed()) return null;
    return this.view.webContents;
  }

  /**
   * BUG 2b: bounds of the attached view (window-content-relative DIPs), or
   * null when detached. R6's gdigrab crops to exactly this rectangle.
   */
  getViewBounds(): { x: number; y: number; width: number; height: number } | null {
    if (this.view === null || !this.isAttached()) return null;
    const b = this.view.getBounds();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  }

  get currentRoomHost(): string | null {
    return this.currentHost;
  }

  get currentRoomUrl(): string | null {
    return this.currentUrl;
  }

  destroy(): void {
    this.detach();
    if (this.view !== null && !this.view.webContents.isDestroyed()) {
      this.view.webContents.close();
    }
    this.view = null;
  }
}

/** Redacts query strings (access tokens) for every log line. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<unparseable url>';
  }
}

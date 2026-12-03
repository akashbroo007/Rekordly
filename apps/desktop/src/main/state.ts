import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from 'electron';
import type { BrowserWindow, Rectangle } from 'electron';

export interface WindowState {
  bounds: Partial<Rectangle>;
  maximized: boolean;
}

const DEFAULT_STATE: WindowState = {
  bounds: { width: 1440, height: 900 },
  maximized: false,
};

/**
 * ponytail: minimum overlap (px) with a real display for a rect to count as
 * visible. Windows parks minimized windows at large negative coordinates
 * (−32000, DPI-scaled — e.g. −25600), and getNormalBounds() faithfully
 * returns them while minimized.
 */
const MIN_VISIBLE_PX = 100;

/**
 * ponytail (v1.1.2): true when the rect is meaningfully on at least one
 * connected display. A window saved while minimized can carry off-screen
 * coordinates; restoring them puts the app "running in the taskbar but the
 * window is nowhere on screen" on every future launch.
 */
export function isRectOnAnyDisplay(rect: Partial<Rectangle>): boolean {
  const { x, y, width, height } = rect;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    return false;
  }
  return screen.getAllDisplays().some((display) => {
    const b = display.bounds;
    const overlapW = Math.min(x + width, b.x + b.width) - Math.max(x, b.x);
    const overlapH = Math.min(y + height, b.y + b.height) - Math.max(y, b.y);
    return overlapW >= MIN_VISIBLE_PX && overlapH >= MIN_VISIBLE_PX;
  });
}

export function loadWindowState(userDataPath: string): WindowState {
  const file = join(userDataPath, 'window-state.json');
  if (!existsSync(file)) {
    return DEFAULT_STATE;
  }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      bounds?: Partial<Record<keyof Rectangle, unknown>>;
      maximized?: unknown;
    };
    const num = (value: unknown): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const bounds: Partial<Rectangle> = {
      x: num(data.bounds?.x),
      y: num(data.bounds?.y),
      width: num(data.bounds?.width),
      height: num(data.bounds?.height),
    };
    const maximized = data.maximized === true;
    // ponytail (v1.1.2): self-heal state saved from a minimized window —
    // off-screen coordinates used to restore the window 25,000 px outside
    // every monitor ("running but won't open"). Drop the position; Electron
    // centers bounds without x/y on the primary display. maximized stays
    // valid either way — a maximized window ignores the position.
    if (!isRectOnAnyDisplay(bounds)) {
      return { bounds: { ...DEFAULT_STATE.bounds }, maximized };
    }
    return { bounds, maximized };
  } catch {
    return DEFAULT_STATE;
  }
}

export function saveWindowState(userDataPath: string, win: BrowserWindow): void {
  const file = join(userDataPath, 'window-state.json');
  const bounds = win.getNormalBounds();
  // ponytail (v1.1.2): never persist coordinates that are not on a real
  // display. getNormalBounds() of a MINIMIZED window returns Windows' parked
  // off-screen position (−32000-style, DPI-scaled); saving it made the next
  // launch open off-screen. Keeping the previous (valid) file is better than
  // writing a poisoned one — the window merely reopens at its last on-screen
  // spot.
  if (!isRectOnAnyDisplay(bounds)) return;
  const state: WindowState = {
    bounds,
    maximized: win.isMaximized(),
  };
  mkdirSync(userDataPath, { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
}

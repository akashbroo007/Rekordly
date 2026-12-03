import type { LadderProbeResult, RoomState, Rung } from './types';

/**
 * The acquisition ladder (pure helpers + probe loop).
 *
 * Detection order is automatic: R1 → R3 manifest surfaces are probed by
 * intercepting traffic on our partition while the room page runs in the
 * embedded view. The rung that produced the first live manifest wins; if no
 * manifest appears within the arm window the capture falls to R5/R6.
 * The user is never asked which rung to use.
 *
 * Rung semantics:
 *  - R1 public room feed      — full public bitrate, the best free result.
 *  - R2 free private preview  — the low-res loop sites serve to spectators.
 *  - R3 group/party show feed — free multi-viewer format.
 *  - R4 guest access          — behaves as R1/R3 once consent brings the
 *                               user in; nothing technical to probe.
 *  - R5 external screen share — no site involvement (separate flow).
 *  - R6 embedded-view capture — last resort, desktopCapturer of our own view.
 */

/** Rung that corresponds to a room state when a manifest is flowing. */
export function rungForState(state: RoomState): Rung | null {
  switch (state) {
    case 'public':
      return 'R1';
    case 'group':
      return 'R3';
    case 'private':
      // The public room feed typically dies the instant the show goes
      // private; whatever the site then serves to a non-paying viewer is
      // the free preview loop (R2).
      return 'R2';
    default:
      return null;
  }
}

/** Human-readable label for tray/UI. */
export function rungLabel(rung: Rung): string {
  switch (rung) {
    case 'R1':
      return 'Room feed';
    case 'R2':
      return 'Preview feed';
    case 'R3':
      return 'Group show';
    case 'R4':
      return 'Guest access';
    case 'R5':
      return 'Screen share';
    case 'R6':
      return 'View capture';
  }
}

/**
 * Generic room-state classification from page text. One generic matcher for
 * v1 — no per-site plugins (non-goal). Heuristics are marker lists that work
 * across the common live-cam layouts; anything unresolved stays 'unknown'
 * and the caller keeps polling instead of guessing.
 * TODO(decision): title-only signals are deliberately ignored for state —
 * room titles change constantly and would flip-flop the watcher.
 */
export function classifyRoomState(pageText: string): RoomState {
  const text = pageText.slice(0, 20_000).toLowerCase();

  // Offline first — explicit-ended markers beat show-state markers.
  if (/(this user is offline|model is offline|offline|room is currently offline|not currently live)/.test(text)) {
    return 'offline';
  }
  if (/(group show|multi-viewer|party show|ticket show)/.test(text)) {
    return 'group';
  }
  if (/(private show in progress|currently in a private|in a private show|private show|exclusive show)/.test(text)) {
    return 'private';
  }
  return 'unknown';
}

/**
 * Resolve the initial rung for an armed target: the rung implied by the room
 * state, verified against a freshly intercepted manifest. A manifest from a
 * DIFFERENT host than the room site (CDN hosts) is still valid — sites hand
 * playlists off to their own CDNs; only the SURFACE matters.
 */
export function resolveRung(
  state: RoomState,
  manifestHost: string | null,
): LadderProbeResult {
  const rung = rungForState(state);
  if (rung === null || manifestHost === null) {
    return { rung: null, manifestUrl: null, manifestHost };
  }
  return { rung, manifestUrl: null, manifestHost };
}

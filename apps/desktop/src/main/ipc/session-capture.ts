import type { IpcContext } from './context';

/**
 * Session Capture IPC is registered directly by the service (its handlers
 * close over live capture state; a separate module would only forward).
 * This file keeps the registration list in ipc/index.ts complete — it is a
 * no-op placeholder so the context type documents the dependency.
 * TODO(decision): fold into ipc/index when the service moves behind the
 * context boundary; today the service attaches its own handlers in start().
 */
export type SessionCaptureContext = IpcContext;

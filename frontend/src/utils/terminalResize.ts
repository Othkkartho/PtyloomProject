/** Pure helpers for guarding xterm fitting and deduplicating PTY resize RPCs. */

export interface TerminalDimensions {
  cols: number;
  rows: number;
}

/**
 * Normalizes terminal cols/rows to valid positive PTY dimensions (>= 2).
 */
export function normalizeTerminalDimensions(cols: number, rows: number): TerminalDimensions {
  const safeCols = Number.isFinite(cols) ? Math.max(2, Math.floor(cols)) : 80;
  const safeRows = Number.isFinite(rows) ? Math.max(2, Math.floor(rows)) : 24;
  return { cols: safeCols, rows: safeRows };
}

/**
 * Returns true when a container element has non-zero layout dimensions suitable for fitAddon.fit().
 */
export function canFitContainer(
  el:
    | {
        isConnected?: boolean;
        clientWidth: number;
        clientHeight: number;
      }
    | null
    | undefined,
): boolean {
  if (!el) return false;
  if (el.isConnected === false) return false;
  return el.clientWidth > 0 && el.clientHeight > 0;
}

/**
 * Decides whether a PTY resize RPC should be sent based on session state, last sent dimensions,
 * and whether a forced post-connect sync was requested.
 */
export function shouldSendTerminalResize(
  sessionId: number | null,
  next: TerminalDimensions,
  lastSent: TerminalDimensions | null,
  force = false,
): boolean {
  if (sessionId === null) return false;
  if (force || !lastSent) return true;
  return next.cols !== lastSent.cols || next.rows !== lastSent.rows;
}

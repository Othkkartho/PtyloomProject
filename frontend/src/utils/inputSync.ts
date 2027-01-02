import type { InputSyncMode, SessionId } from '../types';

/** Returns the unique sessions that receive input typed into the origin; empty when off. */
export function resolveInputSyncTargets(
  mode: InputSyncMode,
  originSessionId: SessionId,
  visibleSessionIds: readonly SessionId[],
  allSessionIds: readonly SessionId[]
): SessionId[] {
  if (mode === 'off') return [];
  if (mode === 'current') return [originSessionId];
  const ids = mode === 'all' ? allSessionIds : visibleSessionIds;
  return [...new Set([originSessionId, ...ids])];
}

const TERMINAL_REPORT_PATTERNS: readonly RegExp[] = [
  /^\x1b\[[?>=]?[\d;]*c$/, // Device attributes
  /^\x1b\[\??[\d;]+n$/, // Device status
  /^\x1b\[\??[\d;]+\$y$/, // Mode report
  /^\x1b\[[\d;]+t$/, // Window size
  /^\x1b\[[IO]$/, // Focus in/out
  /^\x1b\[<\d+;\d+;\d+[Mm]$/, // SGR mouse
  /^\x1b\[M[\s\S]{3}$/, // X10 mouse
  /^\x1b\]\d+;[\s\S]*(?:\x07|\x1b\\)$/, // OSC color
  /^\x1bP[\s\S]*\x1b\\$/, // DCS
];
const CURSOR_REPORT = /^\x1b\[\??\d+;\d+R$/;
/** F3 with modifiers looks like a cursor report for row 1. */
const MODIFIED_F3 = /^\x1b\[1;(?:[2-9]|1[0-6])R$/;

/**
 * Detects data xterm.js emits on behalf of one terminal (query replies, focus, mouse position).
 * Every synced terminal produces its own, so sharing them would type garbage into the others.
 */
export function isTerminalReport(data: string): boolean {
  if (data.charCodeAt(0) !== 0x1b) return false;
  if (CURSOR_REPORT.test(data)) return !MODIFIED_F3.test(data);
  return TERMINAL_REPORT_PATTERNS.some((re) => re.test(data));
}

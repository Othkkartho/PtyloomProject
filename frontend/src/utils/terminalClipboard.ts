export type TerminalClipboardAction = 'copy' | 'paste' | 'passthrough';

export function classifyTerminalClipboardKey(
  e: {
    type?: string;
    key: string;
    code?: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  hasSelection: boolean,
  ctrlCVEnabled: boolean,
  isMac = false
): TerminalClipboardAction {
  if (e.type && e.type !== 'keydown') return 'passthrough';
  if (e.altKey) return 'passthrough';

  // Ctrl+Insert / Shift+Insert on every platform. Mac keyboards report Insert as Help.
  if (e.key === 'Insert' || e.key === 'Help' || e.code === 'Insert') {
    if (e.ctrlKey && !e.shiftKey && !e.metaKey) {
      return hasSelection ? 'copy' : 'passthrough';
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) return 'paste';
    return 'passthrough';
  }

  const lower = e.key.toLowerCase();

  // macOS Cmd+C / Cmd+V always act as clipboard when applicable
  if (isMac && e.metaKey && !e.ctrlKey && !e.shiftKey) {
    if (lower === 'c' && hasSelection) return 'copy';
    if (lower === 'v') return 'paste';
    return 'passthrough';
  }

  // Ctrl+Shift+C / Ctrl+Shift+V (universal terminal clipboard)
  if (!isMac && e.ctrlKey && !e.metaKey && e.shiftKey) {
    if (lower === 'c' && hasSelection) return 'copy';
    if (lower === 'v') return 'paste';
    return 'passthrough';
  }

  // Smart Ctrl+C / Ctrl+V when enabled on Windows/Linux
  if (!isMac && ctrlCVEnabled && e.ctrlKey && !e.metaKey && !e.shiftKey) {
    if (lower === 'c') {
      return hasSelection ? 'copy' : 'passthrough';
    }
    if (lower === 'v') {
      return 'paste';
    }
  }

  return 'passthrough';
}

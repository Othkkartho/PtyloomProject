import type { CustomKeyMapping } from '../types';

export type ShortcutCategory = 'session' | 'view' | 'terminal' | 'sync' | 'navigation';

export interface ShortcutActionMeta {
  id: string;
  labelKey: string;
  category: ShortcutCategory;
  /** Empty when the action is unbound by default. */
  defaultBinding: string;
}

export const SHORTCUT_CATEGORIES: readonly ShortcutCategory[] = [
  'session',
  'view',
  'terminal',
  'sync',
  'navigation',
];

/** IDs must match the defaults in `crates/ptyloom-protocol/src/bookmark.rs`. */
export const SHORTCUT_ACTIONS: ShortcutActionMeta[] = [
  { id: 'open_session_manager', labelKey: 'shortcutOpenSessionManager', category: 'session', defaultBinding: 'Ctrl+O' },
  { id: 'quick_connect', labelKey: 'shortcutQuickConnect', category: 'session', defaultBinding: 'Ctrl+Shift+E' },
  { id: 'new_tab', labelKey: 'shortcutNewTab', category: 'session', defaultBinding: 'Ctrl+Shift+T' },
  { id: 'close_session', labelKey: 'shortcutCloseSession', category: 'session', defaultBinding: 'Ctrl+W' },
  { id: 'duplicate_session', labelKey: 'shortcutDuplicateSession', category: 'session', defaultBinding: '' },
  { id: 'reconnect_session', labelKey: 'shortcutReconnectSession', category: 'session', defaultBinding: '' },
  { id: 'disconnect_session', labelKey: 'shortcutDisconnectSession', category: 'session', defaultBinding: '' },
  { id: 'save_bookmark', labelKey: 'shortcutSaveBookmark', category: 'session', defaultBinding: 'Ctrl+Shift+D' },
  { id: 'open_sftp', labelKey: 'shortcutOpenSftp', category: 'session', defaultBinding: 'Ctrl+Shift+S' },
  { id: 'manual', labelKey: 'shortcutManual', category: 'view', defaultBinding: 'F1' },
  { id: 'open_settings', labelKey: 'shortcutOpenSettings', category: 'view', defaultBinding: 'Ctrl+,' },
  { id: 'toggle_bookmarks', labelKey: 'shortcutToggleBookmarks', category: 'view', defaultBinding: 'Ctrl+Shift+B' },
  { id: 'toggle_quick_commands', labelKey: 'shortcutToggleQuickCommands', category: 'view', defaultBinding: 'Ctrl+Shift+Q' },
  { id: 'toggle_left_sidebar', labelKey: 'shortcutToggleLeftSidebar', category: 'view', defaultBinding: 'Ctrl+B' },
  { id: 'toggle_bottom_panel', labelKey: 'shortcutToggleBottomPanel', category: 'view', defaultBinding: 'Ctrl+J' },
  { id: 'toggle_right_sidebar', labelKey: 'shortcutToggleRightSidebar', category: 'view', defaultBinding: 'Ctrl+Alt+B' },
  { id: 'toggle_fullscreen', labelKey: 'shortcutToggleFullscreen', category: 'view', defaultBinding: 'Alt+Enter' },
  { id: 'toggle_multi_fullscreen', labelKey: 'shortcutToggleMultiFullscreen', category: 'view', defaultBinding: 'Alt+Shift+Enter' },
  { id: 'font_size_increase', labelKey: 'shortcutFontSizeIncrease', category: 'view', defaultBinding: 'Ctrl+=' },
  { id: 'font_size_decrease', labelKey: 'shortcutFontSizeDecrease', category: 'view', defaultBinding: 'Ctrl+-' },
  { id: 'font_size_reset', labelKey: 'shortcutFontSizeReset', category: 'view', defaultBinding: 'Ctrl+0' },
  { id: 'search_terminal', labelKey: 'shortcutSearchTerminal', category: 'terminal', defaultBinding: 'Ctrl+Shift+F' },
  { id: 'terminal_copy', labelKey: 'shortcutTerminalCopy', category: 'terminal', defaultBinding: '' },
  { id: 'terminal_paste', labelKey: 'shortcutTerminalPaste', category: 'terminal', defaultBinding: '' },
  { id: 'terminal_clear', labelKey: 'shortcutTerminalClear', category: 'terminal', defaultBinding: '' },
  { id: 'toggle_column_mode', labelKey: 'shortcutToggleColumnMode', category: 'terminal', defaultBinding: '' },
  { id: 'export_log', labelKey: 'shortcutExportLog', category: 'terminal', defaultBinding: '' },
  { id: 'toggle_input_sync', labelKey: 'shortcutToggleInputSync', category: 'sync', defaultBinding: '' },
  { id: 'toggle_broadcast', labelKey: 'shortcutToggleBroadcast', category: 'sync', defaultBinding: 'Ctrl+Shift+M' },
  { id: 'next_tab', labelKey: 'shortcutNextTab', category: 'navigation', defaultBinding: 'Ctrl+Tab' },
  { id: 'prev_tab', labelKey: 'shortcutPrevTab', category: 'navigation', defaultBinding: 'Ctrl+Shift+Tab' },
  { id: 'focus_pane_left', labelKey: 'shortcutFocusPaneLeft', category: 'navigation', defaultBinding: '' },
  { id: 'focus_pane_right', labelKey: 'shortcutFocusPaneRight', category: 'navigation', defaultBinding: '' },
  { id: 'focus_pane_up', labelKey: 'shortcutFocusPaneUp', category: 'navigation', defaultBinding: '' },
  { id: 'focus_pane_down', labelKey: 'shortcutFocusPaneDown', category: 'navigation', defaultBinding: '' },
];

export const KNOWN_SHORTCUT_IDS = new Set(SHORTCUT_ACTIONS.map((a) => a.id));

export const DEFAULT_SHORTCUTS_MAP: Record<string, string> = Object.fromEntries(
  SHORTCUT_ACTIONS.map((a) => [a.id, a.defaultBinding])
);

/**
 * Migrates renamed legacy shortcut IDs (e.g. `toggle_sftp` -> `open_sftp`),
 * removes obsolete/unknown IDs (e.g. `toggle_open_sessions`), preserves
 * explicitly cleared empty bindings (`""`), and fills missing default IDs
 * without introducing duplicate collisions.
 */
export function sanitizeShortcuts(
  raw?: Record<string, string> | null
): Record<string, string> {
  const source: Record<string, string> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'string') {
        source[k] = v;
      }
    }
  }

  // Legacy rename: `toggle_sftp` -> `open_sftp`.
  if (Object.prototype.hasOwnProperty.call(source, 'toggle_sftp')) {
    const legacy = source.toggle_sftp;
    const hasOpen =
      Object.prototype.hasOwnProperty.call(source, 'open_sftp') &&
      source.open_sftp.trim().length > 0;
    if (!hasOpen && legacy.trim().length > 0) {
      source.open_sftp = legacy;
    }
    delete source.toggle_sftp;
  }

  const out: Record<string, string> = {};
  const used = new Set<string>();

  for (const action of SHORTCUT_ACTIONS) {
    if (Object.prototype.hasOwnProperty.call(source, action.id)) {
      const val = source[action.id];
      out[action.id] = val;
      const canon = normalizeShortcut(val).toLowerCase();
      if (canon) used.add(canon);
    }
  }

  for (const action of SHORTCUT_ACTIONS) {
    if (!Object.prototype.hasOwnProperty.call(out, action.id)) {
      const canon = normalizeShortcut(action.defaultBinding).toLowerCase();
      if (!canon || used.has(canon)) {
        out[action.id] = '';
      } else {
        used.add(canon);
        out[action.id] = action.defaultBinding;
      }
    }
  }

  return out;
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS']);

function canonicalKeyName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case 'return':
    case 'enter':
      return 'Enter';
    case 'esc':
    case 'escape':
      return 'Escape';
    case 'tab':
      return 'Tab';
    case 'space':
    case ' ':
      return 'Space';
    case 'backspace':
      return 'Backspace';
    case 'delete':
    case 'del':
      return 'Delete';
    case 'arrowup':
    case 'up':
      return 'ArrowUp';
    case 'arrowdown':
    case 'down':
      return 'ArrowDown';
    case 'arrowleft':
    case 'left':
      return 'ArrowLeft';
    case 'arrowright':
    case 'right':
      return 'ArrowRight';
    case 'pageup':
      return 'PageUp';
    case 'pagedown':
      return 'PageDown';
    case 'home':
      return 'Home';
    case 'end':
      return 'End';
    case 'plus':
      return '+';
    default:
      if (/^f\d{1,2}$/i.test(raw.trim())) {
        return raw.trim().toUpperCase();
      }
      if (raw.trim().length === 1) {
        return raw.trim().toUpperCase();
      }
      return raw.trim();
  }
}

export function normalizeShortcut(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const tokens = trimmed
    .split('+')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return '';

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let keyPart = '';

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (
      lower === 'ctrl' ||
      lower === 'control' ||
      lower === 'cmd' ||
      lower === 'command' ||
      lower === 'meta' ||
      lower === 'cmdorctrl'
    ) {
      hasCtrl = true;
    } else if (lower === 'alt' || lower === 'option') {
      hasAlt = true;
    } else if (lower === 'shift') {
      hasShift = true;
    } else {
      keyPart = canonicalKeyName(tok);
    }
  }

  // Support trailing literal "+" such as "Ctrl++"
  if (!keyPart && trimmed.endsWith('++')) {
    keyPart = '+';
  }
  if (!keyPart) return '';

  const out: string[] = [];
  if (hasCtrl) out.push('Ctrl');
  if (hasAlt) out.push('Alt');
  if (hasShift) out.push('Shift');
  out.push(keyPart);
  return out.join('+');
}

export function keyboardEventToShortcut(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  isMac = false
): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const primary = isMac ? e.metaKey || e.ctrlKey : e.ctrlKey || e.metaKey;
  const parts: string[] = [];
  if (primary) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(canonicalKeyName(e.key));
  return normalizeShortcut(parts.join('+'));
}

export interface ShortcutKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function matchesShortcut(
  e: ShortcutKeyEvent,
  binding: string | undefined,
  isMac = false
): boolean {
  const target = normalizeShortcut(binding ?? '');
  if (!target) return false;
  if (isMac && target.startsWith('Ctrl+')) {
    const isCtrlTab =
      target.toLowerCase() === 'ctrl+tab' ||
      target.toLowerCase() === 'ctrl+shift+tab';
    if (isCtrlTab) {
      if (!e.ctrlKey || e.metaKey) return false;
    } else {
      // On macOS, Ctrl+<key> is reserved for Unix shell control sequences (e.g. Ctrl+W/B/J/O).
      if (!e.metaKey || e.ctrlKey) return false;
    }
  }
  const actual = keyboardEventToShortcut(e, isMac);
  if (!actual) return false;
  return actual.toLowerCase() === target.toLowerCase();
}

export function findShortcutConflict(
  shortcuts: Record<string, string>,
  actionId: string,
  candidateBinding: string
): string | null {
  const canon = normalizeShortcut(candidateBinding).toLowerCase();
  if (!canon) return null;
  for (const [id, existing] of Object.entries(shortcuts)) {
    if (id === actionId || !KNOWN_SHORTCUT_IDS.has(id)) continue;
    if (normalizeShortcut(existing).toLowerCase() === canon) {
      return id;
    }
  }
  return null;
}

export function validateShortcutsNoDuplicates(
  shortcuts: Record<string, string>
): { valid: boolean; duplicateA?: string; duplicateB?: string; binding?: string } {
  const seen = new Map<string, string>();
  for (const [id, raw] of Object.entries(shortcuts)) {
    const norm = normalizeShortcut(raw);
    if (!norm) continue;
    const key = norm.toLowerCase();
    const existing = seen.get(key);
    if (existing) {
      return { valid: false, duplicateA: existing, duplicateB: id, binding: norm };
    }
    seen.set(key, id);
  }
  return { valid: true };
}

const SIMPLE_ESCAPES: Record<string, string> = {
  r: '\r',
  n: '\n',
  t: '\t',
  e: '\x1b',
  '\\': '\\',
};

/**
 * Decodes `\r`, `\n`, `\t`, `\e`, `\xHH` and `\\`. Unknown or incomplete escapes are kept as typed.
 * `\xHH` is a code point, so values above 7F are sent in the encoding of the session.
 */
export function parseEscapeSequence(raw: string): string {
  return raw.replace(
    /\\(?:x([0-9a-fA-F]{2})|([rnte\\]))/g,
    (_match, hex: string | undefined, simple: string) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : SIMPLE_ESCAPES[simple]
  );
}

/** Returns the first usable mapping bound to the pressed keys. */
export function matchCustomKeyMapping(
  e: ShortcutKeyEvent,
  mappings: readonly CustomKeyMapping[] | null | undefined,
  isMac = false
): CustomKeyMapping | null {
  return (
    mappings?.find((m) => m.sequence !== '' && matchesShortcut(e, m.shortcut, isMac)) ?? null
  );
}

/** Finds another custom mapping that already uses the candidate binding. */
export function findCustomMappingConflict(
  mappings: readonly CustomKeyMapping[],
  candidateBinding: string,
  excludeId?: string
): CustomKeyMapping | null {
  const canon = normalizeShortcut(candidateBinding).toLowerCase();
  if (!canon) return null;
  return (
    mappings.find(
      (m) => m.id !== excludeId && normalizeShortcut(m.shortcut).toLowerCase() === canon
    ) ?? null
  );
}

/** A custom mapping on a plain character would make that character impossible to type. */
export function isTypingShortcut(binding: string): boolean {
  const parts = normalizeShortcut(binding).split('+').filter(Boolean);
  const key = parts.at(-1) ?? '+';
  const hasModifier = parts.includes('Ctrl') || parts.includes('Alt');
  return !hasModifier && (key.length === 1 || key === 'Space');
}

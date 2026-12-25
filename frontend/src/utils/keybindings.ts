export interface ShortcutActionMeta {
  id: string;
  labelKey: string;
  defaultBinding: string;
}

export const SHORTCUT_ACTIONS: ShortcutActionMeta[] = [
  { id: 'manual', labelKey: 'shortcutManual', defaultBinding: 'F1' },
  { id: 'open_settings', labelKey: 'shortcutOpenSettings', defaultBinding: 'Ctrl+,' },
  { id: 'open_session_manager', labelKey: 'shortcutOpenSessionManager', defaultBinding: 'Ctrl+O' },
  { id: 'quick_connect', labelKey: 'shortcutQuickConnect', defaultBinding: 'Ctrl+Shift+E' },
  { id: 'new_tab', labelKey: 'shortcutNewTab', defaultBinding: 'Ctrl+Shift+T' },
  { id: 'close_session', labelKey: 'shortcutCloseSession', defaultBinding: 'Ctrl+W' },
  { id: 'next_tab', labelKey: 'shortcutNextTab', defaultBinding: 'Ctrl+Tab' },
  { id: 'prev_tab', labelKey: 'shortcutPrevTab', defaultBinding: 'Ctrl+Shift+Tab' },
  { id: 'save_bookmark', labelKey: 'shortcutSaveBookmark', defaultBinding: 'Ctrl+Shift+D' },
  { id: 'open_sftp', labelKey: 'shortcutOpenSftp', defaultBinding: 'Ctrl+Shift+S' },
  { id: 'search_terminal', labelKey: 'shortcutSearchTerminal', defaultBinding: 'Ctrl+Shift+F' },
  { id: 'toggle_bookmarks', labelKey: 'shortcutToggleBookmarks', defaultBinding: 'Ctrl+Shift+B' },
  { id: 'toggle_open_sessions', labelKey: 'shortcutToggleOpenSessions', defaultBinding: 'Ctrl+Shift+L' },
  { id: 'toggle_broadcast', labelKey: 'shortcutToggleBroadcast', defaultBinding: 'Ctrl+Shift+M' },
  { id: 'toggle_quick_commands', labelKey: 'shortcutToggleQuickCommands', defaultBinding: 'Ctrl+Shift+Q' },
  { id: 'toggle_left_sidebar', labelKey: 'shortcutToggleLeftSidebar', defaultBinding: 'Ctrl+B' },
  { id: 'toggle_bottom_panel', labelKey: 'shortcutToggleBottomPanel', defaultBinding: 'Ctrl+J' },
  { id: 'toggle_right_sidebar', labelKey: 'shortcutToggleRightSidebar', defaultBinding: 'Ctrl+Alt+B' },
  { id: 'toggle_fullscreen', labelKey: 'shortcutToggleFullscreen', defaultBinding: 'Alt+Enter' },
  { id: 'font_size_increase', labelKey: 'shortcutFontSizeIncrease', defaultBinding: 'Ctrl+=' },
  { id: 'font_size_decrease', labelKey: 'shortcutFontSizeDecrease', defaultBinding: 'Ctrl+-' },
  { id: 'font_size_reset', labelKey: 'shortcutFontSizeReset', defaultBinding: 'Ctrl+0' },
];

export const DEFAULT_SHORTCUTS_MAP: Record<string, string> = Object.fromEntries(
  SHORTCUT_ACTIONS.map((a) => [a.id, a.defaultBinding])
);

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

export function matchesShortcut(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  binding: string | undefined,
  isMac = false
): boolean {
  const target = normalizeShortcut(binding ?? '');
  if (!target) return false;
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
    if (id === actionId) continue;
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

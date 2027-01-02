import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SHORTCUTS_MAP,
  findCustomMappingConflict,
  findShortcutConflict,
  isTypingShortcut,
  keyboardEventToShortcut,
  matchCustomKeyMapping,
  matchesShortcut,
  normalizeShortcut,
  parseEscapeSequence,
  sanitizeShortcuts,
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  validateShortcutsNoDuplicates,
} from '../src/utils/keybindings.ts';
import { isAppShortcutEvent } from '../src/utils/platform.ts';

const keyEvent = (key, modifiers = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

test('normalizeShortcut canonicalizes modifier order and casing', () => {
  assert.equal(normalizeShortcut('shift+ctrl+e'), 'Ctrl+Shift+E');
  assert.equal(normalizeShortcut('cmd+alt+b'), 'Ctrl+Alt+B');
  assert.equal(normalizeShortcut('alt+return'), 'Alt+Enter');
  assert.equal(normalizeShortcut('f1'), 'F1');
  assert.equal(normalizeShortcut(''), '');
});

test('keyboardEventToShortcut and matchesShortcut handle combos on Windows and macOS', () => {
  assert.equal(
    keyboardEventToShortcut({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: true, shiftKey: false }, false),
    'Alt+Enter'
  );
  assert.equal(
    keyboardEventToShortcut({ key: 'Shift', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }, false),
    null
  );
  assert.equal(
    matchesShortcut({ key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, 'Ctrl+Shift+K', false),
    true
  );
  assert.equal(
    matchesShortcut({ key: 'k', ctrlKey: false, metaKey: true, altKey: false, shiftKey: true }, 'Ctrl+Shift+K', true),
    true
  );
  // On macOS, Ctrl+<letter> passes through to shell instead of matching Cmd shortcuts
  assert.equal(
    matchesShortcut({ key: 'w', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, 'Ctrl+W', true),
    false
  );
  assert.equal(
    matchesShortcut({ key: 'w', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }, 'Ctrl+W', true),
    true
  );
  // Ctrl+Tab remains Ctrl+Tab on macOS
  assert.equal(
    matchesShortcut({ key: 'Tab', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, 'Ctrl+Tab', true),
    true
  );
  assert.equal(
    matchesShortcut({ key: 'Tab', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }, 'Ctrl+Tab', true),
    false
  );
});

test('findShortcutConflict and validateShortcutsNoDuplicates reject collisions and ignore blanks', () => {
  assert.equal(validateShortcutsNoDuplicates(DEFAULT_SHORTCUTS_MAP).valid, true);
  assert.equal(
    findShortcutConflict(DEFAULT_SHORTCUTS_MAP, 'new_tab', 'shift+ctrl+e'),
    'quick_connect'
  );
  assert.equal(findShortcutConflict(DEFAULT_SHORTCUTS_MAP, 'new_tab', ''), null);
  const dup = validateShortcutsNoDuplicates({ a: 'Ctrl+K', b: 'shift+ctrl+k' });
  assert.equal(dup.valid, true); // different shift modifier
  const dup2 = validateShortcutsNoDuplicates({ a: 'Ctrl+K', b: 'ctrl+k', c: '', d: '' });
  assert.equal(dup2.valid, false);
  assert.equal(dup2.duplicateA, 'a');
  assert.equal(dup2.duplicateB, 'b');
});

test('sanitizeShortcuts migrates toggle_sftp, strips obsolete keys, preserves explicit blanks, and avoids collisions', () => {
  const migrated = sanitizeShortcuts({
    toggle_sftp: 'Ctrl+Shift+S',
    toggle_open_sessions: 'Ctrl+Shift+L',
  });
  assert.equal(migrated.open_sftp, 'Ctrl+Shift+S');
  assert.equal('toggle_sftp' in migrated, false);
  assert.equal('toggle_open_sessions' in migrated, false);
  assert.equal(validateShortcutsNoDuplicates(migrated).valid, true);

  const bothPresent = sanitizeShortcuts({
    toggle_sftp: 'Ctrl+Shift+S',
    open_sftp: 'Ctrl+Shift+S',
    toggle_open_sessions: 'Ctrl+Shift+L',
  });
  assert.equal(bothPresent.open_sftp, 'Ctrl+Shift+S');
  assert.equal('toggle_sftp' in bothPresent, false);
  assert.equal(validateShortcutsNoDuplicates(bothPresent).valid, true);
  assert.equal(
    findShortcutConflict(
      { toggle_sftp: 'Ctrl+Shift+S', ...DEFAULT_SHORTCUTS_MAP },
      'open_sftp',
      'Ctrl+Shift+S'
    ),
    null
  );

  // Explicitly cleared empty binding stays empty
  const cleared = sanitizeShortcuts({ open_sftp: '' });
  assert.equal(cleared.open_sftp, '');

  // Colliding newly added default binding becomes empty instead of duplicating
  const collided = sanitizeShortcuts({ new_tab: 'Alt+Enter' });
  assert.equal(collided.new_tab, 'Alt+Enter');
  assert.equal(collided.toggle_fullscreen, '');
  assert.equal(validateShortcutsNoDuplicates(collided).valid, true);
});

test('granular actions are grouped by category and unbound by default', () => {
  const unbound = [
    'duplicate_session',
    'reconnect_session',
    'disconnect_session',
    'terminal_copy',
    'terminal_paste',
    'terminal_clear',
    'toggle_column_mode',
    'export_log',
    'toggle_input_sync',
    'focus_pane_left',
    'focus_pane_right',
    'focus_pane_up',
    'focus_pane_down',
  ];
  for (const id of unbound) assert.equal(DEFAULT_SHORTCUTS_MAP[id], '', id);
  assert.equal(DEFAULT_SHORTCUTS_MAP.toggle_multi_fullscreen, 'Alt+Shift+Enter');
  assert.equal(new Set(SHORTCUT_ACTIONS.map((a) => a.id)).size, SHORTCUT_ACTIONS.length);
  assert.deepEqual(
    new Set(SHORTCUT_ACTIONS.map((a) => a.category)),
    new Set(SHORTCUT_CATEGORIES)
  );

  const bound = sanitizeShortcuts({ focus_pane_left: 'Alt+ArrowLeft' });
  assert.equal(bound.focus_pane_left, 'Alt+ArrowLeft');
  assert.equal(isAppShortcutEvent(keyEvent('ArrowLeft', { altKey: true }), bound, false), true);
  assert.equal(isAppShortcutEvent(keyEvent('ArrowRight', { altKey: true }), bound, false), false);
});

test('cleared and rebound default shortcuts go to the shell again', () => {
  const ctrlB = keyEvent('b', { ctrlKey: true });
  assert.equal(isAppShortcutEvent(ctrlB, DEFAULT_SHORTCUTS_MAP, false), true);
  const cleared = { ...DEFAULT_SHORTCUTS_MAP, toggle_left_sidebar: '' };
  assert.equal(isAppShortcutEvent(ctrlB, cleared, false), false);
  // Actions missing from the map keep their default, and font zoom keys always belong to the app.
  assert.equal(isAppShortcutEvent(ctrlB, {}, false), true);
  const noZoom = { ...DEFAULT_SHORTCUTS_MAP, font_size_reset: '' };
  assert.equal(isAppShortcutEvent(keyEvent('0', { ctrlKey: true }), noZoom, false), true);
});

test('a copy shortcut does not swallow Ctrl+C from the shell', () => {
  const shortcuts = { ...DEFAULT_SHORTCUTS_MAP, terminal_copy: 'Ctrl+C', terminal_paste: 'Ctrl+V' };
  assert.equal(isAppShortcutEvent(keyEvent('c', { ctrlKey: true }), shortcuts, false), false);
  assert.equal(isAppShortcutEvent(keyEvent('v', { ctrlKey: true }), shortcuts, false), true);
});

test('parseEscapeSequence decodes supported escapes and keeps everything else', () => {
  assert.equal(parseEscapeSequence(String.raw`ls -la\r\n\t`), 'ls -la\r\n\t');
  assert.equal(parseEscapeSequence(String.raw`\e[A\x1b[B\x03\x7F`), '\x1b[A\x1b[B\x03\x7f');
  assert.equal(parseEscapeSequence(String.raw`C:\\new\\x41`), String.raw`C:\new\x41`);
  assert.equal(parseEscapeSequence(String.raw`\q \x1 \xZZ`), String.raw`\q \x1 \xZZ`);
  assert.equal(parseEscapeSequence('end\\'), 'end\\');
  assert.equal(parseEscapeSequence('\x1b[A 한글'), '\x1b[A 한글');
  assert.equal(parseEscapeSequence(''), '');
});

test('matchCustomKeyMapping finds the mapping for the pressed keys', () => {
  const up = { id: 'up', shortcut: 'Ctrl+Alt+K', sequence: '\\e[A', label: '' };
  const f5 = { id: 'f5', shortcut: 'F5', sequence: 'make\\r', label: 'Build' };
  const mappings = [
    { id: 'empty', shortcut: 'F5', sequence: '', label: '' },
    { id: 'unbound', shortcut: '', sequence: 'x', label: '' },
    up,
    f5,
  ];
  const ctrlAltK = keyEvent('k', { ctrlKey: true, altKey: true });
  assert.equal(matchCustomKeyMapping(ctrlAltK, mappings), up);
  assert.equal(matchCustomKeyMapping(keyEvent('F5'), mappings), f5);
  assert.equal(matchCustomKeyMapping(keyEvent('k', { ctrlKey: true }), mappings), null);
  assert.equal(matchCustomKeyMapping(keyEvent('F5'), undefined), null);
  // Ctrl bindings use Cmd on macOS, like every other shortcut.
  assert.equal(matchCustomKeyMapping(ctrlAltK, mappings, true), null);
  assert.equal(
    matchCustomKeyMapping(keyEvent('k', { metaKey: true, altKey: true }), mappings, true),
    up
  );

  assert.equal(findCustomMappingConflict(mappings, 'alt+ctrl+k'), up);
  assert.equal(findCustomMappingConflict(mappings, 'Ctrl+Alt+K', 'up'), null);
  assert.equal(findCustomMappingConflict(mappings, ''), null);
});

test('isTypingShortcut rejects bindings that would block typing', () => {
  for (const binding of ['A', 'Shift+A', 'Space', '/']) {
    assert.equal(isTypingShortcut(binding), true, binding);
  }
  for (const binding of ['Ctrl+A', 'Alt+Space', 'F5', 'Shift+F5', 'Ctrl++', 'Delete']) {
    assert.equal(isTypingShortcut(binding), false, binding);
  }
});

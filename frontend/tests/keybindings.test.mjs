import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SHORTCUTS_MAP,
  findShortcutConflict,
  keyboardEventToShortcut,
  matchesShortcut,
  normalizeShortcut,
  validateShortcutsNoDuplicates,
} from '../src/utils/keybindings.ts';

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

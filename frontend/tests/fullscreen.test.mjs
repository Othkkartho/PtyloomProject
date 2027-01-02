import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SHORTCUTS_MAP, matchesShortcut } from '../src/utils/keybindings.ts';
import { isAppShortcutEvent, resolveFullscreenMode } from '../src/utils/platform.ts';

test('fullscreen modes toggle off and switch directly between each other', () => {
  assert.equal(resolveFullscreenMode('none', 'terminal'), 'terminal');
  assert.equal(resolveFullscreenMode('none', 'multi'), 'multi');
  assert.equal(resolveFullscreenMode('terminal', 'terminal'), 'none');
  assert.equal(resolveFullscreenMode('multi', 'multi'), 'none');
  assert.equal(resolveFullscreenMode('terminal', 'multi'), 'multi');
  assert.equal(resolveFullscreenMode('multi', 'terminal'), 'terminal');
});

test('Alt+Enter and Alt+Shift+Enter are distinct app shortcuts', () => {
  const event = (shiftKey, altKey = true) => ({
    key: 'Enter',
    ctrlKey: false,
    metaKey: false,
    altKey,
    shiftKey,
  });
  const { toggle_fullscreen: terminal, toggle_multi_fullscreen: multi } = DEFAULT_SHORTCUTS_MAP;
  for (const isMac of [false, true]) {
    assert.equal(matchesShortcut(event(false), terminal, isMac), true);
    assert.equal(matchesShortcut(event(false), multi, isMac), false);
    assert.equal(matchesShortcut(event(true), multi, isMac), true);
    assert.equal(matchesShortcut(event(true), terminal, isMac), false);
    assert.equal(isAppShortcutEvent(event(false), isMac), true);
    assert.equal(isAppShortcutEvent(event(true), isMac), true);
    assert.equal(isAppShortcutEvent(event(true, false), isMac), false);
  }
});

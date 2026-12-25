import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOOLBAR_BUTTONS,
  moveToolbarButton,
  resolveVisibleToolbarButtons,
  toggleToolbarButton,
} from '../src/utils/toolbarConfig.ts';

test('toolbar config resolves, toggles, and reorders standard buttons', () => {
  assert.deepEqual(resolveVisibleToolbarButtons(undefined), DEFAULT_TOOLBAR_BUTTONS);
  const removed = toggleToolbarButton(['session_manager', 'settings', 'about'], 'settings');
  assert.deepEqual(removed, ['session_manager', 'about']);
  const added = toggleToolbarButton(removed, 'fullscreen');
  assert.deepEqual(added, ['session_manager', 'about', 'fullscreen']);
  assert.deepEqual(moveToolbarButton(added, 'fullscreen', -1), ['session_manager', 'fullscreen', 'about']);
  assert.deepEqual(resolveVisibleToolbarButtons(['unknown', 'settings', 'settings']), ['settings']);
});

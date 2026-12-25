import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOOLBAR_BUTTONS,
  LEGACY_V0110_DEFAULT_TOOLBAR_BUTTONS,
  isLegacyDefaultToolbar,
  moveToolbarButton,
  resolveVisibleToolbarButtons,
  toggleToolbarButton,
} from '../src/utils/toolbarConfig.ts';

test('toolbar config resolves, toggles, and reorders standard buttons', () => {
  assert.deepEqual(resolveVisibleToolbarButtons(undefined), DEFAULT_TOOLBAR_BUTTONS);
  assert.equal(isLegacyDefaultToolbar(LEGACY_V0110_DEFAULT_TOOLBAR_BUTTONS), true);
  assert.equal(isLegacyDefaultToolbar(DEFAULT_TOOLBAR_BUTTONS), false);
  const removed = toggleToolbarButton(['new_local', 'disconnect', 'settings', 'about'], 'settings');
  assert.deepEqual(removed, ['new_local', 'disconnect', 'about']);
  const added = toggleToolbarButton(removed, 'encoding');
  assert.deepEqual(added, ['new_local', 'disconnect', 'about', 'encoding']);
  assert.deepEqual(moveToolbarButton(added, 'encoding', -1), ['new_local', 'disconnect', 'encoding', 'about']);
  assert.deepEqual(resolveVisibleToolbarButtons(['unknown', 'search', 'search']), ['search']);
});

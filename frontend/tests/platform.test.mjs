import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatShortcutLabel,
  isAppShortcutEvent,
  isMacPlatform,
  isPrimaryModifier,
} from '../src/utils/platform.ts';

test('detects macOS vs Windows platform strings', () => {
  assert.equal(isMacPlatform('MacIntel'), true);
  assert.equal(
    isMacPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'),
    true
  );
  assert.equal(isMacPlatform('Win32'), false);
  assert.equal(isMacPlatform('Linux x86_64'), false);
});

test('matches primary modifier by OS (Ctrl on Windows, Cmd on macOS)', () => {
  assert.equal(isPrimaryModifier({ ctrlKey: true, metaKey: false }, false), true);
  assert.equal(isPrimaryModifier({ ctrlKey: false, metaKey: true }, false), false);

  assert.equal(isPrimaryModifier({ ctrlKey: false, metaKey: true }, true), true);
  assert.equal(isPrimaryModifier({ ctrlKey: true, metaKey: false }, true), false);
  assert.equal(isPrimaryModifier({ ctrlKey: true, metaKey: true }, true), false);
});

test('formats Ctrl shortcuts as Cmd on macOS while preserving Ctrl+Tab and Ctrl+C', () => {
  assert.equal(formatShortcutLabel('Ctrl+W', false), 'Ctrl+W');
  assert.equal(formatShortcutLabel('Ctrl+W', true), 'Cmd+W');
  assert.equal(formatShortcutLabel('Ctrl+Shift+T', true), 'Cmd+Shift+T');
  assert.equal(formatShortcutLabel('Ctrl+Alt+B', true), 'Cmd+Alt+B');
  assert.equal(formatShortcutLabel('Ctrl+,', true), 'Cmd+,');
  assert.equal(formatShortcutLabel('Ctrl+Tab', true), 'Ctrl+Tab');
  assert.equal(formatShortcutLabel('Ctrl+Shift+Tab', true), 'Ctrl+Shift+Tab');
  assert.equal(formatShortcutLabel('Send Ctrl+C', true), 'Send Ctrl+C');
  assert.equal(
    formatShortcutLabel('Close Active Session (Ctrl+W)', true),
    'Close Active Session (Cmd+W)'
  );
});

test('recognizes app shortcuts accurately on Windows and macOS', () => {
  // Windows Ctrl+W
  assert.equal(
    isAppShortcutEvent(
      { key: 'w', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      false
    ),
    true
  );
  // macOS Cmd+W is app shortcut, Ctrl+W is passed to terminal
  assert.equal(
    isAppShortcutEvent(
      { key: 'w', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false },
      true
    ),
    true
  );
  assert.equal(
    isAppShortcutEvent(
      { key: 'w', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      true
    ),
    false
  );
  // Ctrl+Tab works on macOS too
  assert.equal(
    isAppShortcutEvent(
      { key: 'Tab', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      true
    ),
    true
  );
  // Ctrl+Arrow on Windows, Cmd+Arrow on macOS navigate split panes; Ctrl+Arrow on macOS passes through
  assert.equal(
    isAppShortcutEvent(
      { key: 'ArrowRight', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      false
    ),
    true
  );
  assert.equal(
    isAppShortcutEvent(
      { key: 'ArrowDown', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false },
      true
    ),
    true
  );
  assert.equal(
    isAppShortcutEvent(
      { key: 'ArrowLeft', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      true
    ),
    false
  );
  // Ctrl+C is never swallowed
  assert.equal(
    isAppShortcutEvent(
      { key: 'c', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
      false
    ),
    false
  );
});

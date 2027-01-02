import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTerminalClipboardKey } from '../src/utils/terminalClipboard.ts';

test('smart Ctrl+C copies when selected and sends SIGINT when unselected', () => {
  const ctrlC = { type: 'keydown', key: 'c', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(classifyTerminalClipboardKey(ctrlC, true, true, false), 'copy');
  assert.equal(classifyTerminalClipboardKey(ctrlC, false, true, false), 'passthrough');
  assert.equal(classifyTerminalClipboardKey(ctrlC, true, false, false), 'passthrough');
});

test('smart Ctrl+V pastes on Windows/Linux and Cmd+C/V work on macOS', () => {
  const ctrlV = { type: 'keydown', key: 'v', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(classifyTerminalClipboardKey(ctrlV, false, true, false), 'paste');
  assert.equal(classifyTerminalClipboardKey(ctrlV, false, false, false), 'passthrough');

  const cmdC = { type: 'keydown', key: 'c', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false };
  assert.equal(classifyTerminalClipboardKey(cmdC, true, false, true), 'copy');
  const cmdV = { type: 'keydown', key: 'v', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false };
  assert.equal(classifyTerminalClipboardKey(cmdV, false, false, true), 'paste');
});

test('Ctrl+Shift+C/V always work on Windows/Linux regardless of toggle', () => {
  const csc = { type: 'keydown', key: 'C', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true };
  const csv = { type: 'keydown', key: 'V', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true };
  assert.equal(classifyTerminalClipboardKey(csc, true, false, false), 'copy');
  assert.equal(classifyTerminalClipboardKey(csv, false, false, false), 'paste');
});

test('Ctrl+Insert copies and Shift+Insert pastes on every platform', () => {
  const base = { type: 'keydown', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  const insertKeys = [
    { key: 'Insert' },
    { key: 'Help' },
    { key: 'Unidentified', code: 'Insert' },
  ];
  for (const isMac of [true, false]) {
    for (const keyProps of insertKeys) {
      const key = { ...base, ...keyProps };
      const classify = (mods, hasSelection) =>
        classifyTerminalClipboardKey({ ...key, ...mods }, hasSelection, false, isMac);
      assert.equal(classify({ ctrlKey: true }, true), 'copy');
      assert.equal(classify({ ctrlKey: true }, false), 'passthrough');
      assert.equal(classify({ shiftKey: true }, false), 'paste');
      assert.equal(classify({}, true), 'passthrough');
      assert.equal(classify({ ctrlKey: true, shiftKey: true }, true), 'passthrough');
      assert.equal(classify({ shiftKey: true, altKey: true }, true), 'passthrough');
      assert.equal(classify({ metaKey: true }, true), 'passthrough');
      assert.equal(classify({ shiftKey: true, type: 'keyup' }, true), 'passthrough');
    }
  }
});

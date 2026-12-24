import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyFontZoomKeyEvent,
  computeNextFontSize,
  DEFAULT_FONT_SIZE,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
} from '../src/utils/fontZoom.ts';

test('computeNextFontSize increases, decreases, resets, and clamps bounds', () => {
  assert.equal(computeNextFontSize(14, 'increase'), 15);
  assert.equal(computeNextFontSize(14, 'decrease'), 13);
  assert.equal(computeNextFontSize(22, 'reset'), DEFAULT_FONT_SIZE);
  assert.equal(computeNextFontSize(MAX_FONT_SIZE, 'increase'), MAX_FONT_SIZE);
  assert.equal(computeNextFontSize(MIN_FONT_SIZE, 'decrease'), MIN_FONT_SIZE);
});

test('classifyFontZoomKeyEvent handles Windows Ctrl and macOS Cmd zoom shortcuts', () => {
  assert.equal(
    classifyFontZoomKeyEvent({ key: '=', ctrlKey: true, metaKey: false, altKey: false }, false),
    'increase'
  );
  assert.equal(
    classifyFontZoomKeyEvent({ key: '+', ctrlKey: true, metaKey: false, altKey: false }, false),
    'increase'
  );
  assert.equal(
    classifyFontZoomKeyEvent({ key: '-', ctrlKey: true, metaKey: false, altKey: false }, false),
    'decrease'
  );
  assert.equal(
    classifyFontZoomKeyEvent({ key: '0', ctrlKey: false, metaKey: true, altKey: false }, true),
    'reset'
  );
  assert.equal(
    classifyFontZoomKeyEvent({ key: '=', ctrlKey: true, metaKey: false, altKey: false }, true),
    null
  );
});

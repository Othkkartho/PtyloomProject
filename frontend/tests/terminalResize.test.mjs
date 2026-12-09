import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canFitContainer,
  normalizeTerminalDimensions,
  shouldSendTerminalResize,
} from '../src/utils/terminalResize.ts';

test('normalizeTerminalDimensions clamps small and non-finite inputs', () => {
  assert.deepEqual(normalizeTerminalDimensions(120.9, 40.4), { cols: 120, rows: 40 });
  assert.deepEqual(normalizeTerminalDimensions(1, 0), { cols: 2, rows: 2 });
  assert.deepEqual(normalizeTerminalDimensions(Number.NaN, Number.POSITIVE_INFINITY), {
    cols: 80,
    rows: 24,
  });
});

test('canFitContainer requires connected element with positive width and height', () => {
  assert.equal(canFitContainer(null), false);
  assert.equal(canFitContainer({ isConnected: false, clientWidth: 800, clientHeight: 400 }), false);
  assert.equal(canFitContainer({ isConnected: true, clientWidth: 0, clientHeight: 400 }), false);
  assert.equal(canFitContainer({ isConnected: true, clientWidth: 800, clientHeight: 0 }), false);
  assert.equal(canFitContainer({ isConnected: true, clientWidth: 800, clientHeight: 400 }), true);
});

test('shouldSendTerminalResize skips null sessions, deduplicates unchanged sizes, and honors force', () => {
  assert.equal(shouldSendTerminalResize(null, { cols: 80, rows: 24 }, null, true), false);
  assert.equal(shouldSendTerminalResize(1, { cols: 80, rows: 24 }, null, false), true);
  assert.equal(
    shouldSendTerminalResize(1, { cols: 80, rows: 24 }, { cols: 80, rows: 24 }, false),
    false,
  );
  assert.equal(
    shouldSendTerminalResize(1, { cols: 80, rows: 24 }, { cols: 80, rows: 24 }, true),
    true,
  );
  assert.equal(
    shouldSendTerminalResize(1, { cols: 100, rows: 24 }, { cols: 80, rows: 24 }, false),
    true,
  );
});

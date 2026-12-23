import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialProgress,
  formatTransferBytes,
  formatTransferSpeed,
  getProgressPercent,
  updateTransferProgress,
} from '../src/utils/transferProgress.ts';

test('calculates progress percentage with clamping', () => {
  assert.equal(getProgressPercent(0, 0), 0);
  assert.equal(getProgressPercent(50, 0), 100);
  assert.equal(getProgressPercent(50, 200), 25);
  assert.equal(getProgressPercent(250, 200), 100);
  assert.equal(getProgressPercent(-10, 200), 0);
});

test('updates transfer progress and computes speed', () => {
  const init = createInitialProgress(1000, 1000);
  const mid = updateTransferProgress(init, 500, 1000, 2000);
  assert.equal(mid.transferred, 500);
  assert.equal(mid.total, 1000);
  assert.equal(Math.round(mid.bytesPerSec), 500);

  const done = updateTransferProgress(mid, 1000, 1000, 3000);
  assert.equal(done.transferred, 1000);
  assert.ok(done.bytesPerSec > 0);
});

test('formats transfer sizes and speeds cleanly', () => {
  assert.equal(formatTransferBytes(512), '512 B');
  assert.equal(formatTransferBytes(2048), '2.0 KB');
  assert.equal(formatTransferBytes(5 * 1024 * 1024), '5.00 MB');
  assert.equal(formatTransferSpeed(1024 * 1024), '1.00 MB/s');
});

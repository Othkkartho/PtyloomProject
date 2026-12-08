import assert from 'node:assert/strict';
import test from 'node:test';
import { resizeAdjacentColumns } from '../src/utils/columnResize.ts';

test('adjusts adjacent column widths proportionally while preserving sum', () => {
  const initial = [40, 16, 20, 24];
  const resized = resizeAdjacentColumns(initial, 0, 50, 500);
  assert.equal(resized[0], 50);
  assert.equal(resized[1], 6);
  assert.equal(resized[2], 20);
  assert.equal(resized[3], 24);
  const sum = resized.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 1e-9);
});

test('clamps column widths to minPct and ignores out-of-range indices', () => {
  const initial = [32, 13, 21, 18, 16];
  const clampedRight = resizeAdjacentColumns(initial, 0, 500, 500, 6);
  assert.equal(clampedRight[0], 39);
  assert.equal(clampedRight[1], 6);

  const clampedLeft = resizeAdjacentColumns(initial, 0, -500, 500, 6);
  assert.equal(clampedLeft[0], 6);
  assert.equal(clampedLeft[1], 39);

  assert.equal(resizeAdjacentColumns(initial, -1, 10, 500), initial);
  assert.equal(resizeAdjacentColumns(initial, 4, 10, 500), initial);
});

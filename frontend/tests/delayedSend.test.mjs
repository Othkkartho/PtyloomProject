import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAdaptiveSendPlan, measureUtf8Bytes } from '../src/utils/delayedSend.ts';

test('computeAdaptiveSendPlan scales pacing automatically by byte size and line count', () => {
  assert.equal(measureUtf8Bytes('가나다'), 9);

  const small = computeAdaptiveSendPlan('echo hello');
  assert.equal(small.useDelayed, false);

  const multiLine = computeAdaptiveSendPlan('a\nb\nc\nd');
  assert.equal(multiLine.useDelayed, true);
  assert.equal(multiLine.chunkSize, 128);

  const medium = computeAdaptiveSendPlan('x'.repeat(6000));
  assert.equal(medium.useDelayed, true);
  assert.equal(medium.chunkSize, 256);

  const large = computeAdaptiveSendPlan('x'.repeat(40000));
  assert.equal(large.useDelayed, true);
  assert.equal(large.chunkSize, 512);
});

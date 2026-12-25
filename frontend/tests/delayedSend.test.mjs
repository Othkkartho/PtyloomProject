import test from 'node:test';
import assert from 'node:assert/strict';
import { measureUtf8Bytes, shouldUseDelayedSend } from '../src/utils/delayedSend.ts';

test('shouldUseDelayedSend measures UTF-8 bytes and respects enabled toggle', () => {
  assert.equal(measureUtf8Bytes('가나다'), 9);
  assert.equal(shouldUseDelayedSend('가나다', { paste_delay_enabled: true, paste_delay_threshold_bytes: 8 }), true);
  assert.equal(shouldUseDelayedSend('short', { paste_delay_enabled: true, paste_delay_threshold_bytes: 8 }), false);
  assert.equal(shouldUseDelayedSend('a'.repeat(500), { paste_delay_enabled: false, paste_delay_threshold_bytes: 8 }), false);
});

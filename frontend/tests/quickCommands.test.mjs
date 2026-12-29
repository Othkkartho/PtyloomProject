import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeQuickCommandPayload } from '../src/utils/quickCommands.ts';

test('decodeQuickCommandPayload decodes escapes and appends CR when sendEnter is true', () => {
  assert.equal(decodeQuickCommandPayload('ls -la', true), 'ls -la\r');
  assert.equal(decodeQuickCommandPayload('ls -la', false), 'ls -la');
  assert.equal(decodeQuickCommandPayload('echo hi\\n\\t\\x03\\\\', false), 'echo hi\n\t\x03\\');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DISCONNECTED_TERMINAL_MESSAGE,
  RECONNECTING_TERMINAL_MESSAGE,
  shouldTriggerReconnectOnInput,
} from '../src/utils/terminalReconnect.ts';

test('disconnected and reconnecting messages are clear English prompts', () => {
  assert.equal(
    DISCONNECTED_TERMINAL_MESSAGE,
    'Session disconnected. Press Enter to reconnect.'
  );
  assert.equal(RECONNECTING_TERMINAL_MESSAGE, 'Reconnecting...');
});

test('shouldTriggerReconnectOnInput triggers only on Enter while disconnected', () => {
  assert.equal(shouldTriggerReconnectOnInput('disconnected', '\r'), true);
  assert.equal(shouldTriggerReconnectOnInput('disconnected', '\n'), true);

  assert.equal(shouldTriggerReconnectOnInput('disconnected', 'a'), false);
  assert.equal(shouldTriggerReconnectOnInput('disconnected', 'ls\r'), false);
  assert.equal(shouldTriggerReconnectOnInput('disconnected', '\x03'), false);
  assert.equal(shouldTriggerReconnectOnInput('disconnected', ''), false);

  assert.equal(shouldTriggerReconnectOnInput('connected', '\r'), false);
  assert.equal(shouldTriggerReconnectOnInput('connected', '\n'), false);
  assert.equal(shouldTriggerReconnectOnInput('connecting', '\r'), false);
  assert.equal(shouldTriggerReconnectOnInput('connecting', '\n'), false);
});

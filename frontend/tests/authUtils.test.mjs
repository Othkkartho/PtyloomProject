import assert from 'node:assert/strict';
import test from 'node:test';
import { bookmarkNeedsPasswordPrompt } from '../src/utils/authUtils.ts';

test('prompts password only for SSH password bookmarks without saved credential', () => {
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ssh',
      auth_type: 'password',
      credential_id: null,
    }),
    true
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ssh',
      auth_type: null,
      credential_id: undefined,
    }),
    true
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ssh',
      auth_type: 'password',
      credential_id: 'cred-123',
    }),
    false
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ssh',
      auth_type: 'none',
      credential_id: null,
    }),
    false
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ssh',
      auth_type: 'private_key',
      credential_id: null,
    }),
    false
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'local_pty',
      auth_type: null,
      credential_id: null,
    }),
    false
  );
});

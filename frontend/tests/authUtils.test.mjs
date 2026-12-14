import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bookmarkNeedsPasswordPrompt,
  shouldAutoSaveBookmarkPassword,
} from '../src/utils/authUtils.ts';

test('prompts password only for SSH/FTP/FTPS/non-SQLite DB password bookmarks without saved credential', () => {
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
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ftp',
      auth_type: 'password',
      credential_id: null,
    }),
    true
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ftp',
      auth_type: 'none',
      credential_id: null,
    }),
    false
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'ftps',
      auth_type: 'password',
      credential_id: null,
    }),
    true
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'database',
      db_engine: 'postgresql',
      auth_type: 'password',
      credential_id: null,
    }),
    true
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({
      protocol: 'database',
      db_engine: 'sqlite',
      auth_type: 'password',
      credential_id: null,
    }),
    false
  );
});

test('shouldAutoSaveBookmarkPassword saves only after successful password-auth connection without saved credential', () => {
  const missingPwBm = {
    protocol: 'ssh',
    auth_type: 'password',
    credential_id: null,
  };
  assert.equal(shouldAutoSaveBookmarkPassword(missingPwBm, 'secret123', true), true);
  assert.equal(shouldAutoSaveBookmarkPassword(missingPwBm, 'secret123', false), false);
  assert.equal(shouldAutoSaveBookmarkPassword(missingPwBm, '', true), false);
  assert.equal(
    shouldAutoSaveBookmarkPassword(
      { protocol: 'ssh', auth_type: 'password', credential_id: 'cred-1' },
      'secret123',
      true
    ),
    false
  );
  assert.equal(
    shouldAutoSaveBookmarkPassword(
      { protocol: 'ssh', auth_type: 'none', credential_id: null },
      'secret123',
      true
    ),
    false
  );
  assert.equal(
    shouldAutoSaveBookmarkPassword(
      { protocol: 'database', db_engine: 'postgresql', auth_type: 'password', credential_id: null },
      'test00!',
      true
    ),
    true
  );
});

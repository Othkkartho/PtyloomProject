import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bookmarkNeedsPasswordPrompt,
  bookmarkSupportsSavedPassword,
  extractPrivateKeyFileName,
  isAuthenticationError,
  shouldAutoSaveBookmarkPassword,
} from '../src/utils/authUtils.ts';

test('prompts password only for SSH/FTP/FTPS password bookmarks without saved credential', () => {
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
      { protocol: 'ftp', auth_type: 'password', credential_id: null },
      'test00!',
      true
    ),
    true
  );
});

test('extractPrivateKeyFileName returns only the key file name for Windows and Unix paths', () => {
  assert.equal(extractPrivateKeyFileName('C:\\Users\\alice\\.ssh\\id_ed25519'), 'id_ed25519');
  assert.equal(extractPrivateKeyFileName('/Users/alice/.ssh/prod_company_key.pem'), 'prod_company_key.pem');
  assert.equal(extractPrivateKeyFileName('   '), '');
});

test('bookmarkSupportsSavedPassword and overwriteExisting allow password updates only for password auth', () => {
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'ssh', auth_type: 'password' }), true);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'ftp', auth_type: 'password' }), true);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'ftps', auth_type: 'password' }), true);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'ssh', auth_type: 'private_key' }), false);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'ssh', auth_type: 'none' }), false);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'telnet', auth_type: 'password' }), true);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'telnet', auth_type: 'none' }), false);
  assert.equal(bookmarkSupportsSavedPassword({ protocol: 'telnet', auth_type: null }), false);
  assert.equal(
    bookmarkNeedsPasswordPrompt({ protocol: 'telnet', auth_type: null, credential_id: null }),
    false
  );
  assert.equal(
    bookmarkNeedsPasswordPrompt({ protocol: 'telnet', auth_type: 'password', credential_id: null }),
    true
  );

  const savedPwBm = { protocol: 'ssh', auth_type: 'password', credential_id: 'cred-1' };
  assert.equal(shouldAutoSaveBookmarkPassword(savedPwBm, 'new-pass', true, false), false);
  assert.equal(shouldAutoSaveBookmarkPassword(savedPwBm, 'new-pass', true, true), true);
  assert.equal(shouldAutoSaveBookmarkPassword(savedPwBm, 'new-pass', false, true), false);
  assert.equal(shouldAutoSaveBookmarkPassword(savedPwBm, '', true, true), false);
  assert.equal(
    shouldAutoSaveBookmarkPassword(
      { protocol: 'ssh', auth_type: 'private_key', credential_id: null },
      'passphrase',
      true,
      true
    ),
    false
  );
});

test('isAuthenticationError detects SSH and FTP authentication failures while ignoring network/TLS errors', () => {
  assert.equal(isAuthenticationError('SSH error: SSH authentication failed'), true);
  assert.equal(
    isAuthenticationError('FTP error: FTP authentication failed (530 Login or password incorrect!)'),
    true
  );
  assert.equal(isAuthenticationError('Unexpected response: 530 Login incorrect.'), true);
  assert.equal(isAuthenticationError('Permission denied (publickey,password)'), true);
  assert.equal(isAuthenticationError('FTP login failed: Invalid credentials'), true);

  assert.equal(isAuthenticationError(''), false);
  assert.equal(isAuthenticationError(null), false);
  assert.equal(isAuthenticationError('Connection refused (os error 10061)'), false);
  assert.equal(isAuthenticationError('Connection timed out after 8s'), false);
  assert.equal(isAuthenticationError('TLS certificate verification failed'), false);
  assert.equal(isAuthenticationError('SSH host key verification failed'), false);
  assert.equal(isAuthenticationError('No such host is known (DNS error)'), false);
});

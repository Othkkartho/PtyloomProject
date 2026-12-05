import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getLocalParentPath,
  getLocalPathAncestors,
  getRemoteParentPath,
  getRemotePathAncestors,
  getRemoteRoot,
  joinLocalPath,
  joinRemotePath,
  normalizeLocalPath,
} from '../src/utils/sftpPathUtils.ts';

test('Windows local path join, parent, and ancestors', () => {
  assert.equal(normalizeLocalPath('C:\\Users\\alice\\', '\\'), 'C:\\Users\\alice');
  assert.equal(normalizeLocalPath('c:', '\\'), 'C:\\');
  assert.equal(joinLocalPath('C:\\', 'Boot', '\\'), 'C:\\Boot');
  assert.equal(joinLocalPath('C:\\Boot', 'ja-JP', '\\'), 'C:\\Boot\\ja-JP');
  assert.equal(getLocalParentPath('C:\\Boot\\ja-JP', '\\'), 'C:\\Boot');
  assert.equal(getLocalParentPath('C:\\Boot', '\\'), 'C:\\');
  assert.equal(getLocalParentPath('C:\\', '\\'), null);
  assert.deepEqual(getLocalPathAncestors('C:\\Boot\\ja-JP', '\\'), [
    'C:\\',
    'C:\\Boot',
    'C:\\Boot\\ja-JP',
  ]);
});

test('Unix local path join, parent, and ancestors', () => {
  assert.equal(joinLocalPath('/', 'home', '/'), '/home');
  assert.equal(joinLocalPath('/home', 'alice', '/'), '/home/alice');
  assert.equal(getLocalParentPath('/home/alice', '/'), '/home');
  assert.equal(getLocalParentPath('/home', '/'), '/');
  assert.equal(getLocalParentPath('/', '/'), null);
  assert.deepEqual(getLocalPathAncestors('/home/alice', '/'), [
    '/',
    '/home',
    '/home/alice',
  ]);
});

test('Remote path join, root, parent, and ancestors', () => {
  assert.equal(getRemoteRoot('/home/example'), '/');
  assert.equal(getRemoteRoot('C:\\Users\\alice'), 'C:/');
  assert.equal(joinRemotePath('/home/example', 'www'), '/home/example/www');
  assert.equal(joinRemotePath('/', 'var'), '/var');
  assert.equal(
    getRemoteParentPath('/home/example/www/wordpress/wp-content/themes'),
    '/home/example/www/wordpress/wp-content'
  );
  assert.equal(getRemoteParentPath('/home'), '/');
  assert.equal(getRemoteParentPath('/'), null);
  assert.deepEqual(getRemotePathAncestors('/home/example/www'), [
    '/',
    '/home',
    '/home/example',
    '/home/example/www',
  ]);
});

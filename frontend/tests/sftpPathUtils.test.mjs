import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInitialLocalDirCandidates,
  getLocalParentPath,
  getLocalPathAncestors,
  getRemoteParentPath,
  getRemotePathAncestors,
  getRemoteRoot,
  joinLocalPath,
  joinRemotePath,
  normalizeLocalPath,
  normalizeLocalTreeKey,
  normalizeRemotePath,
  truncatePathMiddle,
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

test('normalizeLocalPath uppercases Windows drive letters and normalizes separators', () => {
  assert.equal(normalizeLocalPath('d:\\workspace\\', '\\'), 'D:\\workspace');
  assert.equal(normalizeLocalPath('d:/a/b/', '\\'), 'D:\\a\\b');
  assert.equal(normalizeLocalPath('d:', '\\'), 'D:\\');
  assert.equal(normalizeLocalTreeKey('D:\\Workspace', '\\'), 'd:\\workspace');
  assert.equal(normalizeLocalTreeKey('/Home/Alice/', '/'), '/Home/Alice');
});

test('normalizeRemotePath trims trailing slashes and preserves root or dot', () => {
  assert.equal(normalizeRemotePath(''), '.');
  assert.equal(normalizeRemotePath('.'), '.');
  assert.equal(normalizeRemotePath('/'), '/');
  assert.equal(normalizeRemotePath('/var/log///'), '/var/log');
  assert.equal(normalizeRemotePath('c:\\Users\\'), 'C:/Users');
  assert.equal(normalizeRemotePath('c:/'), 'C:/');
});

test('buildInitialLocalDirCandidates orders last, default, home and deduplicates', () => {
  assert.deepEqual(
    buildInitialLocalDirCandidates(
      'd:\\last\\',
      'D:\\default',
      'C:\\Users\\alice',
      '\\'
    ),
    ['D:\\last', 'D:\\default', 'C:\\Users\\alice']
  );
  assert.deepEqual(
    buildInitialLocalDirCandidates(
      'd:\\same\\',
      'D:\\same',
      'C:\\Users\\alice',
      '\\'
    ),
    ['D:\\same', 'C:\\Users\\alice']
  );
  assert.deepEqual(
    buildInitialLocalDirCandidates(null, '   ', '/home/alice/', '/'),
    ['/home/alice']
  );
});

test('truncatePathMiddle shortens deep and long paths with ellipsis in the middle', () => {
  assert.equal(truncatePathMiddle('', 24), '');
  assert.equal(truncatePathMiddle('C:\\short', 24), 'C:\\short');
  assert.equal(
    truncatePathMiddle('C:\\Users\\alice\\Documents\\Projects\\Ptyloom', 24),
    'C:\\...\\Ptyloom'
  );
  assert.equal(
    truncatePathMiddle('/Users/alice/Documents/Projects/Ptyloom', 24),
    '/Users/.../Ptyloom'
  );
  assert.equal(
    truncatePathMiddle('/verylongroot/sub/anotherverydeepfoldername', 24),
    '/verylongro...foldername'
  );
  assert.equal(
    truncatePathMiddle('abcdefghijklmnopqrstuvwxyz0123456789', 16),
    'abcdefg...456789'
  );
});

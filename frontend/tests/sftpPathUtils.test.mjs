import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInitialLocalDirCandidates,
  getLocalParentPath,
  getLocalPathAncestors,
  getRemoteParentPath,
  getRemotePathAncestors,
  getRemoteRoot,
  getSftpSessionStorageKey,
  joinLocalPath,
  joinRemotePath,
  normalizeLocalPath,
  normalizeLocalTreeKey,
  normalizeRemotePath,
  truncatePathMiddle,
  truncatePathMiddleToFit,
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

test('getSftpSessionStorageKey scopes bookmarks and direct sessions independently', () => {
  assert.equal(
    getSftpSessionStorageKey({
      bookmarkId: '  bm-123  ',
      transferProtocol: 'sftp',
      hostLabel: 'user@host:22',
    }),
    'bookmark:bm-123'
  );
  assert.equal(
    getSftpSessionStorageKey({
      bookmarkId: null,
      transferProtocol: 'FTPES',
      hostLabel: '  Admin@Example.com:21  ',
    }),
    'direct:ftpes:admin@example.com:21'
  );
  assert.equal(
    getSftpSessionStorageKey({ hostLabel: 'root@10.0.0.1:22' }),
    'direct:sftp:root@10.0.0.1:22'
  );
});

test('truncatePathMiddle and truncatePathMiddleToFit truncate only overflowing middle characters', () => {
  assert.equal(truncatePathMiddle('', 24), '');
  assert.equal(truncatePathMiddle('C:\\short', 24), 'C:\\short');
  assert.equal(truncatePathMiddle('C:\\Users\\alice\\exact24ch', 24), 'C:\\Users\\alice\\exact24ch');

  const deepWin = 'C:\\Users\\alice\\Documents\\Projects\\Ptyloom';
  const truncWin = truncatePathMiddle(deepWin, 24);
  assert.equal(truncWin.length, 24);
  assert.ok(truncWin.includes('...'));
  assert.ok(truncWin.startsWith('C:\\Users\\a'));
  assert.ok(truncWin.endsWith('cts\\Ptyloom'));

  const measureWeighted = (str) =>
    Array.from(str).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 2 : 1), 0);
  const widePath = 'C:\\사용자\\문서\\프로젝트\\테스트폴더';
  assert.equal(truncatePathMiddleToFit(widePath, 100, measureWeighted), widePath);
  const fitted = truncatePathMiddleToFit(widePath, 18, measureWeighted);
  assert.ok(fitted.includes('...'));
  assert.ok(measureWeighted(fitted) <= 18);
  assert.ok(fitted.startsWith('C:\\'));
  assert.ok(fitted.endsWith('폴더'));
});

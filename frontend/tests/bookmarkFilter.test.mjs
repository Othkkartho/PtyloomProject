import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getVisibleFolderIds,
  matchesBookmarkFilter,
} from '../src/utils/bookmarkFilter.ts';

const sampleFolders = [
  { id: 'f-root', parent_id: null },
  { id: 'f-sub', parent_id: 'f-root' },
  { id: 'f-empty', parent_id: null },
];

const sampleBookmarks = [
  { id: 'b1', folder_id: 'f-sub', name: 'Prod SSH', protocol: 'ssh', host: '10.0.0.1' },
  { id: 'b2', folder_id: 'f-root', name: 'FileZilla FTP', protocol: 'ftp', host: '127.0.0.1' },
  { id: 'b3', folder_id: null, name: 'Secure FTPS', protocol: 'ftps', host: 'ftp.example.com' },
  { id: 'b4', folder_id: null, name: 'Router TFTP', protocol: 'tftp', host: '192.168.1.1' },
  {
    id: 'b5',
    folder_id: 'f-sub',
    name: 'Local PG',
    protocol: 'database',
    host: 'localhost',
    db_engine: 'postgresql',
    db_name: 'ptyloomtestdb',
  },
];

test('matchesBookmarkFilter groups FTP/FTPS/TFTP under ftp and database under db', () => {
  const ftpMatches = sampleBookmarks.filter((b) =>
    matchesBookmarkFilter(b, 'ftp', '')
  );
  assert.deepEqual(
    ftpMatches.map((b) => b.id),
    ['b2', 'b3', 'b4']
  );

  const dbMatches = sampleBookmarks.filter((b) =>
    matchesBookmarkFilter(b, 'db', '')
  );
  assert.deepEqual(
    dbMatches.map((b) => b.id),
    ['b5']
  );

  const pgSearch = sampleBookmarks.filter((b) =>
    matchesBookmarkFilter(b, 'db', 'ptyloomtestdb')
  );
  assert.deepEqual(
    pgSearch.map((b) => b.id),
    ['b5']
  );
});

test('getVisibleFolderIds keeps ancestor folders of matching bookmarks and hides empty branches', () => {
  const dbMatches = sampleBookmarks.filter((b) =>
    matchesBookmarkFilter(b, 'db', '')
  );
  const visible = getVisibleFolderIds(sampleFolders, dbMatches, true);
  assert.ok(visible);
  assert.equal(visible.has('f-sub'), true);
  assert.equal(visible.has('f-root'), true);
  assert.equal(visible.has('f-empty'), false);
  assert.equal(getVisibleFolderIds(sampleFolders, sampleBookmarks, false), null);
});

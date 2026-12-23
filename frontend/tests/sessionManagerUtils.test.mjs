import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeFolderStats,
  formatBookmarkModifiedDate,
  getFolderBreadcrumb,
  resolveSessionManagerRows,
  sortSessionManagerItems,
} from '../src/utils/sessionManagerUtils.ts';

const FOLDERS = [
  { id: 'f1', parent_id: null, name: 'Prod', sort_order: 0, updated_at: 1700000000 },
  { id: 'f2', parent_id: 'f1', name: 'Seoul', sort_order: 0, updated_at: 1700000100 },
  { id: 'f3', parent_id: 'f2', name: 'Web', sort_order: 0, updated_at: 1700000200 },
  { id: 'f4', parent_id: null, name: 'Dev', sort_order: 1, updated_at: 1700000300 },
];

const BOOKMARKS = [
  {
    id: 'b1',
    folder_id: 'f1',
    name: 'beta-api',
    protocol: 'ssh',
    host: '10.0.0.2',
    port: 2222,
    username: 'ubuntu',
    port_forwards: [],
    notes: '',
    updated_at: 1700001000,
  },
  {
    id: 'b2',
    folder_id: 'f1',
    name: 'alpha-telnet',
    protocol: 'telnet',
    host: '10.0.0.1',
    port: 23,
    username: 'admin',
    port_forwards: [],
    notes: '',
    updated_at: 1700002000,
  },
  {
    id: 'b3',
    folder_id: 'f3',
    name: 'deep-web',
    protocol: 'ftp',
    ftp_tls_mode: 'explicit',
    host: '10.0.0.9',
    port: 21,
    username: 'deploy',
    port_forwards: [],
    notes: '',
    updated_at: 1700003000,
  },
];

test('formatBookmarkModifiedDate formats timestamps and handles missing values', () => {
  assert.equal(formatBookmarkModifiedDate(null), '—');
  assert.equal(formatBookmarkModifiedDate(0), '—');
  const formatted = formatBookmarkModifiedDate(1700000000);
  assert.match(formatted, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('getFolderBreadcrumb and computeFolderStats compute nested hierarchy accurately', () => {
  assert.deepEqual(
    getFolderBreadcrumb(FOLDERS, 'f3').map((f) => f.name),
    ['Prod', 'Seoul', 'Web']
  );
  const stats = computeFolderStats(FOLDERS, BOOKMARKS, 'f1');
  assert.deepEqual(stats, {
    depth: 1,
    directSubfolders: 1,
    totalSubfolders: 2,
    directSessions: 2,
    totalSessions: 3,
  });
});

test('resolveSessionManagerRows scopes to folder or searches globally and keeps folders first when sorting', () => {
  const inProd = resolveSessionManagerRows(FOLDERS, BOOKMARKS, 'f1', '');
  assert.equal(inProd.length, 3);

  const byPortAsc = sortSessionManagerItems(inProd, 'port', 'asc');
  assert.equal(byPortAsc[0].kind, 'folder');
  assert.equal(byPortAsc[1].name, 'alpha-telnet');
  assert.equal(byPortAsc[2].name, 'beta-api');

  const byUpdatedDesc = sortSessionManagerItems(inProd, 'updated_at', 'desc');
  assert.equal(byUpdatedDesc[0].kind, 'folder');
  assert.equal(byUpdatedDesc[1].name, 'alpha-telnet');
  assert.equal(byUpdatedDesc[2].name, 'beta-api');

  const searched = resolveSessionManagerRows(FOLDERS, BOOKMARKS, 'f4', 'ftpes');
  assert.equal(searched.length, 1);
  assert.equal(searched[0].name, 'deep-web');
  assert.equal(searched[0].protocol, 'FTPES');
});

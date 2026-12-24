import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canMoveFolderToParent,
  computeFolderStats,
  computeSessionManagerDropReorder,
  formatBookmarkModifiedDate,
  getFolderBreadcrumb,
  getValidParentFoldersForEdit,
  resolveFallbackFolderAfterDeletion,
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

test('sortSessionManagerItems respects manual sort_order when sortKey is null', () => {
  const customFolders = [
    { id: 'fa', parent_id: null, name: 'Zebra', sort_order: 0 },
    { id: 'fb', parent_id: null, name: 'Alpha', sort_order: 1 },
  ];
  const customBookmarks = [
    { id: 'ba', folder_id: null, name: 'Zed', protocol: 'ssh', port_forwards: [], notes: '', sort_order: 0 },
    { id: 'bb', folder_id: null, name: 'Aardvark', protocol: 'ssh', port_forwards: [], notes: '', sort_order: 1 },
  ];
  const rows = resolveSessionManagerRows(customFolders, customBookmarks, null, '');
  const sorted = sortSessionManagerItems(rows, null, 'asc');
  assert.deepEqual(
    sorted.map((r) => r.name),
    ['Zebra', 'Alpha', 'Zed', 'Aardvark']
  );
});

test('getValidParentFoldersForEdit excludes self and descendants while allowing unlimited depth', () => {
  // f1 can move under f4 (but not self, f2, or f3 which are descendants)
  assert.deepEqual(
    getValidParentFoldersForEdit(FOLDERS, 'f1').map((f) => f.id),
    ['f4']
  );
  // f2 can move under f1 or f4 (not self or descendant f3)
  assert.deepEqual(
    getValidParentFoldersForEdit(FOLDERS, 'f2').map((f) => f.id),
    ['f1', 'f4']
  );
  // f4 can move under f1, f2, or f3 (unlimited depth)
  assert.deepEqual(
    getValidParentFoldersForEdit(FOLDERS, 'f4').map((f) => f.id),
    ['f1', 'f2', 'f3']
  );
  assert.equal(canMoveFolderToParent(FOLDERS, 'f4', null), true);
  assert.equal(canMoveFolderToParent(FOLDERS, 'f1', 'f2'), false);
  assert.equal(canMoveFolderToParent(FOLDERS, 'f4', 'f3'), true);
});

test('resolveFallbackFolderAfterDeletion navigates to immediate surviving parent folder', () => {
  const remaining = FOLDERS.filter((f) => f.id !== 'f3');
  assert.equal(resolveFallbackFolderAfterDeletion(['f1', 'f2', 'f3'], remaining), 'f2');
  const onlyRoot = FOLDERS.filter((f) => f.id === 'f4');
  assert.equal(resolveFallbackFolderAfterDeletion(['f1', 'f2', 'f3'], onlyRoot), null);
});

test('computeSessionManagerDropReorder handles folder/bookmark reorder, moves, and validation', () => {
  // Reorder f4 before f1
  const fReorder = computeSessionManagerDropReorder(
    FOLDERS,
    BOOKMARKS,
    { folderIds: ['f4'], bookmarkIds: [] },
    { kind: 'folder', folderId: 'f1', position: 'before' }
  );
  assert.equal(fReorder.ok, true);
  assert.equal(fReorder.isReorder, true);
  assert.deepEqual(fReorder.folders, [
    { id: 'f4', parent_id: null, sort_order: 0 },
    { id: 'f1', parent_id: null, sort_order: 1 },
  ]);

  // Move f1 inside f4 -> allowed (unlimited depth)
  const deepMove = computeSessionManagerDropReorder(
    FOLDERS,
    BOOKMARKS,
    { folderIds: ['f1'], bookmarkIds: [] },
    { kind: 'folder', folderId: 'f4', position: 'inside' }
  );
  assert.equal(deepMove.ok, true);
  assert.equal(deepMove.folders[0].parent_id, 'f4');

  // Move f1 inside its descendant f2 -> invalid_hierarchy
  const cycleErr = computeSessionManagerDropReorder(
    FOLDERS,
    BOOKMARKS,
    { folderIds: ['f1'], bookmarkIds: [] },
    { kind: 'folder', folderId: 'f2', position: 'inside' }
  );
  assert.deepEqual(cycleErr, { ok: false, reason: 'invalid_hierarchy' });

  // Reorder bookmark b2 before b1
  const bReorder = computeSessionManagerDropReorder(
    FOLDERS,
    BOOKMARKS,
    { folderIds: [], bookmarkIds: ['b2'] },
    { kind: 'bookmark', bookmarkId: 'b1', position: 'before' }
  );
  assert.equal(bReorder.ok, true);
  assert.equal(bReorder.isReorder, true);
  assert.deepEqual(bReorder.bookmarks, [
    { id: 'b2', folder_id: 'f1', sort_order: 0 },
    { id: 'b1', folder_id: 'f1', sort_order: 1 },
  ]);

  // Move mixed selection (f2 + b1) to root container
  const mixedMove = computeSessionManagerDropReorder(
    FOLDERS,
    BOOKMARKS,
    { folderIds: ['f2'], bookmarkIds: ['b1'] },
    { kind: 'container', folderId: null }
  );
  assert.equal(mixedMove.ok, true);
  assert.equal(mixedMove.isReorder, false);
  assert.deepEqual(mixedMove.folders, [
    { id: 'f1', parent_id: null, sort_order: 0 },
    { id: 'f4', parent_id: null, sort_order: 1 },
    { id: 'f2', parent_id: null, sort_order: 2 },
  ]);
  assert.deepEqual(mixedMove.bookmarks, [
    { id: 'b1', folder_id: null, sort_order: 0 },
  ]);
});

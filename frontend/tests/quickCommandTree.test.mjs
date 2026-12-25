import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectQuickFolderSubtreeIds,
  formatQuickFolderOptions,
  getVisibleQuickFolderIds,
  isDescendantQuickFolder,
  migrateLegacyQuickCommandGroups,
} from '../src/utils/quickCommandTree.ts';

test('migrateLegacyQuickCommandGroups creates root folders for non-General groups once', () => {
  const cmds = [
    { id: 'c1', label: 'df', command: 'df -h', send_enter: true, group: 'General', description: '' },
    { id: 'c2', label: 'ps', command: 'docker ps', send_enter: true, group: 'Docker', description: '' },
    { id: 'c3', label: 'logs', command: 'docker logs', send_enter: true, group: 'Docker', description: '' },
    { id: 'c4', label: 'nginx', command: 'nginx -t', send_enter: true, group: 'Server', description: '' },
  ];
  const res = migrateLegacyQuickCommandGroups([], cmds);
  assert.equal(res.migrated, true);
  assert.equal(res.folders.length, 2);
  assert.deepEqual(res.folders.map((f) => f.name), ['Docker', 'Server']);
  assert.equal(res.commands[0].folder_id, null);
  assert.equal(res.commands[1].folder_id, res.folders[0].id);
  assert.equal(res.commands[2].folder_id, res.folders[0].id);
  assert.equal(res.commands[3].folder_id, res.folders[1].id);

  // When folders already exist, migration is skipped
  const second = migrateLegacyQuickCommandGroups(res.folders, res.commands);
  assert.equal(second.migrated, false);
});

test('isDescendantQuickFolder detects self and nested descendants safely', () => {
  const folders = [
    { id: 'a', parent_id: null, name: 'A', sort_order: 0 },
    { id: 'b', parent_id: 'a', name: 'B', sort_order: 0 },
    { id: 'c', parent_id: 'b', name: 'C', sort_order: 0 },
    { id: 'd', parent_id: null, name: 'D', sort_order: 1 },
  ];
  assert.equal(isDescendantQuickFolder(folders, 'a', 'a'), true);
  assert.equal(isDescendantQuickFolder(folders, 'a', 'c'), true);
  assert.equal(isDescendantQuickFolder(folders, 'a', 'd'), false);
  assert.equal(isDescendantQuickFolder(folders, 'a', null), false);
});

test('collectQuickFolderSubtreeIds collects entire nested subtree', () => {
  const folders = [
    { id: 'root', parent_id: null, name: 'Root', sort_order: 0 },
    { id: 'child1', parent_id: 'root', name: 'Child 1', sort_order: 0 },
    { id: 'grand', parent_id: 'child1', name: 'Grand', sort_order: 0 },
    { id: 'other', parent_id: null, name: 'Other', sort_order: 1 },
  ];
  const ids = collectQuickFolderSubtreeIds(folders, 'root');
  assert.deepEqual([...ids].sort(), ['child1', 'grand', 'root']);
});

test('getVisibleQuickFolderIds retains ancestors of matched commands only when filtering', () => {
  const folders = [
    { id: 'f1', parent_id: null, name: 'Ops', sort_order: 0 },
    { id: 'f2', parent_id: 'f1', name: 'K8s', sort_order: 0 },
    { id: 'f3', parent_id: null, name: 'Empty', sort_order: 1 },
  ];
  const cmds = [
    { id: 'c1', label: 'pods', command: 'kubectl get pods', send_enter: true, group: 'K8s', description: '', folder_id: 'f2' },
  ];
  assert.equal(getVisibleQuickFolderIds(folders, cmds, false), null);
  const vis = getVisibleQuickFolderIds(folders, cmds, true);
  assert.deepEqual([...vis].sort(), ['f1', 'f2']);
});

test('formatQuickFolderOptions produces indented DFS order', () => {
  const folders = [
    { id: 'z', parent_id: null, name: 'Zeta', sort_order: 1 },
    { id: 'a', parent_id: null, name: 'Alpha', sort_order: 0 },
    { id: 'a1', parent_id: 'a', name: 'Sub', sort_order: 0 },
  ];
  const opts = formatQuickFolderOptions(folders);
  assert.deepEqual(opts, [
    { id: 'a', label: 'Alpha', depth: 0 },
    { id: 'a1', label: '  └ Sub', depth: 1 },
    { id: 'z', label: 'Zeta', depth: 0 },
  ]);
});

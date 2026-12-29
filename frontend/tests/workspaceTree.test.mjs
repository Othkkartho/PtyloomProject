import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canDropOnGroup,
  closeGroupFromWorkspace,
  collectAllTabs,
  collectGroups,
  countTotalTabs,
  findAdjacentGroup,
  moveTabToGroup,
  removeTabFromWorkspace,
  reorderTabInGroup,
  resolveCycledTabTarget,
  splitGroupWithNewTab,
  splitGroupWithTab,
  splitTabIntoNewGroup,
} from '../src/utils/workspaceTree.ts';

let seq = 0;
const nextSplit = () => `split-${++seq}`;
const nextGroup = () => `grp-${++seq}`;

test('single session cannot split itself, but dragging a bookmark to edge splits into 2 groups', () => {
  seq = 0;
  const root = {
    type: 'group',
    id: 'g1',
    tabs: [{ id: 't1', title: 'test1' }],
    activeTabId: 't1',
  };
  assert.equal(countTotalTabs(root), 1);
  assert.equal(
    canDropOnGroup(root, 'g1', 'right', { kind: 'session-tab', groupId: 'g1', tabId: 't1' }).allowed,
    false
  );
  assert.equal(
    canDropOnGroup(root, 'g1', 'left', { kind: 'bookmark', count: 1 }).allowed,
    true
  );
  assert.equal(
    canDropOnGroup(root, 'g1', 'right', { kind: 'bookmark', count: 1 }).allowed,
    true
  );
  assert.equal(
    canDropOnGroup(root, 'g1', 'center', { kind: 'bookmark', count: 1 }).allowed,
    true
  );
  const unchanged = splitGroupWithTab(root, 't1', 'g1', 'right', nextSplit, nextGroup);
  assert.equal(unchanged.type, 'group');

  const splitRes = splitGroupWithNewTab(
    root,
    { id: 't2', title: 'ssh2' },
    'g1',
    'right',
    nextSplit,
    nextGroup
  );
  assert.equal(splitRes.tree.type, 'split');
  assert.equal(splitRes.tree.direction, 'horizontal');
  assert.deepEqual(
    collectGroups(splitRes.tree).map((g) => g.tabs.map((t) => t.title)),
    [['test1'], ['ssh2']]
  );
});

test('dragging test2 from | test1, test2 | to right splits into | test1 | test2 |', () => {
  seq = 0;
  const root = {
    type: 'group',
    id: 'g1',
    tabs: [
      { id: 't1', title: 'test1' },
      { id: 't2', title: 'test2' },
    ],
    activeTabId: 't2',
  };
  assert.equal(
    canDropOnGroup(root, 'g1', 'right', { kind: 'session-tab', groupId: 'g1', tabId: 't2' }).allowed,
    true
  );
  const split = splitGroupWithTab(root, 't2', 'g1', 'right', nextSplit, nextGroup);
  assert.equal(split.type, 'split');
  assert.equal(split.direction, 'horizontal');
  assert.deepEqual(
    collectGroups(split).map((g) => g.tabs.map((t) => t.title)),
    [['test1'], ['test2']]
  );

  // Navigate right from left group to right group
  const groups = collectGroups(split);
  assert.equal(findAdjacentGroup(split, groups[0].id, 'right'), groups[1].id);
  assert.equal(findAdjacentGroup(split, groups[1].id, 'left'), groups[0].id);

  // Merge back together
  const merged = moveTabToGroup(split, 't2', groups[0].id);
  assert.equal(merged.type, 'group');
  assert.deepEqual(
    collectAllTabs(merged).map((t) => t.title),
    ['test1', 'test2']
  );

  // Reorder tabs inside group
  const reordered = reorderTabInGroup(merged, groups[0].id, 't2', 't1', 'before');
  assert.deepEqual(
    collectAllTabs(reordered).map((t) => t.title),
    ['test2', 'test1']
  );

  // Closing last tab removes group cleanly
  const oneLeft = removeTabFromWorkspace(reordered, 't2');
  assert.equal(oneLeft.tabs.length, 1);
  assert.equal(removeTabFromWorkspace(oneLeft, 't1'), null);
});

test('splitTabIntoNewGroup and closeGroupFromWorkspace manage multi-tab groups cleanly', () => {
  seq = 0;
  const root = {
    type: 'group',
    id: 'g1',
    tabs: [
      { id: 't1', title: 'one' },
      { id: 't2', title: 'two' },
    ],
    activeTabId: 't1',
  };
  const split = splitTabIntoNewGroup(root, 't2', 'bottom', nextSplit, nextGroup);
  assert.equal(split.type, 'split');
  assert.equal(split.direction, 'vertical');
  const groups = collectGroups(split);
  assert.equal(groups.length, 2);
  const remaining = closeGroupFromWorkspace(split, groups[1].id);
  assert.equal(remaining.type, 'group');
  assert.equal(remaining.id, 'g1');
});

test('resolveCycledTabTarget cycles forward and backward across single and split groups', () => {
  const singleGroup = {
    type: 'group',
    id: 'g1',
    tabs: [
      { id: 't1', title: 'one' },
      { id: 't2', title: 'two' },
      { id: 't3', title: 'three' },
    ],
    activeTabId: 't1',
  };
  assert.equal(resolveCycledTabTarget(singleGroup, 't1', 1)?.tab.id, 't2');
  assert.equal(resolveCycledTabTarget(singleGroup, 't3', 1)?.tab.id, 't1');
  assert.equal(resolveCycledTabTarget(singleGroup, 't1', -1)?.tab.id, 't3');

  const splitTree = {
    type: 'split',
    id: 's1',
    direction: 'horizontal',
    ratio: 0.5,
    first: {
      type: 'group',
      id: 'g1',
      tabs: [
        { id: 't1', title: 'one' },
        { id: 't2', title: 'two' },
      ],
      activeTabId: 't2',
    },
    second: {
      type: 'group',
      id: 'g2',
      tabs: [{ id: 't3', title: 'three' }],
      activeTabId: 't3',
    },
  };
  assert.deepEqual(resolveCycledTabTarget(splitTree, 't2', 1), {
    groupId: 'g2',
    tab: { id: 't3', title: 'three' },
  });
  assert.deepEqual(resolveCycledTabTarget(splitTree, 't3', 1), {
    groupId: 'g1',
    tab: { id: 't1', title: 'one' },
  });
  assert.deepEqual(resolveCycledTabTarget(splitTree, 't1', -1), {
    groupId: 'g2',
    tab: { id: 't3', title: 'three' },
  });

  const solo = {
    type: 'group',
    id: 'g1',
    tabs: [{ id: 't1', title: 'only' }],
    activeTabId: 't1',
  };
  assert.equal(resolveCycledTabTarget(solo, 't1', 1), null);
});

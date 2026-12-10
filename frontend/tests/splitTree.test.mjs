import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSplitPaneAt,
  collectPanes,
  computeSplitPaneRects,
  countPanes,
  findAdjacentPane,
  insertSplitAtPane,
  removePaneFromTree,
  resolveTabTitle,
  swapPanesInTree,
} from '../src/utils/splitTree.ts';

let seq = 0;
const nextId = () => `split-${++seq}`;
const mkPane = (id, title) => ({ type: 'pane', id, title });

test('allows unlimited recursive splits beyond 2x2', () => {
  let root = mkPane('p1', 's1');
  for (let i = 2; i <= 6; i++) {
    const targetId = `p${i - 1}`;
    assert.equal(canSplitPaneAt(root, targetId), true);
    const dir = i % 2 === 0 ? 'horizontal' : 'vertical';
    root = insertSplitAtPane(
      root,
      targetId,
      dir,
      mkPane(`p${i}`, `s${i}`),
      false,
      nextId
    );
  }
  assert.equal(countPanes(root), 6);
  assert.deepEqual(
    collectPanes(root).map((p) => p.id),
    ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']
  );
  assert.equal(canSplitPaneAt(root, 'p6'), true);
  assert.equal(canSplitPaneAt(root, 'missing'), false);
});

test('updates tab title when detaching or closing original pane (test1/test2 bug fix)', () => {
  const p1 = mkPane('p1', 'test1');
  const p2 = mkPane('p2', 'test2');

  // Drop test2 onto right side of test1
  const splitRoot = insertSplitAtPane(p1, 'p1', 'horizontal', p2, false, nextId);
  const tabTitleAfterMerge = resolveTabTitle('test1', splitRoot);
  assert.equal(tabTitleAfterMerge, 'test1');

  // Detach test1 from the split tab -> remaining root only has test2
  const reduced = removePaneFromTree(splitRoot, 'p1');
  assert.ok(reduced);
  const remainingTabTitle = resolveTabTitle(tabTitleAfterMerge, reduced);
  const detachedTabTitle = p1.title;

  assert.equal(remainingTabTitle, 'test2');
  assert.equal(detachedTabTitle, 'test1');
});

test('preserves tab title when another pane still matches, and updates on single-pane swap', () => {
  const p1 = mkPane('p1', 'test1');
  const p2 = mkPane('p2', 'test2');
  const p3 = mkPane('p3', 'test3');
  let root = insertSplitAtPane(p1, 'p1', 'horizontal', p2, false, nextId);
  root = insertSplitAtPane(root, 'p2', 'vertical', p3, false, nextId);

  // Removing p2 while p1 is still in the tab keeps 'test1'
  const withoutP2 = removePaneFromTree(root, 'p2');
  assert.ok(withoutP2);
  assert.equal(resolveTabTitle('test1', withoutP2), 'test1');

  // Removing p1 leaves p3 only -> updates to 'test3'
  const withoutP1 = removePaneFromTree(withoutP2, 'p1');
  assert.ok(withoutP1);
  assert.equal(resolveTabTitle('test1', withoutP1), 'test3');

  // Swapping panes updates title if previous owner left
  const swapped = swapPanesInTree(p1, 'p1', 'p1');
  assert.equal(resolveTabTitle('test1', swapped), 'test1');
});

test('findAdjacentPane navigates across 1x2, 2x2, and L-shaped splits', () => {
  // 2x2 grid:
  // topLeft (p1)    | topRight (p2)
  // bottomLeft (p3) | bottomRight (p4)
  const p1 = mkPane('p1', 's1');
  const p2 = mkPane('p2', 's2');
  const p3 = mkPane('p3', 's3');
  const p4 = mkPane('p4', 's4');
  let grid = insertSplitAtPane(p1, 'p1', 'horizontal', p2, false, nextId);
  grid = insertSplitAtPane(grid, 'p1', 'vertical', p3, false, nextId);
  grid = insertSplitAtPane(grid, 'p2', 'vertical', p4, false, nextId);

  assert.equal(computeSplitPaneRects(grid).length, 4);
  assert.equal(findAdjacentPane(grid, 'p1', 'right'), 'p2');
  assert.equal(findAdjacentPane(grid, 'p1', 'down'), 'p3');
  assert.equal(findAdjacentPane(grid, 'p1', 'left'), null);
  assert.equal(findAdjacentPane(grid, 'p1', 'up'), null);
  assert.equal(findAdjacentPane(grid, 'p4', 'left'), 'p3');
  assert.equal(findAdjacentPane(grid, 'p4', 'up'), 'p2');

  // L-shaped 3-pane layout: left tall p1 + right top p2 / right bottom p3
  let lShape = insertSplitAtPane(p1, 'p1', 'horizontal', p2, false, nextId);
  lShape = insertSplitAtPane(lShape, 'p2', 'vertical', p3, false, nextId);
  assert.equal(findAdjacentPane(lShape, 'p2', 'left'), 'p1');
  assert.equal(findAdjacentPane(lShape, 'p3', 'left'), 'p1');
  assert.equal(findAdjacentPane(lShape, 'p1', 'right'), 'p2');
  assert.equal(findAdjacentPane(lShape, 'p2', 'down'), 'p3');
  assert.equal(findAdjacentPane(lShape, 'p3', 'up'), 'p2');
});

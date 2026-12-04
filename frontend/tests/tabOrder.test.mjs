import assert from 'node:assert/strict';
import test from 'node:test';
import { reorderTabsList } from '../src/utils/tabOrder.ts';

const mkTabs = (...ids) => ids.map((id) => ({ id, title: id }));

test('moves test2 between test1 and test3 (before test3)', () => {
  const initial = mkTabs('test1', 'test3', 'test2');
  const next = reorderTabsList(initial, 'test2', 'test3', 'before');
  assert.deepEqual(
    next.map((t) => t.id),
    ['test1', 'test2', 'test3']
  );
});

test('moves test2 between test1 and test3 (after test1)', () => {
  const initial = mkTabs('test1', 'test3', 'test2');
  const next = reorderTabsList(initial, 'test2', 'test1', 'after');
  assert.deepEqual(
    next.map((t) => t.id),
    ['test1', 'test2', 'test3']
  );
});

test('moves first tab to last position', () => {
  const initial = mkTabs('test1', 'test3', 'test2');
  const next = reorderTabsList(initial, 'test1', 'test2', 'after');
  assert.deepEqual(
    next.map((t) => t.id),
    ['test3', 'test2', 'test1']
  );
});

test('returns original array reference on self-drop or no-op adjacent drop', () => {
  const initial = mkTabs('test1', 'test2', 'test3');
  assert.equal(reorderTabsList(initial, 'test2', 'test2', 'before'), initial);
  assert.equal(reorderTabsList(initial, 'test1', 'test2', 'before'), initial);
  assert.equal(reorderTabsList(initial, 'test2', 'test1', 'after'), initial);
  assert.equal(reorderTabsList(initial, 'missing', 'test2', 'before'), initial);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ACTIVE_WEBGL, WebglLruPool } from '../src/utils/webglPool.ts';

test('WebGL pool holds at most six panes and evicts the least recently used', () => {
  assert.equal(MAX_ACTIVE_WEBGL, 6);
  const pool = new WebglLruPool();
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
    assert.deepEqual(pool.touch(id), []);
  }
  assert.deepEqual(pool.touch('a'), []);
  assert.deepEqual(pool.touch('g'), ['b']);
  assert.deepEqual(pool.activeIds(), ['c', 'd', 'e', 'f', 'a', 'g']);
});

test('removing a pane frees its slot', () => {
  const pool = new WebglLruPool(2);
  pool.touch('a');
  pool.touch('b');
  pool.remove('a');
  pool.remove('unknown');
  assert.deepEqual(pool.touch('c'), []);
  assert.deepEqual(pool.touch('a'), ['b']);
});

test('never exceeds the cap with 60 panes', () => {
  const pool = new WebglLruPool();
  let evicted = 0;
  for (let i = 0; i < 60; i += 1) {
    evicted += pool.touch(`pane-${i}`).length;
    assert.ok(pool.activeIds().length <= MAX_ACTIVE_WEBGL);
  }
  assert.equal(evicted, 60 - MAX_ACTIVE_WEBGL);
});

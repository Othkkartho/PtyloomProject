import test from 'node:test';
import assert from 'node:assert/strict';
import { isTerminalReport, resolveInputSyncTargets } from '../src/utils/inputSync.ts';

test('off mode has no sync targets', () => {
  assert.deepEqual(resolveInputSyncTargets('off', 1, [1, 2], [1, 2, 3]), []);
});

test('current mode only targets the origin', () => {
  assert.deepEqual(resolveInputSyncTargets('current', 1, [1, 2], [1, 2, 3]), [1]);
  assert.deepEqual(resolveInputSyncTargets('current', 9, [], []), [9]);
});

test('visible and all modes pick their own session lists', () => {
  assert.deepEqual(resolveInputSyncTargets('visible', 1, [1, 2], [1, 2, 3]), [1, 2]);
  assert.deepEqual(resolveInputSyncTargets('all', 1, [1, 2], [1, 2, 3]), [1, 2, 3]);
});

test('targets are deduplicated and always include the origin', () => {
  assert.deepEqual(resolveInputSyncTargets('visible', 2, [1, 2, 1, 2], []), [2, 1]);
  assert.deepEqual(resolveInputSyncTargets('visible', 9, [1, 2], []), [9, 1, 2]);
  assert.deepEqual(resolveInputSyncTargets('all', 9, [], []), [9]);
  assert.deepEqual(resolveInputSyncTargets('all', 3, [], [1, 3, 1]), [3, 1]);
});

test('a vi key sequence reaches every session unchanged and in order', () => {
  const keys = ['\x1b', ...'/test\rnnxx', '\x1b[A', '\x1bOB', '\x7f', '\x03'];
  const received = new Map([1, 2, 3].map((id) => [id, '']));
  for (const key of keys) {
    assert.equal(isTerminalReport(key), false, JSON.stringify(key));
    for (const id of resolveInputSyncTargets('all', 2, [2], [1, 2, 3])) {
      received.set(id, received.get(id) + key);
    }
  }
  assert.deepEqual([...received.values()], Array(3).fill(keys.join('')));
});

test('terminal generated reports stay in their own session', () => {
  const reports = [
    '\x1b[?1;2c',
    '\x1b[>0;276;0c',
    '\x1b[0n',
    '\x1b[24;80R',
    '\x1b[?2026;2$y',
    '\x1b[8;24;80t',
    '\x1b[I',
    '\x1b[O',
    '\x1b[<0;10;5M',
    '\x1b[M !!',
    '\x1b]11;rgb:1e1e/1e1e/2e2e\x1b\\',
    '\x1bP1$r0m\x1b\\',
  ];
  for (const report of reports) {
    assert.equal(isTerminalReport(report), true, JSON.stringify(report));
  }
  for (const key of ['\x1b[1;2R', '\x1b[1;5A', '\x1b[3~', '\x1b]', '\x1bP', '\x1b[200~c\x1b[201~']) {
    assert.equal(isTerminalReport(key), false, JSON.stringify(key));
  }
});

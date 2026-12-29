import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TaskProgressDetector,
  parseOsc9Progress,
} from '../src/utils/taskProgressDetector.ts';

test('parseOsc9Progress handles normal, error, indeterminate, paused, and clear', () => {
  assert.deepEqual(parseOsc9Progress('4;1;42'), { state: 'normal', percent: 42 });
  assert.deepEqual(parseOsc9Progress('4;2;100'), { state: 'error', percent: 100 });
  assert.deepEqual(parseOsc9Progress('4;3;0'), { state: 'indeterminate', percent: 0 });
  assert.deepEqual(parseOsc9Progress('4;4;65'), { state: 'paused', percent: 65 });
  assert.equal(parseOsc9Progress('4;0;0'), null);
  assert.equal(parseOsc9Progress('0;hello'), undefined);
});

test('TaskProgressDetector detects OSC 9;4 completion and ignores static df -h output', () => {
  const states = [];
  const completions = [];
  const det = new TaskProgressDetector({
    onProgress: (s) => states.push(s),
    onCompleted: (msg) => completions.push(msg),
  });

  det.feedText('/dev/sda1  50G  20G  30G  40% /\n');
  assert.equal(states.length, 0);

  det.handleOsc9('4;1;50');
  det.handleOsc9('4;0;0');
  assert.equal(completions.length, 1);
  assert.equal(states.at(-1)?.state, 'completed');

  det.feedText('\rDownloading [====>     ] 60%');
  assert.equal(states.at(-1)?.percent, 60);
  det.feedText('\rDownloading [==========] 100%\n');
  assert.equal(completions.length, 2);
});

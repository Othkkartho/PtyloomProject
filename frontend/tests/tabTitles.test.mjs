import assert from 'node:assert/strict';
import test from 'node:test';
import { computeDisplayTabTitles } from '../src/utils/tabTitles.ts';

const displayTitles = (...titles) => {
  const tabs = titles.map((title, i) => ({ id: `t${i}`, title }));
  const result = computeDisplayTabTitles(tabs);
  return tabs.map((tab) => result.get(tab.id));
};

test('unique titles are unchanged', () => {
  assert.deepEqual(displayTitles('web', 'db', 'cache'), ['web', 'db', 'cache']);
  assert.equal(computeDisplayTabTitles([]).size, 0);
});

test('the second tab with a title gets (1)', () => {
  assert.deepEqual(displayTitles('ssh_ubuntu', 'ssh_ubuntu'), ['ssh_ubuntu', 'ssh_ubuntu (1)']);
});

test('three duplicates are numbered in tab order', () => {
  assert.deepEqual(displayTitles('ssh_ubuntu', 'ssh_ubuntu', 'ssh_ubuntu'), [
    'ssh_ubuntu',
    'ssh_ubuntu (1)',
    'ssh_ubuntu (2)',
  ]);
});

test('tabs from several groups are numbered independently per title', () => {
  const groupA = [
    { id: 'a1', title: 'ubuntu' },
    { id: 'a2', title: 'rocky' },
  ];
  const groupB = [
    { id: 'b1', title: 'rocky' },
    { id: 'b2', title: 'ubuntu' },
    { id: 'b3', title: 'local' },
  ];
  assert.deepEqual(
    [...computeDisplayTabTitles([...groupA, ...groupB])],
    [
      ['a1', 'ubuntu'],
      ['a2', 'rocky'],
      ['b1', 'rocky (1)'],
      ['b2', 'ubuntu (1)'],
      ['b3', 'local'],
    ]
  );
});

test('surrounding whitespace is ignored', () => {
  assert.deepEqual(displayTitles('ubuntu ', ' ubuntu'), ['ubuntu', 'ubuntu (1)']);
});

test('a generated number never collides with a real title', () => {
  assert.deepEqual(displayTitles('ubuntu', 'ubuntu', 'ubuntu (1)'), [
    'ubuntu',
    'ubuntu (2)',
    'ubuntu (1)',
  ]);
});

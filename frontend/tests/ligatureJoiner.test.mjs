import test from 'node:test';
import assert from 'node:assert/strict';
import { findLigatureRanges } from '../src/utils/ligatureJoiner.ts';

test('findLigatureRanges detects multi-char programming ligatures', () => {
  const line = 'if (a !== b && c => d -> e >= 1)';
  const ranges = findLigatureRanges(line);
  const tokens = ranges.map(([s, e]) => line.slice(s, e));
  assert.deepEqual(tokens, ['!==', '&&', '=>', '->', '>=']);
});

test('findLigatureRanges prefers 3-char ligatures over 2-char prefixes', () => {
  const line = 'a === b ==> c';
  const tokens = findLigatureRanges(line).map(([s, e]) => line.slice(s, e));
  assert.deepEqual(tokens, ['===', '==>']);
});

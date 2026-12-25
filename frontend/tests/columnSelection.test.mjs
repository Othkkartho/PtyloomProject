import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractColumnSelectionText,
  normalizeColumnRect,
  pixelToCellCoords,
} from '../src/utils/columnSelection.ts';

test('normalizeColumnRect orders inverted drag corners properly', () => {
  const rect = normalizeColumnRect({ col: 8, row: 5 }, { col: 3, row: 2 });
  assert.deepEqual(rect, { startCol: 3, endCol: 9, startRow: 2, endRow: 5 });
});

test('pixelToCellCoords clamps to terminal viewport bounds', () => {
  assert.deepEqual(pixelToCellCoords(25, 42, 10, 20, 80, 24, 100), { col: 2, row: 102 });
  assert.deepEqual(pixelToCellCoords(9999, 9999, 10, 20, 80, 24, 0), { col: 79, row: 23 });
});

test('extractColumnSelectionText extracts rectangular block including wide chars', () => {
  const makeLine = (cells) => ({
    getCell: (x) => cells[x],
  });
  const rows = [
    makeLine([
      { getChars: () => 'a', getWidth: () => 1 },
      { getChars: () => 'b', getWidth: () => 1 },
      { getChars: () => 'c', getWidth: () => 1 },
      { getChars: () => 'd', getWidth: () => 1 },
    ]),
    makeLine([
      { getChars: () => '가', getWidth: () => 2 },
      { getChars: () => '', getWidth: () => 0 },
      { getChars: () => 'x', getWidth: () => 1 },
      { getChars: () => 'y', getWidth: () => 1 },
    ]),
  ];
  const text = extractColumnSelectionText((r) => rows[r], {
    startCol: 0,
    endCol: 3,
    startRow: 0,
    endRow: 1,
  });
  assert.equal(text, 'abc\n가x');
});

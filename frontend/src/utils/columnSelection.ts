export interface ColumnCellPoint {
  col: number;
  row: number;
}

export interface ColumnSelectionRect {
  startCol: number;
  endCol: number; // exclusive
  startRow: number;
  endRow: number; // inclusive
}

export function normalizeColumnRect(
  anchor: ColumnCellPoint,
  current: ColumnCellPoint
): ColumnSelectionRect {
  const startCol = Math.max(0, Math.min(anchor.col, current.col));
  const endCol = Math.max(startCol + 1, Math.max(anchor.col, current.col) + 1);
  const startRow = Math.max(0, Math.min(anchor.row, current.row));
  const endRow = Math.max(startRow, Math.max(anchor.row, current.row));
  return { startCol, endCol, startRow, endRow };
}

export function pixelToCellCoords(
  offsetX: number,
  offsetY: number,
  cellWidth: number,
  cellHeight: number,
  cols: number,
  rows: number,
  viewportY: number
): ColumnCellPoint {
  const safeW = Math.max(1, cellWidth);
  const safeH = Math.max(1, cellHeight);
  const col = Math.max(0, Math.min(Math.max(0, cols - 1), Math.floor(offsetX / safeW)));
  const relRow = Math.max(0, Math.min(Math.max(0, rows - 1), Math.floor(offsetY / safeH)));
  return { col, row: Math.max(0, viewportY + relRow) };
}

export interface BufferLineLike {
  getCell(x: number): { getChars(): string; getWidth(): number } | undefined;
}

export function extractColumnSelectionText(
  getLine: (row: number) => BufferLineLike | undefined,
  rect: ColumnSelectionRect
): string {
  const lines: string[] = [];
  for (let row = rect.startRow; row <= rect.endRow; row++) {
    const line = getLine(row);
    if (!line) {
      lines.push('');
      continue;
    }
    let out = '';
    for (let col = rect.startCol; col < rect.endCol; ) {
      const cell = line.getCell(col);
      if (!cell) break;
      const width = cell.getWidth();
      if (width === 0) {
        col += 1;
        continue;
      }
      const chars = cell.getChars();
      out += chars === '' ? ' ' : chars;
      col += Math.max(1, width);
    }
    lines.push(out.replace(/\s+$/, ''));
  }
  return lines.join('\n');
}

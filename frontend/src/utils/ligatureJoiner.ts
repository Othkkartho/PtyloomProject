const LIGATURE_TOKENS = [
  '===',
  '!==',
  '<=>',
  '==>',
  '<==',
  '...',
  '..=',
  '->-',
  '<->',
  '>>=',
  '<<=',
  '->',
  '=>',
  '<-',
  '<=',
  '>=',
  '!=',
  '==',
  '::',
  '&&',
  '||',
  '/*',
  '*/',
  '//',
  '??',
  '?.',
  '|>',
  '<|',
  '<<',
  '>>',
  '++',
  '--',
  '**',
  '~>',
];

const LIGATURE_SET = new Set(LIGATURE_TOKENS);

/**
 * Finds contiguous programming ligature ranges `[start, end)` (exclusive end) in a line of text.
 */
export function findLigatureRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const len = text.length;
  let i = 0;
  while (i < len) {
    let matchedLen = 0;
    for (const tokLen of [3, 2]) {
      if (i + tokLen <= len && LIGATURE_SET.has(text.slice(i, i + tokLen))) {
        matchedLen = tokLen;
        break;
      }
    }
    if (matchedLen > 0) {
      ranges.push([i, i + matchedLen]);
      i += matchedLen;
    } else {
      i += 1;
    }
  }
  return ranges;
}

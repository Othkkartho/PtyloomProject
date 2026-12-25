import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileHighlightRules,
  findKeywordMatchesInLine,
  normalizeHexColor,
} from '../src/utils/keywordHighlighter.ts';

test('compileHighlightRules skips invalid regex and disabled rules', () => {
  const rules = compileHighlightRules([
    { id: '1', keyword: 'shell', is_regex: false, case_sensitive: false, foreground: '#facc15', background: '', enabled: true },
    { id: '2', keyword: '[broken', is_regex: true, case_sensitive: false, foreground: '#ff0000', background: '', enabled: true },
    { id: '3', keyword: 'off', is_regex: false, case_sensitive: false, foreground: '#00ff00', background: '', enabled: false },
  ]);
  assert.equal(rules.length, 1);
  assert.equal(normalizeHexColor('#f0a'), '#ff00aa');
});

test('findKeywordMatchesInLine handles CJK offsets and prevents overlaps', () => {
  const rules = compileHighlightRules([
    { id: 'k1', keyword: 'shell', is_regex: false, case_sensitive: false, foreground: '#ff0', background: '', enabled: true },
    { id: 'k2', keyword: 'ERR\\d+', is_regex: true, case_sensitive: true, foreground: '#ffffff', background: '#dc2626', enabled: true },
  ]);
  const matches = findKeywordMatchesInLine('한글 shell ERR42', rules);
  assert.equal(matches.length, 2);
  // "한글 " is 2*2 + 1 = 5 cols
  assert.equal(matches[0].startCol, 5);
  assert.equal(matches[0].width, 5);
  assert.equal(matches[0].foreground, '#ffff00');
  assert.equal(matches[1].startCol, 11);
  assert.equal(matches[1].width, 5);
  assert.equal(matches[1].background, '#dc2626');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPrimaryFontName,
  formatFontFamilyValue,
  resolveFontDisplayName,
} from '../src/utils/fontUtils.ts';

test('resolveFontDisplayName uses system localized name for active language and falls back to English family', () => {
  const malgun = {
    family: 'Malgun Gothic',
    localized_names: { ko: '맑은 고딕', en: 'Malgun Gothic' },
  };
  assert.equal(resolveFontDisplayName(malgun, 'ko'), '맑은 고딕');
  assert.equal(resolveFontDisplayName(malgun, 'en'), 'Malgun Gothic');

  const consolas = { family: 'Consolas' };
  assert.equal(resolveFontDisplayName(consolas, 'ko'), 'Consolas');
  assert.equal(resolveFontDisplayName(consolas, 'en'), 'Consolas');
});

test('extractPrimaryFontName and formatFontFamilyValue preserve generic vs quoted font names', () => {
  assert.equal(formatFontFamilyValue('Consolas'), '"Consolas", monospace');
  assert.equal(formatFontFamilyValue('monospace'), 'monospace');
  assert.equal(extractPrimaryFontName('"Cascadia Code", monospace'), 'Cascadia Code');
});

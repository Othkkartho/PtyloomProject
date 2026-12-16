import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FONT_SIZE_PRESETS,
  extractPrimaryFontName,
  formatFontFamilyValue,
  resolveFontDisplayName,
} from '../src/utils/fontUtils.ts';

test('FONT_SIZE_PRESETS supports font sizes up to 48px', () => {
  assert.equal(Math.max(...FONT_SIZE_PRESETS), 48);
  assert.ok(FONT_SIZE_PRESETS.includes(36));
  assert.ok(FONT_SIZE_PRESETS.includes(48));
});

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

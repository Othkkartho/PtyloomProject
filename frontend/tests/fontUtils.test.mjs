import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASCII_FONT_ALIAS,
  FONT_SIZE_PRESETS,
  buildAsciiFontFaceCss,
  buildEffectiveTerminalFontFamily,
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

test('buildAsciiFontFaceCss and buildEffectiveTerminalFontFamily support dual fonts and emoji', () => {
  const css = buildAsciiFontFaceCss('"Cascadia Code", monospace');
  assert.ok(css.includes(ASCII_FONT_ALIAS));
  assert.ok(css.includes('unicode-range: U+0000-007F'));
  assert.equal(buildAsciiFontFaceCss('monospace'), '');

  const stack = buildEffectiveTerminalFontFamily('"Cascadia Code", monospace', 'D2Coding', true);
  assert.ok(stack.startsWith(`"${ASCII_FONT_ALIAS}", "D2Coding"`));
  assert.ok(stack.includes('Noto Color Emoji'));

  const noEmoji = buildEffectiveTerminalFontFamily('"Cascadia Code", monospace', '', false);
  assert.equal(noEmoji.includes('Noto Color Emoji'), false);
});

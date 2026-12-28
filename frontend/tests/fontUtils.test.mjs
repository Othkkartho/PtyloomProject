import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASCII_FONT_ALIAS,
  FONT_SIZE_PRESETS,
  buildAsciiFontFaceCss,
  buildEffectiveTerminalFontFamily,
  classifyFontMetrics,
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

test('classifyFontMetrics detects proportional vs monospace fonts', () => {
  assert.equal(classifyFontMetrics({ wWidth: 14, iWidth: 5 }).isProportional, true);
  assert.equal(classifyFontMetrics({ wWidth: 8.4, iWidth: 8.4 }).isProportional, false);
  assert.equal(classifyFontMetrics({ wWidth: 0, iWidth: 0 }).isProportional, false);
});

test('buildAsciiFontFaceCss and buildEffectiveTerminalFontFamily support dual fonts, macOS direct stack, and Windows proportional Korean anchoring', () => {
  const css = buildAsciiFontFaceCss('"Cascadia Code", monospace');
  assert.ok(css.includes(ASCII_FONT_ALIAS));
  assert.ok(css.includes('unicode-range: U+0000-007F'));
  assert.equal(buildAsciiFontFaceCss('monospace'), '');

  // Windows dual font with alias enabled
  const winDualAlias = buildEffectiveTerminalFontFamily(
    '"Cascadia Code", monospace',
    'D2Coding',
    true,
    { platform: 'win', isMac: false, useAsciiUnicodeRangeAlias: true }
  );
  assert.ok(winDualAlias.startsWith(`"${ASCII_FONT_ALIAS}", "D2Coding"`));
  assert.ok(winDualAlias.includes('Noto Color Emoji'));

  // macOS never uses PtyloomAsciiFont @font-face alias (blocked by WKWebView local())
  const macDual = buildEffectiveTerminalFontFamily(
    '"SF Mono", monospace',
    'Apple SD Gothic Neo',
    true,
    { platform: 'mac', isMac: true, useAsciiUnicodeRangeAlias: true }
  );
  assert.equal(macDual.includes(ASCII_FONT_ALIAS), false);
  assert.ok(macDual.startsWith('"SF Mono", "Apple SD Gothic Neo"'));

  // Windows proportional Korean primary font gets anchored by monospace metric fonts
  const winProp = buildEffectiveTerminalFontFamily(
    '"Malgun Gothic", monospace',
    '',
    true,
    { platform: 'win', isMac: false, asciiIsProportional: true }
  );
  assert.ok(winProp.startsWith('"Cascadia Mono", "Consolas", "Malgun Gothic"'));

  const noEmoji = buildEffectiveTerminalFontFamily(
    '"Cascadia Code", monospace',
    '',
    false,
    { platform: 'win', isMac: false }
  );
  assert.equal(noEmoji.includes('Noto Color Emoji'), false);
});

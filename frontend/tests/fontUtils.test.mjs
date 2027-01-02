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
  isKnownProportionalCjkFont,
  resolveFontDisplayName,
  resolveMonospaceTwin,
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
  assert.equal(classifyFontMetrics({ wWidth: 11, iWidth: 10, fontSize: 14 }).isProportional, true);
  assert.equal(classifyFontMetrics({ wWidth: 9.8, iWidth: 9.8, zeroWidth: 8.0, fontSize: 14 }).isProportional, true);
  assert.equal(classifyFontMetrics({ wWidth: 8.4, iWidth: 8.4, zeroWidth: 8.4, fontSize: 14 }).isProportional, false);
  assert.equal(classifyFontMetrics({ wWidth: 0, iWidth: 0 }).isProportional, false);
});

test('isKnownProportionalCjkFont detects macOS and Windows proportional Korean fonts', () => {
  assert.equal(isKnownProportionalCjkFont('"Apple SD Gothic Neo", monospace'), true);
  assert.equal(isKnownProportionalCjkFont('AppleGothic'), true);
  assert.equal(isKnownProportionalCjkFont('NanumGothic'), true);
  assert.equal(isKnownProportionalCjkFont('AppleMyungjo'), true);
  assert.equal(isKnownProportionalCjkFont('Malgun Gothic'), true);
  assert.equal(isKnownProportionalCjkFont('맑은 고딕'), true);
  assert.equal(isKnownProportionalCjkFont('D2Coding'), false);
  assert.equal(isKnownProportionalCjkFont('NanumGothicCoding'), false);
  assert.equal(isKnownProportionalCjkFont('Menlo'), false);
});

test('resolveMonospaceTwin maps proportional CJK fonts to bundled monospace twins', () => {
  assert.equal(resolveMonospaceTwin('"Gulim", monospace'), 'GulimChe');
  assert.equal(resolveMonospaceTwin('굴림'), 'GulimChe');
  assert.equal(resolveMonospaceTwin('Dotum'), 'DotumChe');
  assert.equal(resolveMonospaceTwin('돋움'), 'DotumChe');
  assert.equal(resolveMonospaceTwin('Batang'), 'BatangChe');
  assert.equal(resolveMonospaceTwin('바탕'), 'BatangChe');
  assert.equal(resolveMonospaceTwin('Gungsuh'), 'GungsuhChe');
  assert.equal(resolveMonospaceTwin('궁서'), 'GungsuhChe');
  assert.equal(resolveMonospaceTwin('MS PGothic'), 'MS Gothic');
  assert.equal(resolveMonospaceTwin('Consolas'), null);
  assert.equal(resolveMonospaceTwin('Malgun Gothic'), null);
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

  // Setting BOTH ASCII and Non-ASCII to Gulim maps to GulimChe + mono anchor without alias
  const gulimBoth = buildEffectiveTerminalFontFamily(
    '"Gulim", monospace',
    'Gulim',
    true,
    { platform: 'win', isMac: false, asciiIsProportional: true, useAsciiUnicodeRangeAlias: true }
  );
  assert.equal(gulimBoth.includes(ASCII_FONT_ALIAS), false);
  assert.ok(gulimBoth.startsWith('"GulimChe", "Cascadia Mono", "Consolas", "Gulim"'));

  // Dual font with Gulim (ASCII) + Malgun Gothic (Non-ASCII) aliases local("GulimChe")
  const gulimCss = buildAsciiFontFaceCss('"Gulim", monospace');
  assert.ok(gulimCss.includes('local("GulimChe")'));
  assert.equal(gulimCss.includes('local("Gulim")'), false);

  // Setting BOTH ASCII and Non-ASCII to Malgun Gothic (no twin) anchors with mono and never aliases
  const malgunBoth = buildEffectiveTerminalFontFamily(
    '"Malgun Gothic", monospace',
    'Malgun Gothic',
    true,
    { platform: 'win', isMac: false, asciiIsProportional: true, useAsciiUnicodeRangeAlias: true }
  );
  assert.equal(malgunBoth.includes(ASCII_FONT_ALIAS), false);
  assert.ok(malgunBoth.startsWith('"Cascadia Mono", "Consolas", "Malgun Gothic"'));

  // macOS proportional Korean fonts always anchor ASCII with Menlo/Monaco even without explicit flag
  const macAppleSd = buildEffectiveTerminalFontFamily(
    '"Apple SD Gothic Neo", monospace',
    '',
    true,
    { platform: 'mac', isMac: true }
  );
  assert.ok(macAppleSd.startsWith('"Menlo", "Monaco", "Apple SD Gothic Neo"'));

  const macNanum = buildEffectiveTerminalFontFamily(
    '"NanumGothic", monospace',
    'NanumGothic',
    true,
    { platform: 'mac', isMac: true }
  );
  assert.ok(macNanum.startsWith('"Menlo", "Monaco", "NanumGothic"'));

  // macOS monospace Korean font stays direct without anchor
  const macD2 = buildEffectiveTerminalFontFamily(
    '"D2Coding", monospace',
    '',
    true,
    { platform: 'mac', isMac: true }
  );
  assert.ok(macD2.startsWith('"D2Coding"'));
});

test('buildEffectiveTerminalFontFamily lists monospace before every emoji font', () => {
  const emojiFonts = ['"Apple Color Emoji"', '"Segoe UI Emoji"', '"Noto Color Emoji"'];
  const fontPairs = [
    ['"Cascadia Code", monospace', ''],
    ['"Cascadia Code", monospace', 'D2Coding'],
    ['"Malgun Gothic", monospace', ''],
    ['"Gulim", monospace', ''],
    ['monospace', ''],
  ];
  for (const platform of ['mac', 'win', 'linux']) {
    for (const useAsciiUnicodeRangeAlias of [false, true]) {
      for (const [ascii, nonAscii] of fontPairs) {
        const stack = buildEffectiveTerminalFontFamily(ascii, nonAscii, true, {
          platform,
          useAsciiUnicodeRangeAlias,
        });
        const families = stack.split(', ');
        const monospaceIndex = families.indexOf('monospace');
        assert.notEqual(monospaceIndex, -1, `${platform}: no monospace in ${stack}`);
        assert.equal(families.lastIndexOf('monospace'), monospaceIndex);
        for (const emoji of emojiFonts) {
          assert.ok(
            families.indexOf(emoji) > monospaceIndex,
            `${platform}: ${emoji} must follow monospace in ${stack}`
          );
        }
      }
    }
  }

  assert.equal(
    buildEffectiveTerminalFontFamily('"Cascadia Code", monospace', '', true, { platform: 'linux' }),
    '"Cascadia Code", monospace, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"'
  );
});

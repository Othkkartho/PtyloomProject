export const FONT_SIZE_PRESETS = [
  8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 36, 40, 44, 48,
];

export function extractPrimaryFontName(fontFamily: string): string {
  const first = fontFamily.split(',')[0]?.trim() ?? '';
  return first.replace(/^["']|["']$/g, '').trim() || 'monospace';
}

export function resolveFontDisplayName(
  font: { family: string; localized_names?: Record<string, string> },
  lang: string
): string {
  const localized = font.localized_names?.[lang]?.trim();
  if (localized) return localized;
  const english = font.localized_names?.en?.trim();
  if (english) return english;
  return font.family;
}

export function formatFontFamilyValue(fontName: string): string {
  const clean = fontName.replace(/["']/g, '').trim();
  if (!clean) return 'monospace';
  if (
    clean.toLowerCase() === 'monospace' ||
    clean.toLowerCase() === 'sans-serif' ||
    clean.toLowerCase() === 'serif'
  ) {
    return clean;
  }
  return `"${clean}", monospace`;
}

export const ASCII_FONT_ALIAS = 'PtyloomAsciiFont';

const EMOJI_FONT_FALLBACK =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';

/**
 * Generates CSS `@font-face` rules restricting the ASCII font to U+0000-007F
 * when a distinct non-ASCII font is configured.
 */
export function buildAsciiFontFaceCss(asciiFontFamily: string): string {
  const primary = extractPrimaryFontName(asciiFontFamily);
  if (!primary || primary.toLowerCase() === 'monospace') {
    return '';
  }
  const safe = primary.replace(/["'\\]/g, '');
  return `@font-face {
  font-family: "${ASCII_FONT_ALIAS}";
  src: local("${safe}");
  unicode-range: U+0000-007F;
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "${ASCII_FONT_ALIAS}";
  src: local("${safe} Bold"), local("${safe}");
  unicode-range: U+0000-007F;
  font-weight: 700;
  font-style: normal;
}`;
}

export function buildEffectiveTerminalFontFamily(
  asciiFontFamily: string,
  nonAsciiFontFamily?: string,
  colorEmoji = true
): string {
  const asciiClean = asciiFontFamily.trim() || 'monospace';
  const nonAscii = (nonAsciiFontFamily ?? '').trim();
  const parts: string[] = [];

  if (nonAscii && extractPrimaryFontName(nonAscii).toLowerCase() !== 'monospace') {
    const primaryAscii = extractPrimaryFontName(asciiClean);
    if (primaryAscii && primaryAscii.toLowerCase() !== 'monospace') {
      parts.push(`"${ASCII_FONT_ALIAS}"`);
    }
    const safeNonAscii = extractPrimaryFontName(nonAscii).replace(/["'\\]/g, '');
    parts.push(`"${safeNonAscii}"`);
  }

  parts.push(asciiClean);
  if (colorEmoji && !parts.some((p) => p.toLowerCase().includes('emoji'))) {
    parts.push(EMOJI_FONT_FALLBACK);
  }
  if (!parts.some((p) => p.toLowerCase().includes('monospace'))) {
    parts.push('monospace');
  }
  return parts.join(', ');
}

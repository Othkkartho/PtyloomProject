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

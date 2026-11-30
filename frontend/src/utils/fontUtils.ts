export const FONT_SIZE_PRESETS = [
  8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32,
];

export function extractPrimaryFontName(fontFamily: string): string {
  const first = fontFamily.split(',')[0]?.trim() ?? '';
  return first.replace(/^["']|["']$/g, '').trim() || 'monospace';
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

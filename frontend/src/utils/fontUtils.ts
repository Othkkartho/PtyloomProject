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

const MONO_ANCHOR_WINDOWS = '"Cascadia Mono", "Consolas"';
const MONO_ANCHOR_MAC = '"Menlo", "Monaco"';
const MONO_ANCHOR_LINUX = '"DejaVu Sans Mono", "Liberation Mono"';

const PROPORTIONAL_TO_MONO_TWIN: Record<string, string> = {
  gulim: 'GulimChe',
  '굴림': 'GulimChe',
  dotum: 'DotumChe',
  '돋움': 'DotumChe',
  batang: 'BatangChe',
  '바탕': 'BatangChe',
  gungsuh: 'GungsuhChe',
  '궁서': 'GungsuhChe',
  'ms pgothic': 'MS Gothic',
  'ms ui gothic': 'MS Gothic',
  'ms pmincho': 'MS Mincho',
};

/**
 * Maps known proportional CJK system fonts to their bundled monospace twin
 * so xterm.js keeps exact 1:2 cell metrics without losing the font's appearance.
 */
export function resolveMonospaceTwin(fontFamily: string): string | null {
  const primary = extractPrimaryFontName(fontFamily).toLowerCase();
  return PROPORTIONAL_TO_MONO_TWIN[primary] ?? null;
}

export interface FontCharacteristics {
  isProportional: boolean;
  hasOwnHangul: boolean;
}

export function classifyFontMetrics(metrics: {
  wWidth: number;
  iWidth: number;
  fontSize?: number;
}): { isProportional: boolean } {
  const { wWidth, iWidth, fontSize } = metrics;
  if (!(wWidth > 0) || !(iWidth > 0)) {
    return { isProportional: false };
  }
  const wideEmRatio =
    typeof fontSize === 'number' && fontSize > 0 && wWidth > fontSize * 0.72;
  return { isProportional: wWidth > iWidth * 1.15 || wideEmRatio };
}

const characteristicsCache = new Map<string, FontCharacteristics>();

function detectPlatformKind(): 'mac' | 'win' | 'linux' {
  if (typeof navigator === 'undefined') return 'win';
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (ua.includes('mac') || ua.includes('darwin')) return 'mac';
  if (ua.includes('win')) return 'win';
  return 'linux';
}

/**
 * Measures whether the primary font is proportional (e.g., Malgun Gothic / Gulim /
 * Apple SD Gothic Neo) and whether it contains its own Hangul glyphs.
 */
export function measureFontCharacteristics(
  fontFamily: string,
  fontSize = 14
): FontCharacteristics {
  const primary = extractPrimaryFontName(fontFamily);
  if (!primary || primary.toLowerCase() === 'monospace') {
    return { isProportional: false, hasOwnHangul: false };
  }
  const cacheKey = `${primary.toLowerCase()}@${fontSize}`;
  const cached = characteristicsCache.get(cacheKey);
  if (cached) return cached;

  if (typeof document === 'undefined') {
    return { isProportional: false, hasOwnHangul: false };
  }

  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return { isProportional: false, hasOwnHangul: false };

    const safe = primary.replace(/["'\\]/g, '');
    ctx.font = `${fontSize}px "${safe}", monospace`;
    const wWidth = ctx.measureText('W').width;
    const iWidth = ctx.measureText('i').width;
    const { isProportional } = classifyFontMetrics({ wWidth, iWidth, fontSize });

    // Detect own Hangul glyphs by comparing rendered pixels of '한' against 2 distinct fallbacks
    const sampleSize = 24;
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const renderSample = (stack: string): Uint8ClampedArray => {
      ctx.clearRect(0, 0, sampleSize, sampleSize);
      ctx.fillStyle = '#fff';
      ctx.font = `${fontSize}px ${stack}`;
      ctx.textBaseline = 'top';
      ctx.fillText('한', 2, 2);
      return ctx.getImageData(0, 0, sampleSize, sampleSize).data;
    };
    const pxPrimaryMono = renderSample(`"${safe}", monospace`);
    const pxMonoOnly = renderSample('monospace');
    const pxPrimarySerif = renderSample(`"${safe}", serif`);
    const pxSerifOnly = renderSample('serif');

    const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      for (let i = 3; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) > 16) return true;
      }
      return false;
    };
    const hasOwnHangul =
      differs(pxPrimaryMono, pxMonoOnly) || differs(pxPrimarySerif, pxSerifOnly);

    const result: FontCharacteristics = { isProportional, hasOwnHangul };
    characteristicsCache.set(cacheKey, result);
    return result;
  } catch {
    return { isProportional: false, hasOwnHangul: false };
  }
}

/**
 * Generates CSS `@font-face` rules restricting the ASCII font to U+0000-007F
 * when a distinct non-ASCII font is configured on non-macOS WebViews.
 */
export function buildAsciiFontFaceCss(asciiFontFamily: string): string {
  const primary = extractPrimaryFontName(asciiFontFamily);
  if (!primary || primary.toLowerCase() === 'monospace') {
    return '';
  }
  const effectivePrimary = resolveMonospaceTwin(primary) ?? primary;
  const safe = effectivePrimary.replace(/["'\\]/g, '');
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

export interface EffectiveFontOptions {
  isMac?: boolean;
  platform?: 'mac' | 'win' | 'linux';
  asciiIsProportional?: boolean;
  useAsciiUnicodeRangeAlias?: boolean;
}

export function buildEffectiveTerminalFontFamily(
  asciiFontFamily: string,
  nonAsciiFontFamily?: string,
  colorEmoji = true,
  options?: EffectiveFontOptions
): string {
  const platform = options?.platform ?? (options?.isMac ? 'mac' : detectPlatformKind());
  const isMac = options?.isMac ?? platform === 'mac';
  const asciiIsProportional = Boolean(options?.asciiIsProportional);

  const asciiClean = asciiFontFamily.trim() || 'monospace';
  const primaryAscii = extractPrimaryFontName(asciiClean);
  const safeAscii = primaryAscii.replace(/["'\\]/g, '');
  const twin = resolveMonospaceTwin(primaryAscii);
  const nonAsciiRaw = (nonAsciiFontFamily ?? '').trim();
  const primaryNonAscii = extractPrimaryFontName(nonAsciiRaw);
  const hasDistinctNonAscii =
    Boolean(nonAsciiRaw) &&
    primaryNonAscii.toLowerCase() !== 'monospace' &&
    primaryNonAscii.toLowerCase() !== primaryAscii.toLowerCase() &&
    (!twin || primaryNonAscii.toLowerCase() !== twin.toLowerCase());
  const safeNonAscii = primaryNonAscii.replace(/["'\\]/g, '');
  const useAlias =
    Boolean(options?.useAsciiUnicodeRangeAlias) &&
    !isMac &&
    hasDistinctNonAscii &&
    (!asciiIsProportional || Boolean(twin));

  const anchor =
    platform === 'mac'
      ? MONO_ANCHOR_MAC
      : platform === 'linux'
        ? MONO_ANCHOR_LINUX
        : MONO_ANCHOR_WINDOWS;

  const parts: string[] = [];

  if (!hasDistinctNonAscii) {
    if (twin) {
      parts.push(`"${twin}"`);
      parts.push(anchor);
    } else if (asciiIsProportional) {
      // Anchor monospace cell metrics with a platform mono font first so
      // xterm.js doesn't inflate ASCII character spacing.
      parts.push(anchor);
    }
  } else if (useAlias && primaryAscii && primaryAscii.toLowerCase() !== 'monospace') {
    parts.push(`"${ASCII_FONT_ALIAS}"`);
    parts.push(`"${safeNonAscii}"`);
  } else {
    // On macOS WKWebView (and when ASCII font has no Hangul glyphs or cannot be
    // aliased safely), list real font families directly.
    if (twin) {
      parts.push(`"${twin}"`);
      parts.push(anchor);
    } else if (asciiIsProportional) {
      parts.push(anchor);
    } else if (safeAscii && safeAscii.toLowerCase() !== 'monospace') {
      parts.push(`"${safeAscii}"`);
    }
    parts.push(`"${safeNonAscii}"`);
  }

  if (safeAscii && safeAscii.toLowerCase() !== 'monospace') {
    const quoted = `"${safeAscii}"`;
    if (!parts.some((p) => p.toLowerCase() === quoted.toLowerCase())) {
      parts.push(quoted);
    }
  }

  if (colorEmoji && !parts.some((p) => p.toLowerCase().includes('emoji'))) {
    parts.push(EMOJI_FONT_FALLBACK);
  }
  if (!parts.some((p) => p.toLowerCase().includes('monospace'))) {
    parts.push('monospace');
  }
  return parts.join(', ');
}

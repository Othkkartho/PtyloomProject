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

const KNOWN_PROPORTIONAL_CJK_FONTS = new Set([
  'apple sd gothic neo',
  'applegothic',
  'applemyungjo',
  'gungseo',
  'pcmyungjo',
  'pilgi',
  'headlinea',
  'nanumgothic',
  'nanum gothic',
  'nanummyeongjo',
  'nanum myeongjo',
  'nanumsquare',
  'nanumsquare neo',
  'nanumbarunpen',
  'nanumbrush',
  'nanumpen',
  'noto sans kr',
  'noto serif kr',
  'pretendard',
  'spoqa han sans neo',
  'bm doyeon',
  'bm dohyeon',
  'bm hanna',
  'bm hanna 11yrs old',
  'bm hanna air',
  'bm hanna pro',
  'bm jua',
  'bm kiranghaerang',
  'bm yeonsung',
  'malgun gothic',
  '맑은 고딕',
  '애플 sd 산돌고딕 neo',
  '애플고딕',
  '애플명조',
  '나눔고딕',
  '나눔명조',
  '나눔스퀘어',
  'gulim',
  '굴림',
  'dotum',
  '돋움',
  'batang',
  '바탕',
  'gungsuh',
  '궁서',
]);

/**
 * Returns true for well-known proportional Korean/CJK system fonts so macOS
 * WKWebView always anchors monospace ASCII cell metrics even before font load.
 */
export function isKnownProportionalCjkFont(fontFamily: string): boolean {
  const primary = extractPrimaryFontName(fontFamily).toLowerCase();
  return KNOWN_PROPORTIONAL_CJK_FONTS.has(primary);
}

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
  zeroWidth?: number;
  fontSize?: number;
}): { isProportional: boolean } {
  const { wWidth, iWidth, zeroWidth, fontSize } = metrics;
  if (!(wWidth > 0) || !(iWidth > 0)) {
    return { isProportional: false };
  }
  const wideEmRatio =
    typeof fontSize === 'number' && fontSize > 0 && wWidth > fontSize * 0.72;
  const differsFromZero =
    typeof zeroWidth === 'number' &&
    zeroWidth > 0 &&
    Math.abs(wWidth - zeroWidth) > Math.max(0.8, zeroWidth * 0.12);
  return { isProportional: wWidth > iWidth * 1.15 || wideEmRatio || differsFromZero };
}

const characteristicsCache = new Map<string, FontCharacteristics>();

export function clearFontCharacteristicsCache(): void {
  characteristicsCache.clear();
}

function detectPlatformKind(): 'mac' | 'win' | 'linux' {
  if (typeof navigator === 'undefined') return 'win';
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (ua.includes('mac') || ua.includes('darwin')) return 'mac';
  if (ua.includes('win')) return 'win';
  return 'linux';
}

function measureWithDomSpan(
  safePrimary: string,
  fontSize: number
): { wWidth: number; iWidth: number; zeroWidth: number; loadedDifferently: boolean } | null {
  if (typeof document === 'undefined' || !document.body) return null;
  const span = document.createElement('span');
  span.style.position = 'fixed';
  span.style.left = '-9999px';
  span.style.top = '-9999px';
  span.style.visibility = 'hidden';
  span.style.whiteSpace = 'pre';
  span.style.fontSize = `${fontSize}px`;
  span.style.fontKerning = 'none';
  span.style.letterSpacing = '0px';
  span.style.padding = '0';
  span.style.margin = '0';
  span.style.border = '0';
  document.body.appendChild(span);
  try {
    const measure = (stack: string, text: string) => {
      span.style.fontFamily = stack;
      span.textContent = text;
      return span.getBoundingClientRect().width / text.length;
    };
    const wWidth = measure(`"${safePrimary}", monospace`, 'WWWWWWWWWW');
    const iWidth = measure(`"${safePrimary}", monospace`, 'iiiiiiiiii');
    const zeroWidth = measure(`"${safePrimary}", monospace`, '0000000000');
    const monoW = measure('monospace', 'WWWWWWWWWW');
    const monoI = measure('monospace', 'iiiiiiiiii');
    const loadedDifferently =
      Math.abs(wWidth - monoW) > 0.05 || Math.abs(iWidth - monoI) > 0.05;
    return { wWidth, iWidth, zeroWidth, loadedDifferently };
  } finally {
    span.remove();
  }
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
  if (isKnownProportionalCjkFont(primary)) {
    return { isProportional: true, hasOwnHangul: true };
  }
  const cacheKey = `${primary.toLowerCase()}@${fontSize}`;
  const cached = characteristicsCache.get(cacheKey);
  if (cached) return cached;

  if (typeof document === 'undefined') {
    return { isProportional: false, hasOwnHangul: false };
  }

  try {
    const safe = primary.replace(/["'\\]/g, '');
    const domMetrics = measureWithDomSpan(safe, fontSize);
    let isProportional = false;
    let shouldCache = true;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    if (domMetrics && domMetrics.wWidth > 0 && domMetrics.iWidth > 0) {
      isProportional = classifyFontMetrics({
        wWidth: domMetrics.wWidth,
        iWidth: domMetrics.iWidth,
        zeroWidth: domMetrics.zeroWidth,
        fontSize,
      }).isProportional;
      shouldCache = domMetrics.loadedDifferently || isProportional;
    } else if (ctx) {
      ctx.font = `${fontSize}px "${safe}", monospace`;
      const wWidth = ctx.measureText('W').width;
      const iWidth = ctx.measureText('i').width;
      const zeroWidth = ctx.measureText('0').width;
      isProportional = classifyFontMetrics({ wWidth, iWidth, zeroWidth, fontSize }).isProportional;
    }

    let hasOwnHangul = false;
    if (ctx) {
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
      hasOwnHangul =
        differs(pxPrimaryMono, pxMonoOnly) || differs(pxPrimarySerif, pxSerifOnly);
    }

    const result: FontCharacteristics = { isProportional, hasOwnHangul };
    if (shouldCache) {
      characteristicsCache.set(cacheKey, result);
    }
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

  const asciiClean = asciiFontFamily.trim() || 'monospace';
  const primaryAscii = extractPrimaryFontName(asciiClean);
  const safeAscii = primaryAscii.replace(/["'\\]/g, '');
  const asciiIsProportional =
    Boolean(options?.asciiIsProportional) || isKnownProportionalCjkFont(primaryAscii);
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

  // Emoji fonts contain wide ASCII digits (keycap bases), so `monospace` must come
  // first or digits render from them whenever the primary font is not installed.
  if (!parts.some((p) => p.toLowerCase() === 'monospace')) {
    parts.push('monospace');
  }
  if (colorEmoji && !parts.some((p) => p.toLowerCase().includes('emoji'))) {
    parts.push(EMOJI_FONT_FALLBACK);
  }
  return parts.join(', ');
}

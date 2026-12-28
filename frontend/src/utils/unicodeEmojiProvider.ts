// xterm.js v6 UnicodeService bit layout: (kind << 3) | ((width & 3) << 1) | (shouldJoin ? 1 : 0)
const ZWJ = 0x200d;
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const KEYCAP = 0x20e3;

function packProperty(kind: number, width: 0 | 1 | 2, shouldJoin: boolean): number {
  return ((kind & 0xffffff) << 3) | ((width & 3) << 1) | (shouldJoin ? 1 : 0);
}

function isCombiningMark(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1160 && cp <= 0x11ff) || // Hangul Jungseong & Jongseong (NFD)
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xd7b0 && cp <= 0xd7c6) || // Hangul Jungseong Extended-B
    (cp >= 0xd7cb && cp <= 0xd7fb) || // Hangul Jongseong Extended-B
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

function isSkinToneModifier(cp: number): boolean {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isEmojiPresentation(cp: number): boolean {
  return (
    (cp >= 0x1f300 && cp <= 0x1f5ff) || // Misc Symbols & Pictographs
    (cp >= 0x1f600 && cp <= 0x1f64f) || // Emoticons
    (cp >= 0x1f680 && cp <= 0x1f6ff) || // Transport & Map
    (cp >= 0x1f700 && cp <= 0x1f77f) || // Alchemical
    (cp >= 0x1f780 && cp <= 0x1f7ff) || // Geometric Extended
    (cp >= 0x1f800 && cp <= 0x1f8ff) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) || // Supplemental Symbols & Pictographs
    (cp >= 0x1fa00 && cp <= 0x1faff) || // Symbols & Pictographs Extended-A
    (cp >= 0x2600 && cp <= 0x26ff) || // Misc Symbols (basic emoji subset)
    (cp >= 0x2700 && cp <= 0x27bf) || // Dingbats
    cp === 0x231a ||
    cp === 0x231b ||
    cp === 0x23e9 ||
    cp === 0x23ea ||
    cp === 0x23f0 ||
    cp === 0x23f3 ||
    cp === 0x25fd ||
    cp === 0x25fe ||
    cp === 0x2b50 ||
    cp === 0x2b55
  );
}

function isCjkWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33bf) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97c) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd)
  );
}

const KIND_NORMAL = 0;
const KIND_ZWJ = 1;
const KIND_RI = 2;
const KIND_EMOJI = 3;

export function emojiWcwidth(codepoint: number): 0 | 1 | 2 {
  if (codepoint === 0) return 0;
  if (codepoint < 32 || (codepoint >= 0x7f && codepoint < 0xa0)) return 0;
  if (
    codepoint === ZWJ ||
    codepoint === VS15 ||
    codepoint === VS16 ||
    codepoint === KEYCAP ||
    isCombiningMark(codepoint) ||
    isSkinToneModifier(codepoint)
  ) {
    return 0;
  }
  if (isEmojiPresentation(codepoint) || isRegionalIndicator(codepoint) || isCjkWide(codepoint)) {
    return 2;
  }
  return 1;
}

export function emojiCharProperties(codepoint: number, preceding: number): number {
  const prevKind = preceding >> 3;
  const prevWidth = ((preceding >> 1) & 3) as 0 | 1 | 2;

  if (codepoint === ZWJ) {
    return packProperty(KIND_ZWJ, 0, true);
  }
  if (codepoint === VS16) {
    // Upgrade preceding symbol to width 2 emoji presentation when possible
    return packProperty(KIND_EMOJI, prevWidth === 1 ? 2 : prevWidth, true);
  }
  if (codepoint === VS15) {
    return packProperty(KIND_NORMAL, 1, true);
  }
  if (codepoint === KEYCAP || isSkinToneModifier(codepoint) || isCombiningMark(codepoint)) {
    return packProperty(prevKind, 0, true);
  }
  if (isRegionalIndicator(codepoint)) {
    if (prevKind === KIND_RI) {
      // Second regional indicator joins to form a flag emoji
      return packProperty(KIND_NORMAL, 2, true);
    }
    return packProperty(KIND_RI, 2, false);
  }
  if (prevKind === KIND_ZWJ) {
    // Character after ZWJ joins into the preceding grapheme cluster
    return packProperty(KIND_EMOJI, 2, true);
  }
  if (isEmojiPresentation(codepoint)) {
    return packProperty(KIND_EMOJI, 2, false);
  }
  if (isCjkWide(codepoint)) {
    return packProperty(KIND_NORMAL, 2, false);
  }
  return packProperty(KIND_NORMAL, emojiWcwidth(codepoint), false);
}

export const UNICODE_EMOJI_VERSION = '15-emoji';

export const UnicodeEmojiProvider = {
  version: UNICODE_EMOJI_VERSION,
  wcwidth: emojiWcwidth,
  charProperties: emojiCharProperties,
};

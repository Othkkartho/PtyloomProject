/**
 * Streaming UTF-8 decoder + Hangul NFD -> NFC composer for terminal I/O.
 * Ensures macOS decomposed Hangul jamo sequences (U+1100..U+11FF) compose
 * cleanly into precomposed NFC syllables even when split across stream chunks.
 */

const NON_ASCII_RE = /[^\x00-\x7F]/;

function isHangulChoseong(cp: number): boolean {
  return cp >= 0x1100 && cp <= 0x115f;
}

function isHangulJungseong(cp: number): boolean {
  return cp >= 0x1160 && cp <= 0x11a7;
}

function isHangulLvSyllable(cp: number): boolean {
  return cp >= 0xac00 && cp <= 0xd7a3 && (cp - 0xac00) % 28 === 0;
}

function findTrailingComposableStart(text: string): number {
  if (!text) return text.length;
  const last = text.codePointAt(text.length - 1);
  if (last === undefined) return text.length;

  // Walk back over any composable trailing jamo / LV syllable
  let idx = text.length;
  if (isHangulChoseong(last)) {
    return idx - 1;
  }
  if (isHangulLvSyllable(last)) {
    return idx - 1;
  }
  if (isHangulJungseong(last)) {
    idx -= 1;
    while (idx > 0) {
      const prev = text.codePointAt(idx - 1);
      if (prev === undefined) break;
      if (isHangulChoseong(prev) || isHangulJungseong(prev)) {
        idx -= 1;
        if (isHangulChoseong(prev)) break;
      } else {
        break;
      }
    }
    return idx;
  }
  return text.length;
}

export function normalizeInputNfc(text: string): string {
  if (!text || !NON_ASCII_RE.test(text)) {
    return text;
  }
  return text.normalize('NFC');
}

export interface HangulNfcStream {
  push: (chunk: Uint8Array) => string;
  flush: () => string;
  hasPending: () => boolean;
}

export function createHangulNfcStream(): HangulNfcStream {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let pending = '';

  return {
    push(chunk: Uint8Array): string {
      const decoded = decoder.decode(chunk, { stream: true });
      if (!decoded) return '';
      if (!pending && !NON_ASCII_RE.test(decoded)) {
        return decoded;
      }
      const combined = (pending + decoded).normalize('NFC');
      const splitIdx = findTrailingComposableStart(combined);
      if (splitIdx < combined.length) {
        pending = combined.slice(splitIdx);
        return combined.slice(0, splitIdx);
      }
      pending = '';
      return combined;
    },
    flush(): string {
      const tail = decoder.decode();
      if (!pending && !tail) return '';
      const out = (pending + tail).normalize('NFC');
      pending = '';
      return out;
    },
    hasPending(): boolean {
      return pending.length > 0;
    },
  };
}

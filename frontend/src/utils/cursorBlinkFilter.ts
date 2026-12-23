const ESC = 0x1b;
const CSI_BRACKET = 0x5b; // '['
const SPACE = 0x20;
const FINAL_DECRST = 0x6c; // 'l'
const FINAL_DECSCUSR = 0x71; // 'q'
const MAX_PENDING_BYTES = 64;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Rewrites a single CSI sequence body (bytes after `ESC [` inclusive of final byte).
 * Returns `null` to drop the sequence completely, or replacement bytes.
 */
function rewriteCsiSequence(seq: Uint8Array): Uint8Array | null {
  // seq starts with [ESC, '[']
  if (seq.length < 3) return seq;
  const finalByte = seq[seq.length - 1];
  const body = seq.subarray(2, seq.length - 1);

  // DECRST: CSI ? <params> l  — strip mode 12 (cursor blink off)
  if (finalByte === FINAL_DECRST && body.length >= 2 && body[0] === 0x3f /* '?' */) {
    const paramText = decoder.decode(body.subarray(1));
    if (!/^[0-9;]+$/.test(paramText)) return seq;
    const params = paramText.split(';');
    if (!params.includes('12')) return seq;
    const remaining = params.filter((p) => p !== '12' && p.length > 0);
    if (remaining.length === 0) return null;
    return encoder.encode(`\x1b[?${remaining.join(';')}l`);
  }

  // DECSCUSR: CSI <ps> SP q — map steady cursor styles (2,4,6) to blinking (1,3,5)
  if (finalByte === FINAL_DECSCUSR && body.length >= 1 && body[body.length - 1] === SPACE) {
    const psText = decoder.decode(body.subarray(0, body.length - 1));
    if (!/^[0-9]*$/.test(psText)) return seq;
    const ps = psText === '' ? 0 : Number(psText);
    if (ps === 2) return encoder.encode('\x1b[1 q');
    if (ps === 4) return encoder.encode('\x1b[3 q');
    if (ps === 6) return encoder.encode('\x1b[5 q');
    return seq;
  }

  return seq;
}

export interface CursorBlinkFilter {
  /** Filters an incoming terminal byte chunk. */
  process(chunk: Uint8Array, keepBlink: boolean): Uint8Array;
  /** Flushes any buffered incomplete sequence bytes. */
  flush(): Uint8Array;
}

/**
 * Creates a streaming terminal output filter that prevents remote apps (e.g. vi/vim)
 * from disabling cursor blinking via DECRST 12 (`CSI ? 12 l`) or steady DECSCUSR
 * (`CSI 2/4/6 SP q`) sequences.
 */
export function createCursorBlinkFilter(): CursorBlinkFilter {
  let pending: number[] = [];

  const appendSlice = (out: number[], data: Uint8Array, start: number, end: number) => {
    for (let i = start; i < end; i++) out.push(data[i]);
  };

  return {
    process(chunk: Uint8Array, keepBlink: boolean): Uint8Array {
      if (!keepBlink) {
        if (pending.length === 0) return chunk;
        const merged = new Uint8Array(pending.length + chunk.length);
        merged.set(pending, 0);
        merged.set(chunk, pending.length);
        pending = [];
        return merged;
      }

      const input =
        pending.length > 0
          ? (() => {
              const merged = new Uint8Array(pending.length + chunk.length);
              merged.set(pending, 0);
              merged.set(chunk, pending.length);
              pending = [];
              return merged;
            })()
          : chunk;

      const out: number[] = [];
      let i = 0;

      while (i < input.length) {
        const b = input[i];
        if (b !== ESC) {
          // Fast-forward non-ESC run
          let j = i + 1;
          while (j < input.length && input[j] !== ESC) j++;
          appendSlice(out, input, i, j);
          i = j;
          continue;
        }

        // Possible ESC sequence at index i
        if (i + 1 >= input.length) {
          pending = [ESC];
          break;
        }

        if (input[i + 1] !== CSI_BRACKET) {
          out.push(b);
          i++;
          continue;
        }

        // Scan CSI parameter (0x30-0x3F) and intermediate (0x20-0x2F) bytes until final byte (0x40-0x7E)
        let k = i + 2;
        let foundFinal = false;
        while (k < input.length && k - i < MAX_PENDING_BYTES) {
          const cb = input[k];
          if (cb >= 0x40 && cb <= 0x7e) {
            foundFinal = true;
            break;
          }
          if (cb < 0x20 || cb > 0x3f) {
            // Invalid CSI byte; bail out and pass through
            break;
          }
          k++;
        }

        if (foundFinal) {
          const seq = input.subarray(i, k + 1);
          const rewritten = rewriteCsiSequence(seq);
          if (rewritten) {
            appendSlice(out, rewritten, 0, rewritten.length);
          }
          i = k + 1;
        } else if (k >= input.length && k - i < MAX_PENDING_BYTES) {
          // Incomplete CSI sequence split across chunk boundary
          pending = Array.from(input.subarray(i));
          break;
        } else {
          // Malformed or oversized sequence: emit ESC and continue
          out.push(b);
          i++;
        }
      }

      return new Uint8Array(out);
    },

    flush(): Uint8Array {
      if (pending.length === 0) return new Uint8Array(0);
      const out = new Uint8Array(pending);
      pending = [];
      return out;
    },
  };
}

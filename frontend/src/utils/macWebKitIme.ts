/**
 * macOS WebKit / WKWebView Korean IME compatibility handler.
 *
 * WebKit delivers Korean 2-Set (두벌식) IME edits via `keydown(keyCode=229)` +
 * `input(inputType="insertText")` (first jamo) followed by
 * `input(inputType="insertReplacementText")` (in-place syllable updates /
 * consonant shifts) without firing `compositionstart` / `compositionend`
 * (WebKit Bug #274700 / xterm.js #6284). xterm.js v6's built-in
 * CompositionHelper drops those in-place replacements and dumps raw jamo.
 *
 * This module buffers the active syllable cleanly using a pure state machine
 * (`createMacWebKitImeEngine`), displays a cursor-aligned preedit overlay, and
 * emits NFC-normalized finalized text synchronously on commit boundaries.
 */

import type { Terminal } from '@xterm/xterm';
import { normalizeInputNfc } from './hangulNfc.ts';

const HANGUL_RE = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7A3\uD7B0-\uD7FF]/;
const MODIFIER_ONLY_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'OS']);

export function isHangulText(text: string): boolean {
  return Boolean(text) && HANGUL_RE.test(text);
}

export interface MacImeKeyEventLike {
  key: string;
  keyCode: number;
  isComposing: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export interface MacImeInputResult {
  handled: boolean;
  shouldClearTextarea: boolean;
}

export type MacImeKeyDecision = 'swallow-for-ime' | 'flushed-passthrough' | 'passthrough';

export interface MacWebKitImeCallbacks {
  onCommit: (text: string) => void;
  onPreeditChange: (text: string) => void;
}

export interface MacWebKitImeEngine {
  handleCompositionStart: () => void;
  handleCompositionUpdate: (data: string) => void;
  handleCompositionEnd: (data: string) => void;
  handleBeforeOrInput: (
    inputType: string,
    data: string | null,
    textareaValue: string
  ) => MacImeInputResult;
  handleKeyDown: (e: MacImeKeyEventLike) => MacImeKeyDecision;
  flush: () => void;
  getPending: () => string;
  isInNativeComposition: () => boolean;
}

function longestCommonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) {
    i += 1;
  }
  return i;
}

export function createMacWebKitImeEngine(
  callbacks: MacWebKitImeCallbacks
): MacWebKitImeEngine {
  let inNativeComposition = false;
  let committedPrefix = '';
  let pending = '';

  const setPreedit = (next: string) => {
    if (pending !== next) {
      pending = next;
      callbacks.onPreeditChange(next);
    }
  };

  const resetState = () => {
    committedPrefix = '';
    if (pending !== '') {
      pending = '';
      callbacks.onPreeditChange('');
    }
  };

  const emitCommit = (raw: string) => {
    const normalized = normalizeInputNfc(raw);
    if (normalized) {
      callbacks.onCommit(normalized);
    }
  };

  // Tail lengths count syllables only for NFC text; NFD uses several code units for each.
  const syncTail = (rawTextareaValue: string) => {
    const textareaValue = normalizeInputNfc(rawTextareaValue);
    let tail: string;
    if (textareaValue.startsWith(committedPrefix)) {
      tail = textareaValue.slice(committedPrefix.length);
    } else {
      const lcp = longestCommonPrefixLength(committedPrefix, textareaValue);
      committedPrefix = textareaValue.slice(0, lcp);
      tail = textareaValue.slice(lcp);
    }

    if (tail.length > 1) {
      const toCommit = tail.slice(0, -1);
      committedPrefix = textareaValue.slice(0, textareaValue.length - 1);
      emitCommit(toCommit);
      setPreedit(tail.slice(-1));
    } else if (tail.length === 1) {
      setPreedit(tail);
    } else {
      setPreedit('');
    }
  };

  return {
    handleCompositionStart() {
      inNativeComposition = true;
      committedPrefix = '';
      setPreedit('');
    },

    handleCompositionUpdate(data: string) {
      if (!inNativeComposition) {
        inNativeComposition = true;
      }
      setPreedit(normalizeInputNfc(data ?? ''));
    },

    handleCompositionEnd(data: string) {
      const toCommit = normalizeInputNfc(data || pending);
      inNativeComposition = false;
      committedPrefix = '';
      setPreedit('');
      if (toCommit) {
        emitCommit(toCommit);
      }
    },

    handleBeforeOrInput(
      inputType: string,
      rawData: string | null,
      rawTextareaValue: string
    ): MacImeInputResult {
      const data = rawData === null ? null : normalizeInputNfc(rawData);
      const textareaValue = normalizeInputNfc(rawTextareaValue);
      if (inNativeComposition) {
        if (inputType === 'insertCompositionText' && typeof data === 'string') {
          setPreedit(data);
        }
        return { handled: true, shouldClearTextarea: false };
      }

      if (inputType === 'insertCompositionText') {
        if (typeof data === 'string') {
          setPreedit(data);
        }
        return { handled: true, shouldClearTextarea: false };
      }

      if (inputType === 'insertFromPaste') {
        if (pending) {
          const toCommit = pending;
          resetState();
          emitCommit(toCommit);
        } else {
          committedPrefix = '';
        }
        return { handled: false, shouldClearTextarea: true };
      }

      if (inputType === 'deleteContentBackward') {
        if (pending) {
          let tail: string;
          if (textareaValue.startsWith(committedPrefix)) {
            tail = textareaValue.slice(committedPrefix.length);
          } else {
            const lcp = longestCommonPrefixLength(committedPrefix, textareaValue);
            committedPrefix = textareaValue.slice(0, lcp);
            tail = textareaValue.slice(lcp);
          }
          if (tail.length === 0) {
            resetState();
            return { handled: true, shouldClearTextarea: true };
          }
          setPreedit(tail);
          return { handled: true, shouldClearTextarea: false };
        }
        return { handled: false, shouldClearTextarea: false };
      }

      const incoming = data ?? '';
      const isHangulInsert = inputType === 'insertText' && isHangulText(incoming);
      const isReplacement =
        inputType === 'insertReplacementText' && (pending.length > 0 || isHangulText(incoming));

      if (isHangulInsert || isReplacement) {
        syncTail(textareaValue);
        return { handled: true, shouldClearTextarea: false };
      }

      if (inputType === 'insertText' && pending.length > 0) {
        const toCommit = pending + incoming;
        resetState();
        emitCommit(toCommit);
        return { handled: true, shouldClearTextarea: true };
      }

      return { handled: false, shouldClearTextarea: false };
    },

    handleKeyDown(e: MacImeKeyEventLike): MacImeKeyDecision {
      if (inNativeComposition) {
        if (
          e.isComposing ||
          e.keyCode === 229 ||
          e.key === 'Process' ||
          MODIFIER_ONLY_KEYS.has(e.key)
        ) {
          return 'swallow-for-ime';
        }
        if (pending) {
          const toCommit = pending;
          inNativeComposition = false;
          resetState();
          emitCommit(toCommit);
          return 'flushed-passthrough';
        }
        inNativeComposition = false;
        return 'passthrough';
      }

      if (e.isComposing || e.keyCode === 229 || e.key === 'Process') {
        return 'swallow-for-ime';
      }

      if (pending.length > 0 && !MODIFIER_ONLY_KEYS.has(e.key)) {
        const toCommit = pending;
        resetState();
        emitCommit(toCommit);
        return 'flushed-passthrough';
      }

      return 'passthrough';
    },

    flush() {
      const toCommit = pending;
      inNativeComposition = false;
      resetState();
      if (toCommit) {
        emitCommit(toCommit);
      }
    },

    getPending() {
      return pending;
    },

    isInNativeComposition() {
      return inNativeComposition;
    },
  };
}

function positionPreeditOverlay(
  term: Terminal,
  hostEl: HTMLElement,
  overlay: HTMLDivElement,
  preedit: string
): void {
  if (!preedit) {
    overlay.style.display = 'none';
    overlay.textContent = '';
    return;
  }

  const screenEl = hostEl.querySelector('.xterm-screen') as HTMLElement | null;
  const xtermEl = hostEl.querySelector('.xterm') as HTMLElement | null;
  const hostRect = hostEl.getBoundingClientRect();
  let left = 0;
  let top = 0;
  let cellWidth = (term.options.fontSize || 14) * 0.6;
  let cellHeight = (term.options.fontSize || 14) * (term.options.lineHeight || 1.0) * 1.2;

  if (screenEl && term.cols > 0 && term.rows > 0) {
    const sRect = screenEl.getBoundingClientRect();
    if (sRect.width > 0 && sRect.height > 0) {
      cellWidth = sRect.width / term.cols;
      cellHeight = sRect.height / term.rows;
      const cursorX = Math.min(term.buffer.active.cursorX, Math.max(0, term.cols - 1));
      const cursorY = Math.min(term.buffer.active.cursorY, Math.max(0, term.rows - 1));
      left = sRect.left - hostRect.left + cursorX * cellWidth;
      top = sRect.top - hostRect.top + cursorY * cellHeight;
    }
  } else if (xtermEl) {
    const xRect = xtermEl.getBoundingClientRect();
    left = xRect.left - hostRect.left;
    top = xRect.top - hostRect.top;
  }

  const theme = term.options.theme;
  overlay.textContent = preedit;
  overlay.style.left = `${left}px`;
  overlay.style.top = `${top}px`;
  overlay.style.height = `${cellHeight}px`;
  overlay.style.lineHeight = `${cellHeight}px`;
  overlay.style.fontFamily = term.options.fontFamily || 'monospace';
  overlay.style.fontSize = `${term.options.fontSize || 14}px`;
  overlay.style.color = theme?.foreground || '#e5e7eb';
  overlay.style.backgroundColor = theme?.background || '#111827';
  overlay.style.borderBottomColor = theme?.cursor || theme?.foreground || '#7aa2f7';
  overlay.style.display = 'inline-block';
}

export function attachMacWebKitImeHandler(
  term: Terminal,
  hostEl: HTMLElement,
  onCommit: (text: string) => void
): () => void {
  const textarea = term.textarea;
  if (!textarea) {
    return () => {};
  }

  const overlay = document.createElement('div');
  overlay.className = 'ptyloom-ime-composition';
  overlay.style.display = 'none';
  hostEl.appendChild(overlay);

  const engine = createMacWebKitImeEngine({
    onCommit,
    onPreeditChange: (preedit) => {
      positionPreeditOverlay(term, hostEl, overlay, preedit);
    },
  });

  const clearTextarea = () => {
    textarea.value = '';
  };

  const onCompositionStart = (e: Event) => {
    if (e.target !== textarea) return;
    e.stopImmediatePropagation();
    engine.handleCompositionStart();
  };

  const onCompositionUpdate = (e: Event) => {
    if (e.target !== textarea) return;
    const ce = e as CompositionEvent;
    e.stopImmediatePropagation();
    engine.handleCompositionUpdate(ce.data ?? '');
  };

  const onCompositionEnd = (e: Event) => {
    if (e.target !== textarea) return;
    const ce = e as CompositionEvent;
    e.stopImmediatePropagation();
    const fallback = ce.data || textarea.value;
    engine.handleCompositionEnd(fallback);
    clearTextarea();
  };

  const onInput = (e: Event) => {
    if (e.target !== textarea) return;
    const ie = e as InputEvent;
    const res = engine.handleBeforeOrInput(
      ie.inputType || '',
      ie.data ?? null,
      textarea.value
    );
    if (res.handled) {
      e.stopImmediatePropagation();
    }
    if (res.shouldClearTextarea) {
      clearTextarea();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== textarea) return;
    const decision = engine.handleKeyDown({
      key: e.key,
      keyCode: e.keyCode,
      isComposing: e.isComposing,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
    });
    if (decision === 'swallow-for-ime') {
      e.stopImmediatePropagation();
      return;
    }
    if (decision === 'flushed-passthrough') {
      clearTextarea();
    }
  };

  const onBlur = () => {
    if (engine.getPending() || engine.isInNativeComposition()) {
      engine.flush();
      clearTextarea();
    }
  };

  // xterm.js registered its own listeners on the textarea first, and listeners on the target run
  // in registration order. Capturing on an ancestor is what puts these ahead of them.
  hostEl.addEventListener('compositionstart', onCompositionStart, true);
  hostEl.addEventListener('compositionupdate', onCompositionUpdate, true);
  hostEl.addEventListener('compositionend', onCompositionEnd, true);
  hostEl.addEventListener('input', onInput, true);
  hostEl.addEventListener('keydown', onKeyDown, true);
  textarea.addEventListener('blur', onBlur);

  return () => {
    hostEl.removeEventListener('compositionstart', onCompositionStart, true);
    hostEl.removeEventListener('compositionupdate', onCompositionUpdate, true);
    hostEl.removeEventListener('compositionend', onCompositionEnd, true);
    hostEl.removeEventListener('input', onInput, true);
    hostEl.removeEventListener('keydown', onKeyDown, true);
    textarea.removeEventListener('blur', onBlur);
    overlay.remove();
  };
}

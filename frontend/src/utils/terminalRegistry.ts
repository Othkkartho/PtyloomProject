import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { getThemePreset } from '../themes/presets';
import type { AppTransport } from '../transport';
import type { AppSettings, SessionConfig, SessionId } from '../types';
import { isAppShortcutEvent, isMacPlatform } from './platform';

import {
  canFitContainer,
  normalizeTerminalDimensions,
  shouldSendTerminalResize,
  type TerminalDimensions,
} from './terminalResize';

const LOW_WATERMARK_ACK = 64 * 1024;

interface RegistryEntry {
  term: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  hostEl: HTMLDivElement;
  sessionId: SessionId | null;
  lastSentSize: TerminalDimensions | null;
  pendingSyncTimers: Array<() => void>;
  transport: AppTransport;
  disposed: boolean;
  disposeDataSub: () => void;
  disposeTitleSub: () => void;
  disposeOsc7Sub: () => void;
  disposeMouseListeners: () => void;
}

export interface AttachCallbacks {
  onSessionReady: (sessionId: SessionId) => void;
  onSessionClosed: (sessionId: SessionId | null) => void;
  onSessionError: (message: string) => void;
  onTitleChange?: (hostname: string) => void;
  onCwdChange?: (cwd: string) => void;
}

const registry = new Map<string, RegistryEntry>();

let liveInteractionSettings = {
  copyOnSelect: true,
  rightClickPaste: true,
};

async function copyTextToClipboard(text: string): Promise<void> {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fallback below
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
}

function extractHostnameFromTitle(rawTitle: string): string | null {
  const t = rawTitle.trim();
  if (!t) return null;
  // Common SSH/shell OSC title formats: "user@hostname: ~/dir", "user@hostname:~", "hostname"
  const atIdx = t.indexOf('@');
  if (atIdx !== -1) {
    const afterAt = t.slice(atIdx + 1).trim();
    const hostPart = afterAt.split(/[:\s/]/)[0]?.trim();
    if (hostPart) return hostPart;
  }
  const firstToken = t.split(/[:\s]/)[0]?.trim();
  if (firstToken && !firstToken.includes('\\') && !firstToken.includes('/')) {
    return firstToken;
  }
  return null;
}

function extractCwdFromTitle(rawTitle: string): string | null {
  const t = rawTitle.trim();
  if (!t) return null;
  const colonIdx = t.indexOf(':');
  if (colonIdx !== -1) {
    const candidate = t.slice(colonIdx + 1).trim();
    if (
      candidate.startsWith('/') ||
      candidate.startsWith('~') ||
      /^[A-Za-z]:[\\/]/.test(candidate)
    ) {
      return candidate;
    }
  }
  if (t.startsWith('/') || t.startsWith('~') || /^[A-Za-z]:[\\/]/.test(t)) {
    return t;
  }
  return null;
}

function parseOsc7Cwd(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith('file://')) {
      const url = new URL(trimmed);
      let decoded = decodeURIComponent(url.pathname);
      if (/^\/[A-Za-z]:/.test(decoded)) {
        decoded = decoded.slice(1);
      }
      return decoded || null;
    }
  } catch {
    // Fallback below
  }
  if (trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function ensureAndAttachTerminal(
  paneId: string,
  config: SessionConfig,
  container: HTMLDivElement,
  transport: AppTransport,
  settings: AppSettings,
  callbacks: AttachCallbacks
): void {
  liveInteractionSettings = {
    copyOnSelect: settings.copy_on_select ?? true,
    rightClickPaste: settings.right_click_paste ?? true,
  };

  const existing = registry.get(paneId);
  if (existing && !existing.disposed) {
    if (existing.hostEl.parentElement !== container) {
      container.innerHTML = '';
      container.appendChild(existing.hostEl);
    }
    fitAndResizeTerminal(paneId);
    return;
  }

  const hostEl = document.createElement('div');
  hostEl.style.width = '100%';
  hostEl.style.height = '100%';
  container.innerHTML = '';
  container.appendChild(hostEl);

  const preset = getThemePreset(settings.theme, settings.custom_themes);
  const term = new Terminal({
    theme: preset.xterm,
    fontFamily: settings.font_family,
    fontSize: settings.font_size,
    cursorStyle: settings.cursor_style,
    cursorBlink: settings.cursor_blink,
    scrollback: settings.scrollback,
    allowProposedApi: true,
  });

  const fitAddon = new FitAddon();
  const searchAddon = new SearchAddon();
  const webLinksAddon = new WebLinksAddon();

  term.loadAddon(fitAddon);
  term.loadAddon(searchAddon);
  term.loadAddon(webLinksAddon);
  term.open(hostEl);
  term.attachCustomKeyEventHandler((e) => {
    if (isAppShortcutEvent(e)) {
      return false;
    }
    if (
      isMacPlatform() &&
      e.type === 'keydown' &&
      e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const lower = e.key.toLowerCase();
      if (lower === 'c' && term.hasSelection()) {
        void copyTextToClipboard(term.getSelection());
        return false;
      }
      if (lower === 'v') {
        return false;
      }
    }
    return true;
  });
  try {
    const webglAddon = new WebglAddon();
    webglAddon.onContextLoss(() => {
      webglAddon.dispose();
    });
    term.loadAddon(webglAddon);
  } catch {
    // Fallback to default canvas/DOM renderer when WebGL context limit is hit
  }

  if (canFitContainer(hostEl)) {
    fitAddon.fit();
  }

  const encoder = new TextEncoder();
  let ackPendingBytes = 0;

  const entry: RegistryEntry = {
    term,
    fitAddon,
    searchAddon,
    hostEl,
    sessionId: null,
    lastSentSize: null,
    pendingSyncTimers: [],
    transport,
    disposed: false,
    disposeDataSub: () => {},
    disposeTitleSub: () => {},
    disposeOsc7Sub: () => {},
    disposeMouseListeners: () => {},
  };

  const onMouseUp = () => {
    if (!liveInteractionSettings.copyOnSelect || entry.disposed) return;
    // Defer one tick so xterm finalizes double/triple-click selection
    window.setTimeout(() => {
      if (entry.disposed || !liveInteractionSettings.copyOnSelect) return;
      const selected = entry.term.getSelection();
      if (selected) {
        void copyTextToClipboard(selected);
      }
    }, 0);
  };

  const onContextMenu = (e: MouseEvent) => {
    if (!liveInteractionSettings.rightClickPaste || entry.disposed) return;
    e.preventDefault();
    if (!navigator.clipboard?.readText) return;
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text && !entry.disposed) {
          entry.term.paste(text);
          entry.term.focus();
        }
      })
      .catch(() => {
        // Ignore clipboard permission errors
      });
  };

  hostEl.addEventListener('mouseup', onMouseUp);
  hostEl.addEventListener('contextmenu', onContextMenu);
  entry.disposeMouseListeners = () => {
    hostEl.removeEventListener('mouseup', onMouseUp);
    hostEl.removeEventListener('contextmenu', onContextMenu);
  };

  const dataSub = term.onData((text) => {
    if (entry.disposed || entry.sessionId === null) return;
    void transport.write(entry.sessionId, encoder.encode(text));
  });
  entry.disposeDataSub = () => dataSub.dispose();

  const titleSub = term.onTitleChange((rawTitle) => {
    if (entry.disposed) return;
    const host = extractHostnameFromTitle(rawTitle);
    if (host) {
      callbacks.onTitleChange?.(host);
    }
    const cwd = extractCwdFromTitle(rawTitle);
    if (cwd) {
      callbacks.onCwdChange?.(cwd);
    }
  });
  entry.disposeTitleSub = () => titleSub.dispose();

  const osc7Sub = term.parser.registerOscHandler(7, (data) => {
    if (!entry.disposed) {
      const cwd = parseOsc7Cwd(data);
      if (cwd) {
        callbacks.onCwdChange?.(cwd);
      }
    }
    return false;
  });
  entry.disposeOsc7Sub = () => osc7Sub.dispose();

  registry.set(paneId, entry);

  const initialSize = {
    cols: Math.max(2, term.cols),
    rows: Math.max(2, term.rows),
  };
  const effectiveConfig: SessionConfig =
    config.protocol === 'serial' ? config : { ...config, size: initialSize };

  transport
    .createSession(
      effectiveConfig,
      (chunk: Uint8Array) => {
        if (entry.disposed) return;
        const chunkLen = chunk.byteLength;
        term.write(chunk, () => {
          ackPendingBytes += chunkLen;
          if (entry.sessionId !== null && ackPendingBytes >= LOW_WATERMARK_ACK) {
            transport.ack(entry.sessionId, ackPendingBytes);
            ackPendingBytes = 0;
          }
        });
      },
      () => {
        if (!entry.disposed) {
          term.writeln('\r\n\x1b[90m[Ptyloom] Session closed.\x1b[0m');
          callbacks.onSessionClosed(entry.sessionId);
        }
      }
    )
    .then((sid) => {
      if (entry.disposed) {
        void transport.close(sid);
        return;
      }
      entry.sessionId = sid;
      if (ackPendingBytes > 0) {
        transport.ack(sid, ackPendingBytes);
        ackPendingBytes = 0;
      }
      // Sync remote PTY dimensions immediately after session handshake completes,
      // then re-sync after layout/font settlement so initial SSH shells wrap cleanly.
      fitAndResizeTerminal(paneId, true);
      const rafId = requestAnimationFrame(() => fitAndResizeTerminal(paneId));
      const timerId = window.setTimeout(() => fitAndResizeTerminal(paneId), 150);
      let cancelled = false;
      entry.pendingSyncTimers.push(
        () => cancelAnimationFrame(rafId),
        () => window.clearTimeout(timerId),
        () => {
          cancelled = true;
        },
      );
      if (document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) fitAndResizeTerminal(paneId);
        });
      }
      callbacks.onSessionReady(sid);
    })
    .catch((err: unknown) => {
      if (entry.disposed) return;
      const message = err instanceof Error ? err.message : String(err);
      term.writeln(`\r\n\x1b[31m[Ptyloom Error] ${message}\x1b[0m`);
      callbacks.onSessionError(message);
    });
}

export function detachTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry) return;
  if (entry.hostEl.parentElement) {
    entry.hostEl.parentElement.removeChild(entry.hostEl);
  }
}

export function fitAndResizeTerminal(paneId: string, force = false): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  if (!canFitContainer(entry.hostEl)) return;
  entry.fitAddon.fit();
  const dims = normalizeTerminalDimensions(entry.term.cols, entry.term.rows);
  if (shouldSendTerminalResize(entry.sessionId, dims, entry.lastSentSize, force)) {
    entry.lastSentSize = dims;
    void entry.transport.resize(entry.sessionId!, dims);
  }
}

export function focusTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.term.focus();
}

export function searchTerminal(
  paneId: string,
  query: string,
  direction: 'next' | 'prev'
): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed || !query) return;
  if (direction === 'prev') {
    entry.searchAddon.findPrevious(query);
  } else {
    entry.searchAddon.findNext(query);
  }
}

export function exportTerminalLog(paneId: string): string | null {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return null;
  const buf = entry.term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) {
      lines[lines.length - 1] += text;
    } else {
      lines.push(text);
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}

export function applySettingsToAllTerminals(settings: AppSettings): void {
  liveInteractionSettings = {
    copyOnSelect: settings.copy_on_select ?? true,
    rightClickPaste: settings.right_click_paste ?? true,
  };
  const theme = getThemePreset(settings.theme, settings.custom_themes);
  registry.forEach((entry, paneId) => {
    if (entry.disposed) return;
    entry.term.options.theme = theme.xterm;
    entry.term.options.fontFamily = settings.font_family;
    entry.term.options.fontSize = settings.font_size;
    entry.term.options.cursorStyle = settings.cursor_style;
    entry.term.options.cursorBlink = settings.cursor_blink;
    entry.term.options.scrollback = settings.scrollback;
    fitAndResizeTerminal(paneId);
  });
}

export function disposeTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry) return;
  entry.disposed = true;
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];
  entry.disposeDataSub();
  entry.disposeTitleSub();
  entry.disposeOsc7Sub();
  entry.disposeMouseListeners();
  if (entry.hostEl.parentElement) {
    entry.hostEl.parentElement.removeChild(entry.hostEl);
  }
  entry.term.dispose();
  if (entry.sessionId !== null) {
    void entry.transport.close(entry.sessionId);
    entry.sessionId = null;
  }
  registry.delete(paneId);
}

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
  createCursorBlinkFilter,
  type CursorBlinkFilter,
} from './cursorBlinkFilter';
import {
  DISCONNECTED_TERMINAL_MESSAGE,
  RECONNECTING_TERMINAL_MESSAGE,
  shouldTriggerReconnectOnInput,
  type TerminalConnectionState,
} from './terminalReconnect';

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
  config: SessionConfig;
  callbacks: AttachCallbacks;
  sessionId: SessionId | null;
  connectionState: TerminalConnectionState;
  connectSeq: number;
  lastSentSize: TerminalDimensions | null;
  pendingSyncTimers: Array<() => void>;
  transport: AppTransport;
  blinkFilter: CursorBlinkFilter;
  keepBlink: boolean;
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
  onReconnecting?: () => void;
  getLatestConfig?: () => SessionConfig | null;
  onTitleChange?: (hostname: string) => void;
  onCwdChange?: (cwd: string) => void;
}

const registry = new Map<string, RegistryEntry>();

async function copyTextToClipboard(
  transport: AppTransport,
  text: string
): Promise<void> {
  if (!text) return;
  try {
    await transport.writeClipboardText(text);
  } catch {
    // Ignore native clipboard errors without falling back to WebView permission prompts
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

function startSessionConnection(paneId: string, entry: RegistryEntry): void {
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];

  const seq = ++entry.connectSeq;
  let attemptExited = false;
  let ackPendingBytes = 0;

  entry.sessionId = null;
  entry.connectionState = 'connecting';
  entry.lastSentSize = null;

  const initialSize = {
    cols: Math.max(2, entry.term.cols),
    rows: Math.max(2, entry.term.rows),
  };
  const latestConfig = entry.callbacks.getLatestConfig?.() ?? entry.config;
  entry.config = latestConfig;
  const effectiveConfig: SessionConfig = { ...latestConfig, size: initialSize };

  entry.transport
    .createSession(
      effectiveConfig,
      (chunk: Uint8Array) => {
        if (entry.disposed || entry.connectSeq !== seq) return;
        const chunkLen = chunk.byteLength;
        const filtered = entry.blinkFilter.process(chunk, entry.keepBlink);
        if (filtered.byteLength === 0) {
          ackPendingBytes += chunkLen;
          if (
            entry.connectSeq === seq &&
            entry.sessionId !== null &&
            ackPendingBytes >= LOW_WATERMARK_ACK
          ) {
            entry.transport.ack(entry.sessionId, ackPendingBytes);
            ackPendingBytes = 0;
          }
          return;
        }
        entry.term.write(filtered, () => {
          ackPendingBytes += chunkLen;
          if (
            entry.connectSeq === seq &&
            entry.sessionId !== null &&
            ackPendingBytes >= LOW_WATERMARK_ACK
          ) {
            entry.transport.ack(entry.sessionId, ackPendingBytes);
            ackPendingBytes = 0;
          }
        });
      },
      () => {
        if (entry.disposed || entry.connectSeq !== seq || attemptExited) return;
        attemptExited = true;
        const closedSid = entry.sessionId;
        entry.sessionId = null;
        entry.connectionState = 'disconnected';
        if (closedSid !== null) {
          void entry.transport.close(closedSid).catch(() => {});
        }
        entry.term.writeln(
          `\r\n\x1b[90m[Ptyloom] ${DISCONNECTED_TERMINAL_MESSAGE}\x1b[0m`
        );
        entry.callbacks.onSessionClosed(null);
      }
    )
    .then((sid) => {
      if (entry.disposed || entry.connectSeq !== seq || attemptExited) {
        void entry.transport.close(sid).catch(() => {});
        return;
      }
      entry.sessionId = sid;
      entry.connectionState = 'connected';
      if (ackPendingBytes > 0) {
        entry.transport.ack(sid, ackPendingBytes);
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
        }
      );
      if (document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) fitAndResizeTerminal(paneId);
        });
      }
      entry.callbacks.onSessionReady(sid);
    })
    .catch((err: unknown) => {
      if (entry.disposed || entry.connectSeq !== seq) return;
      entry.sessionId = null;
      entry.connectionState = 'disconnected';
      const message = err instanceof Error ? err.message : String(err);
      entry.term.writeln(`\r\n\x1b[31m[Ptyloom Error] ${message}\x1b[0m`);
      entry.term.writeln(
        `\r\n\x1b[90m[Ptyloom] ${DISCONNECTED_TERMINAL_MESSAGE}\x1b[0m`
      );
      entry.callbacks.onSessionError(message);
    });
}

export function ensureAndAttachTerminal(
  paneId: string,
  config: SessionConfig,
  container: HTMLDivElement,
  transport: AppTransport,
  settings: AppSettings,
  callbacks: AttachCallbacks
): void {
  const existing = registry.get(paneId);
  if (existing && !existing.disposed) {
    existing.config = config;
    existing.callbacks = callbacks;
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
        void copyTextToClipboard(transport, term.getSelection());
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

  const entry: RegistryEntry = {
    term,
    fitAddon,
    searchAddon,
    hostEl,
    config,
    callbacks,
    sessionId: null,
    connectionState: 'connecting',
    connectSeq: 0,
    lastSentSize: null,
    pendingSyncTimers: [],
    transport,
    blinkFilter: createCursorBlinkFilter(),
    keepBlink: settings.cursor_blink,
    disposed: false,
    disposeDataSub: () => {},
    disposeTitleSub: () => {},
    disposeOsc7Sub: () => {},
    disposeMouseListeners: () => {},
  };

  const onMouseUp = () => {
    if (entry.disposed) return;
    // Defer one tick so xterm finalizes double/triple-click selection
    window.setTimeout(() => {
      if (entry.disposed) return;
      const selected = entry.term.getSelection();
      if (selected) {
        void copyTextToClipboard(entry.transport, selected);
      }
    }, 0);
  };

  const onContextMenu = (e: MouseEvent) => {
    if (entry.disposed) return;
    e.preventDefault();
    void entry.transport
      .readClipboardText()
      .then((text) => {
        if (text && !entry.disposed) {
          entry.term.paste(text);
          entry.term.focus();
        }
      })
      .catch(() => {
        // Ignore native clipboard errors
      });
  };

  hostEl.addEventListener('mouseup', onMouseUp);
  hostEl.addEventListener('contextmenu', onContextMenu);
  entry.disposeMouseListeners = () => {
    hostEl.removeEventListener('mouseup', onMouseUp);
    hostEl.removeEventListener('contextmenu', onContextMenu);
  };

  const dataSub = term.onData((text) => {
    if (entry.disposed) return;
    if (shouldTriggerReconnectOnInput(entry.connectionState, text)) {
      entry.term.writeln(
        `\r\n\x1b[90m[Ptyloom] ${RECONNECTING_TERMINAL_MESSAGE}\x1b[0m`
      );
      entry.callbacks.onReconnecting?.();
      startSessionConnection(paneId, entry);
      return;
    }
    if (entry.connectionState !== 'connected' || entry.sessionId === null) {
      return;
    }
    void entry.transport.write(entry.sessionId, encoder.encode(text));
  });
  entry.disposeDataSub = () => dataSub.dispose();

  const titleSub = term.onTitleChange((rawTitle) => {
    if (entry.disposed) return;
    const host = extractHostnameFromTitle(rawTitle);
    if (host) {
      entry.callbacks.onTitleChange?.(host);
    }
    const cwd = extractCwdFromTitle(rawTitle);
    if (cwd) {
      entry.callbacks.onCwdChange?.(cwd);
    }
  });
  entry.disposeTitleSub = () => titleSub.dispose();

  const osc7Sub = term.parser.registerOscHandler(7, (data) => {
    if (!entry.disposed) {
      const cwd = parseOsc7Cwd(data);
      if (cwd) {
        entry.callbacks.onCwdChange?.(cwd);
      }
    }
    return false;
  });
  entry.disposeOsc7Sub = () => osc7Sub.dispose();

  registry.set(paneId, entry);

  startSessionConnection(paneId, entry);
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
  const theme = getThemePreset(settings.theme, settings.custom_themes);
  registry.forEach((entry, paneId) => {
    if (entry.disposed) return;
    entry.term.options.theme = theme.xterm;
    entry.term.options.fontFamily = settings.font_family;
    entry.term.options.fontSize = settings.font_size;
    entry.term.options.cursorStyle = settings.cursor_style;
    entry.term.options.cursorBlink = settings.cursor_blink;
    entry.term.options.scrollback = settings.scrollback;
    entry.keepBlink = settings.cursor_blink;
    if (settings.cursor_blink) {
      entry.term.write('\x1b[0 q');
    }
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

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { getThemePreset } from '../themes/presets';
import type { AppTransport } from '../transport';
import type {
  AppSettings,
  SessionConfig,
  SessionId,
  TaskProgressState,
} from '../types';
import {
  extractColumnSelectionText,
  normalizeColumnRect,
  pixelToCellCoords,
  type ColumnCellPoint,
  type ColumnSelectionRect,
} from './columnSelection';
import {
  createCursorBlinkFilter,
  type CursorBlinkFilter,
} from './cursorBlinkFilter';
import { shouldUseDelayedSend } from './delayedSend';
import {
  buildAsciiFontFaceCss,
  buildEffectiveTerminalFontFamily,
} from './fontUtils';
import {
  compileHighlightRules,
  findKeywordMatchesInLine,
  type CompiledHighlightRule,
} from './keywordHighlighter';
import { findLigatureRanges } from './ligatureJoiner';
import { isAppShortcutEvent, isMacPlatform } from './platform';
import { TaskProgressDetector } from './taskProgressDetector';
import { classifyTerminalClipboardKey } from './terminalClipboard';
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
import {
  UNICODE_EMOJI_VERSION,
  UnicodeEmojiProvider,
} from './unicodeEmojiProvider';

const LOW_WATERMARK_ACK = 64 * 1024;
const MAX_HIGHLIGHT_DECORATIONS = 500;
const FONT_FACE_STYLE_ID = 'ptyloom-font-faces';

export interface SearchTerminalOptions {
  regex?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface SearchResultsInfo {
  resultIndex: number;
  resultCount: number;
}

interface RegistryEntry {
  term: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  webglAddon: WebglAddon | null;
  hostEl: HTMLDivElement;
  containerEl: HTMLDivElement;
  columnOverlayEl: HTMLDivElement;
  config: SessionConfig;
  callbacks: AttachCallbacks;
  settings: AppSettings;
  sessionId: SessionId | null;
  connectionState: TerminalConnectionState;
  connectSeq: number;
  lastSentSize: TerminalDimensions | null;
  pendingSyncTimers: Array<() => void>;
  transport: AppTransport;
  blinkFilter: CursorBlinkFilter;
  keepBlink: boolean;
  progressDetector: TaskProgressDetector;
  ligatureJoinerId: number | null;
  compiledHighlights: CompiledHighlightRule[];
  highlightDecorations: Array<{ dispose(): void }>;
  highlightTimer: number | undefined;
  columnMode: boolean;
  columnAnchor: ColumnCellPoint | null;
  columnRect: ColumnSelectionRect | null;
  columnDragging: boolean;
  disposed: boolean;
  disposeDataSub: () => void;
  disposeTitleSub: () => void;
  disposeOsc7Sub: () => void;
  disposeOsc9Sub: () => void;
  disposeOsc133Sub: () => void;
  disposeHighlightSubs: () => void;
  disposeSearchSub: () => void;
  disposeMouseListeners: () => void;
}

export interface AttachCallbacks {
  onSessionReady: (sessionId: SessionId) => void;
  onSessionClosed: (sessionId: SessionId | null) => void;
  onSessionError: (message: string) => void;
  onReconnecting?: () => void;
  getLatestConfig?: () => SessionConfig | null;
  getSettings?: () => AppSettings;
  getProgressMonitorEnabled?: () => boolean;
  onTitleChange?: (hostname: string) => void;
  onCwdChange?: (cwd: string) => void;
  onResizeDims?: (cols: number, rows: number) => void;
  onProgressChange?: (state: TaskProgressState | null) => void;
  onTaskCompleted?: (summary: string) => void;
  onSearchResultsChange?: (info: SearchResultsInfo) => void;
  onContextMenu?: (clientX: number, clientY: number, selectedText: string) => void;
}

const registry = new Map<string, RegistryEntry>();

function syncAsciiFontFaceCss(settings: AppSettings): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById(FONT_FACE_STYLE_ID) as HTMLStyleElement | null;
  const hasNonAscii = Boolean(settings.non_ascii_font_family?.trim());
  const css = hasNonAscii ? buildAsciiFontFaceCss(settings.font_family) : '';
  if (!css) {
    styleEl?.remove();
    return;
  }
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = FONT_FACE_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
}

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

function getCellDimensions(entry: RegistryEntry): { width: number; height: number } {
  const screenEl = entry.hostEl.querySelector('.xterm-screen') as HTMLElement | null;
  if (screenEl && entry.term.cols > 0 && entry.term.rows > 0) {
    const rect = screenEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        width: rect.width / entry.term.cols,
        height: rect.height / entry.term.rows,
      };
    }
  }
  const fontSize = entry.settings.font_size || 14;
  return {
    width: fontSize * 0.6,
    height: fontSize * (entry.settings.line_height || 1.0) * 1.2,
  };
}

function clearColumnSelection(entry: RegistryEntry): void {
  entry.columnAnchor = null;
  entry.columnRect = null;
  entry.columnDragging = false;
  entry.columnOverlayEl.style.display = 'none';
}

function updateColumnOverlay(entry: RegistryEntry): void {
  const rect = entry.columnRect;
  if (!rect) {
    entry.columnOverlayEl.style.display = 'none';
    return;
  }
  const viewportY = entry.term.buffer.active.viewportY;
  const visStart = Math.max(rect.startRow, viewportY);
  const visEnd = Math.min(rect.endRow, viewportY + entry.term.rows - 1);
  if (visEnd < visStart) {
    entry.columnOverlayEl.style.display = 'none';
    return;
  }
  const screenEl = entry.hostEl.querySelector('.xterm-screen') as HTMLElement | null;
  if (!screenEl) return;
  const hostRect = entry.hostEl.getBoundingClientRect();
  const screenRect = screenEl.getBoundingClientRect();
  const cell = getCellDimensions(entry);
  const offsetLeft = screenRect.left - hostRect.left;
  const offsetTop = screenRect.top - hostRect.top;

  entry.columnOverlayEl.style.display = 'block';
  entry.columnOverlayEl.style.left = `${offsetLeft + rect.startCol * cell.width}px`;
  entry.columnOverlayEl.style.top = `${offsetTop + (visStart - viewportY) * cell.height}px`;
  entry.columnOverlayEl.style.width = `${(rect.endCol - rect.startCol) * cell.width}px`;
  entry.columnOverlayEl.style.height = `${(visEnd - visStart + 1) * cell.height}px`;
}

function getSelectedTextForEntry(entry: RegistryEntry): string {
  if (entry.columnRect) {
    const buf = entry.term.buffer.active;
    return extractColumnSelectionText((r) => buf.getLine(r), entry.columnRect);
  }
  return entry.term.getSelection();
}

function disposeHighlightDecorations(entry: RegistryEntry): void {
  for (const dec of entry.highlightDecorations) {
    try {
      dec.dispose();
    } catch {
      // Ignore already disposed markers/decorations
    }
  }
  entry.highlightDecorations = [];
}

function refreshKeywordHighlights(entry: RegistryEntry): void {
  if (entry.disposed) return;
  disposeHighlightDecorations(entry);
  if (
    !entry.settings.highlights_enabled ||
    entry.compiledHighlights.length === 0
  ) {
    return;
  }

  const term = entry.term;
  const buf = term.buffer.active;
  const startRow = buf.viewportY;
  const endRow = Math.min(buf.length, startRow + term.rows);
  let count = 0;

  for (let row = startRow; row < endRow && count < MAX_HIGHLIGHT_DECORATIONS; row++) {
    const line = buf.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true);
    if (!text) continue;
    const matches = findKeywordMatchesInLine(text, entry.compiledHighlights, 32);
    if (matches.length === 0) continue;

    const lineOffset = row - (buf.baseY + buf.cursorY);
    for (const m of matches) {
      if (count >= MAX_HIGHLIGHT_DECORATIONS) break;
      const marker = term.registerMarker(lineOffset);
      if (!marker) continue;
      const dec = term.registerDecoration({
        marker,
        x: m.startCol,
        width: m.width,
        backgroundColor: m.background,
        foregroundColor: m.foreground,
        layer: 'top',
      });
      if (!dec) {
        marker.dispose();
        continue;
      }
      const renderDisp = dec.onRender((el) => {
        el.style.pointerEvents = 'none';
        if (m.foreground) {
          el.style.color = m.foreground;
          el.style.fontWeight = '600';
        }
        if (m.background) {
          el.style.backgroundColor = m.background;
          el.style.borderRadius = '2px';
        } else if (m.foreground) {
          // Subtle tinted backdrop improves readability over arbitrary terminal ANSI colors
          el.style.backgroundColor = `${m.foreground}26`;
          el.style.borderRadius = '2px';
        }
      });
      entry.highlightDecorations.push({
        dispose: () => {
          renderDisp.dispose();
          dec.dispose();
          marker.dispose();
        },
      });
      count += 1;
    }
  }
}

function scheduleKeywordHighlights(entry: RegistryEntry): void {
  if (entry.disposed) return;
  window.clearTimeout(entry.highlightTimer);
  entry.highlightTimer = window.setTimeout(() => {
    refreshKeywordHighlights(entry);
  }, 60);
}

function applyContainerAppearance(
  entry: RegistryEntry,
  container: HTMLDivElement,
  settings: AppSettings
): void {
  const preset = getThemePreset(settings.theme, settings.custom_themes);
  const pad = Math.min(40, Math.max(0, Number(settings.terminal_padding ?? 6)));
  container.style.padding = `${pad}px`;
  container.style.boxSizing = 'border-box';
  container.style.backgroundColor = preset.xterm.background ?? '';
}

function updateLigatureJoiner(entry: RegistryEntry, enabled: boolean): void {
  if (entry.ligatureJoinerId !== null) {
    try {
      entry.term.deregisterCharacterJoiner(entry.ligatureJoinerId);
    } catch {
      // Ignore
    }
    entry.ligatureJoinerId = null;
  }
  entry.hostEl.classList.toggle('ligatures-enabled', enabled);
  if (enabled) {
    try {
      entry.ligatureJoinerId = entry.term.registerCharacterJoiner(findLigatureRanges);
    } catch {
      entry.ligatureJoinerId = null;
    }
  }
}

function extractHostnameFromTitle(rawTitle: string): string | null {
  const t = rawTitle.trim();
  if (!t) return null;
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

function buildEffectiveTheme(settings: AppSettings) {
  const preset = getThemePreset(settings.theme, settings.custom_themes);
  const customCursor = settings.cursor_color?.trim();
  return {
    ...preset.xterm,
    cursor: customCursor || preset.xterm.cursor,
  };
}

function sendPasteInternal(entry: RegistryEntry, text: string, forceDelayed = false): void {
  if (!text || entry.disposed || entry.connectionState !== 'connected' || entry.sessionId === null) {
    return;
  }
  const activeSettings = entry.callbacks.getSettings?.() ?? entry.settings;
  if (forceDelayed || shouldUseDelayedSend(text, activeSettings)) {
    const transferId = `delay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    void entry.transport.writeSessionDelayed(
      entry.sessionId,
      text,
      Math.max(1, activeSettings.paste_delay_chunk_size ?? 64),
      Math.max(0, activeSettings.paste_delay_ms ?? 15),
      Math.max(0, activeSettings.paste_delay_line_ms ?? 20),
      transferId
    );
    return;
  }
  entry.term.paste(text);
  entry.term.focus();
}

function startSessionConnection(paneId: string, entry: RegistryEntry): void {
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];

  const seq = ++entry.connectSeq;
  let attemptExited = false;
  let ackPendingBytes = 0;
  const textDecoder = new TextDecoder('utf-8', { fatal: false });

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
        const monitorEnabled =
          entry.callbacks.getProgressMonitorEnabled?.() ??
          (entry.callbacks.getSettings?.() ?? entry.settings).task_progress_enabled !== false;
        if (monitorEnabled) {
          entry.progressDetector.feedText(textDecoder.decode(chunk, { stream: true }));
        }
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
        entry.progressDetector.clear();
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
  syncAsciiFontFaceCss(settings);
  const existing = registry.get(paneId);
  if (existing && !existing.disposed) {
    existing.config = config;
    existing.callbacks = callbacks;
    existing.settings = settings;
    existing.containerEl = container;
    applyContainerAppearance(existing, container, settings);
    if (existing.hostEl.parentElement !== container) {
      container.innerHTML = '';
      container.appendChild(existing.hostEl);
    }
    fitAndResizeTerminal(paneId);
    scheduleKeywordHighlights(existing);
    return;
  }

  const hostEl = document.createElement('div');
  hostEl.style.width = '100%';
  hostEl.style.height = '100%';
  hostEl.style.position = 'relative';

  const columnOverlayEl = document.createElement('div');
  columnOverlayEl.className = 'xterm-column-selection-overlay';
  columnOverlayEl.style.display = 'none';

  container.innerHTML = '';
  container.appendChild(hostEl);

  const effectiveFont = buildEffectiveTerminalFontFamily(
    settings.font_family,
    settings.non_ascii_font_family,
    settings.color_emoji !== false
  );

  const term = new Terminal({
    theme: buildEffectiveTheme(settings),
    fontFamily: effectiveFont,
    fontSize: settings.font_size,
    lineHeight: Math.min(2.5, Math.max(1.0, Number(settings.line_height ?? 1.0))),
    cursorStyle: settings.cursor_style,
    cursorBlink: settings.cursor_blink,
    scrollback: settings.scrollback,
    altClickMovesCursor: false,
    allowProposedApi: true,
  });

  try {
    term.unicode.register(UnicodeEmojiProvider);
    term.unicode.activeVersion = settings.color_emoji !== false ? UNICODE_EMOJI_VERSION : '6';
  } catch {
    // Fallback to default unicode version
  }

  const fitAddon = new FitAddon();
  const searchAddon = new SearchAddon({ highlightLimit: 1000 });
  const webLinksAddon = new WebLinksAddon();

  term.loadAddon(fitAddon);
  term.loadAddon(searchAddon);
  term.loadAddon(webLinksAddon);
  term.open(hostEl);
  hostEl.appendChild(columnOverlayEl);

  let webglAddon: WebglAddon | null = null;
  try {
    webglAddon = new WebglAddon();
    webglAddon.onContextLoss(() => {
      webglAddon?.dispose();
      webglAddon = null;
    });
    term.loadAddon(webglAddon);
  } catch {
    webglAddon = null;
  }

  const progressDetector = new TaskProgressDetector({
    onProgress: (state) => {
      callbacks.onProgressChange?.(state);
    },
    onCompleted: (summary) => {
      callbacks.onTaskCompleted?.(summary);
    },
  });

  const entry: RegistryEntry = {
    term,
    fitAddon,
    searchAddon,
    webglAddon,
    hostEl,
    containerEl: container,
    columnOverlayEl,
    config,
    callbacks,
    settings,
    sessionId: null,
    connectionState: 'connecting',
    connectSeq: 0,
    lastSentSize: null,
    pendingSyncTimers: [],
    transport,
    blinkFilter: createCursorBlinkFilter(),
    keepBlink: settings.cursor_blink,
    progressDetector,
    ligatureJoinerId: null,
    compiledHighlights: compileHighlightRules(
      settings.highlights_enabled !== false ? settings.highlight_rules : []
    ),
    highlightDecorations: [],
    highlightTimer: undefined,
    columnMode: false,
    columnAnchor: null,
    columnRect: null,
    columnDragging: false,
    disposed: false,
    disposeDataSub: () => {},
    disposeTitleSub: () => {},
    disposeOsc7Sub: () => {},
    disposeOsc9Sub: () => {},
    disposeOsc133Sub: () => {},
    disposeHighlightSubs: () => {},
    disposeSearchSub: () => {},
    disposeMouseListeners: () => {},
  };

  applyContainerAppearance(entry, container, settings);
  updateLigatureJoiner(entry, Boolean(settings.ligatures));

  term.attachCustomKeyEventHandler((e) => {
    const activeSettings = entry.callbacks.getSettings?.() ?? entry.settings;
    if (isAppShortcutEvent(e, activeSettings.shortcuts)) {
      return false;
    }
    const selectedText = getSelectedTextForEntry(entry);
    const action = classifyTerminalClipboardKey(
      e,
      selectedText.length > 0,
      activeSettings.ctrl_c_v_copy_paste !== false,
      isMacPlatform()
    );
    if (action === 'copy') {
      e.preventDefault();
      void copyTextToClipboard(transport, selectedText);
      if (entry.columnRect) {
        clearColumnSelection(entry);
      } else {
        term.clearSelection();
      }
      return false;
    }
    if (action === 'paste') {
      e.preventDefault();
      void transport
        .readClipboardText()
        .then((text) => {
          if (text && !entry.disposed) {
            sendPasteInternal(entry, text);
          }
        })
        .catch(() => {});
      return false;
    }
    if (e.type === 'keydown' && e.key === 'Escape' && entry.columnRect) {
      clearColumnSelection(entry);
      return false;
    }
    return true;
  });

  if (canFitContainer(hostEl)) {
    fitAddon.fit();
  }

  const encoder = new TextEncoder();

  const onMouseDown = (e: MouseEvent) => {
    if (entry.disposed || e.button !== 0) return;
    if (e.altKey || entry.columnMode) {
      const screenEl = entry.hostEl.querySelector('.xterm-screen') as HTMLElement | null;
      if (!screenEl) return;
      e.preventDefault();
      e.stopPropagation();
      entry.term.clearSelection();
      const sRect = screenEl.getBoundingClientRect();
      const cell = getCellDimensions(entry);
      const pt = pixelToCellCoords(
        e.clientX - sRect.left,
        e.clientY - sRect.top,
        cell.width,
        cell.height,
        entry.term.cols,
        entry.term.rows,
        entry.term.buffer.active.viewportY
      );
      entry.columnAnchor = pt;
      entry.columnRect = normalizeColumnRect(pt, pt);
      entry.columnDragging = true;
      updateColumnOverlay(entry);
    } else if (entry.columnRect) {
      clearColumnSelection(entry);
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (entry.disposed || !entry.columnDragging || !entry.columnAnchor) return;
    const screenEl = entry.hostEl.querySelector('.xterm-screen') as HTMLElement | null;
    if (!screenEl) return;
    const sRect = screenEl.getBoundingClientRect();
    const cell = getCellDimensions(entry);
    const pt = pixelToCellCoords(
      e.clientX - sRect.left,
      e.clientY - sRect.top,
      cell.width,
      cell.height,
      entry.term.cols,
      entry.term.rows,
      entry.term.buffer.active.viewportY
    );
    entry.columnRect = normalizeColumnRect(entry.columnAnchor, pt);
    updateColumnOverlay(entry);
  };

  const onMouseUp = () => {
    if (entry.disposed) return;
    const activeSettings = entry.callbacks.getSettings?.() ?? entry.settings;
    if (entry.columnDragging) {
      entry.columnDragging = false;
      if (entry.columnRect && activeSettings.copy_on_select !== false) {
        const colText = getSelectedTextForEntry(entry);
        if (colText) {
          void copyTextToClipboard(entry.transport, colText);
        }
      }
      return;
    }
    if (activeSettings.copy_on_select === false) return;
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
    const activeSettings = entry.callbacks.getSettings?.() ?? entry.settings;
    const selectedText = getSelectedTextForEntry(entry);
    if (
      (selectedText.length > 0 || !activeSettings.right_click_paste || e.shiftKey) &&
      entry.callbacks.onContextMenu
    ) {
      entry.callbacks.onContextMenu(e.clientX, e.clientY, selectedText);
      return;
    }
    void entry.transport
      .readClipboardText()
      .then((text) => {
        if (text && !entry.disposed) {
          sendPasteInternal(entry, text);
        }
      })
      .catch(() => {});
  };

  hostEl.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  hostEl.addEventListener('contextmenu', onContextMenu);
  entry.disposeMouseListeners = () => {
    hostEl.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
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
    if (host) entry.callbacks.onTitleChange?.(host);
    const cwd = extractCwdFromTitle(rawTitle);
    if (cwd) entry.callbacks.onCwdChange?.(cwd);
  });
  entry.disposeTitleSub = () => titleSub.dispose();

  const osc7Sub = term.parser.registerOscHandler(7, (data) => {
    if (!entry.disposed) {
      const cwd = parseOsc7Cwd(data);
      if (cwd) entry.callbacks.onCwdChange?.(cwd);
    }
    return false;
  });
  entry.disposeOsc7Sub = () => osc7Sub.dispose();

  const osc9Sub = term.parser.registerOscHandler(9, (data) => {
    if (!entry.disposed) {
      const monitorEnabled =
        entry.callbacks.getProgressMonitorEnabled?.() ??
        (entry.callbacks.getSettings?.() ?? entry.settings).task_progress_enabled !== false;
      if (monitorEnabled) {
        return entry.progressDetector.handleOsc9(data);
      }
    }
    return false;
  });
  entry.disposeOsc9Sub = () => osc9Sub.dispose();

  const osc133Sub = term.parser.registerOscHandler(133, (data) => {
    if (!entry.disposed) {
      const monitorEnabled =
        entry.callbacks.getProgressMonitorEnabled?.() ??
        (entry.callbacks.getSettings?.() ?? entry.settings).task_progress_enabled !== false;
      if (monitorEnabled) {
        entry.progressDetector.handleOsc133(data);
      }
    }
    return false;
  });
  entry.disposeOsc133Sub = () => osc133Sub.dispose();

  const wpSub = term.onWriteParsed(() => scheduleKeywordHighlights(entry));
  const scSub = term.onScroll(() => {
    scheduleKeywordHighlights(entry);
    if (entry.columnRect) updateColumnOverlay(entry);
  });
  const rsSub = term.onResize(() => scheduleKeywordHighlights(entry));
  const bfSub = term.buffer.onBufferChange(() => scheduleKeywordHighlights(entry));
  entry.disposeHighlightSubs = () => {
    wpSub.dispose();
    scSub.dispose();
    rsSub.dispose();
    bfSub.dispose();
  };

  const searchSub = searchAddon.onDidChangeResults((ev) => {
    if (!entry.disposed) {
      entry.callbacks.onSearchResultsChange?.({
        resultIndex: ev.resultIndex,
        resultCount: ev.resultCount,
      });
    }
  });
  entry.disposeSearchSub = () => searchSub.dispose();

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
  entry.callbacks.onResizeDims?.(dims.cols, dims.rows);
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

export function getTerminalSelectedText(paneId: string): string {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return '';
  return getSelectedTextForEntry(entry);
}

export function setTerminalColumnMode(paneId: string, enabled: boolean): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.columnMode = enabled;
  entry.hostEl.style.cursor = enabled ? 'crosshair' : '';
  if (!enabled) clearColumnSelection(entry);
}

export function getTerminalColumnMode(paneId: string): boolean {
  return registry.get(paneId)?.columnMode ?? false;
}

export function clearTerminalBuffer(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.term.clear();
  scheduleKeywordHighlights(entry);
}

export function pasteTextToTerminal(
  paneId: string,
  text: string,
  forceDelayed = false
): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  sendPasteInternal(entry, text, forceDelayed);
}

export function sendRawToTerminal(paneId: string, text: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed || entry.sessionId === null) return;
  const encoder = new TextEncoder();
  void entry.transport.write(entry.sessionId, encoder.encode(text));
}

export function clearTerminalSearch(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.searchAddon.clearDecorations();
}

export function searchTerminal(
  paneId: string,
  query: string,
  direction: 'next' | 'prev',
  options?: SearchTerminalOptions
): { valid: boolean; found: boolean } {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return { valid: true, found: false };
  if (!query) {
    entry.searchAddon.clearDecorations();
    return { valid: true, found: false };
  }
  if (options?.regex) {
    try {
      new RegExp(query, options.caseSensitive ? '' : 'i');
    } catch {
      return { valid: false, found: false };
    }
  }
  const preset = getThemePreset(entry.settings.theme, entry.settings.custom_themes);
  const accent = preset.ui.accent || '#7aa2f7';
  const searchOpts: ISearchOptions = {
    regex: Boolean(options?.regex),
    caseSensitive: Boolean(options?.caseSensitive),
    wholeWord: Boolean(options?.wholeWord),
    decorations: {
      matchBackground: `${accent}44`,
      matchOverviewRuler: accent,
      activeMatchBackground: '#facc15aa',
      activeMatchBorder: '#facc15',
      activeMatchColorOverviewRuler: '#facc15',
    },
  };
  const found =
    direction === 'prev'
      ? entry.searchAddon.findPrevious(query, searchOpts)
      : entry.searchAddon.findNext(query, searchOpts);
  return { valid: true, found };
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
  syncAsciiFontFaceCss(settings);
  const theme = buildEffectiveTheme(settings);
  const effectiveFont = buildEffectiveTerminalFontFamily(
    settings.font_family,
    settings.non_ascii_font_family,
    settings.color_emoji !== false
  );
  const lineHeight = Math.min(2.5, Math.max(1.0, Number(settings.line_height ?? 1.0)));
  const compiledHighlights = compileHighlightRules(
    settings.highlights_enabled !== false ? settings.highlight_rules : []
  );

  registry.forEach((entry, paneId) => {
    if (entry.disposed) return;
    entry.settings = settings;
    entry.term.options.theme = theme;
    entry.term.options.fontFamily = effectiveFont;
    entry.term.options.fontSize = settings.font_size;
    entry.term.options.lineHeight = lineHeight;
    entry.term.options.cursorStyle = settings.cursor_style;
    entry.term.options.cursorBlink = settings.cursor_blink;
    entry.term.options.scrollback = settings.scrollback;
    entry.keepBlink = settings.cursor_blink;
    try {
      entry.term.unicode.activeVersion =
        settings.color_emoji !== false ? UNICODE_EMOJI_VERSION : '6';
    } catch {
      // Ignore
    }
    updateLigatureJoiner(entry, Boolean(settings.ligatures));
    applyContainerAppearance(entry, entry.containerEl, settings);
    entry.compiledHighlights = compiledHighlights;
    if (entry.webglAddon) {
      try {
        entry.webglAddon.clearTextureAtlas();
      } catch {
        // Ignore
      }
    }
    if (settings.cursor_blink) {
      entry.term.write('\x1b[0 q');
    }
    fitAndResizeTerminal(paneId);
    refreshKeywordHighlights(entry);
  });
}

export function disposeTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry) return;
  entry.disposed = true;
  window.clearTimeout(entry.highlightTimer);
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];
  disposeHighlightDecorations(entry);
  entry.disposeDataSub();
  entry.disposeTitleSub();
  entry.disposeOsc7Sub();
  entry.disposeOsc9Sub();
  entry.disposeOsc133Sub();
  entry.disposeHighlightSubs();
  entry.disposeSearchSub();
  entry.disposeMouseListeners();
  if (entry.ligatureJoinerId !== null) {
    try {
      entry.term.deregisterCharacterJoiner(entry.ligatureJoinerId);
    } catch {
      // Ignore
    }
  }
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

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
import { computeAdaptiveSendPlan } from './delayedSend';
import {
  buildAsciiFontFaceCss,
  buildEffectiveTerminalFontFamily,
  clearFontCharacteristicsCache,
  extractPrimaryFontName,
  measureFontCharacteristics,
  resolveMonospaceTwin,
} from './fontUtils';
import { createHangulNfcStream, normalizeInputNfc } from './hangulNfc';
import { isTerminalReport } from './inputSync';
import { findLigatureRanges } from './ligatureJoiner';
import { matchCustomKeyMapping, parseEscapeSequence } from './keybindings';
import { attachMacWebKitImeHandler } from './macWebKitIme';
import { isAppShortcutEvent, isMacPlatform, isMacWebKit } from './platform';
import { extractCwdFromPromptLine } from './sftpInitialPath';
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
import { WebglLruPool } from './webglPool';

const LOW_WATERMARK_ACK = 64 * 1024;
const FONT_FACE_STYLE_ID = 'ptyloom-font-faces';
const textEncoder = new TextEncoder();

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
  /** Created by the first search. */
  searchAddon: SearchAddon | null;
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
  columnMode: boolean;
  columnAnchor: ColumnCellPoint | null;
  columnRect: ColumnSelectionRect | null;
  columnDragging: boolean;
  lastOsc7Cwd: string | null;
  nfcFlushTimer: number | undefined;
  fontRefreshSeq: number;
  disposed: boolean;
  disposeDataSub: () => void;
  disposeTitleSub: () => void;
  disposeOsc7Sub: () => void;
  disposeOsc9Sub: () => void;
  disposeOsc133Sub: () => void;
  disposeScrollSub: () => void;
  disposeMouseListeners: () => void;
  disposeImeHandler: () => void;
}

export interface AttachCallbacks {
  onSessionReady: (sessionId: SessionId) => void;
  onSessionClosed: (sessionId: SessionId | null) => void;
  onSessionError: (message: string) => void;
  onReconnecting?: () => void;
  getLatestConfig?: () => SessionConfig | null;
  getSettings?: () => AppSettings;
  getProgressMonitorEnabled?: () => boolean;
  /** Sessions that share this session's input, itself included; empty when sync is off. */
  getInputSyncTargets?: (originSessionId: SessionId) => SessionId[];
  onTitleChange?: (hostname: string) => void;
  onCwdChange?: (cwd: string) => void;
  onResizeDims?: (cols: number, rows: number) => void;
  onProgressChange?: (state: TaskProgressState | null) => void;
  onTaskCompleted?: (summary: string) => void;
  onSearchResultsChange?: (info: SearchResultsInfo) => void;
  onContextMenu?: (clientX: number, clientY: number, selectedText: string) => void;
}

const registry = new Map<string, RegistryEntry>();
const webglPool = new WebglLruPool();

function refreshTerminal(entry: RegistryEntry): void {
  if (entry.disposed || entry.term.rows <= 0) return;
  try {
    entry.term.refresh(0, entry.term.rows - 1);
  } catch {
    // Ignore
  }
}

function scheduleRefresh(entry: RegistryEntry): void {
  requestAnimationFrame(() => refreshTerminal(entry));
}

/**
 * Clears the glyph atlas of `entry`. Terminals with the same font and theme share one atlas,
 * and `refresh` skips cells that look unchanged, so every WebGL pane must drop its cached
 * glyph positions too or it shows garbled text.
 */
function clearGlyphAtlas(entry: RegistryEntry): void {
  const others = [...registry.values()].filter((e) => e !== entry && e.webglAddon);
  for (const target of [entry, ...others]) {
    if (target.disposed) continue;
    try {
      target.term.clearTextureAtlas();
    } catch {
      // Ignore
    }
  }
}

function refreshAttachedTerminals(): void {
  if (document.visibilityState === 'hidden') return;
  for (const entry of registry.values()) {
    if (entry.hostEl.isConnected) refreshTerminal(entry);
  }
}

// The compositor may drop terminal surfaces while the window is hidden or in the background.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', refreshAttachedTerminals);
  window.addEventListener('focus', refreshAttachedTerminals);
}

/** Falls back to the DOM renderer. The glyph atlas is freed with its last terminal. */
function releaseWebgl(entry: RegistryEntry): void {
  const addon = entry.webglAddon;
  if (!addon) return;
  entry.webglAddon = null;
  try {
    addon.dispose();
  } catch {
    // Ignore
  }
  scheduleRefresh(entry);
}

/** Marks an attached pane as most recently used and gives it a WebGL renderer. */
function activateWebgl(paneId: string, entry: RegistryEntry): void {
  for (const evictedId of webglPool.touch(paneId)) {
    const evicted = registry.get(evictedId);
    if (!evicted) continue;
    releaseWebgl(evicted);
    fitAndResizeTerminal(evictedId);
  }
  if (entry.webglAddon) return;
  let addon: WebglAddon | null = null;
  try {
    const created = new WebglAddon();
    addon = created;
    created.onContextLoss(() => {
      if (entry.webglAddon !== created) return;
      entry.webglAddon = null;
      webglPool.remove(paneId);
      created.dispose();
    });
    entry.term.loadAddon(created);
    entry.webglAddon = created;
  } catch {
    webglPool.remove(paneId);
    try {
      addon?.dispose();
    } catch {
      // Ignore
    }
    return;
  }
  clearGlyphAtlas(entry);
  scheduleRefresh(entry);
}

function copySelection(entry: RegistryEntry): void {
  const text = getSelectedTextForEntry(entry);
  if (!text) return;
  void copyTextToClipboard(entry.transport, text);
  if (entry.columnRect) {
    clearColumnSelection(entry);
  } else {
    entry.term.clearSelection();
  }
}

function pasteFromClipboard(entry: RegistryEntry): void {
  void entry.transport
    .readClipboardText()
    .then((text) => {
      if (text && !entry.disposed) {
        sendPasteInternal(entry, text);
      }
    })
    .catch(() => {});
}

/** Runs a clipboard shortcut caught by the host on the terminal that has keyboard focus. */
export function handleActiveTerminalClipboardShortcut(action: 'copy' | 'paste'): void {
  const focused = document.activeElement;
  for (const entry of registry.values()) {
    if (entry.disposed || !entry.hostEl.contains(focused)) continue;
    if (action === 'copy') {
      copySelection(entry);
    } else {
      pasteFromClipboard(entry);
    }
    return;
  }
}

let clipboardShortcutTransport: AppTransport | null = null;

function subscribeClipboardShortcut(transport: AppTransport): void {
  if (clipboardShortcutTransport === transport) return;
  clipboardShortcutTransport = transport;
  void transport.onClipboardShortcut?.(handleActiveTerminalClipboardShortcut);
}

function resolveTerminalFontConfig(settings: AppSettings): {
  fontFamily: string;
  useAsciiAlias: boolean;
} {
  const mac = isMacPlatform();
  const primaryAscii = extractPrimaryFontName(settings.font_family);
  const twin = resolveMonospaceTwin(primaryAscii);
  const rawMetrics = measureFontCharacteristics(
    settings.font_family,
    settings.font_size || 14
  );
  const nonAsciiRaw = settings.non_ascii_font_family?.trim() ?? '';
  const nonAsciiPrimary = extractPrimaryFontName(nonAsciiRaw);
  const hasDistinctNonAscii =
    Boolean(nonAsciiRaw) &&
    nonAsciiPrimary.toLowerCase() !== 'monospace' &&
    nonAsciiPrimary.toLowerCase() !== primaryAscii.toLowerCase() &&
    (!twin || nonAsciiPrimary.toLowerCase() !== twin.toLowerCase());
  const useAsciiAlias =
    !mac &&
    hasDistinctNonAscii &&
    (twin ? true : rawMetrics.hasOwnHangul && !rawMetrics.isProportional);
  const fontFamily = buildEffectiveTerminalFontFamily(
    settings.font_family,
    settings.non_ascii_font_family,
    true,
    {
      isMac: mac,
      asciiIsProportional: rawMetrics.isProportional,
      useAsciiUnicodeRangeAlias: useAsciiAlias,
    }
  );
  return { fontFamily, useAsciiAlias };
}

function preloadFontFamilies(settings: AppSettings): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) {
    return Promise.resolve();
  }
  const size = settings.font_size || 14;
  const mac = isMacPlatform();
  const candidates = new Set<string>();
  const primary = extractPrimaryFontName(settings.font_family).replace(/["'\\]/g, '');
  if (primary && primary.toLowerCase() !== 'monospace') {
    candidates.add(primary);
  }
  const twin = resolveMonospaceTwin(primary);
  if (twin) {
    candidates.add(twin);
  }
  const nonAscii = settings.non_ascii_font_family?.trim();
  if (nonAscii) {
    const naName = extractPrimaryFontName(nonAscii).replace(/["'\\]/g, '');
    if (naName && naName.toLowerCase() !== 'monospace') {
      candidates.add(naName);
    }
  }
  if (mac) {
    candidates.add('Menlo');
    candidates.add('Monaco');
  } else {
    candidates.add('Cascadia Mono');
    candidates.add('Consolas');
  }
  const tasks: Array<Promise<unknown>> = [];
  for (const name of candidates) {
    tasks.push(document.fonts.load(`${size}px "${name}"`).catch(() => {}));
  }
  if (tasks.length === 0) return Promise.resolve();
  const timeout = new Promise<void>((resolve) => {
    window.setTimeout(resolve, 350);
  });
  return Promise.race([Promise.allSettled(tasks).then(() => {}), timeout]);
}

function clearAndRefreshTerminal(entry: RegistryEntry, paneId: string): void {
  if (entry.disposed) return;
  clearGlyphAtlas(entry);
  fitAndResizeTerminal(paneId, true);
  refreshTerminal(entry);
}

function applyOptionsToEntry(
  entry: RegistryEntry,
  settings: AppSettings,
  effectiveFont: string,
  forceFontRemeasure = false
): void {
  if (entry.disposed) return;
  const theme = buildEffectiveTheme(settings);
  const lineHeight = Math.min(2.5, Math.max(1.0, Number(settings.line_height ?? 1.0)));
  entry.settings = settings;
  entry.term.options.theme = theme;
  if (forceFontRemeasure && entry.term.options.fontFamily === effectiveFont) {
    entry.term.options.fontFamily = 'monospace';
  }
  entry.term.options.fontFamily = effectiveFont;
  entry.term.options.fontSize = settings.font_size;
  entry.term.options.lineHeight = lineHeight;
  entry.term.options.cursorStyle = settings.cursor_style;
  entry.term.options.cursorBlink = settings.cursor_blink;
  entry.term.options.scrollback = settings.scrollback;
  entry.keepBlink = settings.cursor_blink;
  try {
    entry.term.unicode.activeVersion = UNICODE_EMOJI_VERSION;
  } catch {
    // Ignore
  }
  updateLigatureJoiner(entry, Boolean(settings.ligatures));
  applyContainerAppearance(entry.containerEl, settings);
}

function syncAsciiFontFaceCss(settings: AppSettings, useAlias: boolean): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById(FONT_FACE_STYLE_ID) as HTMLStyleElement | null;
  const css = useAlias ? buildAsciiFontFaceCss(settings.font_family) : '';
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

function applyContainerAppearance(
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

function sendInput(
  entry: RegistryEntry,
  sessionId: SessionId,
  text: string,
  isUserSequence = false
): void {
  const bytes = textEncoder.encode(normalizeInputNfc(text));
  const targets = !isUserSequence && isTerminalReport(text)
    ? []
    : entry.callbacks.getInputSyncTargets?.(sessionId) ?? [];
  if (targets.length > 1) {
    void entry.transport.broadcast(targets, bytes);
  } else {
    void entry.transport.write(sessionId, bytes);
  }
}

function sendPasteInternal(entry: RegistryEntry, text: string): void {
  if (!text || entry.disposed || entry.connectionState !== 'connected' || entry.sessionId === null) {
    return;
  }
  const normalized = normalizeInputNfc(text);
  const plan = computeAdaptiveSendPlan(normalized);
  if (plan.useDelayed) {
    const transferId = `delay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const synced = entry.callbacks.getInputSyncTargets?.(entry.sessionId) ?? [];
    const targets = synced.length > 1 ? synced : [entry.sessionId];
    for (const sessionId of targets) {
      void entry.transport
        .writeSessionDelayed(
          sessionId,
          normalized,
          plan.chunkSize,
          plan.chunkDelayMs,
          plan.lineDelayMs,
          targets.length > 1 ? `${transferId}-${sessionId}` : transferId
        )
        .catch((err) => console.warn('Delayed paste failed:', err));
    }
    return;
  }
  entry.term.paste(normalized);
  entry.term.focus();
}

function startSessionConnection(paneId: string, entry: RegistryEntry): void {
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];
  window.clearTimeout(entry.nfcFlushTimer);
  entry.nfcFlushTimer = undefined;
  entry.lastOsc7Cwd = null;

  const seq = ++entry.connectSeq;
  let attemptExited = false;
  let ackPendingBytes = 0;
  const progressDecoder = new TextDecoder('utf-8', { fatal: false });
  const nfcStream = createHangulNfcStream();

  const ackBytes = (bytes: number) => {
    ackPendingBytes += bytes;
    if (
      entry.connectSeq === seq &&
      entry.sessionId !== null &&
      ackPendingBytes >= LOW_WATERMARK_ACK
    ) {
      entry.transport.ack(entry.sessionId, ackPendingBytes);
      ackPendingBytes = 0;
    }
  };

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
        window.clearTimeout(entry.nfcFlushTimer);
        entry.nfcFlushTimer = undefined;
        const monitorEnabled =
          entry.callbacks.getProgressMonitorEnabled?.() ??
          (entry.callbacks.getSettings?.() ?? entry.settings).task_progress_enabled !== false;
        if (monitorEnabled) {
          entry.progressDetector.feedText(progressDecoder.decode(chunk, { stream: true }));
        }
        const filtered = entry.blinkFilter.process(chunk, entry.keepBlink);
        if (filtered.byteLength === 0) {
          ackBytes(chunkLen);
          return;
        }
        const nfcText = nfcStream.push(filtered);
        if (nfcStream.hasPending()) {
          entry.nfcFlushTimer = window.setTimeout(() => {
            if (entry.disposed || entry.connectSeq !== seq) return;
            const flushed = nfcStream.flush();
            if (flushed) {
              entry.term.write(flushed);
            }
          }, 16);
        }
        if (!nfcText) {
          ackBytes(chunkLen);
          return;
        }
        entry.term.write(nfcText, () => {
          ackBytes(chunkLen);
        });
      },
      () => {
        if (entry.disposed || entry.connectSeq !== seq || attemptExited) return;
        attemptExited = true;
        window.clearTimeout(entry.nfcFlushTimer);
        entry.nfcFlushTimer = undefined;
        const flushed = nfcStream.flush();
        if (flushed) {
          entry.term.write(flushed);
        }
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
  subscribeClipboardShortcut(transport);
  const fontCfg = resolveTerminalFontConfig(settings);
  syncAsciiFontFaceCss(settings, fontCfg.useAsciiAlias);
  void preloadFontFamilies(settings);
  const existing = registry.get(paneId);
  if (existing && !existing.disposed) {
    existing.config = config;
    existing.callbacks = callbacks;
    existing.containerEl = container;
    const settingsChanged =
      existing.settings.font_family !== settings.font_family ||
      existing.settings.non_ascii_font_family !== settings.non_ascii_font_family ||
      existing.settings.font_size !== settings.font_size ||
      existing.settings.line_height !== settings.line_height ||
      existing.settings.theme !== settings.theme ||
      existing.settings.cursor_color !== settings.cursor_color ||
      existing.settings.cursor_style !== settings.cursor_style ||
      existing.settings.cursor_blink !== settings.cursor_blink ||
      existing.settings.ligatures !== settings.ligatures ||
      existing.settings.terminal_padding !== settings.terminal_padding;
    applyOptionsToEntry(existing, settings, fontCfg.fontFamily, settingsChanged);
    if (existing.hostEl.parentElement !== container) {
      container.innerHTML = '';
      container.appendChild(existing.hostEl);
    }
    activateWebgl(paneId, existing);
    clearAndRefreshTerminal(existing, paneId);
    requestAnimationFrame(() => {
      if (!existing.disposed) {
        clearAndRefreshTerminal(existing, paneId);
      }
    });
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

  const effectiveFont = fontCfg.fontFamily;

  const term = new Terminal({
    theme: buildEffectiveTheme(settings),
    fontFamily: effectiveFont,
    fontSize: settings.font_size,
    lineHeight: Math.min(2.5, Math.max(1.0, Number(settings.line_height ?? 1.0))),
    cursorStyle: settings.cursor_style,
    cursorBlink: settings.cursor_blink,
    scrollback: settings.scrollback,
    altClickMovesCursor: false,
    // On by default on macOS, where it would replace a right-click paste with the word clicked.
    rightClickSelectsWord: false,
    allowProposedApi: true,
  });

  // Color emoji & Unicode 15 ZWJ widths are always enabled
  try {
    term.unicode.register(UnicodeEmojiProvider);
    term.unicode.activeVersion = UNICODE_EMOJI_VERSION;
  } catch {
    // Fallback to default unicode version
  }

  const fitAddon = new FitAddon();
  const webLinksAddon = new WebLinksAddon();

  term.loadAddon(fitAddon);
  term.loadAddon(webLinksAddon);
  term.open(hostEl);
  hostEl.appendChild(columnOverlayEl);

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
    searchAddon: null,
    webglAddon: null,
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
    columnMode: false,
    columnAnchor: null,
    columnRect: null,
    columnDragging: false,
    lastOsc7Cwd: null,
    nfcFlushTimer: undefined,
    fontRefreshSeq: 0,
    disposed: false,
    disposeDataSub: () => {},
    disposeTitleSub: () => {},
    disposeOsc7Sub: () => {},
    disposeOsc9Sub: () => {},
    disposeOsc133Sub: () => {},
    disposeScrollSub: () => {},
    disposeMouseListeners: () => {},
    disposeImeHandler: () => {},
  };
  activateWebgl(paneId, entry);

  applyContainerAppearance(container, settings);
  updateLigatureJoiner(entry, Boolean(settings.ligatures));

  term.attachCustomKeyEventHandler((e) => {
    if (e.isComposing || e.keyCode === 229) {
      return true;
    }
    const activeSettings = entry.callbacks.getSettings?.() ?? entry.settings;
    const mapping = matchCustomKeyMapping(
      e,
      activeSettings.custom_key_mappings,
      isMacPlatform()
    );
    if (mapping) {
      e.preventDefault();
      // This handler also sees keypress and keyup.
      if (e.type === 'keydown') {
        handleTerminalInput(parseEscapeSequence(mapping.sequence), true);
      }
      return false;
    }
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
      copySelection(entry);
      return false;
    }
    if (action === 'paste') {
      e.preventDefault();
      pasteFromClipboard(entry);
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
      window.addEventListener('mousemove', onMouseMove);
    } else if (entry.columnRect) {
      clearColumnSelection(entry);
    }
    // The button may be released outside the terminal.
    window.addEventListener('mouseup', onMouseUp);
  };

  const removeDragListeners = () => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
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
    removeDragListeners();
    if (entry.disposed) return;
    if (entry.columnDragging) {
      entry.columnDragging = false;
      if (entry.columnRect) {
        const colText = getSelectedTextForEntry(entry);
        if (colText) {
          void copyTextToClipboard(entry.transport, colText);
        }
      }
      return;
    }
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
    const selectedText = getSelectedTextForEntry(entry);
    const rightClickPaste =
      (entry.callbacks.getSettings?.() ?? entry.settings).right_click_paste !== false;
    if (!rightClickPaste) {
      entry.callbacks.onContextMenu?.(e.clientX, e.clientY, selectedText);
    } else if (selectedText.length > 0) {
      copySelection(entry);
      sendPasteInternal(entry, selectedText);
    } else {
      pasteFromClipboard(entry);
    }
  };

  hostEl.addEventListener('mousedown', onMouseDown, true);
  hostEl.addEventListener('contextmenu', onContextMenu);
  entry.disposeMouseListeners = () => {
    hostEl.removeEventListener('mousedown', onMouseDown, true);
    removeDragListeners();
    hostEl.removeEventListener('contextmenu', onContextMenu);
  };

  const handleTerminalInput = (text: string, isUserSequence = false) => {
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
    sendInput(entry, entry.sessionId, text, isUserSequence);
  };

  const dataSub = term.onData((text) => handleTerminalInput(text));
  entry.disposeDataSub = () => dataSub.dispose();

  // Blink (Qt WebEngine) works with xterm.js's own CompositionHelper.
  if (isMacWebKit()) {
    entry.disposeImeHandler = attachMacWebKitImeHandler(
      term,
      hostEl,
      handleTerminalInput
    );
  }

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
      if (cwd) {
        entry.lastOsc7Cwd = cwd;
        entry.callbacks.onCwdChange?.(cwd);
      }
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

  const scSub = term.onScroll(() => {
    if (entry.columnRect) updateColumnOverlay(entry);
  });
  entry.disposeScrollSub = () => scSub.dispose();

  registry.set(paneId, entry);
  startSessionConnection(paneId, entry);
}

export function detachTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry) return;
  webglPool.remove(paneId);
  releaseWebgl(entry);
  if (entry.hostEl.parentElement) {
    entry.hostEl.parentElement.removeChild(entry.hostEl);
  }
}

export function fitAndResizeTerminal(paneId: string, force = false): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  if (!canFitContainer(entry.hostEl)) return;
  entry.fitAddon.fit();
  refreshTerminal(entry);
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
  if (entry.hostEl.isConnected) {
    const hadWebgl = entry.webglAddon !== null;
    activateWebgl(paneId, entry);
    if (!hadWebgl && entry.webglAddon) fitAndResizeTerminal(paneId);
  }
  entry.term.focus();
}

export function getTerminalSelectedText(paneId: string): string {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return '';
  return getSelectedTextForEntry(entry);
}

export function copyTerminalSelection(paneId: string): void {
  const entry = registry.get(paneId);
  if (entry && !entry.disposed) copySelection(entry);
}

export function pasteClipboardToTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (entry && !entry.disposed) pasteFromClipboard(entry);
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
}

export function disconnectTerminalSession(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.connectSeq += 1;
  entry.connectionState = 'disconnected';
  entry.progressDetector.clear();
  const prevSid = entry.sessionId;
  entry.sessionId = null;
  if (prevSid !== null) {
    void entry.transport.close(prevSid).catch(() => {});
  }
  entry.term.writeln(
    `\r\n\x1b[90m[Ptyloom] ${DISCONNECTED_TERMINAL_MESSAGE}\x1b[0m`
  );
  entry.callbacks.onSessionClosed(null);
}

export function reconnectTerminalSession(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  const prevSid = entry.sessionId;
  entry.sessionId = null;
  if (prevSid !== null) {
    void entry.transport.close(prevSid).catch(() => {});
  }
  entry.term.writeln(
    `\r\n\x1b[90m[Ptyloom] ${RECONNECTING_TERMINAL_MESSAGE}\x1b[0m`
  );
  entry.callbacks.onReconnecting?.();
  startSessionConnection(paneId, entry);
}

export function pasteTextToTerminal(paneId: string, text: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  sendPasteInternal(entry, text);
}

export function sendRawToTerminal(paneId: string, text: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed || entry.sessionId === null) return;
  void entry.transport.write(entry.sessionId, textEncoder.encode(text));
}

export function clearTerminalSearch(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry || entry.disposed) return;
  entry.searchAddon?.clearDecorations();
}

function getSearchAddon(entry: RegistryEntry): SearchAddon {
  if (!entry.searchAddon) {
    const addon = new SearchAddon({ highlightLimit: 1000 });
    entry.term.loadAddon(addon);
    addon.onDidChangeResults((ev) => {
      if (entry.disposed) return;
      entry.callbacks.onSearchResultsChange?.({
        resultIndex: ev.resultIndex,
        resultCount: ev.resultCount,
      });
    });
    entry.searchAddon = addon;
  }
  return entry.searchAddon;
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
    entry.searchAddon?.clearDecorations();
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
  const searchAddon = getSearchAddon(entry);
  const found =
    direction === 'prev'
      ? searchAddon.findPrevious(query, searchOpts)
      : searchAddon.findNext(query, searchOpts);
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

/** Asks where to save the terminal output and writes it as a log file. */
export async function saveTerminalLog(
  transport: AppTransport,
  paneId: string,
  title: string
): Promise<void> {
  const content = exportTerminalLog(paneId);
  if (content === null) return;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const safeTitle = title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'session';
  try {
    await transport.saveFileWithDialog(
      `ptyloom-${safeTitle}-${stamp}.log`,
      [{ name: 'Log File', extensions: ['log', 'txt'] }],
      new TextEncoder().encode(content)
    );
  } catch (err) {
    console.error('Export log failed:', err);
  }
}

export function resolveTerminalCurrentCwd(
  paneId: string,
  detectedCwd?: string
): string | null {
  const entry = registry.get(paneId);
  if (entry && !entry.disposed) {
    if (entry.lastOsc7Cwd?.trim()) {
      return entry.lastOsc7Cwd.trim();
    }
    try {
      const buf = entry.term.buffer.active;
      const absRow = buf.baseY + buf.cursorY;
      const curLine = buf.getLine(absRow);
      if (curLine) {
        let promptText = curLine.translateToString(true);
        if (curLine.isWrapped && absRow > 0) {
          const prevLine = buf.getLine(absRow - 1);
          if (prevLine) {
            promptText = prevLine.translateToString(true) + promptText;
          }
        }
        const fromPrompt = extractCwdFromPromptLine(promptText);
        if (fromPrompt) return fromPrompt;
      }
    } catch {
      // Ignore buffer read failures
    }
  }
  const fallback = detectedCwd?.trim();
  return fallback || null;
}

export function applySettingsToAllTerminals(settings: AppSettings): void {
  const fontCfg = resolveTerminalFontConfig(settings);
  syncAsciiFontFaceCss(settings, fontCfg.useAsciiAlias);
  const loadPromise = preloadFontFamilies(settings);
  const effectiveFont = fontCfg.fontFamily;

  registry.forEach((entry, paneId) => {
    if (entry.disposed) return;
    const seq = ++entry.fontRefreshSeq;
    applyOptionsToEntry(entry, settings, effectiveFont, true);
    clearAndRefreshTerminal(entry, paneId);
    if (settings.cursor_blink) {
      entry.term.write('\x1b[0 q');
    }
    requestAnimationFrame(() => {
      if (!entry.disposed && entry.fontRefreshSeq === seq) {
        clearAndRefreshTerminal(entry, paneId);
      }
    });

    const readyPromise =
      typeof document !== 'undefined' && document.fonts?.ready
        ? document.fonts.ready.catch(() => {})
        : Promise.resolve();

    void Promise.all([loadPromise, readyPromise]).then(() => {
      if (entry.disposed || entry.fontRefreshSeq !== seq) return;
      clearFontCharacteristicsCache();
      const freshCfg = resolveTerminalFontConfig(settings);
      syncAsciiFontFaceCss(settings, freshCfg.useAsciiAlias);
      applyOptionsToEntry(entry, settings, freshCfg.fontFamily, true);
      clearAndRefreshTerminal(entry, paneId);
      requestAnimationFrame(() => {
        if (!entry.disposed && entry.fontRefreshSeq === seq) {
          clearAndRefreshTerminal(entry, paneId);
        }
      });
    });
  });
}

export function disposeTerminal(paneId: string): void {
  const entry = registry.get(paneId);
  if (!entry) return;
  entry.disposed = true;
  window.clearTimeout(entry.nfcFlushTimer);
  entry.nfcFlushTimer = undefined;
  entry.pendingSyncTimers.forEach((cancel) => cancel());
  entry.pendingSyncTimers = [];
  entry.disposeImeHandler();
  entry.disposeDataSub();
  entry.disposeTitleSub();
  entry.disposeOsc7Sub();
  entry.disposeOsc9Sub();
  entry.disposeOsc133Sub();
  entry.disposeScrollSub();
  entry.disposeMouseListeners();
  entry.searchAddon?.dispose();
  entry.searchAddon = null;
  webglPool.remove(paneId);
  releaseWebgl(entry);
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

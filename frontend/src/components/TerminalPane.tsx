import React, { memo, useEffect, useRef, useState } from 'react';
import '@xterm/xterm/css/xterm.css';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Columns,
  Copy,
  ClipboardPaste,
  FileDown,
  Globe,
  GripVertical,
  Keyboard,
  KeyRound,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_ENCODING, ENCODING_OPTIONS } from '../constants/encodings';
import { useI18n } from '../i18n';
import {
  canDropOnPane,
  getProtocolBadge,
  isTerminalTab,
  useAppStore,
} from '../store/useAppStore';
import { formatShortcutLabel } from '../utils/platform';
import { buildSearchEngineUrl } from '../utils/searchEngine';
import { findPane } from '../utils/splitTree';
import {
  clearTerminalBuffer,
  clearTerminalSearch,
  detachTerminal,
  ensureAndAttachTerminal,
  exportTerminalLog,
  fitAndResizeTerminal,
  focusTerminal,
  getTerminalColumnMode,
  getTerminalSelectedText,
  pasteTextToTerminal,
  searchTerminal,
  setTerminalColumnMode,
  type SearchResultsInfo,
} from '../utils/terminalRegistry';
import type { DropZone, PaneNode } from '../types';

interface TerminalPaneProps {
  tabId: string;
  pane: PaneNode;
  hideHeader?: boolean;
}

function detectDropZone(
  clientX: number,
  clientY: number,
  rect: DOMRect
): DropZone {
  const rx = (clientX - rect.left) / Math.max(1, rect.width);
  const ry = (clientY - rect.top) / Math.max(1, rect.height);
  if (ry < 0.25) return 'top';
  if (ry > 0.75) return 'bottom';
  if (rx < 0.28) return 'left';
  if (rx > 0.72) return 'right';
  return 'center';
}

const TerminalPaneComponent: React.FC<TerminalPaneProps> = ({
  tabId,
  pane,
  hideHeader = false,
}) => {
  const { t } = useI18n();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const completedTimerRef = useRef<number | undefined>(undefined);

  const {
    transport,
    setActivePane,
    setPaneSession,
    setPaneDetectedHostname,
    setPaneDetectedCwd,
    setPaneDims,
    setPaneProgress,
    addTaskNotification,
    setPaneEncoding,
    openSaveBookmarkFromPane,
    openReconnectSshPrompt,
    requestClosePane,
    toggleSearchPane,
    setDraggingItem,
    dropOnPane,
  } = useAppStore(
    useShallow((s) => ({
      transport: s.transport,
      setActivePane: s.setActivePane,
      setPaneSession: s.setPaneSession,
      setPaneDetectedHostname: s.setPaneDetectedHostname,
      setPaneDetectedCwd: s.setPaneDetectedCwd,
      setPaneDims: s.setPaneDims,
      setPaneProgress: s.setPaneProgress,
      addTaskNotification: s.addTaskNotification,
      setPaneEncoding: s.setPaneEncoding,
      openSaveBookmarkFromPane: s.openSaveBookmarkFromPane,
      openReconnectSshPrompt: s.openReconnectSshPrompt,
      requestClosePane: s.requestClosePane,
      toggleSearchPane: s.toggleSearchPane,
      setDraggingItem: s.setDraggingItem,
      dropOnPane: s.dropOnPane,
    }))
  );
  const isFocused = useAppStore((s) => s.activePaneId === pane.id);
  const isInputSynced = useAppStore(
    (s) =>
      s.inputSyncMode !== 'off' &&
      pane.sessionId !== null &&
      pane.status === 'connected' &&
      (s.inputSyncMode === 'all' ||
        s.getVisibleConnectedPanes().some((p) => p.id === pane.id))
  );
  const isSearchOpen = useAppStore((s) => s.searchPaneId === pane.id);
  const isPaneDragActive = useAppStore((s) => {
    const kind = s.draggingItem?.kind;
    return (
      kind === 'pane' ||
      kind === 'tab' ||
      kind === 'session-tab' ||
      kind === 'bookmark'
    );
  });
  const draggedBookmarkCount = useAppStore((s) =>
    s.draggingItem?.kind === 'bookmark'
      ? s.draggingItem.bookmarks?.length ?? 1
      : 0
  );

  const [searchText, setSearchText] = useState('');
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchCase, setSearchCase] = useState(false);
  const [searchInvalidRegex, setSearchInvalidRegex] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResultsInfo>({
    resultIndex: -1,
    resultCount: 0,
  });
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    selectedText: string;
  } | null>(null);
  const [columnModeOn, setColumnModeOn] = useState(false);

  const [dropHint, setDropHint] = useState<{
    zone: DropZone;
    allowed: boolean;
    reason?: string;
  } | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  useEffect(() => {
    if (!isSearchOpen) {
      clearTerminalSearch(pane.id);
      setSearchResults({ resultIndex: -1, resultCount: 0 });
      setSearchInvalidRegex(false);
    }
  }, [isSearchOpen, pane.id]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || pane.needsReconnectPrompt) return;

    const currentSettings = useAppStore.getState().settings;
    ensureAndAttachTerminal(
      pane.id,
      pane.config,
      container,
      transport,
      currentSettings,
      {
        onSessionReady: (sid) => setPaneSession(pane.id, sid, 'connected'),
        onSessionClosed: () => setPaneSession(pane.id, null, 'closed'),
        onSessionError: (msg) => setPaneSession(pane.id, null, 'error', msg),
        onReconnecting: () => setPaneSession(pane.id, null, 'connecting'),
        getLatestConfig: () => {
          for (const tItem of useAppStore.getState().tabs) {
            if (!isTerminalTab(tItem)) continue;
            const found = findPane(tItem.root, pane.id);
            if (found) return found.config;
          }
          return pane.config;
        },
        getSettings: () => useAppStore.getState().settings,
        getProgressMonitorEnabled: () => {
          const st = useAppStore.getState();
          const def = st.settings.task_progress_enabled !== false;
          for (const tItem of st.tabs) {
            if (!isTerminalTab(tItem)) continue;
            const found = findPane(tItem.root, pane.id);
            if (found) return found.progressMonitorEnabled ?? def;
          }
          return def;
        },
        getInputSyncTargets: (sid) =>
          useAppStore.getState().getInputSyncTargetIds(sid),
        onTitleChange: (hostname) => setPaneDetectedHostname(pane.id, hostname),
        onCwdChange: (cwd) => setPaneDetectedCwd(pane.id, cwd),
        onResizeDims: (cols, rows) => setPaneDims(pane.id, cols, rows),
        onProgressChange: (state) => {
          window.clearTimeout(completedTimerRef.current);
          setPaneProgress(pane.id, state);
          if (state?.state === 'completed') {
            completedTimerRef.current = window.setTimeout(() => {
              setPaneProgress(pane.id, null);
            }, 2200);
          }
        },
        onTaskCompleted: (summary) => {
          const st = useAppStore.getState();
          const title = pane.title;
          addTaskNotification({
            tabId,
            paneId: pane.id,
            title: t('taskCompletedTitle'),
            message: t('taskCompletedBody', { title, summary }),
          });
          if (
            typeof document !== 'undefined' &&
            document.hidden &&
            typeof Notification !== 'undefined'
          ) {
            if (Notification.permission === 'granted') {
              new Notification(t('taskCompletedTitle'), {
                body: t('taskCompletedBody', { title, summary }),
              });
            }
          }
          void st;
        },
        onSearchResultsChange: (info) => setSearchResults(info),
        onContextMenu: (clientX, clientY, selectedText) => {
          setColumnModeOn(getTerminalColumnMode(pane.id));
          setCtxMenu({
            x: Math.min(clientX, window.innerWidth - 250),
            y: Math.min(clientY, window.innerHeight - 280),
            selectedText,
          });
        },
      }
    );

    let resizeTimer: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        fitAndResizeTerminal(pane.id);
      }, 40);
    });
    observer.observe(container);

    let focusRaf: number | undefined;
    if (useAppStore.getState().activePaneId === pane.id) {
      focusRaf = requestAnimationFrame(() => {
        if (useAppStore.getState().activePaneId === pane.id) {
          focusTerminal(pane.id);
        }
      });
    }

    return () => {
      if (focusRaf !== undefined) cancelAnimationFrame(focusRaf);
      window.clearTimeout(resizeTimer);
      window.clearTimeout(completedTimerRef.current);
      observer.disconnect();
      detachTerminal(pane.id);
    };
  }, [
    pane.id,
    pane.title,
    pane.needsReconnectPrompt,
    pane.reconnectAttempt,
    tabId,
    transport,
    t,
    setPaneSession,
    setPaneDetectedHostname,
    setPaneDetectedCwd,
    setPaneDims,
    setPaneProgress,
    addTaskNotification,
  ]);

  useEffect(() => {
    if (!isFocused || pane.needsReconnectPrompt || isSearchOpen) return;
    const activeEl = document.activeElement as HTMLElement | null;
    const isFormInput =
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'SELECT' ||
        (activeEl.tagName === 'TEXTAREA' &&
          !activeEl.classList.contains('xterm-helper-textarea')));
    if (isFormInput) return;
    focusTerminal(pane.id);
    const raf = requestAnimationFrame(() => {
      if (useAppStore.getState().activePaneId === pane.id) {
        focusTerminal(pane.id);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isFocused, pane.id, pane.needsReconnectPrompt, isSearchOpen]);

  const runSearch = (
    query: string,
    direction: 'next' | 'prev',
    override?: { regex?: boolean; caseSensitive?: boolean }
  ) => {
    const res = searchTerminal(pane.id, query, direction, {
      regex: override?.regex ?? searchRegex,
      caseSensitive: override?.caseSensitive ?? searchCase,
    });
    setSearchInvalidRegex(!res.valid);
  };

  const handleExportLog = async () => {
    const content = exportTerminalLog(pane.id);
    if (content === null) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safeTitle =
      pane.title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
      'session';
    try {
      await transport.saveFileWithDialog(
        `ptyloom-${safeTitle}-${stamp}.log`,
        [{ name: 'Log File', extensions: ['log', 'txt'] }],
        new TextEncoder().encode(content)
      );
    } catch (err) {
      console.error('Export log failed:', err);
    }
  };

  const isMultiBookmarkDrag = draggedBookmarkCount > 1;
  const zoneLabel: Record<DropZone, string> = {
    left: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: draggedBookmarkCount })
      : t('zoneLeft'),
    right: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: draggedBookmarkCount })
      : t('zoneRight'),
    top: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: draggedBookmarkCount })
      : t('zoneTop'),
    bottom: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: draggedBookmarkCount })
      : t('zoneBottom'),
    center: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: draggedBookmarkCount })
      : t('zoneCenter'),
  };

  const handleDragOver = (e: React.DragEvent) => {
    const payload = useAppStore.getState().draggingItem;
    if (
      !payload ||
      payload.kind === 'dock-view' ||
      payload.kind === 'folder'
    ) {
      return;
    }
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const zone = detectDropZone(
      e.clientX,
      e.clientY,
      wrapper.getBoundingClientRect()
    );
    const check = canDropOnPane(
      useAppStore.getState().tabs,
      tabId,
      pane.id,
      zone,
      payload
    );
    if (check.allowed || check.reason) {
      e.preventDefault();
      e.dataTransfer.dropEffect = check.allowed ? 'move' : 'none';
      setDropHint({
        zone,
        allowed: check.allowed,
        reason:
          check.reason === 'max_split' ? t('maxSplitReason') : check.reason,
      });
    } else {
      setDropHint(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    const payload = useAppStore.getState().draggingItem;
    if (
      !payload ||
      payload.kind === 'dock-view' ||
      payload.kind === 'folder'
    ) {
      return;
    }
    e.preventDefault();
    const wrapper = wrapperRef.current;
    const zone = wrapper
      ? detectDropZone(e.clientX, e.clientY, wrapper.getBoundingClientRect())
      : dropHint?.zone;
    setDropHint(null);
    setDraggingItem(null);
    if (!zone) return;
    const check = canDropOnPane(
      useAppStore.getState().tabs,
      tabId,
      pane.id,
      zone,
      payload
    );
    if (!check.allowed) return;
    void dropOnPane(tabId, pane.id, zone, payload);
  };

  const sshTarget =
    pane.config.protocol === 'ssh'
      ? `${pane.config.username}@${pane.config.host}:${pane.config.port}`
      : pane.title;

  const snippet = ctxMenu?.selectedText.trim().slice(0, 28) ?? '';
  const searchSnippetLabel =
    (ctxMenu?.selectedText.trim().length ?? 0) > 28 ? `${snippet}...` : snippet;

  const inputSyncBadge = isInputSynced && (
    <span
      className={`pane-sync-badge ${hideHeader ? 'floating' : ''}`}
      title={t('inputSyncPaneTooltip')}
    >
      <Keyboard size={10} />
      SYNC
    </span>
  );

  return (
    <div
      ref={wrapperRef}
      data-pane-id={pane.id}
      className={`pane-wrapper ${isFocused ? 'focused' : ''} ${
        isPaneDragActive ? 'drag-active' : ''
      } ${isInputSynced ? 'is-input-synced' : ''}`}
      onMouseDown={() => {
        setActivePane(pane.id);
        focusTerminal(pane.id);
      }}
      onDragEnter={(e) => {
        if (!hideHeader && isPaneDragActive) e.preventDefault();
      }}
      onDragOver={hideHeader ? undefined : handleDragOver}
      onDragLeave={(e) => {
        if (!hideHeader && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropHint(null);
        }
      }}
      onDrop={hideHeader ? undefined : handleDrop}
    >
      {!hideHeader && (
        <div
          className="pane-header"
          draggable
          title={t('paneDragTooltip')}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', pane.id);
            setDraggingItem({ kind: 'pane', tabId, paneId: pane.id });
          }}
          onDragEnd={() => {
            setDraggingItem(null);
            setDropHint(null);
          }}
        >
          <div className="pane-title-group">
            <GripVertical
              size={12}
              style={{ color: 'var(--text-muted)', cursor: 'grab', flexShrink: 0 }}
            />
            <span className="proto-tag">{getProtocolBadge(pane.protocol)}</span>
            <span className="row-label">{pane.title}</span>
            {pane.detectedHostname && pane.protocol === 'ssh' && (
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                ({pane.detectedHostname})
              </span>
            )}
            {pane.status === 'connecting' && (
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                {t('connecting')}
              </span>
            )}
            {pane.status === 'error' && (
              <span style={{ color: 'var(--danger)', fontSize: 11 }}>
                {t('error')}
              </span>
            )}
            {pane.status === 'closed' && (
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                {t('closed')}
              </span>
            )}
            {inputSyncBadge}
          </div>

          <div className="pane-actions">
            <select
              className="pane-encoding-select"
              value={pane.config.encoding ?? DEFAULT_ENCODING}
              title={t('paneEncodingTooltip')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => void setPaneEncoding(pane.id, e.target.value)}
            >
              {ENCODING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value.toUpperCase()}
                </option>
              ))}
            </select>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                void handleExportLog();
              }}
              title={t('exportLogTooltip')}
            >
              <FileDown size={12} />
            </button>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                openSaveBookmarkFromPane(pane);
              }}
              title={formatShortcutLabel(t('saveBookmarkTooltip'))}
            >
              <BookmarkPlus size={12} />
            </button>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                toggleSearchPane(pane.id);
              }}
              title={formatShortcutLabel(t('searchTooltip'))}
            >
              <Search size={12} />
            </button>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                requestClosePane(tabId, pane.id);
              }}
              title={formatShortcutLabel(t('closePaneTooltip'))}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {isSearchOpen && (
        <div className="pane-search-bar">
          <div className="pane-search-inner">
            <div
              className={`pane-search-input-wrap ${
                searchInvalidRegex ? 'input-error' : ''
              }`}
            >
              <Search size={13} className="pane-search-lead-icon" aria-hidden="true" />
              <input
                type="text"
                className="pane-search-input"
                placeholder={t('searchPlaceholder')}
                value={searchText}
                autoFocus
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchText(val);
                  runSearch(val, 'next');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchText) {
                    runSearch(searchText, e.shiftKey ? 'prev' : 'next');
                  } else if (e.key === 'Escape') {
                    toggleSearchPane(null);
                  }
                }}
              />
              {searchInvalidRegex ? (
                <span className="search-count-badge error">
                  {t('searchInvalidRegex')}
                </span>
              ) : searchText && searchResults.resultCount > 0 ? (
                <span className="search-count-badge">
                  {searchResults.resultIndex + 1} / {searchResults.resultCount}
                </span>
              ) : null}
            </div>

            <div className="pane-search-controls">
              <button
                type="button"
                className="icon-btn pane-search-nav-btn"
                title={t('searchPrev')}
                aria-label={t('searchPrev')}
                onClick={() => runSearch(searchText, 'prev')}
              >
                <ChevronUp size={15} />
              </button>
              <button
                type="button"
                className="icon-btn pane-search-nav-btn"
                title={t('searchNext')}
                aria-label={t('searchNext')}
                onClick={() => runSearch(searchText, 'next')}
              >
                <ChevronDown size={15} />
              </button>
              <span className="pane-search-sep" aria-hidden="true" />
              <button
                type="button"
                className={`search-flag-btn ${searchCase ? 'active' : ''}`}
                title={t('searchCaseTooltip')}
                aria-pressed={searchCase}
                onClick={() => {
                  const next = !searchCase;
                  setSearchCase(next);
                  runSearch(searchText, 'next', { caseSensitive: next });
                }}
              >
                Aa
              </button>
              <button
                type="button"
                className={`search-flag-btn ${searchRegex ? 'active' : ''}`}
                title={t('searchRegexTooltip')}
                aria-pressed={searchRegex}
                onClick={() => {
                  const next = !searchRegex;
                  setSearchRegex(next);
                  runSearch(searchText, 'next', { regex: next });
                }}
              >
                .*
              </button>
              <button
                type="button"
                className="icon-btn pane-search-close-btn"
                title={t('close')}
                aria-label={t('close')}
                onClick={() => toggleSearchPane(null)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="pane-stage">
        {pane.needsReconnectPrompt && pane.config.protocol === 'ssh' ? (
          <div className="empty-state" style={{ width: '100%', padding: 20 }}>
            <KeyRound size={24} style={{ color: 'var(--accent)' }} />
            <p style={{ margin: 0, textAlign: 'center', fontSize: 13 }}>
              {t('reconnectRequiredNotice', { target: sshTarget })}
            </p>
            <button
              className="btn-primary"
              onClick={() => {
                if (pane.config.protocol === 'ssh') {
                  openReconnectSshPrompt(pane.id, {
                    host: pane.config.host,
                    port: pane.config.port,
                    username: pane.config.username,
                  });
                }
              }}
            >
              {t('reconnectBtn')}
            </button>
          </div>
        ) : (
          <div ref={containerRef} className="pane-xterm" />
        )}

        {hideHeader && inputSyncBadge}

        {dropHint && (
          <div
            className={`drop-overlay zone-${dropHint.zone} ${
              dropHint.allowed ? 'allowed' : 'blocked'
            }`}
          >
            <span>
              {dropHint.allowed
                ? zoneLabel[dropHint.zone]
                : dropHint.reason ?? t('splitNotAllowed')}
            </span>
          </div>
        )}
      </div>

      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.selectedText.trim().length > 0 && (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const text = ctxMenu.selectedText || getTerminalSelectedText(pane.id);
                  void transport.writeClipboardText(text);
                  setCtxMenu(null);
                  focusTerminal(pane.id);
                }}
              >
                <Copy size={13} />
                <span>{t('ctxCopy')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const url = buildSearchEngineUrl(
                    useAppStore.getState().settings.search_engine_url,
                    ctxMenu.selectedText
                  );
                  if (url) {
                    if (transport.openExternalUrl) {
                      void transport.openExternalUrl(url);
                    } else {
                      window.open(url, '_blank', 'noopener,noreferrer');
                    }
                  }
                  setCtxMenu(null);
                }}
              >
                <Globe size={13} />
                <span>{t('ctxSearchWeb', { query: searchSnippetLabel })}</span>
              </button>
              <div className="context-menu-sep" />
            </>
          )}

          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              setCtxMenu(null);
              void transport
                .readClipboardText()
                .then((text) => {
                  if (text) pasteTextToTerminal(pane.id, text);
                })
                .catch(() => {});
            }}
          >
            <ClipboardPaste size={13} />
            <span>{t('ctxPaste')}</span>
          </button>

          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const next = !columnModeOn;
              setTerminalColumnMode(pane.id, next);
              setColumnModeOn(next);
              setCtxMenu(null);
            }}
          >
            <span className="context-menu-check">{columnModeOn ? <Check size={13} /> : null}</span>
            <Columns size={13} />
            <span>{t('ctxColumnSelectMode')}</span>
          </button>

          <div className="context-menu-sep" />

          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              clearTerminalBuffer(pane.id);
              setCtxMenu(null);
              focusTerminal(pane.id);
            }}
          >
            <Trash2 size={13} />
            <span>{t('ctxClearTerminal')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export const TerminalPane = memo(TerminalPaneComponent);

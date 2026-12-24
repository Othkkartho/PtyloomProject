import React, { useEffect, useRef, useState } from 'react';
import '@xterm/xterm/css/xterm.css';
import {
  BookmarkPlus,
  FileDown,
  GripVertical,
  KeyRound,
  Search,
  X,
} from 'lucide-react';
import { DEFAULT_ENCODING, ENCODING_OPTIONS } from '../constants/encodings';
import { useI18n } from '../i18n';
import {
  canDropOnPane,
  getProtocolBadge,
  isTerminalTab,
  useAppStore,
} from '../store/useAppStore';
import { formatShortcutLabel } from '../utils/platform';
import { findPane } from '../utils/splitTree';
import {
  detachTerminal,
  ensureAndAttachTerminal,
  exportTerminalLog,
  fitAndResizeTerminal,
  focusTerminal,
  searchTerminal,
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

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  tabId,
  pane,
  hideHeader = false,
}) => {
  const { t } = useI18n();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const {
    transport,
    activePaneId,
    searchPaneId,
    draggingItem,
    setActivePane,
    setPaneSession,
    setPaneDetectedHostname,
    setPaneDetectedCwd,
    setPaneEncoding,
    openSaveBookmarkFromPane,
    openReconnectSshPrompt,
    requestClosePane,
    toggleSearchPane,
    setDraggingItem,
    dropOnPane,
  } = useAppStore();

  const [searchText, setSearchText] = useState('');
  const [dropHint, setDropHint] = useState<{
    zone: DropZone;
    allowed: boolean;
    reason?: string;
  } | null>(null);

  const isFocused = activePaneId === pane.id;
  const isSearchOpen = searchPaneId === pane.id;
  const isPaneDragActive =
    draggingItem !== null &&
    (draggingItem.kind === 'pane' ||
      draggingItem.kind === 'tab' ||
      draggingItem.kind === 'session-tab' ||
      draggingItem.kind === 'bookmark');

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
        onTitleChange: (hostname) => setPaneDetectedHostname(pane.id, hostname),
        onCwdChange: (cwd) => setPaneDetectedCwd(pane.id, cwd),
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

    return () => {
      window.clearTimeout(resizeTimer);
      observer.disconnect();
      detachTerminal(pane.id);
    };
  }, [
    pane.id,
    pane.needsReconnectPrompt,
    pane.reconnectAttempt,
    transport,
    setPaneSession,
    setPaneDetectedHostname,
    setPaneDetectedCwd,
  ]);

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

  const isMultiBookmarkDrag =
    draggingItem?.kind === 'bookmark' &&
    (draggingItem.bookmarks?.length ?? 1) > 1;
  const multiBookmarkCount =
    draggingItem?.kind === 'bookmark'
      ? draggingItem.bookmarks?.length ?? 1
      : 0;
  const zoneLabel: Record<DropZone, string> = {
    left: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: multiBookmarkCount })
      : t('zoneLeft'),
    right: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: multiBookmarkCount })
      : t('zoneRight'),
    top: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: multiBookmarkCount })
      : t('zoneTop'),
    bottom: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: multiBookmarkCount })
      : t('zoneBottom'),
    center: isMultiBookmarkDrag
      ? t('openSelectedSessionsDrop', { count: multiBookmarkCount })
      : t('zoneCenter'),
  };

  const handleDragOver = (e: React.DragEvent) => {
    const payload = draggingItem ?? useAppStore.getState().draggingItem;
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
    const payload = draggingItem ?? useAppStore.getState().draggingItem;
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

  return (
    <div
      ref={wrapperRef}
      className={`pane-wrapper ${isFocused ? 'focused' : ''} ${
        isPaneDragActive ? 'drag-active' : ''
      }`}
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
          <input
            type="text"
            placeholder={t('searchPlaceholder')}
            value={searchText}
            autoFocus
            onChange={(e) => {
              setSearchText(e.target.value);
              searchTerminal(pane.id, e.target.value, 'next');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchText) {
                searchTerminal(
                  pane.id,
                  searchText,
                  e.shiftKey ? 'prev' : 'next'
                );
              } else if (e.key === 'Escape') {
                toggleSearchPane(null);
              }
            }}
          />
          <button
            className="btn-secondary"
            style={{ padding: '4px 8px' }}
            onClick={() => searchTerminal(pane.id, searchText, 'prev')}
          >
            {t('searchPrev')}
          </button>
          <button
            className="btn-secondary"
            style={{ padding: '4px 8px' }}
            onClick={() => searchTerminal(pane.id, searchText, 'next')}
          >
            {t('searchNext')}
          </button>
          <button className="icon-btn" onClick={() => toggleSearchPane(null)}>
            <X size={13} />
          </button>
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
    </div>
  );
};

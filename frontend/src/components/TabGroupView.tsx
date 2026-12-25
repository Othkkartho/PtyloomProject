import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  FileDown,
  FolderOpen,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { DEFAULT_ENCODING, ENCODING_OPTIONS } from '../constants/encodings';
import { useI18n } from '../i18n';
import {
  getProtocolBadge,
  isSftpTab,
  isTerminalTab,
  useAppStore,
} from '../store/useAppStore';
import { formatShortcutLabel } from '../utils/platform';
import { firstPane } from '../utils/splitTree';
import { exportTerminalLog, focusTerminal } from '../utils/terminalRegistry';
import {
  canDropOnGroup,
  collectGroups,
  countTotalTabs,
  type WorkspaceDropZone,
  type WorkspaceGroupNode,
} from '../utils/workspaceTree';
import type { TabItem } from '../types';
import { SftpTabView } from './SftpTabView';
import { TerminalPane } from './TerminalPane';

function detectDropZone(
  clientX: number,
  clientY: number,
  rect: DOMRect
): WorkspaceDropZone {
  const rx = (clientX - rect.left) / Math.max(1, rect.width);
  const ry = (clientY - rect.top) / Math.max(1, rect.height);
  if (ry < 0.22) return 'top';
  if (ry > 0.78) return 'bottom';
  if (rx < 0.26) return 'left';
  if (rx > 0.74) return 'right';
  return 'center';
}

function getTabStatus(tab: TabItem): 'connected' | 'connecting' | 'disconnected' {
  if (isSftpTab(tab)) {
    if (tab.status === 'connected') return 'connected';
    if (tab.status === 'connecting') return 'connecting';
    return 'disconnected';
  }
  const pane = firstPane(tab.root);
  if (pane.status === 'connected') return 'connected';
  if (pane.status === 'connecting') return 'connecting';
  return 'disconnected';
}

interface TabGroupViewProps {
  group: WorkspaceGroupNode<TabItem>;
}

export const TabGroupView: React.FC<TabGroupViewProps> = ({ group }) => {
  const { t } = useI18n();
  const {
    workspaceTree,
    activeGroupId,
    settings,
    draggingItem,
    setDraggingItem,
    setActiveSessionTab,
    reorderSessionTabInGroup,
    dropOnGroup,
    openLocalTabInGroup,
    requestCloseTab,
    setPaneEncoding,
    openSaveBookmarkFromPane,
    openSftpForActiveSession,
    toggleSearchPane,
    toggleTabProgressMonitor,
    moveTabToNewGroup,
    moveTabToExistingGroup,
  } = useAppStore();

  const [tabReorderHint, setTabReorderHint] = useState<{
    tabId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [tabbarDropHover, setTabbarDropHover] = useState(false);
  const [bodyDropZone, setBodyDropZone] = useState<WorkspaceDropZone | null>(null);
  const [tabMenu, setTabMenu] = useState<{
    x: number;
    y: number;
    tab: TabItem;
  } | null>(null);

  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabMenu]);

  const allGroups = collectGroups(workspaceTree);
  const totalTabCount = countTotalTabs(workspaceTree);

  const activeTab =
    group.tabs.find((item) => item.id === group.activeTabId) ?? group.tabs[0];
  const isFocusedGroup = activeGroupId === group.id;
  const activePane =
    activeTab && isTerminalTab(activeTab) ? firstPane(activeTab.root) : null;

  const handleExportLog = async () => {
    if (!activePane) return;
    const content = exportTerminalLog(activePane.id);
    if (content === null) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safeTitle =
      activePane.title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
      'session';
    try {
      await useAppStore.getState().transport.saveFileWithDialog(
        `ptyloom-${safeTitle}-${stamp}.log`,
        [{ name: 'Log File', extensions: ['log', 'txt'] }],
        new TextEncoder().encode(content)
      );
    } catch (err) {
      console.error('Export log failed:', err);
    }
  };

  const toDropCheckPayload = (
    payload: typeof draggingItem
  ):
    | { kind: 'session-tab'; groupId: string; tabId: string }
    | { kind: 'bookmark'; count?: number }
    | null => {
    if (!payload) return null;
    if (payload.kind === 'session-tab') {
      return {
        kind: 'session-tab',
        groupId: payload.groupId,
        tabId: payload.tabId,
      };
    }
    if (payload.kind === 'bookmark') {
      return {
        kind: 'bookmark',
        count: payload.bookmarks?.length ?? 1,
      };
    }
    return null;
  };

  const zoneLabel: Record<WorkspaceDropZone, string> = {
    left: t('zoneLeft'),
    right: t('zoneRight'),
    top: t('zoneTop'),
    bottom: t('zoneBottom'),
    center: t('moveToGroupHint'),
  };

  return (
    <div
      className={`tab-group ${isFocusedGroup ? 'focused' : ''}`}
      onMouseDown={() => {
        if (activeTab) {
          setActiveSessionTab(group.id, activeTab.id);
        }
      }}
    >
      <div
        className={`group-tabbar ${tabbarDropHover ? 'drop-hover' : ''}`}
        onDragOver={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (!payload) return;
          if (payload.kind === 'session-tab' || payload.kind === 'bookmark') {
            e.preventDefault();
            e.dataTransfer.dropEffect =
              payload.kind === 'bookmark' ? 'copy' : 'move';
            setTabbarDropHover(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setTabbarDropHover(false);
            setTabReorderHint(null);
          }
        }}
        onDrop={(e) => {
          setTabbarDropHover(false);
          setTabReorderHint(null);
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (!payload) return;
          if (payload.kind === 'session-tab') {
            e.preventDefault();
            setDraggingItem(null);
            if (payload.groupId !== group.id) {
              void dropOnGroup(group.id, 'center', payload);
            } else {
              const last = group.tabs[group.tabs.length - 1];
              if (last && last.id !== payload.tabId) {
                reorderSessionTabInGroup(group.id, payload.tabId, last.id, 'after');
              }
            }
          } else if (payload.kind === 'bookmark') {
            e.preventDefault();
            setDraggingItem(null);
            void dropOnGroup(group.id, 'center', payload);
          }
        }}
      >
        <div className="group-tabs">
          {group.tabs.map((tab) => {
            const status = getTabStatus(tab);
            const isActive = activeTab?.id === tab.id;
            const isDragged =
              draggingItem?.kind === 'session-tab' &&
              draggingItem.tabId === tab.id;
            const proto = isSftpTab(tab)
              ? (tab.transferProtocol ?? 'sftp').toUpperCase()
              : getProtocolBadge(firstPane(tab.root).protocol);
            const detectedHostname =
              isTerminalTab(tab) && firstPane(tab.root).protocol === 'ssh'
                ? firstPane(tab.root).detectedHostname
                : undefined;
            const progressState = isTerminalTab(tab)
              ? firstPane(tab.root).progressState
              : null;
            const dropClass =
              tabReorderHint?.tabId === tab.id
                ? tabReorderHint.position === 'before'
                  ? 'tab-drop-before'
                  : 'tab-drop-after'
                : '';

            return (
              <div
                key={tab.id}
                role="button"
                tabIndex={0}
                draggable
                className={`group-tab-item ${isActive ? 'active' : ''} ${
                  isDragged ? 'tab-dragging' : ''
                } ${dropClass}`}
                title={t('tabDragTooltip')}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSessionTab(group.id, tab.id);
                  if (isTerminalTab(tab)) {
                    focusTerminal(firstPane(tab.root).id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setTabMenu({
                    x: Math.min(e.clientX, window.innerWidth - 240),
                    y: Math.min(e.clientY, window.innerHeight - 240),
                    tab,
                  });
                }}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', tab.id);
                  setDraggingItem({
                    kind: 'session-tab',
                    groupId: group.id,
                    tabId: tab.id,
                  });
                }}
                onDragOver={(e) => {
                  const payload =
                    draggingItem ?? useAppStore.getState().draggingItem;
                  if (
                    payload?.kind === 'session-tab' &&
                    payload.tabId !== tab.id
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                    setTabbarDropHover(false);
                    setTabReorderHint({ tabId: tab.id, position });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setTabReorderHint((prev) =>
                      prev?.tabId === tab.id ? null : prev
                    );
                  }
                }}
                onDrop={(e) => {
                  const payload =
                    draggingItem ?? useAppStore.getState().draggingItem;
                  if (payload?.kind !== 'session-tab') return;
                  e.preventDefault();
                  e.stopPropagation();
                  setTabReorderHint(null);
                  setTabbarDropHover(false);
                  setDraggingItem(null);
                  if (payload.groupId === group.id) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                    reorderSessionTabInGroup(
                      group.id,
                      payload.tabId,
                      tab.id,
                      position
                    );
                  } else {
                    void dropOnGroup(group.id, 'center', payload);
                  }
                }}
                onDragEnd={() => {
                  setTabbarDropHover(false);
                  setTabReorderHint(null);
                  setBodyDropZone(null);
                  setDraggingItem(null);
                }}
              >
                {progressState && (
                  <div
                    className={`tab-progress-bar state-${progressState.state}`}
                    style={
                      progressState.state === 'indeterminate'
                        ? undefined
                        : { width: `${Math.max(4, Math.min(100, progressState.percent))}%` }
                    }
                    title={progressState.label ?? `${progressState.percent}%`}
                  />
                )}
                <span
                  className={`tab-status-dot ${status}`}
                  aria-label={status}
                  title={status}
                />
                <span className="proto-tag">{proto}</span>
                <span className="tab-title">
                  {tab.title}
                  {detectedHostname ? ` (${detectedHostname})` : ''}
                </span>
                <button
                  type="button"
                  className="icon-btn group-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestCloseTab(tab.id);
                  }}
                  title={t('closeTabTooltip')}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="icon-btn group-tab-add"
            onClick={(e) => {
              e.stopPropagation();
              openLocalTabInGroup(group.id);
            }}
            title={formatShortcutLabel(t('newLocalTabTooltip'))}
          >
            <Plus size={14} />
          </button>
        </div>

        {activePane && (
          <div className="group-tabbar-actions">
            <select
              className="pane-encoding-select"
              value={activePane.config.encoding ?? DEFAULT_ENCODING}
              title={t('paneEncodingTooltip')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => void setPaneEncoding(activePane.id, e.target.value)}
            >
              {ENCODING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value.toUpperCase()}
                </option>
              ))}
            </select>
            {activePane.config.protocol === 'ssh' && (
              <button
                type="button"
                className="icon-btn"
                style={{ padding: 3 }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSessionTab(group.id, activeTab.id);
                  void openSftpForActiveSession();
                }}
                title={formatShortcutLabel(t('openActiveSftpTooltip'))}
              >
                <FolderOpen size={13} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                void handleExportLog();
              }}
              title={t('exportLogTooltip')}
            >
              <FileDown size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                openSaveBookmarkFromPane(activePane);
              }}
              title={formatShortcutLabel(t('saveBookmarkTooltip'))}
            >
              <BookmarkPlus size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={(e) => {
                e.stopPropagation();
                toggleSearchPane(activePane.id);
              }}
              title={formatShortcutLabel(t('searchTooltip'))}
            >
              <Search size={13} />
            </button>
          </div>
        )}
      </div>

      <div
        className={`group-body ${
          draggingItem?.kind === 'session-tab' ||
          draggingItem?.kind === 'bookmark'
            ? 'drag-active'
            : ''
        }`}
        onDragEnter={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          const checkPayload = toDropCheckPayload(payload);
          if (!checkPayload) return;
          e.preventDefault();
        }}
        onDragOver={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          const checkPayload = toDropCheckPayload(payload);
          if (!checkPayload) return;
          const zone = detectDropZone(
            e.clientX,
            e.clientY,
            e.currentTarget.getBoundingClientRect()
          );
          const check = canDropOnGroup(
            workspaceTree,
            group.id,
            zone,
            checkPayload
          );
          if (check.allowed) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect =
              payload?.kind === 'bookmark' ? 'copy' : 'move';
            setBodyDropZone(zone);
          } else {
            setBodyDropZone(null);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setBodyDropZone(null);
          }
        }}
        onDrop={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          const checkPayload = toDropCheckPayload(payload);
          const zone = detectDropZone(
            e.clientX,
            e.clientY,
            e.currentTarget.getBoundingClientRect()
          );
          setBodyDropZone(null);
          setDraggingItem(null);
          if (!payload || !checkPayload) return;
          const check = canDropOnGroup(
            workspaceTree,
            group.id,
            zone,
            checkPayload
          );
          if (!check.allowed) return;
          e.preventDefault();
          e.stopPropagation();
          void dropOnGroup(group.id, zone, payload);
        }}
      >
        {activeTab && isSftpTab(activeTab) ? (
          <SftpTabView key={activeTab.id} tab={activeTab} />
        ) : activeTab && isTerminalTab(activeTab) && activePane ? (
          <TerminalPane
            key={activePane.id}
            tabId={activeTab.id}
            pane={activePane}
            hideHeader
          />
        ) : null}

        {bodyDropZone && (
          <div className={`drop-overlay zone-${bodyDropZone} allowed`}>
            <span>{zoneLabel[bodyDropZone]}</span>
          </div>
        )}
      </div>

      {tabMenu && (
        <div
          className="context-menu"
          style={{ left: tabMenu.x, top: tabMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {isTerminalTab(tabMenu.tab) && (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  toggleTabProgressMonitor(tabMenu.tab.id);
                  setTabMenu(null);
                }}
              >
                <span className="context-menu-check">
                  {(firstPane(tabMenu.tab.root).progressMonitorEnabled ??
                    settings.task_progress_enabled !== false) ? (
                    <Check size={13} />
                  ) : null}
                </span>
                <span>{t('tabProgressMonitorToggle')}</span>
              </button>
              <div className="context-menu-sep" />
            </>
          )}

          {totalTabCount > 1 && group.tabs.length > 1 && (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  moveTabToNewGroup(tabMenu.tab.id, 'right');
                  setTabMenu(null);
                }}
              >
                <span>{t('moveTabToNewRightGroup')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  moveTabToNewGroup(tabMenu.tab.id, 'bottom');
                  setTabMenu(null);
                }}
              >
                <span>{t('moveTabToNewBottomGroup')}</span>
              </button>
            </>
          )}

          {allGroups
            .map((g, idx) => ({ g, idx }))
            .filter(({ g }) => g.id !== group.id)
            .map(({ g, idx }) => (
              <button
                key={g.id}
                type="button"
                className="context-menu-item"
                onClick={() => {
                  moveTabToExistingGroup(tabMenu.tab.id, g.id);
                  setTabMenu(null);
                }}
              >
                <span>{t('moveTabToGroup', { index: idx + 1 })}</span>
              </button>
            ))}

          {(totalTabCount > 1 || allGroups.length > 1) && (
            <div className="context-menu-sep" />
          )}

          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const targetId = tabMenu.tab.id;
              setTabMenu(null);
              requestCloseTab(targetId);
            }}
          >
            <span>{t('closeTabTooltip')}</span>
          </button>

          {group.tabs.length > 1 && (
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                const keepId = tabMenu.tab.id;
                setTabMenu(null);
                for (const other of group.tabs) {
                  if (other.id !== keepId) {
                    requestCloseTab(other.id);
                  }
                }
              }}
            >
              <span>{t('closeOtherTabs')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

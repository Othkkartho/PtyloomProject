import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  getProtocolBadge,
  isSftpTab,
  isTerminalTab,
  useAppStore,
} from '../store/useAppStore';
import { firstPane } from '../utils/splitTree';
import { collectGroups, countTotalTabs } from '../utils/workspaceTree';

export const OpenSessionsPanel: React.FC = () => {
  const { t } = useI18n();
  const {
    workspaceTree,
    activeGroupId,
    activeTabId,
    draggingItem,
    setDraggingItem,
    focusSessionTab,
    moveTabToExistingGroup,
    openLocalTabInGroup,
    requestCloseTab,
    closeGroup,
  } = useAppStore();

  const [sessionGroupHover, setSessionGroupHover] = useState<string | null>(null);

  const sessionGroups = collectGroups(workspaceTree);
  const totalOpenTabs = countTotalTabs(workspaceTree);

  return (
    <div className="sidebar-view">
      <div className="sidebar-header">
        <span>
          {t('viewOpenSessions')} ({totalOpenTabs})
        </span>
      </div>

      <div className="sidebar-sessions-panel">
        {sessionGroups.length === 0 ? (
          <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
            {t('noOpenTabsInSidebar')}
          </div>
        ) : (
          sessionGroups.map((grp, gIdx) => {
            const isFocusedGrp = activeGroupId === grp.id;
            return (
              <div
                key={grp.id}
                className={`sidebar-session-group ${isFocusedGrp ? 'focused' : ''} ${
                  sessionGroupHover === grp.id ? 'drop-hover' : ''
                }`}
                onDragOver={(e) => {
                  const payload = draggingItem ?? useAppStore.getState().draggingItem;
                  if (payload?.kind === 'session-tab') {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setSessionGroupHover(grp.id);
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setSessionGroupHover((prev) => (prev === grp.id ? null : prev));
                  }
                }}
                onDrop={(e) => {
                  setSessionGroupHover(null);
                  const payload = draggingItem ?? useAppStore.getState().draggingItem;
                  if (payload?.kind !== 'session-tab') return;
                  e.preventDefault();
                  setDraggingItem(null);
                  if (payload.groupId !== grp.id) {
                    moveTabToExistingGroup(payload.tabId, grp.id);
                  }
                }}
              >
                <div className="sidebar-session-group-header">
                  <span>{t('sessionGroupLabel', { index: gIdx + 1 })}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: 2 }}
                      title={t('newTabInGroup')}
                      onClick={() => openLocalTabInGroup(grp.id)}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: 2 }}
                      title={t('closeGroup')}
                      onClick={() => closeGroup(grp.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
                <div className="sidebar-session-list">
                  {grp.tabs.map((item) => {
                    const isActive = activeTabId === item.id;
                    const status = isSftpTab(item)
                      ? item.status === 'connected'
                        ? 'connected'
                        : item.status === 'connecting'
                          ? 'connecting'
                          : 'disconnected'
                      : firstPane(item.root).status === 'connected'
                        ? 'connected'
                        : firstPane(item.root).status === 'connecting'
                          ? 'connecting'
                          : 'disconnected';
                    const proto = isSftpTab(item)
                      ? (item.transferProtocol ?? 'sftp').toUpperCase()
                      : getProtocolBadge(firstPane(item.root).protocol);
                    const progress = isTerminalTab(item)
                      ? firstPane(item.root).progressState
                      : null;
                    return (
                      <div
                        key={item.id}
                        draggable
                        className={`sidebar-session-row ${isActive ? 'active' : ''}`}
                        onClick={() => focusSessionTab(grp.id, item.id)}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', item.id);
                          setDraggingItem({
                            kind: 'session-tab',
                            groupId: grp.id,
                            tabId: item.id,
                          });
                        }}
                        onDragEnd={() => {
                          setSessionGroupHover(null);
                          setDraggingItem(null);
                        }}
                      >
                        <span className={`tab-status-dot ${status}`} />
                        <span className="proto-tag">{proto}</span>
                        <span className="row-label" style={{ flex: 1 }}>
                          {item.title}
                        </span>
                        {progress && (
                          <span className="sidebar-session-pct">
                            {progress.state === 'indeterminate'
                              ? '…'
                              : `${progress.percent}%`}
                          </span>
                        )}
                        <button
                          type="button"
                          className="icon-btn sidebar-session-close"
                          style={{ padding: 2 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            requestCloseTab(item.id);
                          }}
                          title={t('closeTabTooltip')}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

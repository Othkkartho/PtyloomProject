import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  Radio,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { QuickCommand } from '../types';

type QCmdContextMenu =
  | { kind: 'root'; x: number; y: number }
  | { kind: 'cmd'; x: number; y: number; cmd: QuickCommand };

export const QuickCommandPanel: React.FC = () => {
  const { t } = useI18n();
  const {
    settings,
    openQuickCommandModal,
    deleteQuickCommand,
    runQuickCommand,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('__all__');
  const [targetMode, setTargetMode] = useState<'focused' | 'broadcast'>('focused');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [ctxMenu, setCtxMenu] = useState<QCmdContextMenu | null>(null);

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

  const commands = settings.quick_commands ?? [];
  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const c of commands) {
      set.add(c.group?.trim() || 'General');
    }
    return Array.from(set).sort();
  }, [commands]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return commands.filter((c) => {
      const grp = c.group?.trim() || 'General';
      if (groupFilter !== '__all__' && grp !== groupFilter) return false;
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q)
      );
    });
  }, [commands, query, groupFilter]);

  const groupedCommands = useMemo(() => {
    const map = new Map<string, QuickCommand[]>();
    for (const cmd of filtered) {
      const grp = cmd.group?.trim() || 'General';
      const arr = map.get(grp) ?? [];
      arr.push(cmd);
      map.set(grp, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  const toggleGroup = (grp: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(grp)) next.delete(grp);
      else next.add(grp);
      return next;
    });
  };

  return (
    <div className="sidebar-view">
      <div className="sidebar-header">
        <span>{t('viewQuickCommands')}</span>
        <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <button
            type="button"
            className={`icon-btn ${targetMode === 'broadcast' ? 'is-active-toggle' : ''}`}
            style={{ padding: 4 }}
            onClick={() =>
              setTargetMode((prev) => (prev === 'focused' ? 'broadcast' : 'focused'))
            }
            title={
              targetMode === 'broadcast'
                ? t('quickCmdTargetBroadcast')
                : t('quickCmdTargetFocused')
            }
          >
            {targetMode === 'broadcast' ? <Radio size={13} /> : <Terminal size={13} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => openQuickCommandModal(null)}
            title={t('quickCmdAddBtn')}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('quickCmdSearchPlaceholder')}
        />
      </div>

      {groups.length > 1 && (
        <div className="bookmark-filter-bar" role="tablist">
          <button
            type="button"
            className={`bookmark-filter-pill ${groupFilter === '__all__' ? 'active' : ''}`}
            onClick={() => setGroupFilter('__all__')}
          >
            {t('quickCmdAllGroups')}
          </button>
          {groups.map((grp) => (
            <button
              key={grp}
              type="button"
              className={`bookmark-filter-pill ${groupFilter === grp ? 'active' : ''}`}
              onClick={() => setGroupFilter(grp)}
            >
              {grp}
            </button>
          ))}
        </div>
      )}

      <div
        className="sidebar-tree"
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({
            kind: 'root',
            x: Math.min(e.clientX, window.innerWidth - 200),
            y: Math.min(e.clientY, window.innerHeight - 100),
          });
        }}
      >
        {groupedCommands.length === 0 ? (
          <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
            {t('quickCmdEmpty')}
          </div>
        ) : (
          <div className="sidebar-tree-content">
            {groupedCommands.map(([grpName, items]) => {
              const isCollapsed = collapsedGroups.has(grpName);
              return (
                <div key={grpName}>
                  <div
                    className="tree-row folder-row"
                    onClick={() => toggleGroup(grpName)}
                  >
                    <div className="row-main">
                      <span className="row-chevron">
                        {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      </span>
                      {isCollapsed ? (
                        <FolderIcon size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      ) : (
                        <FolderOpen size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      )}
                      <span className="row-label">{grpName}</span>
                    </div>
                  </div>
                  {!isCollapsed &&
                    items.map((cmd) => (
                      <div
                        key={cmd.id}
                        className="tree-row bookmark-row quick-cmd-tree-row"
                        style={{ paddingLeft: 24 }}
                        title={cmd.description || cmd.command}
                        onClick={() => void runQuickCommand(cmd, targetMode)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCtxMenu({
                            kind: 'cmd',
                            x: Math.min(e.clientX, window.innerWidth - 200),
                            y: Math.min(e.clientY, window.innerHeight - 160),
                            cmd,
                          });
                        }}
                      >
                        <div className="row-main">
                          <Terminal size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                          <span className="row-label">{cmd.label}</span>
                        </div>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ padding: 2 }}
                            title={t('sendBtn')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void runQuickCommand(cmd, targetMode);
                            }}
                          >
                            <Play size={12} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ padding: 2 }}
                            title={t('edit')}
                            onClick={(e) => {
                              e.stopPropagation();
                              openQuickCommandModal(cmd);
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ padding: 2 }}
                            title={t('delete')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void deleteQuickCommand(cmd.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'cmd' ? (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const target = ctxMenu.cmd;
                  setCtxMenu(null);
                  void runQuickCommand(target, targetMode);
                }}
              >
                <Play size={13} />
                <span>{t('sendBtn')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const target = ctxMenu.cmd;
                  setCtxMenu(null);
                  openQuickCommandModal(target);
                }}
              >
                <Pencil size={13} />
                <span>{t('edit')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item danger"
                onClick={() => {
                  const targetId = ctxMenu.cmd.id;
                  setCtxMenu(null);
                  void deleteQuickCommand(targetId);
                }}
              >
                <Trash2 size={13} />
                <span>{t('delete')}</span>
              </button>
              <div className="context-menu-sep" />
            </>
          ) : null}
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              setCtxMenu(null);
              openQuickCommandModal(null);
            }}
          >
            <Plus size={13} />
            <span>{t('quickCmdModalAddTitle')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

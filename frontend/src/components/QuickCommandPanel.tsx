import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Pencil,
  Play,
  Plus,
  Radio,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { QuickCommand, QuickCommandFolder } from '../types';
import {
  getVisibleQuickFolderIds,
  isDescendantQuickFolder,
} from '../utils/quickCommandTree';

type QCmdContextMenu =
  | { kind: 'root'; x: number; y: number }
  | { kind: 'folder'; x: number; y: number; folder: QuickCommandFolder }
  | { kind: 'cmd'; x: number; y: number; cmd: QuickCommand };

type DragNode =
  | { kind: 'cmd'; id: string }
  | { kind: 'folder'; id: string };

const uid = () => Math.random().toString(36).slice(2, 10);

export const QuickCommandPanel: React.FC = () => {
  const { t } = useI18n();
  const {
    settings,
    openQuickCommandModal,
    deleteQuickCommand,
    runQuickCommand,
    saveQuickCommandFolder,
    renameQuickCommandFolder,
    requestDeleteQuickCommandFolder,
    moveQuickCommand,
    moveQuickCommandFolder,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [targetMode, setTargetMode] = useState<'focused' | 'broadcast'>('focused');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [ctxMenu, setCtxMenu] = useState<QCmdContextMenu | null>(null);

  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null | undefined>(
    undefined
  );
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [dragNode, setDragNode] = useState<DragNode | null>(null);
  const [dropFolderId, setDropFolderId] = useState<string | '__root__' | null>(null);

  const newFolderInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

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
    if (creatingFolderParent !== undefined) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolderParent]);

  useEffect(() => {
    if (renamingFolderId !== null) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingFolderId]);

  const folders = settings.quick_command_folders ?? [];
  const commands = settings.quick_commands ?? [];

  const hasQuery = query.trim().length > 0;
  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q) ||
        (c.group || '').toLowerCase().includes(q)
    );
  }, [commands, query]);

  const visibleFolderIds = useMemo(
    () => getVisibleQuickFolderIds(folders, filteredCommands, hasQuery),
    [folders, filteredCommands, hasQuery]
  );

  const foldersByParent = useMemo(() => {
    const map = new Map<string | null, QuickCommandFolder[]>();
    for (const f of folders) {
      const key = f.parent_id ?? null;
      const arr = map.get(key) ?? [];
      arr.push(f);
      map.set(key, arr);
    }
    map.forEach((arr) =>
      arr.sort((a, b) =>
        a.sort_order !== b.sort_order
          ? a.sort_order - b.sort_order
          : a.name.localeCompare(b.name)
      )
    );
    return map;
  }, [folders]);

  const commandsByFolder = useMemo(() => {
    const validIds = new Set(folders.map((f) => f.id));
    const map = new Map<string | null, QuickCommand[]>();
    for (const c of filteredCommands) {
      const key = c.folder_id && validIds.has(c.folder_id) ? c.folder_id : null;
      const arr = map.get(key) ?? [];
      arr.push(c);
      map.set(key, arr);
    }
    map.forEach((arr) =>
      arr.sort((a, b) => {
        const diff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        return diff !== 0 ? diff : a.label.localeCompare(b.label);
      })
    );
    return map;
  }, [folders, filteredCommands]);

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const startCreateFolder = (parentId: string | null) => {
    setRenamingFolderId(null);
    setNewFolderName('');
    setCreatingFolderParent(parentId);
    if (parentId) {
      setCollapsedFolders((prev) => {
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
    }
  };

  const commitCreateFolder = async () => {
    const parentId = creatingFolderParent;
    if (parentId === undefined) return;
    const trimmed = newFolderName.trim();
    setCreatingFolderParent(undefined);
    setNewFolderName('');
    if (!trimmed) return;
    const siblings = foldersByParent.get(parentId) ?? [];
    await saveQuickCommandFolder({
      id: `qcf-${uid()}`,
      parent_id: parentId,
      name: trimmed,
      sort_order: siblings.length,
    });
  };

  const commitRenameFolder = async () => {
    const targetId = renamingFolderId;
    if (!targetId) return;
    const trimmed = renameDraft.trim();
    setRenamingFolderId(null);
    setRenameDraft('');
    if (!trimmed) return;
    await renameQuickCommandFolder(targetId, trimmed);
  };

  const canDropOnFolder = (targetFolderId: string | null): boolean => {
    if (!dragNode) return false;
    if (dragNode.kind === 'cmd') return true;
    return !isDescendantQuickFolder(folders, dragNode.id, targetFolderId);
  };

  const handleDropOnTarget = async (targetFolderId: string | null) => {
    const current = dragNode;
    setDragNode(null);
    setDropFolderId(null);
    if (!current) return;
    if (current.kind === 'cmd') {
      await moveQuickCommand(current.id, targetFolderId);
    } else if (!isDescendantQuickFolder(folders, current.id, targetFolderId)) {
      await moveQuickCommandFolder(current.id, targetFolderId);
    }
  };

  const renderCommandRow = (cmd: QuickCommand, depth: number) => (
    <div
      key={cmd.id}
      draggable
      className="tree-row bookmark-row quick-cmd-tree-row"
      style={{ paddingLeft: 12 + depth * 14 }}
      title={cmd.description || cmd.command}
      onClick={() => void runQuickCommand(cmd, targetMode)}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-ptyloom-qcmd', cmd.id);
        setDragNode({ kind: 'cmd', id: cmd.id });
      }}
      onDragEnd={() => {
        setDragNode(null);
        setDropFolderId(null);
      }}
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
  );

  const renderNewFolderInput = (depth: number) => (
    <div
      className="tree-row folder-row"
      style={{ paddingLeft: 6 + depth * 14, paddingRight: 8 }}
    >
      <div className="row-main" style={{ width: '100%' }}>
        <FolderPlus size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <input
          ref={newFolderInputRef}
          type="text"
          className="quick-cmd-inline-input"
          value={newFolderName}
          placeholder={t('quickCmdNewFolderPlaceholder')}
          onChange={(e) => setNewFolderName(e.target.value)}
          onBlur={() => void commitCreateFolder()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commitCreateFolder();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setCreatingFolderParent(undefined);
              setNewFolderName('');
            }
          }}
        />
      </div>
    </div>
  );

  const renderFolderBranch = (
    folder: QuickCommandFolder,
    depth: number,
    visited: Set<string>
  ): React.ReactNode => {
    if (visited.has(folder.id)) return null;
    if (visibleFolderIds && !visibleFolderIds.has(folder.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(folder.id);

    const isCollapsed = hasQuery ? false : collapsedFolders.has(folder.id);
    const isDropTarget = dropFolderId === folder.id;
    const childFolders = foldersByParent.get(folder.id) ?? [];
    const childCmds = commandsByFolder.get(folder.id) ?? [];

    return (
      <div key={folder.id}>
        <div
          draggable={renamingFolderId !== folder.id}
          className={`tree-row folder-row quick-cmd-tree-row ${
            isDropTarget ? 'drop-target' : ''
          }`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => {
            if (renamingFolderId !== folder.id) toggleFolder(folder.id);
          }}
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-ptyloom-qcfolder', folder.id);
            setDragNode({ kind: 'folder', id: folder.id });
          }}
          onDragOver={(e) => {
            if (!dragNode || !canDropOnFolder(folder.id)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDropFolderId(folder.id);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropFolderId((prev) => (prev === folder.id ? null : prev));
            }
          }}
          onDrop={(e) => {
            if (!dragNode) return;
            e.preventDefault();
            e.stopPropagation();
            void handleDropOnTarget(folder.id);
          }}
          onDragEnd={() => {
            setDragNode(null);
            setDropFolderId(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCtxMenu({
              kind: 'folder',
              x: Math.min(e.clientX, window.innerWidth - 220),
              y: Math.min(e.clientY, window.innerHeight - 190),
              folder,
            });
          }}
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
            {renamingFolderId === folder.id ? (
              <input
                ref={renameInputRef}
                type="text"
                className="quick-cmd-inline-input"
                value={renameDraft}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => void commitRenameFolder()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRenameFolder();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setRenamingFolderId(null);
                    setRenameDraft('');
                  }
                }}
              />
            ) : (
              <span className="row-label">{folder.name}</span>
            )}
          </div>
          {renamingFolderId !== folder.id && (
            <div className="row-actions">
              <button
                type="button"
                className="icon-btn"
                style={{ padding: 2 }}
                title={t('quickCmdAddInFolder')}
                onClick={(e) => {
                  e.stopPropagation();
                  openQuickCommandModal(null, folder.id);
                }}
              >
                <Plus size={12} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ padding: 2 }}
                title={t('quickCmdNewSubfolder')}
                onClick={(e) => {
                  e.stopPropagation();
                  startCreateFolder(folder.id);
                }}
              >
                <FolderPlus size={12} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ padding: 2 }}
                title={t('rename')}
                onClick={(e) => {
                  e.stopPropagation();
                  setRenamingFolderId(folder.id);
                  setRenameDraft(folder.name);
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
                  requestDeleteQuickCommandFolder(folder);
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          )}
        </div>
        {!isCollapsed && (
          <>
            {creatingFolderParent === folder.id && renderNewFolderInput(depth + 1)}
            {childFolders.map((cf) => renderFolderBranch(cf, depth + 1, nextVisited))}
            {childCmds.map((cmd) => renderCommandRow(cmd, depth + 1))}
          </>
        )}
      </div>
    );
  };

  const rootFolders = foldersByParent.get(null) ?? [];
  const rootCommands = commandsByFolder.get(null) ?? [];
  const isEmpty =
    rootFolders.length === 0 &&
    rootCommands.length === 0 &&
    creatingFolderParent !== null;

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
            onClick={() => startCreateFolder(null)}
            title={t('quickCmdNewFolder')}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => openQuickCommandModal(null, null)}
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

      <div
        className={`sidebar-tree ${dropFolderId === '__root__' ? 'drop-target-root' : ''}`}
        onDragOver={(e) => {
          if (!dragNode) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropFolderId('__root__');
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropFolderId((prev) => (prev === '__root__' ? null : prev));
          }
        }}
        onDrop={(e) => {
          if (!dragNode) return;
          e.preventDefault();
          void handleDropOnTarget(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({
            kind: 'root',
            x: Math.min(e.clientX, window.innerWidth - 200),
            y: Math.min(e.clientY, window.innerHeight - 130),
          });
        }}
      >
        {isEmpty ? (
          <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
            {t('quickCmdEmpty')}
          </div>
        ) : (
          <div className="sidebar-tree-content">
            {creatingFolderParent === null && renderNewFolderInput(0)}
            {rootFolders.map((f) => renderFolderBranch(f, 0, new Set()))}
            {rootCommands.map((cmd) => renderCommandRow(cmd, 0))}
          </div>
        )}
      </div>

      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'cmd' && (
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
          )}

          {ctxMenu.kind === 'folder' && (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const fid = ctxMenu.folder.id;
                  setCtxMenu(null);
                  openQuickCommandModal(null, fid);
                }}
              >
                <Plus size={13} />
                <span>{t('quickCmdAddInFolder')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const fid = ctxMenu.folder.id;
                  setCtxMenu(null);
                  startCreateFolder(fid);
                }}
              >
                <FolderPlus size={13} />
                <span>{t('quickCmdNewSubfolder')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  const target = ctxMenu.folder;
                  setCtxMenu(null);
                  setRenamingFolderId(target.id);
                  setRenameDraft(target.name);
                }}
              >
                <Pencil size={13} />
                <span>{t('rename')}</span>
              </button>
              <button
                type="button"
                className="context-menu-item danger"
                onClick={() => {
                  const target = ctxMenu.folder;
                  setCtxMenu(null);
                  requestDeleteQuickCommandFolder(target);
                }}
              >
                <Trash2 size={13} />
                <span>{t('delete')}</span>
              </button>
              <div className="context-menu-sep" />
            </>
          )}

          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              setCtxMenu(null);
              openQuickCommandModal(null, null);
            }}
          >
            <Plus size={13} />
            <span>{t('quickCmdModalAddTitle')}</span>
          </button>
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              setCtxMenu(null);
              startCreateFolder(null);
            }}
          >
            <FolderPlus size={13} />
            <span>{t('quickCmdNewFolder')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

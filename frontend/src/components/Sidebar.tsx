import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownAZ,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Server,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  getBookmarkBadge,
  getProtocolBadge,
  isSftpTab,
  isTerminalTab,
  useAppStore,
} from '../store/useAppStore';
import { firstPane } from '../utils/splitTree';
import { collectGroups, countTotalTabs } from '../utils/workspaceTree';
import {
  getAvailableProtocolFilters,
  getVisibleFolderIds,
  matchesBookmarkFilter,
  type BookmarkProtocolFilter,
} from '../utils/bookmarkFilter';
import { computeClickSelection } from '../utils/fileSelection';
import type {
  Bookmark,
  BookmarkPosition,
  DragPayload,
  Folder,
  FolderPosition,
} from '../types';
import { getValidParentFoldersForEdit } from '../utils/sessionManagerUtils';
import { FolderPicker } from './FolderPicker';

type FolderModalState =
  | { mode: 'create'; parentId: string | null; parentName: string | null }
  | { mode: 'rename'; folder: Folder };

type ContextMenuState =
  | { kind: 'root'; x: number; y: number }
  | { kind: 'folder'; x: number; y: number; folder: Folder }
  | { kind: 'bookmark'; x: number; y: number; bookmark: Bookmark };

type TreeDropHint =
  | { kind: 'folder'; id: string; pos: 'before' | 'inside' | 'after' }
  | { kind: 'bookmark'; id: string; pos: 'before' | 'after' }
  | { kind: 'root' }
  | null;

export const Sidebar: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    bookmarkTree,
    workspaceTree,
    activeGroupId,
    activeTabId,
    draggingItem,
    saveFolder,
    reorderBookmarkTree,
    requestDeleteFolder,
    requestDeleteBookmark,
    connectBookmark,
    connectBookmarks,
    connectBookmarkSftp,
    openQuickConnect,
    openBookmarkTransfer,
    setDraggingItem,
    focusSessionTab,
    moveTabToExistingGroup,
    openLocalTabInGroup,
    requestCloseTab,
    closeGroup,
  } = useAppStore();

  const [sidebarMode, setSidebarMode] = useState<'bookmarks' | 'sessions'>('bookmarks');
  const [sessionGroupHover, setSessionGroupHover] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [protocolFilter, setProtocolFilter] =
    useState<BookmarkProtocolFilter>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedBookmarkIds, setSelectedBookmarkIds] = useState<Set<string>>(
    new Set()
  );
  const [bookmarkAnchorId, setBookmarkAnchorId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dropHint, setDropHint] = useState<TreeDropHint>(null);
  const [floatingTooltip, setFloatingTooltip] = useState<{
    text: string;
    left: number;
    top: number;
    alignLeftward: boolean;
    placeAbove: boolean;
  } | null>(null);
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderParentInput, setFolderParentInput] = useState('');
  const [sortMode, setSortMode] = useState<'custom' | 'az'>('custom');
  const [folderModalError, setFolderModalError] = useState<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!folderModal) return;
    const timer = window.setTimeout(() => {
      folderInputRef.current?.focus();
      if (folderModal.mode === 'rename') {
        folderInputRef.current?.select();
      }
    }, 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFolderModal(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [folderModal]);

  const showMaxDepthTooltip = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const alignLeftward = rect.right >= 240;
    const placeAbove = rect.top > 42;
    setFloatingTooltip({
      text: t('folderMaxDepthError'),
      left: alignLeftward ? Math.min(window.innerWidth - 8, rect.right) : Math.max(8, rect.left),
      top: placeAbove ? rect.top - 6 : rect.bottom + 6,
      alignLeftward,
      placeAbove,
    });
  };

  const hideMaxDepthTooltip = () => setFloatingTooltip(null);

  useEffect(() => {
    if (!contextMenu) {
      setFloatingTooltip(null);
      return;
    }
    const close = () => {
      setContextMenu(null);
      setFloatingTooltip(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    for (const f of bookmarkTree.folders) map.set(f.id, f);
    return map;
  }, [bookmarkTree.folders]);

  const isDescendantFolder = (
    ancestorId: string,
    candidateId: string | null
  ): boolean => {
    let cur = candidateId;
    const seen = new Set<string>();
    while (cur) {
      if (cur === ancestorId) return true;
      if (seen.has(cur)) break;
      seen.add(cur);
      cur = folderMap.get(cur)?.parent_id ?? null;
    }
    return false;
  };

  const availableFilters = useMemo(
    () => getAvailableProtocolFilters(bookmarkTree.bookmarks),
    [bookmarkTree.bookmarks]
  );

  useEffect(() => {
    if (
      protocolFilter !== 'all' &&
      !availableFilters.includes(protocolFilter)
    ) {
      setProtocolFilter('all');
    }
  }, [availableFilters, protocolFilter]);

  const hasActiveFilter = protocolFilter !== 'all' || query.trim().length > 0;

  const filteredBookmarks = useMemo(() => {
    return bookmarkTree.bookmarks.filter((b) =>
      matchesBookmarkFilter(b, protocolFilter, query)
    );
  }, [bookmarkTree.bookmarks, protocolFilter, query]);

  const visibleFolderIds = useMemo(() => {
    return getVisibleFolderIds(
      bookmarkTree.folders,
      filteredBookmarks,
      hasActiveFilter
    );
  }, [bookmarkTree.folders, filteredBookmarks, hasActiveFilter]);

  const foldersByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>();
    for (const f of bookmarkTree.folders) {
      const key = f.parent_id ?? null;
      const arr = map.get(key) ?? [];
      arr.push(f);
      map.set(key, arr);
    }
    map.forEach((arr) =>
      arr.sort((a, b) => {
        if (sortMode === 'az') {
          return a.name.localeCompare(b.name);
        }
        return a.sort_order !== b.sort_order
          ? a.sort_order - b.sort_order
          : a.name.localeCompare(b.name);
      })
    );
    return map;
  }, [bookmarkTree.folders, sortMode]);

  const bookmarksByFolder = useMemo(() => {
    const map = new Map<string | null, Bookmark[]>();
    for (const b of filteredBookmarks) {
      const key = b.folder_id ?? null;
      const arr = map.get(key) ?? [];
      arr.push(b);
      map.set(key, arr);
    }
    map.forEach((arr) =>
      arr.sort((a, b) => {
        if (sortMode === 'az') {
          return a.name.localeCompare(b.name);
        }
        const diff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      })
    );
    return map;
  }, [filteredBookmarks, sortMode]);

  const visibleOrderedBookmarks = useMemo(() => {
    const ordered: Bookmark[] = [];
    const visitFolder = (folder: Folder, visited: Set<string>) => {
      if (visited.has(folder.id)) return;
      if (visibleFolderIds && !visibleFolderIds.has(folder.id)) return;
      const nextVisited = new Set(visited);
      nextVisited.add(folder.id);
      const isCollapsed = hasActiveFilter ? false : collapsed.has(folder.id);
      if (isCollapsed) return;
      for (const cf of foldersByParent.get(folder.id) ?? []) {
        visitFolder(cf, nextVisited);
      }
      for (const b of bookmarksByFolder.get(folder.id) ?? []) {
        ordered.push(b);
      }
    };
    for (const f of foldersByParent.get(null) ?? []) {
      visitFolder(f, new Set());
    }
    for (const b of bookmarksByFolder.get(null) ?? []) {
      ordered.push(b);
    }
    return ordered;
  }, [foldersByParent, bookmarksByFolder, visibleFolderIds, hasActiveFilter, collapsed]);

  useEffect(() => {
    const validIds = new Set(bookmarkTree.bookmarks.map((b) => b.id));
    setSelectedBookmarkIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [bookmarkTree.bookmarks]);

  const getSelectedOrderedBookmarks = (fallback?: Bookmark): Bookmark[] => {
    const selected = visibleOrderedBookmarks.filter((b) =>
      selectedBookmarkIds.has(b.id)
    );
    if (selected.length > 0) return selected;
    return fallback ? [fallback] : [];
  };

  const getFolderDepth = (folderId: string | null): number => {
    let depth = 0;
    let cur = folderId;
    const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur)) break;
      seen.add(cur);
      depth += 1;
      cur = folderMap.get(cur)?.parent_id ?? null;
    }
    return depth;
  };

  const getSubtreeMaxHeight = (
    folderId: string,
    visited = new Set<string>()
  ): number => {
    if (visited.has(folderId)) return 0;
    visited.add(folderId);
    const children = foldersByParent.get(folderId) ?? [];
    if (children.length === 0) return 1;
    let maxChild = 0;
    for (const child of children) {
      maxChild = Math.max(maxChild, getSubtreeMaxHeight(child.id, visited));
    }
    return 1 + maxChild;
  };

  const canMoveFolderToParent = (
    draggedFolderId: string,
    targetParentId: string | null
  ): boolean => {
    if (draggedFolderId === targetParentId) return false;
    if (targetParentId && isDescendantFolder(draggedFolderId, targetParentId)) {
      return false;
    }
    return true;
  };

  const isTreeDrag =
    draggingItem?.kind === 'folder' || draggingItem?.kind === 'bookmark';

  const toggleFolder = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddFolder = (parentId: string | null) => {
    const parentName = parentId ? folderMap.get(parentId)?.name ?? null : null;
    setFolderNameInput('');
    setFolderParentInput(parentId ?? '');
    setFolderModalError(null);
    setFolderModal({ mode: 'create', parentId, parentName });
  };

  const handleRenameFolder = (folder: Folder) => {
    setFolderNameInput(folder.name);
    setFolderParentInput(folder.parent_id ?? '');
    setFolderModalError(null);
    setFolderModal({ mode: 'rename', folder });
  };

  const handleConfirmFolderModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderModal) return;
    const trimmed = folderNameInput.trim();
    if (!trimmed) {
      setFolderModalError(t('folderNameRequiredErr'));
      return;
    }
    try {
      if (folderModal.mode === 'rename') {
        const nextParentId = folderParentInput || null;
        const prevParentId = folderModal.folder.parent_id ?? null;
        if (trimmed === folderModal.folder.name && nextParentId === prevParentId) {
          setFolderModal(null);
          return;
        }
        if (
          nextParentId !== prevParentId &&
          !canMoveFolderToParent(folderModal.folder.id, nextParentId)
        ) {
          setFolderModalError(t('folderMaxDepthError'));
          return;
        }
        const nextSortOrder =
          nextParentId !== prevParentId
            ? (foldersByParent.get(nextParentId) ?? []).length
            : folderModal.folder.sort_order;
        await saveFolder({
          ...folderModal.folder,
          name: trimmed,
          parent_id: nextParentId,
          sort_order: nextSortOrder,
        });
        if (nextParentId) {
          expandFolder(nextParentId);
        }
        setFolderModal(null);
        return;
      }

      const { parentId } = folderModal;
      const siblingCount = (foldersByParent.get(parentId) ?? []).length;
      await saveFolder({
        id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        parent_id: parentId,
        name: trimmed,
        sort_order: siblingCount,
      });
      if (parentId) {
        setCollapsed((prev) => {
          const next = new Set(prev);
          next.delete(parentId);
          return next;
        });
      }
      setFolderModal(null);
    } catch (err: unknown) {
      setFolderModalError(err instanceof Error ? err.message : String(err));
    }
  };

  const expandFolder = (folderId: string) => {
    setCollapsed((prev) => {
      if (!prev.has(folderId)) return prev;
      const next = new Set(prev);
      next.delete(folderId);
      return next;
    });
  };

  const handleDropOnFolder = async (
    target: Folder,
    pos: 'before' | 'inside' | 'after',
    payload: DragPayload
  ) => {
    if (payload.kind === 'folder') {
      const dragged = payload.folder;
      if (
        dragged.id === target.id ||
        isDescendantFolder(dragged.id, target.id)
      ) {
        return;
      }

      if (pos === 'inside') {
        if (!canMoveFolderToParent(dragged.id, target.id)) return;
        const siblings = (foldersByParent.get(target.id) ?? []).filter(
          (f) => f.id !== dragged.id
        );
        const folderPositions: FolderPosition[] = [
          ...siblings.map((f, idx) => ({
            id: f.id,
            parent_id: target.id,
            sort_order: idx,
          })),
          { id: dragged.id, parent_id: target.id, sort_order: siblings.length },
        ];
        expandFolder(target.id);
        await reorderBookmarkTree({ folders: folderPositions, bookmarks: [] });
        return;
      }

      const targetParent = target.parent_id ?? null;
      if (!canMoveFolderToParent(dragged.id, targetParent)) return;
      const siblings = (foldersByParent.get(targetParent) ?? []).filter(
        (f) => f.id !== dragged.id
      );
      const targetIdx = siblings.findIndex((f) => f.id === target.id);
      const insertAt =
        targetIdx === -1
          ? siblings.length
          : pos === 'before'
            ? targetIdx
            : targetIdx + 1;
      siblings.splice(insertAt, 0, dragged);
      const folderPositions: FolderPosition[] = siblings.map((f, idx) => ({
        id: f.id,
        parent_id: targetParent,
        sort_order: idx,
      }));
      await reorderBookmarkTree({ folders: folderPositions, bookmarks: [] });
      return;
    }

    if (payload.kind === 'bookmark') {
      const draggedList =
        payload.bookmarks && payload.bookmarks.length > 0
          ? payload.bookmarks
          : [payload.bookmark];
      const draggedIds = new Set(draggedList.map((b) => b.id));
      const destFolderId =
        pos === 'inside' ? target.id : target.parent_id ?? null;
      const siblings = bookmarkTree.bookmarks
        .filter(
          (b) => (b.folder_id ?? null) === destFolderId && !draggedIds.has(b.id)
        )
        .sort(
          (a, b) =>
            (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
            a.name.localeCompare(b.name)
        );
      const bookmarkPositions: BookmarkPosition[] = [
        ...siblings.map((b, idx) => ({
          id: b.id,
          folder_id: destFolderId,
          sort_order: idx,
        })),
        ...draggedList.map((b, idx) => ({
          id: b.id,
          folder_id: destFolderId,
          sort_order: siblings.length + idx,
        })),
      ];
      if (pos === 'inside') expandFolder(target.id);
      await reorderBookmarkTree({ folders: [], bookmarks: bookmarkPositions });
    }
  };

  const handleDropOnBookmark = async (
    target: Bookmark,
    pos: 'before' | 'after',
    payload: DragPayload
  ) => {
    if (payload.kind === 'bookmark') {
      const draggedList =
        payload.bookmarks && payload.bookmarks.length > 0
          ? payload.bookmarks
          : [payload.bookmark];
      const draggedIds = new Set(draggedList.map((b) => b.id));
      if (draggedIds.has(target.id)) return;
      const destFolderId = target.folder_id ?? null;
      const siblings = bookmarkTree.bookmarks
        .filter(
          (b) => (b.folder_id ?? null) === destFolderId && !draggedIds.has(b.id)
        )
        .sort(
          (a, b) =>
            (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
            a.name.localeCompare(b.name)
        );
      const targetIdx = siblings.findIndex((b) => b.id === target.id);
      const insertAt =
        targetIdx === -1
          ? siblings.length
          : pos === 'before'
            ? targetIdx
            : targetIdx + 1;
      siblings.splice(insertAt, 0, ...draggedList);
      const bookmarkPositions: BookmarkPosition[] = siblings.map((b, idx) => ({
        id: b.id,
        folder_id: destFolderId,
        sort_order: idx,
      }));
      await reorderBookmarkTree({ folders: [], bookmarks: bookmarkPositions });
      return;
    }

    if (payload.kind === 'folder') {
      const dragged = payload.folder;
      const destParent = target.folder_id ?? null;
      if (!canMoveFolderToParent(dragged.id, destParent)) return;
      const siblings = (foldersByParent.get(destParent) ?? []).filter(
        (f) => f.id !== dragged.id
      );
      const folderPositions: FolderPosition[] = [
        ...siblings.map((f, idx) => ({
          id: f.id,
          parent_id: destParent,
          sort_order: idx,
        })),
        { id: dragged.id, parent_id: destParent, sort_order: siblings.length },
      ];
      await reorderBookmarkTree({ folders: folderPositions, bookmarks: [] });
    }
  };

  const handleDropOnRoot = async (payload: DragPayload) => {
    if (payload.kind === 'folder') {
      const dragged = payload.folder;
      const siblings = (foldersByParent.get(null) ?? []).filter(
        (f) => f.id !== dragged.id
      );
      const folderPositions: FolderPosition[] = [
        ...siblings.map((f, idx) => ({
          id: f.id,
          parent_id: null,
          sort_order: idx,
        })),
        { id: dragged.id, parent_id: null, sort_order: siblings.length },
      ];
      await reorderBookmarkTree({ folders: folderPositions, bookmarks: [] });
    } else if (payload.kind === 'bookmark') {
      const draggedList =
        payload.bookmarks && payload.bookmarks.length > 0
          ? payload.bookmarks
          : [payload.bookmark];
      const draggedIds = new Set(draggedList.map((b) => b.id));
      const siblings = bookmarkTree.bookmarks
        .filter((b) => (b.folder_id ?? null) === null && !draggedIds.has(b.id))
        .sort(
          (a, b) =>
            (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
            a.name.localeCompare(b.name)
        );
      const bookmarkPositions: BookmarkPosition[] = [
        ...siblings.map((b, idx) => ({
          id: b.id,
          folder_id: null,
          sort_order: idx,
        })),
        ...draggedList.map((b, idx) => ({
          id: b.id,
          folder_id: null,
          sort_order: siblings.length + idx,
        })),
      ];
      await reorderBookmarkTree({ folders: [], bookmarks: bookmarkPositions });
    }
  };

  const renderBookmark = (bm: Bookmark) => {
    const hintPos =
      dropHint?.kind === 'bookmark' && dropHint.id === bm.id
        ? dropHint.pos
        : null;
    const isSelected = selectedBookmarkIds.has(bm.id);

    return (
      <div
        key={bm.id}
        className={`bookmark-row ${isSelected ? 'selected' : ''} ${
          hintPos ? `tree-drop-${hintPos}` : ''
        }`}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'copyMove';
          const dragList =
            selectedBookmarkIds.has(bm.id) && selectedBookmarkIds.size > 1
              ? getSelectedOrderedBookmarks(bm)
              : [bm];
          if (dragList.length === 1 && !selectedBookmarkIds.has(bm.id)) {
            setSelectedBookmarkIds(new Set([bm.id]));
            setBookmarkAnchorId(bm.id);
          }
          e.dataTransfer.setData(
            'text/plain',
            dragList.map((item) => item.id).join(',')
          );
          if (dragList.length > 1) {
            const ghost = document.createElement('div');
            ghost.textContent = `${dragList.length} sessions`;
            ghost.style.cssText =
              'position:fixed;top:-1000px;left:-1000px;padding:4px 10px;border-radius:6px;background:#7aa2f7;color:#111;font-size:12px;font-weight:700;';
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 12, 12);
            window.setTimeout(() => ghost.remove(), 0);
          }
          setDraggingItem({ kind: 'bookmark', bookmark: bm, bookmarks: dragList });
        }}
        onDragEnd={() => {
          setDraggingItem(null);
          setDropHint(null);
        }}
        onDragEnter={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (
            payload?.kind === 'folder' ||
            (payload?.kind === 'bookmark' && payload.bookmark.id !== bm.id)
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onDragOver={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (
            !payload ||
            (payload.kind !== 'folder' && payload.kind !== 'bookmark')
          ) {
            return;
          }
          if (payload.kind === 'bookmark' && payload.bookmark.id === bm.id) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          const rect = e.currentTarget.getBoundingClientRect();
          const pos =
            e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
          setDropHint({ kind: 'bookmark', id: bm.id, pos });
        }}
        onDrop={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (
            !payload ||
            (payload.kind !== 'folder' && payload.kind !== 'bookmark')
          ) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const pos =
            e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
          setDropHint(null);
          setDraggingItem(null);
          void handleDropOnBookmark(bm, pos, payload);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!selectedBookmarkIds.has(bm.id)) {
            setSelectedBookmarkIds(new Set([bm.id]));
            setBookmarkAnchorId(bm.id);
          }
          setContextMenu({
            kind: 'bookmark',
            x: e.clientX,
            y: e.clientY,
            bookmark: bm,
          });
        }}
      >
        <div
          className="row-main"
          onClick={(e) => {
            const orderedIds = visibleOrderedBookmarks.map((b) => b.id);
            const result = computeClickSelection(
              orderedIds,
              selectedBookmarkIds,
              bookmarkAnchorId,
              bm.id,
              {
                shiftKey: e.shiftKey,
                ctrlOrMetaKey: e.ctrlKey || e.metaKey,
              }
            );
            setSelectedBookmarkIds(result.selected);
            setBookmarkAnchorId(result.anchor);
          }}
          onDoubleClick={() => void connectBookmark(bm)}
          title={bm.name}
        >
          {bm.protocol === 'ftp' || (bm.protocol as string) === 'ftps' ? (
            <FolderOpen
              size={13}
              style={{ color: 'var(--text-muted)', flexShrink: 0 }}
            />
          ) : (
            <Server
              size={13}
              style={{ color: 'var(--text-muted)', flexShrink: 0 }}
            />
          )}
          <span className="row-label">{bm.name}</span>
          <span className="proto-tag">{getBookmarkBadge(bm)}</span>
        </div>
        <div className="row-actions">
          <button
            className="icon-btn"
            style={{ padding: 3 }}
            onClick={() => openQuickConnect(bm)}
            title={t('edit')}
          >
            <Pencil size={12} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 3 }}
            onClick={() => requestDeleteBookmark(bm)}
            title={t('delete')}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    );
  };

  const renderFolder = (
    folder: Folder,
    visited: Set<string>
  ): React.ReactNode => {
    if (visited.has(folder.id)) return null;
    if (visibleFolderIds && !visibleFolderIds.has(folder.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(folder.id);

    const isCollapsed = hasActiveFilter ? false : collapsed.has(folder.id);
    const childFolders = foldersByParent.get(folder.id) ?? [];
    const childBookmarks = bookmarksByFolder.get(folder.id) ?? [];
    const atMaxDepth = false;
    const hintPos =
      dropHint?.kind === 'folder' && dropHint.id === folder.id
        ? dropHint.pos
        : null;

    return (
      <div key={folder.id} className="folder-block">
        <div
          className={`folder-row ${hintPos ? `tree-drop-${hintPos}` : ''}`}
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', folder.id);
            setDraggingItem({ kind: 'folder', folder });
          }}
          onDragEnd={() => {
            setDraggingItem(null);
            setDropHint(null);
          }}
          onDragEnter={(e) => {
            const payload = draggingItem ?? useAppStore.getState().draggingItem;
            if (
              !payload ||
              (payload.kind !== 'folder' && payload.kind !== 'bookmark')
            ) {
              return;
            }
            if (
              payload.kind === 'folder' &&
              (payload.folder.id === folder.id ||
                isDescendantFolder(payload.folder.id, folder.id))
            ) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
          }}
          onDragOver={(e) => {
            const payload = draggingItem ?? useAppStore.getState().draggingItem;
            if (
              !payload ||
              (payload.kind !== 'folder' && payload.kind !== 'bookmark')
            ) {
              return;
            }
            if (
              payload.kind === 'folder' &&
              (payload.folder.id === folder.id ||
                isDescendantFolder(payload.folder.id, folder.id))
            ) {
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
            const pos =
              payload.kind === 'bookmark'
                ? 'inside'
                : ry < 0.22
                  ? 'before'
                  : ry > 0.78
                    ? 'after'
                    : 'inside';
            if (payload.kind === 'folder') {
              const candidateParent =
                pos === 'inside' ? folder.id : folder.parent_id ?? null;
              if (!canMoveFolderToParent(payload.folder.id, candidateParent)) {
                return;
              }
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDropHint({ kind: 'folder', id: folder.id, pos });
          }}
          onDrop={(e) => {
            const payload = draggingItem ?? useAppStore.getState().draggingItem;
            if (
              !payload ||
              (payload.kind !== 'folder' && payload.kind !== 'bookmark')
            ) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
            const pos =
              payload.kind === 'bookmark'
                ? 'inside'
                : ry < 0.22
                  ? 'before'
                  : ry > 0.78
                    ? 'after'
                    : 'inside';
            setDropHint(null);
            setDraggingItem(null);
            void handleDropOnFolder(folder, pos, payload);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              kind: 'folder',
              x: e.clientX,
              y: e.clientY,
              folder,
            });
          }}
        >
          <div
            className="row-main"
            onClick={() => toggleFolder(folder.id)}
            title={folder.name}
          >
            {isCollapsed ? (
              <ChevronRight size={13} style={{ flexShrink: 0 }} />
            ) : (
              <ChevronDown size={13} style={{ flexShrink: 0 }} />
            )}
            {isCollapsed ? (
              <FolderIcon
                size={13}
                style={{ color: 'var(--accent)', flexShrink: 0 }}
              />
            ) : (
              <FolderOpen
                size={13}
                style={{ color: 'var(--accent)', flexShrink: 0 }}
              />
            )}
            <span className="row-label folder-name">{folder.name}</span>
          </div>
          <div className="row-actions">
            <span
              style={{ display: 'inline-flex', alignItems: 'center' }}
              title={atMaxDepth ? undefined : t('addSubfolderTooltip')}
              onMouseEnter={atMaxDepth ? showMaxDepthTooltip : undefined}
              onMouseLeave={atMaxDepth ? hideMaxDepthTooltip : undefined}
            >
              <button
                className="icon-btn"
                style={{
                  padding: 3,
                  opacity: atMaxDepth ? 0.35 : 1,
                  cursor: atMaxDepth ? 'not-allowed' : 'pointer',
                }}
                disabled={atMaxDepth}
                onClick={() => handleAddFolder(folder.id)}
              >
                <FolderPlus size={12} />
              </button>
            </span>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={() => openQuickConnect(null, folder.id)}
              title={t('addSessionInFolderTooltip')}
            >
              <Plus size={12} />
            </button>
            <button
              className="icon-btn"
              style={{ padding: 3 }}
              onClick={() => requestDeleteFolder(folder)}
              title={t('deleteFolderTooltip')}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div className="tree-children">
            {childFolders.map((cf) => renderFolder(cf, nextVisited))}
            {childBookmarks.map(renderBookmark)}
          </div>
        )}
      </div>
    );
  };

  const rootFolders = foldersByParent.get(null) ?? [];
  const rootBookmarks = bookmarksByFolder.get(null) ?? [];
  const sessionGroups = collectGroups(workspaceTree);
  const totalOpenTabs = countTotalTabs(workspaceTree);

  return (
    <div className="sidebar-view">
      <div className="sidebar-mode-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={sidebarMode === 'bookmarks'}
          className={`sidebar-mode-tab ${sidebarMode === 'bookmarks' ? 'active' : ''}`}
          onClick={() => setSidebarMode('bookmarks')}
        >
          {t('sidebarTabBookmarks')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sidebarMode === 'sessions'}
          className={`sidebar-mode-tab ${sidebarMode === 'sessions' ? 'active' : ''}`}
          onClick={() => setSidebarMode('sessions')}
        >
          {t('sidebarTabSessions')} ({totalOpenTabs})
        </button>
      </div>

      {sidebarMode === 'sessions' ? (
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
      ) : (
      <>
      <div className="sidebar-header">
        <span>{t('viewBookmarks')}</span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button
            className={`icon-btn ${sortMode === 'az' ? 'active' : ''}`}
            style={{ padding: 4 }}
            onClick={() =>
              setSortMode((prev) => (prev === 'custom' ? 'az' : 'custom'))
            }
            title={
              sortMode === 'az'
                ? t('bookmarkSortAzActiveTooltip')
                : t('bookmarkSortCustomTooltip')
            }
          >
            <ArrowDownAZ size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => void transport.openSessionManagerWindow()}
            title={t('openSessionsTooltip')}
          >
            <ExternalLink size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => openBookmarkTransfer('export')}
            title={t('exportBookmarksTooltip')}
          >
            <Upload size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => openBookmarkTransfer('import')}
            title={t('importBookmarksTooltip')}
          >
            <Download size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => handleAddFolder(null)}
            title={t('addRootFolderTooltip')}
          >
            <FolderPlus size={14} />
          </button>
          <button
            className="icon-btn"
            style={{ padding: 4 }}
            onClick={() => openQuickConnect(null, null)}
            title={t('addNewBookmarkTooltip')}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <input
          type="text"
          placeholder={t('searchBookmarksPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {availableFilters.length > 0 && (
        <div className="bookmark-filter-bar" role="tablist">
          {availableFilters.map((filterId) => {
            const label =
              filterId === 'all'
                ? t('filterAll')
                : filterId === 'ssh'
                  ? 'SSH'
                  : filterId === 'ftp'
                    ? 'FTP'
                    : filterId === 'local_pty'
                      ? t('filterLocal')
                      : 'Telnet';
            return (
              <button
                key={filterId}
                type="button"
                className={`bookmark-filter-pill ${
                  protocolFilter === filterId ? 'active' : ''
                }`}
                onClick={() => setProtocolFilter(filterId)}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <div
        className={`sidebar-tree ${
          dropHint?.kind === 'root' ? 'tree-drop-root' : ''
        }`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && selectedBookmarkIds.size > 0) {
            e.preventDefault();
            e.stopPropagation();
            void connectBookmarks(getSelectedOrderedBookmarks());
          } else if (
            (e.ctrlKey || e.metaKey) &&
            !e.shiftKey &&
            !e.altKey &&
            e.key.toLowerCase() === 'a'
          ) {
            e.preventDefault();
            e.stopPropagation();
            setSelectedBookmarkIds(
              new Set(visibleOrderedBookmarks.map((b) => b.id))
            );
          } else if (e.key === 'Escape' && selectedBookmarkIds.size > 0) {
            setSelectedBookmarkIds(new Set());
            setBookmarkAnchorId(null);
          }
        }}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (
            e.target === e.currentTarget ||
            target.classList.contains('sidebar-tree-content')
          ) {
            setSelectedBookmarkIds(new Set());
            setBookmarkAnchorId(null);
          }
        }}
        onScroll={hideMaxDepthTooltip}
        onDragEnter={(e) => {
          if (isTreeDrag) e.preventDefault();
        }}
        onDragOver={(e) => {
          if (!isTreeDrag) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropHint({ kind: 'root' });
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropHint(null);
          }
        }}
        onDrop={(e) => {
          const payload = draggingItem ?? useAppStore.getState().draggingItem;
          if (
            !payload ||
            (payload.kind !== 'folder' && payload.kind !== 'bookmark')
          ) {
            return;
          }
          e.preventDefault();
          setDropHint(null);
          setDraggingItem(null);
          void handleDropOnRoot(payload);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ kind: 'root', x: e.clientX, y: e.clientY });
        }}
      >
        {(rootFolders.length > 0 || rootBookmarks.length > 0) && (
          <div className="sidebar-tree-content">
            {rootFolders.map((f) => renderFolder(f, new Set()))}
            {rootBookmarks.map(renderBookmark)}
          </div>
        )}

        {bookmarkTree.folders.length === 0 && filteredBookmarks.length === 0 && (
          <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
            {t('noBookmarksHint')}
          </div>
        )}
        {hasActiveFilter &&
          filteredBookmarks.length === 0 &&
          bookmarkTree.bookmarks.length > 0 && (
            <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
              {t('noFilteredBookmarksHint')}
            </div>
          )}
      </div>
      </>
      )}

      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'folder' ? (
            <>
              <div className="context-menu-title">
                {t('contextFolderPrefix', { name: contextMenu.folder.name })}
              </div>
              <button
                className="context-menu-item"
                onClick={() => {
                  const targetId = contextMenu.folder.id;
                  setContextMenu(null);
                  hideMaxDepthTooltip();
                  handleAddFolder(targetId);
                }}
              >
                <FolderPlus size={13} />
                <span>{t('addSubfolderTooltip')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  const targetId = contextMenu.folder.id;
                  setContextMenu(null);
                  openQuickConnect(null, targetId);
                }}
              >
                <Plus size={13} />
                <span>{t('addSessionInFolderTooltip')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  const targetFolder = contextMenu.folder;
                  setContextMenu(null);
                  handleRenameFolder(targetFolder);
                }}
              >
                <Pencil size={13} />
                <span>{t('renameFolder')}</span>
              </button>
              <button
                className="context-menu-item danger"
                onClick={() => {
                  const targetFolder = contextMenu.folder;
                  setContextMenu(null);
                  requestDeleteFolder(targetFolder);
                }}
              >
                <Trash2 size={13} />
                <span>{t('deleteFolderTooltip')}</span>
              </button>
            </>
          ) : contextMenu.kind === 'bookmark' ? (
            <>
              <div className="context-menu-title">
                {t('contextSessionPrefix', { name: contextMenu.bookmark.name })}
              </div>
              <button
                className="context-menu-item"
                onClick={() => {
                  const isMulti =
                    selectedBookmarkIds.has(contextMenu.bookmark.id) &&
                    selectedBookmarkIds.size > 1;
                  const list = isMulti
                    ? getSelectedOrderedBookmarks(contextMenu.bookmark)
                    : [contextMenu.bookmark];
                  setContextMenu(null);
                  void connectBookmarks(list);
                }}
              >
                <Server size={13} />
                <span>
                  {selectedBookmarkIds.has(contextMenu.bookmark.id) &&
                  selectedBookmarkIds.size > 1
                    ? t('openSelectedSessions', {
                        count: selectedBookmarkIds.size,
                      })
                    : t('connectSession')}
                </span>
              </button>
              {contextMenu.bookmark.protocol === 'ssh' && (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    const targetBm = contextMenu.bookmark;
                    setContextMenu(null);
                    void connectBookmarkSftp(targetBm);
                  }}
                >
                  <FolderOpen size={13} />
                  <span>{t('connectSftp')}</span>
                </button>
              )}
              <button
                className="context-menu-item"
                onClick={() => {
                  const targetBm = contextMenu.bookmark;
                  setContextMenu(null);
                  openQuickConnect(targetBm);
                }}
              >
                <Pencil size={13} />
                <span>{t('editSession')}</span>
              </button>
              <button
                className="context-menu-item danger"
                onClick={() => {
                  const targetBm = contextMenu.bookmark;
                  setContextMenu(null);
                  requestDeleteBookmark(targetBm);
                }}
              >
                <Trash2 size={13} />
                <span>{t('deleteSession')}</span>
              </button>
            </>
          ) : (
            <>
              <div className="context-menu-title">{t('contextRootTitle')}</div>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  handleAddFolder(null);
                }}
              >
                <FolderPlus size={13} />
                <span>{t('addFolderAtRoot')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  openQuickConnect(null, null);
                }}
              >
                <Plus size={13} />
                <span>{t('addSessionAtRoot')}</span>
              </button>
            </>
          )}
        </div>
      )}

      {floatingTooltip &&
        createPortal(
          <div
            className="floating-danger-tooltip"
            style={{
              left: floatingTooltip.left,
              top: floatingTooltip.top,
              transform: `translate(${
                floatingTooltip.alignLeftward ? '-100%' : '0'
              }, ${floatingTooltip.placeAbove ? '-100%' : '0'})`,
            }}
          >
            {floatingTooltip.text}
          </div>,
          document.body
        )}

      {folderModal &&
        createPortal(
          <div
            className="modal-backdrop"
            onClick={() => setFolderModal(null)}
          >
            <div
              className="modal-card"
              style={{ width: 360 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <span>
                  {folderModal.mode === 'rename'
                    ? t('renameFolderModalTitle')
                    : folderModal.parentId
                      ? t('addSubfolderModalTitle')
                      : t('addFolderModalTitle')}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setFolderModal(null)}
                  title={t('closeEscTooltip')}
                >
                  <X size={15} />
                </button>
              </div>
              <form onSubmit={(e) => void handleConfirmFolderModal(e)}>
                <div className="modal-body">
                  {folderModal.mode === 'create' && folderModal.parentName && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {t('folderParentLabel')}: <strong>{folderModal.parentName}</strong>
                    </div>
                  )}
                  <div className="form-field">
                    <label>
                      {folderModal.mode === 'rename'
                        ? t('promptRenameFolder')
                        : folderModal.parentId
                          ? t('promptSubfolderName')
                          : t('promptFolderName')}
                    </label>
                    <input
                      ref={folderInputRef}
                      type="text"
                      value={folderNameInput}
                      onChange={(e) => {
                        setFolderNameInput(e.target.value);
                        if (folderModalError) setFolderModalError(null);
                      }}
                    />
                  </div>
                  {folderModal.mode === 'rename' && (
                    <div className="form-field">
                      <label>{t('fieldSaveFolder')}</label>
                      <FolderPicker
                        folders={getValidParentFoldersForEdit(
                          bookmarkTree.folders,
                          folderModal.folder.id
                        )}
                        value={folderParentInput}
                        onChange={(val) => {
                          setFolderParentInput(val);
                          if (folderModalError) setFolderModalError(null);
                        }}
                      />
                    </div>
                  )}
                  {folderModalError && (
                    <div className="error-text">{folderModalError}</div>
                  )}
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setFolderModal(null)}
                  >
                    {t('cancel')}
                  </button>
                  <button type="submit" className="btn-primary">
                    {t('confirm')}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

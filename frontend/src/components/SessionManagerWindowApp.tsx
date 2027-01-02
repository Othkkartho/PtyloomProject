import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Info,
  Pencil,
  Plug,
  Plus,
  Scissors,
  Search,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import type { AppSettings, Bookmark, Folder, PasteMode } from '../types';
import { computeClickSelection } from '../utils/fileSelection';
import { isPrimaryModifier } from '../utils/platform';
import {
  canMoveFolderToParent,
  computeFolderStats,
  computeSessionManagerDropReorder,
  formatBookmarkModifiedDate,
  getFolderBreadcrumb,
  getValidParentFoldersForEdit,
  makeBookmarkRowKey,
  makeFolderRowKey,
  resolveFallbackFolderAfterDeletion,
  resolveSessionManagerRows,
  sortSessionManagerItems,
  type SessionManagerDragPayload,
  type SessionManagerDropTarget,
  type SessionManagerRow,
  type SessionManagerSortDir,
  type SessionManagerSortKey,
} from '../utils/sessionManagerUtils';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { FolderPicker } from './FolderPicker';
import { QuickConnectModal } from './QuickConnectModal';
import { SessionInfoPanel } from './SessionInfoPanel';

interface ClipboardState {
  mode: PasteMode;
  folderIds: string[];
  bookmarkIds: string[];
}

interface FolderModalState {
  mode: 'create' | 'rename';
  parentId: string | null;
  folder?: Folder;
}

interface ContextMenuState {
  x: number;
  y: number;
  kind: 'row' | 'empty' | 'tree-folder';
  targetRow?: SessionManagerRow;
  targetFolder?: Folder;
}

interface PropertiesModalState {
  kind: 'bookmark' | 'folder' | 'multi';
  bookmark?: Bookmark;
  folder?: Folder;
  folderCount?: number;
  bookmarkCount?: number;
}

function applyThemeCssVars(settings: AppSettings): void {
  const preset = getThemePreset(settings.theme, settings.custom_themes);
  const root = document.documentElement.style;
  root.colorScheme = preset.isLight ? 'light' : 'dark';
  root.setProperty('--bg-base', preset.ui.bgBase);
  root.setProperty('--bg-surface', preset.ui.bgSurface);
  root.setProperty('--bg-elevated', preset.ui.bgElevated);
  root.setProperty('--border-color', preset.ui.border);
  root.setProperty('--text-primary', preset.ui.textPrimary);
  root.setProperty('--text-muted', preset.ui.textMuted);
  root.setProperty('--accent', preset.ui.accent);
  root.setProperty('--accent-text', preset.ui.accentText);
  root.setProperty('--broadcast', preset.ui.broadcast);
  root.setProperty('--danger', preset.ui.danger);
  root.setProperty('--scrollbar-track', 'transparent');
  root.setProperty(
    '--scrollbar-thumb',
    preset.isLight ? 'rgba(31, 35, 40, 0.24)' : 'rgba(205, 214, 244, 0.22)'
  );
  root.setProperty(
    '--scrollbar-thumb-hover',
    preset.isLight ? 'rgba(31, 35, 40, 0.42)' : 'rgba(205, 214, 244, 0.38)'
  );
  let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!iconLink) {
    iconLink = document.createElement('link');
    iconLink.rel = 'icon';
    iconLink.type = 'image/png';
    document.head.appendChild(iconLink);
  }
  iconLink.href = preset.isLight ? iconLight : iconDark;
}

export const SessionManagerWindowApp: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    settings,
    bookmarkTree,
    refreshBookmarks,
    saveFolder,
    removeFolder,
    removeBookmark,
    reorderBookmarkTree,
    openQuickConnect,
    requestDeleteBookmark,
    requestDeleteFolder,
  } = useAppStore();

  const [ready, setReady] = useState(false);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SessionManagerSortKey | null>(null);
  const [sortDir, setSortDir] = useState<SessionManagerSortDir>('asc');
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderParentInput, setFolderParentInput] = useState('');
  const [folderModalErr, setFolderModalErr] = useState<string | null>(null);
  const [propertiesModal, setPropertiesModal] =
    useState<PropertiesModalState | null>(null);
  const [multiDeleteTargets, setMultiDeleteTargets] = useState<{
    folders: Folder[];
    bookmarks: Bookmark[];
  } | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<SessionManagerDragPayload | null>(null);
  const dragPayloadRef = useRef<SessionManagerDragPayload | null>(null);
  const [dropHint, setDropHint] = useState<{
    scope: 'table-row' | 'table-parent' | 'table-empty' | 'tree-folder' | 'tree-root';
    id: string | null;
    position: 'before' | 'inside' | 'after';
  } | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const lastBreadcrumbIdsRef = useRef<string[]>([]);

  const showError = useCallback((msg: string) => {
    setErrorToast(msg);
    window.setTimeout(() => {
      setErrorToast((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  // Load initial settings + bookmark tree and subscribe to live cross-window updates
  useEffect(() => {
    let active = true;
    let cleanupSettings: (() => void) | undefined;
    let cleanupBookmarks: (() => void) | undefined;

    const bootstrap = async () => {
      try {
        const [loadedSettings, tree] = await Promise.all([
          transport.getSettings(),
          transport.listBookmarkTree(),
        ]);
        if (!active) return;
        useAppStore.setState({
          settings: loadedSettings,
          bookmarkTree: tree,
        });
        applyThemeCssVars(loadedSettings);
        const title =
          loadedSettings.language === 'ko'
            ? 'Ptyloom — 세션 관리'
            : 'Ptyloom — Session Manager';
        document.title = title;
      } catch (err) {
        console.error('SessionManager bootstrap failed:', err);
      } finally {
        if (active) setReady(true);
      }
    };

    void bootstrap();

    if (transport.onSettingsUpdated) {
      void transport
        .onSettingsUpdated((nextSettings) => {
          useAppStore.setState({ settings: nextSettings });
          applyThemeCssVars(nextSettings);
          const title =
            nextSettings.language === 'ko'
              ? 'Ptyloom — 세션 관리'
              : 'Ptyloom — Session Manager';
          document.title = title;
        })
        .then((fn) => {
          cleanupSettings = fn;
        });
    }

    if (transport.onBookmarksUpdated) {
      void transport
        .onBookmarksUpdated(() => {
          void refreshBookmarks();
        })
        .then((fn) => {
          cleanupBookmarks = fn;
        });
    }

    return () => {
      active = false;
      cleanupSettings?.();
      cleanupBookmarks?.();
    };
  }, [transport, refreshBookmarks]);

  useEffect(() => {
    applyThemeCssVars(settings);
  }, [settings]);

  // Track active folder ancestor chain so deleting a nested folder navigates to its immediate parent
  useEffect(() => {
    if (
      currentFolderId &&
      bookmarkTree.folders.some((f) => f.id === currentFolderId)
    ) {
      lastBreadcrumbIdsRef.current = getFolderBreadcrumb(
        bookmarkTree.folders,
        currentFolderId
      ).map((f) => f.id);
    } else if (!currentFolderId) {
      lastBreadcrumbIdsRef.current = [];
    }
  }, [currentFolderId, bookmarkTree.folders]);

  // If the active folder is deleted, fall back to its nearest surviving ancestor (e.g. test3 -> test2)
  useEffect(() => {
    if (
      currentFolderId &&
      !bookmarkTree.folders.some((f) => f.id === currentFolderId)
    ) {
      const nextFolderId = resolveFallbackFolderAfterDeletion(
        lastBreadcrumbIdsRef.current,
        bookmarkTree.folders
      );
      setCurrentFolderId(nextFolderId);
    }
  }, [currentFolderId, bookmarkTree.folders]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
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

  useEffect(() => {
    if (!propertiesModal && !multiDeleteTargets) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPropertiesModal(null);
        setMultiDeleteTargets(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [propertiesModal, multiDeleteTargets]);

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    for (const f of bookmarkTree.folders) map.set(f.id, f);
    return map;
  }, [bookmarkTree.folders]);

  const foldersByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>();
    for (const f of bookmarkTree.folders) {
      const key = f.parent_id ?? null;
      const list = map.get(key) ?? [];
      list.push(f);
      map.set(key, list);
    }
    map.forEach((list) =>
      list.sort((a, b) =>
        a.sort_order !== b.sort_order
          ? a.sort_order - b.sort_order
          : a.name.localeCompare(b.name)
      )
    );
    return map;
  }, [bookmarkTree.folders]);

  const breadcrumb = useMemo(
    () => getFolderBreadcrumb(bookmarkTree.folders, currentFolderId),
    [bookmarkTree.folders, currentFolderId]
  );

  const displayedRows = useMemo(() => {
    const base = resolveSessionManagerRows(
      bookmarkTree.folders,
      bookmarkTree.bookmarks,
      currentFolderId,
      searchQuery
    );
    return sortSessionManagerItems(base, sortKey, sortDir);
  }, [bookmarkTree.folders, bookmarkTree.bookmarks, currentFolderId, searchQuery, sortKey, sortDir]);

  // Prune stale selections when rows change
  useEffect(() => {
    const valid = new Set(displayedRows.map((r) => r.key));
    setSelectedKeys((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((k) => {
        if (valid.has(k)) next.add(k);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [displayedRows]);

  const selectedRows = useMemo(
    () => displayedRows.filter((r) => selectedKeys.has(r.key)),
    [displayedRows, selectedKeys]
  );
  const selectedBookmarks = useMemo(
    () =>
      selectedRows
        .filter((r): r is Extract<SessionManagerRow, { kind: 'bookmark' }> => r.kind === 'bookmark')
        .map((r) => r.bookmark),
    [selectedRows]
  );
  const selectedFolders = useMemo(
    () =>
      selectedRows
        .filter((r): r is Extract<SessionManagerRow, { kind: 'folder' }> => r.kind === 'folder')
        .map((r) => r.folder),
    [selectedRows]
  );

  const cutKeySet = useMemo(() => {
    const set = new Set<string>();
    if (clipboard?.mode === 'cut') {
      clipboard.folderIds.forEach((id) => set.add(makeFolderRowKey(id)));
      clipboard.bookmarkIds.forEach((id) => set.add(makeBookmarkRowKey(id)));
    }
    return set;
  }, [clipboard]);

  const getFolderDepth = (folderId: string | null): number =>
    getFolderBreadcrumb(bookmarkTree.folders, folderId).length;

  const navigateToFolder = (folderId: string | null) => {
    setCurrentFolderId(folderId);
    setSelectedKeys(new Set());
    setAnchorKey(null);
    if (searchQuery) setSearchQuery('');
  };

  const toggleSort = (key: SessionManagerSortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (key: SessionManagerSortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp size={11} style={{ flexShrink: 0 }} />
    ) : (
      <ArrowDown size={11} style={{ flexShrink: 0 }} />
    );
  };

  const SM_DRAG_MIME = 'application/x-ptyloom-sm-drag';

  const buildDragPayloadForRow = useCallback(
    (row: SessionManagerRow): SessionManagerDragPayload => {
      if (selectedKeys.has(row.key)) {
        const rowsInOrder = displayedRows.filter((r) => selectedKeys.has(r.key));
        return {
          folderIds: rowsInOrder
            .filter((r) => r.kind === 'folder')
            .map((r) => r.id),
          bookmarkIds: rowsInOrder
            .filter((r) => r.kind === 'bookmark')
            .map((r) => r.id),
        };
      }
      setSelectedKeys(new Set([row.key]));
      setAnchorKey(row.key);
      return row.kind === 'folder'
        ? { folderIds: [row.id], bookmarkIds: [] }
        : { folderIds: [], bookmarkIds: [row.id] };
    },
    [selectedKeys, displayedRows]
  );

  const startDrag = useCallback(
    (e: React.DragEvent, payload: SessionManagerDragPayload) => {
      dragPayloadRef.current = payload;
      setDragPayload(payload);
      e.dataTransfer.effectAllowed = 'move';
      const fallbackText =
        [...payload.folderIds, ...payload.bookmarkIds].join(',') || 'ptyloom-item';
      e.dataTransfer.setData('text/plain', fallbackText);
      e.dataTransfer.setData(SM_DRAG_MIME, JSON.stringify(payload));
    },
    []
  );

  const clearDrag = useCallback(() => {
    dragPayloadRef.current = null;
    setDragPayload(null);
    setDropHint(null);
  }, []);

  const readDragPayload = useCallback(
    (e: React.DragEvent): SessionManagerDragPayload | null => {
      const current = dragPayloadRef.current ?? dragPayload;
      if (current) return current;
      try {
        const raw = e.dataTransfer.getData(SM_DRAG_MIME);
        if (raw) {
          const parsed = JSON.parse(raw) as SessionManagerDragPayload;
          if (
            Array.isArray(parsed.folderIds) &&
            Array.isArray(parsed.bookmarkIds)
          ) {
            return parsed;
          }
        }
      } catch {
        // ignore parse errors
      }
      return null;
    },
    [dragPayload]
  );

  const isDragActive = useCallback(
    (e: React.DragEvent): boolean =>
      Boolean(
        dragPayloadRef.current ||
          dragPayload ||
          e.dataTransfer.types.includes(SM_DRAG_MIME)
      ),
    [dragPayload]
  );

  const executeDrop = useCallback(
    async (
      target: SessionManagerDropTarget,
      overridePayload?: SessionManagerDragPayload | null
    ) => {
      const payload = overridePayload ?? dragPayloadRef.current ?? dragPayload;
      clearDrag();
      if (!payload) return;

      const res = computeSessionManagerDropReorder(
        bookmarkTree.folders,
        bookmarkTree.bookmarks,
        payload,
        target
      );
      if (!res.ok) {
        if (res.reason === 'max_depth') {
          showError(t('folderMaxDepthError'));
        }
        return;
      }

      if (res.isReorder) {
        setSortKey(null);
      }
      if (target.kind === 'container' && target.folderId) {
        setCollapsed((prev) => {
          if (!prev.has(target.folderId!)) return prev;
          const next = new Set(prev);
          next.delete(target.folderId!);
          return next;
        });
      } else if (target.kind === 'folder' && target.position === 'inside') {
        setCollapsed((prev) => {
          if (!prev.has(target.folderId)) return prev;
          const next = new Set(prev);
          next.delete(target.folderId);
          return next;
        });
      }

      try {
        await reorderBookmarkTree({
          folders: res.folders,
          bookmarks: res.bookmarks,
        });
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      dragPayload,
      clearDrag,
      bookmarkTree.folders,
      bookmarkTree.bookmarks,
      reorderBookmarkTree,
      showError,
      t,
    ]
  );

  const handleConnectIds = useCallback(
    async (bookmarkIds: string[]) => {
      if (bookmarkIds.length === 0) return;
      try {
        await transport.connectBookmarksFromWindow(bookmarkIds);
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    },
    [transport, showError]
  );

  const handleCopyOrCut = useCallback(
    (mode: PasteMode, overrideRows?: SessionManagerRow[]) => {
      const targets = overrideRows ?? selectedRows;
      if (targets.length === 0) return;
      const folderIds = targets
        .filter((r) => r.kind === 'folder')
        .map((r) => r.id);
      const bookmarkIds = targets
        .filter((r) => r.kind === 'bookmark')
        .map((r) => r.id);
      setClipboard({ mode, folderIds, bookmarkIds });
    },
    [selectedRows]
  );

  const handlePaste = useCallback(
    async (targetFolderId: string | null = currentFolderId) => {
      if (!clipboard) return;
      try {
        await transport.pasteBookmarkItems({
          mode: clipboard.mode,
          folder_ids: clipboard.folderIds,
          bookmark_ids: clipboard.bookmarkIds,
          target_folder_id: targetFolderId,
        });
        if (clipboard.mode === 'cut') {
          setClipboard(null);
        }
        await refreshBookmarks();
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    },
    [clipboard, currentFolderId, transport, refreshBookmarks, showError]
  );

  const openCreateFolder = useCallback(
    (parentId: string | null = currentFolderId) => {
      setFolderNameInput('');
      setFolderParentInput(parentId ?? '');
      setFolderModalErr(null);
      setFolderModal({ mode: 'create', parentId });
    },
    [currentFolderId]
  );

  const openRenameFolder = useCallback((folder: Folder) => {
    setFolderNameInput(folder.name);
    setFolderParentInput(folder.parent_id ?? '');
    setFolderModalErr(null);
    setFolderModal({ mode: 'rename', parentId: folder.parent_id, folder });
  }, []);

  const handleSaveFolderModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderModal) return;
    const trimmed = folderNameInput.trim();
    if (!trimmed) {
      setFolderModalErr(t('folderNameRequiredErr'));
      return;
    }
    try {
      if (folderModal.mode === 'rename' && folderModal.folder) {
        const nextParentId = folderParentInput || null;
        const prevParentId = folderModal.folder.parent_id ?? null;
        if (
          nextParentId !== prevParentId &&
          !canMoveFolderToParent(
            bookmarkTree.folders,
            folderModal.folder.id,
            nextParentId
          )
        ) {
          setFolderModalErr(t('folderMaxDepthError'));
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
          setCollapsed((prev) => {
            if (!prev.has(nextParentId)) return prev;
            const next = new Set(prev);
            next.delete(nextParentId);
            return next;
          });
        }
      } else {
        const siblings = foldersByParent.get(folderModal.parentId) ?? [];
        await saveFolder({
          id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          parent_id: folderModal.parentId,
          name: trimmed,
          sort_order: siblings.length,
        });
        if (folderModal.parentId) {
          setCollapsed((prev) => {
            const next = new Set(prev);
            next.delete(folderModal.parentId!);
            return next;
          });
        }
      }
      setFolderModal(null);
    } catch (err) {
      setFolderModalErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenProperties = useCallback(
    (rowsOverride?: SessionManagerRow[]) => {
      const targets = rowsOverride ?? selectedRows;
      if (targets.length === 0) return;
      if (targets.length === 1) {
        const only = targets[0];
        if (only.kind === 'bookmark') {
          setPropertiesModal({ kind: 'bookmark', bookmark: only.bookmark });
        } else {
          setPropertiesModal({ kind: 'folder', folder: only.folder });
        }
      } else {
        setPropertiesModal({
          kind: 'multi',
          folderCount: targets.filter((r) => r.kind === 'folder').length,
          bookmarkCount: targets.filter((r) => r.kind === 'bookmark').length,
        });
      }
    },
    [selectedRows]
  );

  const handleRequestDelete = useCallback(
    (rowsOverride?: SessionManagerRow[]) => {
      const targets = rowsOverride ?? selectedRows;
      if (targets.length === 0) return;
      if (targets.length === 1) {
        const only = targets[0];
        if (only.kind === 'bookmark') {
          requestDeleteBookmark(only.bookmark);
        } else {
          requestDeleteFolder(only.folder);
        }
      } else {
        setMultiDeleteTargets({
          folders: targets
            .filter((r): r is Extract<SessionManagerRow, { kind: 'folder' }> => r.kind === 'folder')
            .map((r) => r.folder),
          bookmarks: targets
            .filter((r): r is Extract<SessionManagerRow, { kind: 'bookmark' }> => r.kind === 'bookmark')
            .map((r) => r.bookmark),
        });
      }
    },
    [selectedRows, requestDeleteBookmark, requestDeleteFolder]
  );

  const handleConfirmMultiDelete = async () => {
    if (!multiDeleteTargets) return;
    const targets = multiDeleteTargets;
    setMultiDeleteTargets(null);
    try {
      for (const f of targets.folders) {
        await removeFolder(f.id);
      }
      for (const b of targets.bookmarks) {
        await removeBookmark(b.id);
      }
      setSelectedKeys(new Set());
      setAnchorKey(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  // Keyboard shortcuts scoped to Session Manager
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const modalOpen = Boolean(
        folderModal ||
          propertiesModal ||
          multiDeleteTargets ||
          useAppStore.getState().quickConnectOpen ||
          useAppStore.getState().pendingDelete
      );
      if (modalOpen) return;

      const activeEl = document.activeElement as HTMLElement | null;
      const isInput =
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT');
      if (isInput) return;

      const mod = isPrimaryModifier(e);
      if (mod && !e.shiftKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'a') {
          e.preventDefault();
          setSelectedKeys(new Set(displayedRows.map((r) => r.key)));
        } else if (lower === 'c' && selectedRows.length > 0) {
          e.preventDefault();
          handleCopyOrCut('copy');
        } else if (lower === 'x' && selectedRows.length > 0) {
          e.preventDefault();
          handleCopyOrCut('cut');
        } else if (lower === 'v' && clipboard) {
          e.preventDefault();
          void handlePaste(currentFolderId);
        }
        return;
      }

      if (e.altKey && e.key === 'Enter' && selectedRows.length > 0) {
        e.preventDefault();
        handleOpenProperties();
        return;
      }

      if (e.key === 'Enter' && selectedRows.length > 0) {
        e.preventDefault();
        if (selectedRows.length === 1 && selectedRows[0].kind === 'folder') {
          navigateToFolder(selectedRows[0].id);
        } else if (selectedBookmarks.length > 0) {
          void handleConnectIds(selectedBookmarks.map((b) => b.id));
        }
      } else if (e.key === 'Backspace' && currentFolderId) {
        e.preventDefault();
        navigateToFolder(folderMap.get(currentFolderId)?.parent_id ?? null);
      } else if (e.key === 'Delete' && selectedRows.length > 0) {
        e.preventDefault();
        handleRequestDelete();
      } else if (
        e.key === 'F2' &&
        selectedRows.length === 1 &&
        selectedRows[0].kind === 'folder'
      ) {
        e.preventDefault();
        openRenameFolder(selectedRows[0].folder);
      } else if (e.key === 'Escape') {
        setSelectedKeys(new Set());
        setAnchorKey(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    folderModal,
    propertiesModal,
    multiDeleteTargets,
    displayedRows,
    selectedRows,
    selectedBookmarks,
    clipboard,
    currentFolderId,
    folderMap,
    handleCopyOrCut,
    handlePaste,
    handleOpenProperties,
    handleConnectIds,
    handleRequestDelete,
    openRenameFolder,
  ]);

  const renderTreeFolder = (folder: Folder, visited: Set<string>): React.ReactNode => {
    if (visited.has(folder.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(folder.id);
    const children = foldersByParent.get(folder.id) ?? [];
    const isCollapsed = collapsed.has(folder.id);
    const isActive = currentFolderId === folder.id && !searchQuery.trim();
    const isCut = cutKeySet.has(makeFolderRowKey(folder.id));
    const isDragging = Boolean(dragPayload?.folderIds.includes(folder.id));
    const dropPos =
      dropHint?.scope === 'tree-folder' && dropHint.id === folder.id
        ? dropHint.position
        : null;

    return (
      <div key={folder.id}>
        <div
          draggable
          className={`sm-tree-row ${isActive ? 'active' : ''} ${
            isCut ? 'is-cut' : ''
          } ${isDragging ? 'is-dragging' : ''} ${
            dropPos === 'before'
              ? 'tree-drop-before'
              : dropPos === 'after'
                ? 'tree-drop-after'
                : dropPos === 'inside'
                  ? 'tree-drop-inside'
                  : ''
          }`}
          style={{ paddingLeft: 6 + (getFolderDepth(folder.id) - 1) * 14 }}
          onClick={() => navigateToFolder(folder.id)}
          onDragStart={(e) => {
            const payload: SessionManagerDragPayload = {
              folderIds: [folder.id],
              bookmarkIds: [],
            };
            startDrag(e, payload);
          }}
          onDragEnd={clearDrag}
          onDragEnter={(e) => {
            if (!isDragActive(e)) return;
            const payload = dragPayloadRef.current ?? dragPayload;
            if (
              payload &&
              payload.folderIds.includes(folder.id) &&
              payload.bookmarkIds.length === 0 &&
              payload.folderIds.length === 1
            ) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
          }}
          onDragOver={(e) => {
            if (!isDragActive(e)) return;
            const payload = dragPayloadRef.current ?? dragPayload;
            if (
              payload &&
              payload.folderIds.includes(folder.id) &&
              payload.bookmarkIds.length === 0 &&
              payload.folderIds.length === 1
            ) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            let pos: 'before' | 'inside' | 'after' = 'inside';
            if ((payload?.folderIds.length ?? 0) > 0) {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
              if (ratio < 0.25) pos = 'before';
              else if (ratio > 0.75) pos = 'after';
            }
            setDropHint({ scope: 'tree-folder', id: folder.id, position: pos });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropHint((prev) =>
                prev?.scope === 'tree-folder' && prev.id === folder.id
                  ? null
                  : prev
              );
            }
          }}
          onDrop={(e) => {
            const payload = readDragPayload(e);
            if (!payload) return;
            e.preventDefault();
            e.stopPropagation();
            let pos: 'before' | 'inside' | 'after' = 'inside';
            if (payload.folderIds.length > 0) {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
              if (ratio < 0.25) pos = 'before';
              else if (ratio > 0.75) pos = 'after';
            }
            void executeDrop(
              { kind: 'folder', folderId: folder.id, position: pos },
              payload
            );
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              kind: 'tree-folder',
              targetFolder: folder,
            });
          }}
        >
          <button
            type="button"
            className="sm-tree-toggle"
            style={{ visibility: children.length > 0 ? 'visible' : 'hidden' }}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(folder.id)) next.delete(folder.id);
                else next.add(folder.id);
                return next;
              });
            }}
          >
            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </button>
          {isActive || (!isCollapsed && children.length > 0) ? (
            <FolderOpen size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : (
            <FolderIcon size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          )}
          <span className="sm-tree-label" title={folder.name}>
            {folder.name}
          </span>
        </div>
        {!isCollapsed && children.map((kid) => renderTreeFolder(kid, nextVisited))}
      </div>
    );
  };

  const parentFolderId = currentFolderId
    ? folderMap.get(currentFolderId)?.parent_id ?? null
    : null;
  const folderCount = displayedRows.filter((r) => r.kind === 'folder').length;
  const sessionCount = displayedRows.filter((r) => r.kind === 'bookmark').length;

  if (!ready) {
    return <div className="sm-shell" />;
  }

  return (
    <div className="sm-shell">
      {/* Toolbar */}
      <header className="sm-toolbar">
        <div className="sm-toolbar-group">
          <button
            type="button"
            className="icon-btn"
            disabled={!currentFolderId}
            onClick={() => navigateToFolder(parentFolderId)}
            title={t('sftpParentTooltip')}
          >
            <ArrowUp size={15} />
          </button>
          <nav className="sm-breadcrumb">
            <button
              type="button"
              className={`sm-crumb ${!currentFolderId ? 'active' : ''}`}
              onClick={() => navigateToFolder(null)}
            >
              {t('smAllSessions')}
            </button>
            {breadcrumb.map((f, idx) => (
              <React.Fragment key={f.id}>
                <span className="sm-crumb-sep">/</span>
                <button
                  type="button"
                  className={`sm-crumb ${idx === breadcrumb.length - 1 ? 'active' : ''}`}
                  onClick={() => navigateToFolder(f.id)}
                >
                  {f.name}
                </button>
              </React.Fragment>
            ))}
          </nav>
        </div>

        <div className="sm-search-wrap">
          <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            type="text"
            placeholder={t('searchBookmarksPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn"
              style={{ padding: 2 }}
              onClick={() => setSearchQuery('')}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </header>

      {/* Action bar */}
      <div className="sm-actionbar">
        <button
          type="button"
          className="btn-primary sm-action-btn"
          disabled={selectedBookmarks.length === 0}
          onClick={() => void handleConnectIds(selectedBookmarks.map((b) => b.id))}
        >
          <Plug size={13} />
          <span>
            {selectedBookmarks.length > 1
              ? t('smConnectSelected', { count: selectedBookmarks.length })
              : t('connectBtn')}
          </span>
        </button>

        <div className="sm-divider" />

        <button
          type="button"
          className="btn-secondary sm-action-btn"
          onClick={() => openQuickConnect(null, currentFolderId)}
        >
          <Plus size={13} />
          <span>{t('smNewSessionBtn')}</span>
        </button>
        <button
          type="button"
          className="btn-secondary sm-action-btn"
          onClick={() => openCreateFolder(currentFolderId)}
        >
          <FolderPlus size={13} />
          <span>{t('smNewFolderBtn')}</span>
        </button>

        <div className="sm-divider" />

        <button
          type="button"
          className="btn-secondary sm-action-btn"
          disabled={selectedRows.length === 0}
          onClick={() => handleCopyOrCut('copy')}
          title="Ctrl+C"
        >
          <Copy size={13} />
          <span>{t('smCopyBtn')}</span>
        </button>
        <button
          type="button"
          className="btn-secondary sm-action-btn"
          disabled={selectedRows.length === 0}
          onClick={() => handleCopyOrCut('cut')}
          title="Ctrl+X"
        >
          <Scissors size={13} />
          <span>{t('smCutBtn')}</span>
        </button>
        <button
          type="button"
          className="btn-secondary sm-action-btn"
          disabled={!clipboard}
          onClick={() => void handlePaste(currentFolderId)}
          title="Ctrl+V"
        >
          <ClipboardPaste size={13} />
          <span>
            {t('smPasteBtn')}
            {clipboard
              ? ` (${clipboard.folderIds.length + clipboard.bookmarkIds.length})`
              : ''}
          </span>
        </button>

        <div className="sm-divider" />

        <button
          type="button"
          className="btn-secondary sm-action-btn"
          disabled={selectedRows.length === 0}
          onClick={() => handleOpenProperties()}
          title="Alt+Enter"
        >
          <Info size={13} />
          <span>{t('smPropertiesBtn')}</span>
        </button>
        <button
          type="button"
          className="btn-secondary sm-action-btn"
          disabled={selectedRows.length === 0}
          onClick={() => handleRequestDelete()}
          title="Delete"
        >
          <Trash2 size={13} />
          <span>{t('delete')}</span>
        </button>
      </div>

      {/* Main two-pane body */}
      <div className="sm-body">
        <aside
          className={`sm-tree-pane ${
            dropHint?.scope === 'tree-root' && dropHint.id === 'pane'
              ? 'tree-drop-root'
              : ''
          }`}
          onDragEnter={(e) => {
            if (!isDragActive(e)) return;
            e.preventDefault();
          }}
          onDragOver={(e) => {
            if (!isDragActive(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropHint({ scope: 'tree-root', id: 'pane', position: 'inside' });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropHint((prev) =>
                prev?.scope === 'tree-root' ? null : prev
              );
            }
          }}
          onDrop={(e) => {
            const payload = readDragPayload(e);
            if (!payload) return;
            e.preventDefault();
            void executeDrop({ kind: 'container', folderId: null }, payload);
          }}
        >
          <div
            className={`sm-tree-row ${!currentFolderId && !searchQuery.trim() ? 'active' : ''} ${
              dropHint?.scope === 'tree-root' && dropHint.id === 'root'
                ? 'tree-drop-inside'
                : ''
            }`}
            style={{ paddingLeft: 6 }}
            onClick={() => navigateToFolder(null)}
            onDragEnter={(e) => {
              if (!isDragActive(e)) return;
              e.preventDefault();
              e.stopPropagation();
            }}
            onDragOver={(e) => {
              if (!isDragActive(e)) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              setDropHint({ scope: 'tree-root', id: 'root', position: 'inside' });
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropHint((prev) =>
                  prev?.scope === 'tree-root' && prev.id === 'root' ? null : prev
                );
              }
            }}
            onDrop={(e) => {
              const payload = readDragPayload(e);
              if (!payload) return;
              e.preventDefault();
              e.stopPropagation();
              void executeDrop({ kind: 'container', folderId: null }, payload);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu({ x: e.clientX, y: e.clientY, kind: 'empty' });
            }}
          >
            <FolderOpen size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            <span className="sm-tree-label">{t('smAllSessions')}</span>
          </div>
          {(foldersByParent.get(null) ?? []).map((f) =>
            renderTreeFolder(f, new Set())
          )}
        </aside>

        <main
          ref={tableContainerRef}
          className={`sm-table-pane ${
            dropHint?.scope === 'table-empty' ? 'tree-drop-root' : ''
          }`}
          onDragEnter={(e) => {
            if (searchQuery.trim() || !isDragActive(e)) return;
            e.preventDefault();
          }}
          onDragOver={(e) => {
            if (searchQuery.trim() || !isDragActive(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropHint({
              scope: 'table-empty',
              id: currentFolderId,
              position: 'inside',
            });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropHint((prev) =>
                prev?.scope === 'table-empty' ? null : prev
              );
            }
          }}
          onDrop={(e) => {
            if (searchQuery.trim()) return;
            const payload = readDragPayload(e);
            if (!payload) return;
            e.preventDefault();
            void executeDrop(
              { kind: 'container', folderId: currentFolderId },
              payload
            );
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedKeys(new Set());
              setAnchorKey(null);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY, kind: 'empty' });
          }}
        >
          <table className="sm-table">
            <thead>
              <tr>
                <th onClick={() => toggleSort('name')}>
                  <span className="sm-th-inner">
                    {t('smColName')} {renderSortIcon('name')}
                  </span>
                </th>
                <th onClick={() => toggleSort('host')}>
                  <span className="sm-th-inner">
                    {t('smColHost')} {renderSortIcon('host')}
                  </span>
                </th>
                <th onClick={() => toggleSort('username')}>
                  <span className="sm-th-inner">
                    {t('smColUsername')} {renderSortIcon('username')}
                  </span>
                </th>
                <th onClick={() => toggleSort('protocol')}>
                  <span className="sm-th-inner">
                    {t('smColProtocol')} {renderSortIcon('protocol')}
                  </span>
                </th>
                <th onClick={() => toggleSort('port')}>
                  <span className="sm-th-inner">
                    {t('smColPort')} {renderSortIcon('port')}
                  </span>
                </th>
                <th onClick={() => toggleSort('updated_at')}>
                  <span className="sm-th-inner">
                    {t('smColModified')} {renderSortIcon('updated_at')}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {currentFolderId && !searchQuery.trim() && (
                <tr
                  className={`sm-row sm-parent-row ${
                    dropHint?.scope === 'table-parent' ? 'tree-drop-inside' : ''
                  }`}
                  onDoubleClick={() => navigateToFolder(parentFolderId)}
                  onDragEnter={(e) => {
                    if (!isDragActive(e)) return;
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onDragOver={(e) => {
                    if (!isDragActive(e)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    setDropHint({
                      scope: 'table-parent',
                      id: parentFolderId,
                      position: 'inside',
                    });
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setDropHint((prev) =>
                        prev?.scope === 'table-parent' ? null : prev
                      );
                    }
                  }}
                  onDrop={(e) => {
                    const payload = readDragPayload(e);
                    if (!payload) return;
                    e.preventDefault();
                    e.stopPropagation();
                    void executeDrop(
                      { kind: 'container', folderId: parentFolderId },
                      payload
                    );
                  }}
                >
                  <td colSpan={6}>
                    <div className="sm-name-cell">
                      <FolderIcon size={14} style={{ color: 'var(--accent)' }} />
                      <span>..</span>
                    </div>
                  </td>
                </tr>
              )}
              {displayedRows.map((row) => {
                const isSelected = selectedKeys.has(row.key);
                const isCut = cutKeySet.has(row.key);
                const isDragging = Boolean(
                  dragPayload &&
                    (row.kind === 'folder'
                      ? dragPayload.folderIds.includes(row.id)
                      : dragPayload.bookmarkIds.includes(row.id))
                );
                const dropPos =
                  dropHint?.scope === 'table-row' && dropHint.id === row.key
                    ? dropHint.position
                    : null;
                return (
                  <tr
                    key={row.key}
                    draggable
                    className={`sm-row ${isSelected ? 'selected' : ''} ${
                      isCut ? 'is-cut' : ''
                    } ${isDragging ? 'is-dragging' : ''} ${
                      dropPos === 'before'
                        ? 'tree-drop-before'
                        : dropPos === 'after'
                          ? 'tree-drop-after'
                          : dropPos === 'inside'
                            ? 'tree-drop-inside'
                            : ''
                    }`}
                    onDragStart={(e) => {
                      const payload = buildDragPayloadForRow(row);
                      startDrag(e, payload);
                    }}
                    onDragEnd={clearDrag}
                    onDragEnter={(e) => {
                      if (!isDragActive(e)) return;
                      const payload = dragPayloadRef.current ?? dragPayload;
                      const isSelf = Boolean(
                        payload &&
                          (row.kind === 'folder'
                            ? payload.folderIds.includes(row.id)
                            : payload.bookmarkIds.includes(row.id))
                      );
                      if (isSelf) return;
                      if (row.kind === 'bookmark' && searchQuery.trim()) return;
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDragOver={(e) => {
                      if (!isDragActive(e)) return;
                      const payload = dragPayloadRef.current ?? dragPayload;
                      const isSelf = Boolean(
                        payload &&
                          (row.kind === 'folder'
                            ? payload.folderIds.includes(row.id)
                            : payload.bookmarkIds.includes(row.id))
                      );
                      if (isSelf) return;
                      const searching = Boolean(searchQuery.trim());
                      if (row.kind === 'bookmark' && searching) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio =
                        (e.clientY - rect.top) / Math.max(1, rect.height);
                      let pos: 'before' | 'inside' | 'after';
                      if (row.kind === 'folder') {
                        if (
                          !searching &&
                          (payload?.folderIds.length ?? 0) > 0
                        ) {
                          pos =
                            ratio < 0.25
                              ? 'before'
                              : ratio > 0.75
                                ? 'after'
                                : 'inside';
                        } else {
                          pos = 'inside';
                        }
                      } else {
                        pos = ratio < 0.5 ? 'before' : 'after';
                      }
                      setDropHint({
                        scope: 'table-row',
                        id: row.key,
                        position: pos,
                      });
                    }}
                    onDragLeave={(e) => {
                      if (
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDropHint((prev) =>
                          prev?.scope === 'table-row' && prev.id === row.key
                            ? null
                            : prev
                        );
                      }
                    }}
                    onDrop={(e) => {
                      const payload = readDragPayload(e);
                      if (!payload) return;
                      const searching = Boolean(searchQuery.trim());
                      if (row.kind === 'bookmark' && searching) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio =
                        (e.clientY - rect.top) / Math.max(1, rect.height);
                      if (row.kind === 'folder') {
                        const pos: 'before' | 'inside' | 'after' =
                          !searching && payload.folderIds.length > 0
                            ? ratio < 0.25
                              ? 'before'
                              : ratio > 0.75
                                ? 'after'
                                : 'inside'
                            : 'inside';
                        void executeDrop(
                          { kind: 'folder', folderId: row.id, position: pos },
                          payload
                        );
                      } else {
                        const pos: 'before' | 'after' =
                          ratio < 0.5 ? 'before' : 'after';
                        void executeDrop(
                          {
                            kind: 'bookmark',
                            bookmarkId: row.id,
                            position: pos,
                          },
                          payload
                        );
                      }
                    }}
                    onClick={(e) => {
                      const orderedKeys = displayedRows.map((r) => r.key);
                      const next = computeClickSelection(
                        orderedKeys,
                        selectedKeys,
                        anchorKey,
                        row.key,
                        {
                          shiftKey: e.shiftKey,
                          ctrlOrMetaKey: isPrimaryModifier(e),
                        }
                      );
                      setSelectedKeys(next.selected);
                      setAnchorKey(next.anchor);
                    }}
                    onDoubleClick={() => {
                      if (row.kind === 'folder') {
                        navigateToFolder(row.id);
                      } else {
                        void handleConnectIds([row.id]);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!selectedKeys.has(row.key)) {
                        setSelectedKeys(new Set([row.key]));
                        setAnchorKey(row.key);
                      }
                      setContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        kind: 'row',
                        targetRow: row,
                      });
                    }}
                  >
                    <td>
                      <div className="sm-name-cell">
                        {row.kind === 'folder' ? (
                          <FolderIcon
                            size={14}
                            style={{ color: 'var(--accent)', flexShrink: 0 }}
                          />
                        ) : (
                          <Server
                            size={14}
                            style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                          />
                        )}
                        <span className="sm-ellipsis" title={row.name}>
                          {row.name}
                        </span>
                      </div>
                    </td>
                    <td className="sm-muted">{row.host || '—'}</td>
                    <td className="sm-muted">{row.username || '—'}</td>
                    <td>
                      {row.protocol ? (
                        <span className="proto-tag">{row.protocol}</span>
                      ) : (
                        <span className="sm-muted">{t('smFolderTypeLabel')}</span>
                      )}
                    </td>
                    <td className="sm-muted">{row.port ?? '—'}</td>
                    <td className="sm-muted">
                      {formatBookmarkModifiedDate(row.updated_at)}
                    </td>
                  </tr>
                );
              })}
              {displayedRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="sm-empty">
                    {searchQuery.trim()
                      ? t('noFilteredBookmarksHint')
                      : t('sftpDirEmpty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </main>
      </div>

      <SessionInfoPanel
        bookmark={
          selectedRows.length === 1 && selectedBookmarks.length === 1
            ? selectedBookmarks[0]
            : null
        }
      />

      {/* Status bar */}
      <footer className="sm-statusbar">
        <span>
          {t('smStatusSummary', {
            folders: folderCount,
            sessions: sessionCount,
          })}
          {selectedRows.length > 0
            ? ` · ${t('smStatusSelected', { count: selectedRows.length })}`
            : ''}
        </span>
        {errorToast ? (
          <span style={{ color: 'var(--danger)' }}>{errorToast}</span>
        ) : clipboard ? (
          <span style={{ color: 'var(--accent)' }}>
            {t('smStatusClipboard', {
              mode:
                clipboard.mode === 'cut' ? t('smCutBtn') : t('smCopyBtn'),
              count: clipboard.folderIds.length + clipboard.bookmarkIds.length,
            })}
          </span>
        ) : null}
      </footer>

      {/* Context menu */}
      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'row' && contextMenu.targetRow && (() => {
            const targetRow = contextMenu.targetRow;
            const effectiveRows = selectedKeys.has(targetRow.key)
              ? selectedRows
              : [targetRow];
            const effectiveBms = effectiveRows
              .filter(
                (r): r is Extract<SessionManagerRow, { kind: 'bookmark' }> =>
                  r.kind === 'bookmark'
              )
              .map((r) => r.bookmark);
            return (
              <>
                {effectiveBms.length > 0 && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      void handleConnectIds(effectiveBms.map((b) => b.id));
                    }}
                  >
                    <Plug size={13} />
                    <span>
                      {effectiveBms.length > 1
                        ? t('openSelectedSessions', { count: effectiveBms.length })
                        : t('connectSession')}
                    </span>
                  </button>
                )}
                {effectiveRows.length === 1 && targetRow.kind === 'folder' && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      navigateToFolder(targetRow.id);
                    }}
                  >
                    <FolderOpen size={13} />
                    <span>{t('smOpenFolderBtn')}</span>
                  </button>
                )}
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    handleCopyOrCut('copy', effectiveRows);
                  }}
                >
                  <Copy size={13} />
                  <span>{t('smCopyBtn')}</span>
                </button>
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    handleCopyOrCut('cut', effectiveRows);
                  }}
                >
                  <Scissors size={13} />
                  <span>{t('smCutBtn')}</span>
                </button>
                {clipboard &&
                  effectiveRows.length === 1 &&
                  targetRow.kind === 'folder' && (
                    <button
                      className="context-menu-item"
                      onClick={() => {
                        setContextMenu(null);
                        void handlePaste(targetRow.id);
                      }}
                    >
                      <ClipboardPaste size={13} />
                      <span>{t('smPasteBtn')}</span>
                    </button>
                  )}
                {effectiveRows.length === 1 && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      if (targetRow.kind === 'folder') {
                        openRenameFolder(targetRow.folder);
                      } else {
                        openQuickConnect(targetRow.bookmark);
                      }
                    }}
                  >
                    <Pencil size={13} />
                    <span>
                      {targetRow.kind === 'folder'
                        ? t('renameFolder')
                        : t('editSession')}
                    </span>
                  </button>
                )}
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    handleOpenProperties(effectiveRows);
                  }}
                >
                  <Info size={13} />
                  <span>{t('smPropertiesBtn')}</span>
                </button>
                <button
                  className="context-menu-item danger"
                  onClick={() => {
                    setContextMenu(null);
                    handleRequestDelete(effectiveRows);
                  }}
                >
                  <Trash2 size={13} />
                  <span>{t('delete')}</span>
                </button>
              </>
            );
          })()}

          {contextMenu.kind === 'tree-folder' && contextMenu.targetFolder && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  const fid = contextMenu.targetFolder!.id;
                  setContextMenu(null);
                  openQuickConnect(null, fid);
                }}
              >
                <Plus size={13} />
                <span>{t('smNewSessionBtn')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  const fid = contextMenu.targetFolder!.id;
                  setContextMenu(null);
                  openCreateFolder(fid);
                }}
              >
                <FolderPlus size={13} />
                <span>{t('smNewFolderBtn')}</span>
              </button>
              {clipboard && (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    const fid = contextMenu.targetFolder!.id;
                    setContextMenu(null);
                    void handlePaste(fid);
                  }}
                >
                  <ClipboardPaste size={13} />
                  <span>{t('smPasteBtn')}</span>
                </button>
              )}
              <button
                className="context-menu-item"
                onClick={() => {
                  const f = contextMenu.targetFolder!;
                  setContextMenu(null);
                  openRenameFolder(f);
                }}
              >
                <Pencil size={13} />
                <span>{t('renameFolder')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  const f = contextMenu.targetFolder!;
                  setContextMenu(null);
                  setPropertiesModal({ kind: 'folder', folder: f });
                }}
              >
                <Info size={13} />
                <span>{t('smPropertiesBtn')}</span>
              </button>
              <button
                className="context-menu-item danger"
                onClick={() => {
                  const f = contextMenu.targetFolder!;
                  setContextMenu(null);
                  requestDeleteFolder(f);
                }}
              >
                <Trash2 size={13} />
                <span>{t('delete')}</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'empty' && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  openQuickConnect(null, currentFolderId);
                }}
              >
                <Plus size={13} />
                <span>{t('smNewSessionBtn')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  openCreateFolder(currentFolderId);
                }}
              >
                <FolderPlus size={13} />
                <span>{t('smNewFolderBtn')}</span>
              </button>
              {clipboard && (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    void handlePaste(currentFolderId);
                  }}
                >
                  <ClipboardPaste size={13} />
                  <span>{t('smPasteBtn')}</span>
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Create / Rename Folder Modal */}
      {folderModal && (
        <div className="modal-backdrop" onClick={() => setFolderModal(null)}>
          <div
            className="modal-card"
            style={{ width: 380 }}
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
              <button className="icon-btn" onClick={() => setFolderModal(null)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveFolderModal(e)}>
              <div className="modal-body">
                <div className="form-field">
                  <label>
                    {folderModal.mode === 'rename'
                      ? t('promptRenameFolder')
                      : t('promptFolderName')}
                  </label>
                  <input
                    ref={folderInputRef}
                    type="text"
                    value={folderNameInput}
                    onChange={(e) => {
                      setFolderNameInput(e.target.value);
                      if (folderModalErr) setFolderModalErr(null);
                    }}
                  />
                </div>
                {folderModal.mode === 'rename' && folderModal.folder && (
                  <div className="form-field">
                    <label>{t('fieldSaveFolder')}</label>
                    <FolderPicker
                      folders={getValidParentFoldersForEdit(
                        bookmarkTree.folders,
                        folderModal.folder.id
                      )}
                      value={folderParentInput}
                      onChange={(nextVal) => {
                        setFolderParentInput(nextVal);
                        if (folderModalErr) setFolderModalErr(null);
                      }}
                    />
                  </div>
                )}
                {folderModalErr && (
                  <div style={{ color: 'var(--danger)', fontSize: 12 }}>
                    {folderModalErr}
                  </div>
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
        </div>
      )}

      {/* Properties Modal */}
      {propertiesModal && (
        <div className="modal-backdrop" onClick={() => setPropertiesModal(null)}>
          <div
            className="modal-card"
            style={{ width: 'min(480px, 92vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Info size={15} />
                <span>{t('smPropertiesTitle')}</span>
              </div>
              <button className="icon-btn" onClick={() => setPropertiesModal(null)}>
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              {propertiesModal.kind === 'bookmark' && propertiesModal.bookmark && (() => {
                const bm = propertiesModal.bookmark;
                const pathNames = getFolderBreadcrumb(
                  bookmarkTree.folders,
                  bm.folder_id
                ).map((f) => f.name);
                return (
                  <dl className="sm-props-grid">
                    <dt>{t('smColName')}</dt>
                    <dd>{bm.name}</dd>
                    <dt>{t('fieldSaveFolder')}</dt>
                    <dd>{pathNames.length ? pathNames.join(' / ') : t('root')}</dd>
                    <dt>{t('smColProtocol')}</dt>
                    <dd>{bm.protocol.toUpperCase()}</dd>
                    {bm.host && (
                      <>
                        <dt>{t('smColHost')}</dt>
                        <dd>{bm.host}</dd>
                      </>
                    )}
                    {bm.port != null && (
                      <>
                        <dt>{t('smColPort')}</dt>
                        <dd>{bm.port}</dd>
                      </>
                    )}
                    {bm.username && (
                      <>
                        <dt>{t('smColUsername')}</dt>
                        <dd>{bm.username}</dd>
                      </>
                    )}
                    <dt>{t('fieldAuthMethod')}</dt>
                    <dd>{bm.auth_type ?? '—'}</dd>
                    {bm.key_path && (
                      <>
                        <dt>{t('fieldPrivateKeyPath')}</dt>
                        <dd>{bm.key_path}</dd>
                      </>
                    )}
                    <dt>{t('fieldEncoding')}</dt>
                    <dd>{bm.encoding ?? 'utf-8'}</dd>
                    <dt className="sm-props-dt-multiline">
                      <span>{t('smKeepaliveLabel')}</span>
                      <span className="sm-props-sub">{t('smKeepaliveUnit')}</span>
                    </dt>
                    <dd>
                      {bm.keepalive_interval_secs != null
                        ? `${bm.keepalive_interval_secs}s`
                        : '—'}
                    </dd>
                    {bm.startup_command && (
                      <>
                        <dt>{t('fieldStartupCommand')}</dt>
                        <dd>{bm.startup_command}</dd>
                      </>
                    )}
                    {bm.notes && (
                      <>
                        <dt>{t('smNotesLabel')}</dt>
                        <dd>{bm.notes}</dd>
                      </>
                    )}
                    <dt>{t('smColModified')}</dt>
                    <dd>{formatBookmarkModifiedDate(bm.updated_at)}</dd>
                  </dl>
                );
              })()}

              {propertiesModal.kind === 'folder' && propertiesModal.folder && (() => {
                const f = propertiesModal.folder;
                const stats = computeFolderStats(
                  bookmarkTree.folders,
                  bookmarkTree.bookmarks,
                  f.id
                );
                const pathNames = getFolderBreadcrumb(
                  bookmarkTree.folders,
                  f.id
                ).map((item) => item.name);
                return (
                  <dl className="sm-props-grid">
                    <dt>{t('smColName')}</dt>
                    <dd>{f.name}</dd>
                    <dt>{t('smPathLabel')}</dt>
                    <dd>{pathNames.join(' / ')}</dd>
                    <dt>{t('smDepthLabel')}</dt>
                    <dd>{stats.depth}</dd>
                    <dt>{t('smSubfoldersLabel')}</dt>
                    <dd>
                      {stats.directSubfolders} / {stats.totalSubfolders}
                    </dd>
                    <dt>{t('smSessionsLabel')}</dt>
                    <dd>
                      {stats.directSessions} / {stats.totalSessions}
                    </dd>
                    <dt>{t('smColModified')}</dt>
                    <dd>{formatBookmarkModifiedDate(f.updated_at)}</dd>
                  </dl>
                );
              })()}

              {propertiesModal.kind === 'multi' && (
                <dl className="sm-props-grid">
                  <dt>{t('smSubfoldersLabel')}</dt>
                  <dd>{propertiesModal.folderCount ?? 0}</dd>
                  <dt>{t('smSessionsLabel')}</dt>
                  <dd>{propertiesModal.bookmarkCount ?? 0}</dd>
                </dl>
              )}
            </div>
            <div className="modal-footer">
              {propertiesModal.kind === 'bookmark' && propertiesModal.bookmark && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const bm = propertiesModal.bookmark!;
                    setPropertiesModal(null);
                    openQuickConnect(bm);
                  }}
                >
                  {t('edit')}
                </button>
              )}
              {propertiesModal.kind === 'folder' && propertiesModal.folder && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const f = propertiesModal.folder!;
                    setPropertiesModal(null);
                    openRenameFolder(f);
                  }}
                >
                  {t('renameFolder')}
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={() => setPropertiesModal(null)}
              >
                {t('close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-delete confirmation */}
      {multiDeleteTargets && (
        <div
          className="modal-backdrop"
          onClick={() => setMultiDeleteTargets(null)}
        >
          <div
            className="modal-card"
            style={{ width: 'min(420px, 92vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>{t('confirmDeleteTitle')}</span>
              <button
                className="icon-btn"
                onClick={() => setMultiDeleteTargets(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, lineHeight: 1.5 }}>
                {t('smConfirmMultiDelete', {
                  folders: multiDeleteTargets.folders.length,
                  sessions: multiDeleteTargets.bookmarks.length,
                })}
              </p>
            </div>
            <div className="modal-footer">
              <button
                className="btn-secondary"
                onClick={() => setMultiDeleteTargets(null)}
              >
                {t('cancel')}
              </button>
              <button
                className="btn-danger"
                onClick={() => void handleConfirmMultiDelete()}
              >
                {t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      <QuickConnectModal
        sessionManagerMode
        onSessionManagerConnect={(bmId) => void handleConnectIds([bmId])}
      />
      <ConfirmDeleteModal />
    </div>
  );
};

import type { Bookmark, BookmarkPosition, Folder, FolderPosition } from '../types';

export type SessionManagerSortKey =
  | 'name'
  | 'host'
  | 'username'
  | 'protocol'
  | 'port'
  | 'updated_at';

export type SessionManagerSortDir = 'asc' | 'desc';

export type SessionManagerRow =
  | {
      kind: 'folder';
      key: string;
      id: string;
      name: string;
      folder: Folder;
      host: '';
      username: '';
      protocol: '';
      port: null;
      updated_at: number | null;
    }
  | {
      kind: 'bookmark';
      key: string;
      id: string;
      name: string;
      bookmark: Bookmark;
      host: string;
      username: string;
      protocol: string;
      port: number | null;
      updated_at: number | null;
    };

export function makeFolderRowKey(id: string): string {
  return `folder:${id}`;
}

export function makeBookmarkRowKey(id: string): string {
  return `bookmark:${id}`;
}

/**
 * Formats a Unix epoch timestamp (seconds) as `YYYY-MM-DD HH:mm` in local time,
 * or `—` when unavailable.
 */
export function formatBookmarkModifiedDate(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '—';
  const date = new Date(ts * 1000);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Returns the ordered ancestor chain from root to `folderId` (inclusive).
 */
export function getFolderBreadcrumb(
  folders: readonly Folder[],
  folderId: string | null
): Folder[] {
  if (!folderId) return [];
  const map = new Map<string, Folder>();
  for (const f of folders) map.set(f.id, f);

  const chain: Folder[] = [];
  const seen = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const node = map.get(cur);
    if (!node) break;
    chain.unshift(node);
    cur = node.parent_id ?? null;
  }
  return chain;
}

/**
 * Computes depth (1-based) and direct/recursive subfolder & session counts for a folder.
 */
export function computeFolderStats(
  folders: readonly Folder[],
  bookmarks: readonly Bookmark[],
  folderId: string
): {
  depth: number;
  directSubfolders: number;
  totalSubfolders: number;
  directSessions: number;
  totalSessions: number;
} {
  const depth = getFolderBreadcrumb(folders, folderId).length;
  const childrenByParent = new Map<string, string[]>();
  for (const f of folders) {
    if (f.parent_id) {
      const list = childrenByParent.get(f.parent_id) ?? [];
      list.push(f.id);
      childrenByParent.set(f.parent_id, list);
    }
  }
  const directSubfolders = (childrenByParent.get(folderId) ?? []).length;
  const allSubfolderIds = new Set<string>();
  const queue: string[] = [...(childrenByParent.get(folderId) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (allSubfolderIds.has(id)) continue;
    allSubfolderIds.add(id);
    for (const kid of childrenByParent.get(id) ?? []) {
      queue.push(kid);
    }
  }
  const directSessions = bookmarks.filter((b) => b.folder_id === folderId).length;
  const totalSessions = bookmarks.filter(
    (b) => b.folder_id === folderId || (b.folder_id !== null && allSubfolderIds.has(b.folder_id))
  ).length;
  return {
    depth,
    directSubfolders,
    totalSubfolders: allSubfolderIds.size,
    directSessions,
    totalSessions,
  };
}

function getBookmarkDisplayProtocol(bm: Bookmark): string {
  const proto = bm.protocol as string;
  if (proto === 'ftp') {
    if (bm.ftp_tls_mode === 'implicit') return 'FTPS';
    if (bm.ftp_tls_mode === 'explicit') return 'FTPES';
    return 'FTP';
  }
  if (proto === 'ftps') return 'FTPS';
  if (proto === 'local_pty') return 'LOCAL';
  return proto.toUpperCase();
}

/**
 * Resolves the rows displayed in the Session Manager right-hand table.
 * When `searchQuery` is non-empty, matches across all folders and bookmarks globally.
 */
export function resolveSessionManagerRows(
  folders: readonly Folder[],
  bookmarks: readonly Bookmark[],
  currentFolderId: string | null,
  searchQuery: string
): SessionManagerRow[] {
  const q = searchQuery.trim().toLowerCase();
  const matchingFolders = q
    ? folders.filter((f) => f.name.toLowerCase().includes(q))
    : folders.filter((f) => (f.parent_id ?? null) === currentFolderId);

  const matchingBookmarks = q
    ? bookmarks.filter((bm) => {
        const proto = getBookmarkDisplayProtocol(bm);
        const hay = [
          bm.name,
          bm.host ?? '',
          bm.username ?? '',
          proto,
          bm.port ? String(bm.port) : '',
          bm.notes ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : bookmarks.filter((bm) => (bm.folder_id ?? null) === currentFolderId);

  const rows: SessionManagerRow[] = [];
  for (const folder of matchingFolders) {
    rows.push({
      kind: 'folder',
      key: makeFolderRowKey(folder.id),
      id: folder.id,
      name: folder.name,
      folder,
      host: '',
      username: '',
      protocol: '',
      port: null,
      updated_at: folder.updated_at ?? null,
    });
  }
  for (const bm of matchingBookmarks) {
    rows.push({
      kind: 'bookmark',
      key: makeBookmarkRowKey(bm.id),
      id: bm.id,
      name: bm.name,
      bookmark: bm,
      host: bm.host ?? '',
      username: bm.username ?? '',
      protocol: getBookmarkDisplayProtocol(bm),
      port: bm.port ?? null,
      updated_at: bm.updated_at ?? null,
    });
  }
  return rows;
}

/**
 * Sorts Session Manager rows keeping folders grouped above sessions.
 * When `sortKey` is null, sorts by manual `sort_order ASC, name ASC`.
 */
export function sortSessionManagerItems(
  rows: readonly SessionManagerRow[],
  sortKey: SessionManagerSortKey | null,
  sortDir: SessionManagerSortDir
): SessionManagerRow[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1;
    }
    if (sortKey === null) {
      const orderA =
        a.kind === 'folder' ? a.folder.sort_order ?? 0 : a.bookmark.sort_order ?? 0;
      const orderB =
        b.kind === 'folder' ? b.folder.sort_order ?? 0 : b.bookmark.sort_order ?? 0;
      if (orderA !== orderB) {
        return orderA - orderB;
      }
      return a.name.localeCompare(b.name);
    }
    let cmp = 0;
    switch (sortKey) {
      case 'name':
        cmp = a.name.localeCompare(b.name);
        break;
      case 'host':
        cmp = a.host.localeCompare(b.host);
        break;
      case 'username':
        cmp = a.username.localeCompare(b.username);
        break;
      case 'protocol':
        cmp = a.protocol.localeCompare(b.protocol);
        break;
      case 'port':
        cmp = (a.port ?? -1) - (b.port ?? -1);
        break;
      case 'updated_at':
        cmp = (a.updated_at ?? 0) - (b.updated_at ?? 0);
        break;
    }
    if (cmp === 0) {
      cmp = a.name.localeCompare(b.name);
    }
    return cmp * dir;
  });
}

export const MAX_FOLDER_DEPTH = Infinity;

/**
 * Returns the 1-based depth of a folder, or 0 for Root (`null`).
 */
export function getFolderDepth(
  folders: readonly Folder[],
  folderId: string | null
): number {
  return getFolderBreadcrumb(folders, folderId).length;
}

/**
 * Returns true if `candidateId` is a strict descendant of `ancestorId`.
 */
export function isDescendantFolder(
  folders: readonly Folder[],
  ancestorId: string,
  candidateId: string
): boolean {
  const map = new Map<string, Folder>();
  for (const f of folders) map.set(f.id, f);

  const visited = new Set<string>();
  let cur: string | null = map.get(candidateId)?.parent_id ?? null;
  while (cur && !visited.has(cur)) {
    if (cur === ancestorId) return true;
    visited.add(cur);
    cur = map.get(cur)?.parent_id ?? null;
  }
  return false;
}

/**
 * Computes the height of the subtree rooted at `folderId` (1 for a leaf folder).
 */
export function getFolderSubtreeHeight(
  folders: readonly Folder[],
  folderId: string
): number {
  const childrenByParent = new Map<string, Folder[]>();
  for (const f of folders) {
    if (f.parent_id) {
      const list = childrenByParent.get(f.parent_id) ?? [];
      list.push(f);
      childrenByParent.set(f.parent_id, list);
    }
  }

  const walk = (id: string, visited: Set<string>): number => {
    if (visited.has(id)) return 0;
    visited.add(id);
    const kids = childrenByParent.get(id) ?? [];
    if (kids.length === 0) return 1;
    let maxChild = 0;
    for (const kid of kids) {
      maxChild = Math.max(maxChild, walk(kid.id, visited));
    }
    return 1 + maxChild;
  };

  return walk(folderId, new Set<string>());
}

/**
 * Returns whether `draggedFolderId` can be placed under `targetParentId`
 * without creating a cycle. Folder nesting depth is unlimited.
 */
export function canMoveFolderToParent(
  folders: readonly Folder[],
  draggedFolderId: string,
  targetParentId: string | null
): boolean {
  if (draggedFolderId === targetParentId) return false;
  if (
    targetParentId &&
    isDescendantFolder(folders, draggedFolderId, targetParentId)
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves the nearest surviving ancestor folder ID after deleting the active folder
 * (e.g. `test1 -> test2 -> test3` deleting `test3` lands in `test2`).
 */
export function resolveFallbackFolderAfterDeletion(
  prevBreadcrumbIds: readonly string[],
  remainingFolders: readonly Folder[]
): string | null {
  const existing = new Set(remainingFolders.map((f) => f.id));
  for (let i = prevBreadcrumbIds.length - 1; i >= 0; i -= 1) {
    const candidate = prevBreadcrumbIds[i];
    if (existing.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Returns folders eligible to be chosen as the new parent when editing a folder.
 * Excludes the folder itself and its descendants to prevent cycles.
 */
export function getValidParentFoldersForEdit(
  folders: readonly Folder[],
  editingFolderId: string
): Folder[] {
  return folders.filter((f) =>
    canMoveFolderToParent(folders, editingFolderId, f.id)
  );
}

export interface SessionManagerDragPayload {
  folderIds: string[];
  bookmarkIds: string[];
}

export type SessionManagerDropTarget =
  | { kind: 'folder'; folderId: string; position: 'before' | 'inside' | 'after' }
  | { kind: 'bookmark'; bookmarkId: string; position: 'before' | 'after' }
  | { kind: 'container'; folderId: string | null };

export type SessionManagerDropResult =
  | {
      ok: true;
      folders: FolderPosition[];
      bookmarks: BookmarkPosition[];
      isReorder: boolean;
    }
  | {
      ok: false;
      reason: 'noop' | 'invalid_hierarchy' | 'max_depth';
    };

function sortByOrderThenName<T extends { sort_order?: number; name: string }>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => {
    const oa = a.sort_order ?? 0;
    const ob = b.sort_order ?? 0;
    return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
  });
}

function validateFolderMoves(
  folders: readonly Folder[],
  draggedFolders: readonly Folder[],
  destParentId: string | null
): 'ok' | 'invalid_hierarchy' | 'max_depth' {
  for (const f of draggedFolders) {
    if (
      f.id === destParentId ||
      (destParentId !== null && isDescendantFolder(folders, f.id, destParentId))
    ) {
      return 'invalid_hierarchy';
    }
  }
  return 'ok';
}

/**
 * Computes `FolderPosition[]` and `BookmarkPosition[]` updates for a
 * Session Manager drag-and-drop move or reorder operation.
 */
export function computeSessionManagerDropReorder(
  folders: readonly Folder[],
  bookmarks: readonly Bookmark[],
  payload: SessionManagerDragPayload,
  target: SessionManagerDropTarget
): SessionManagerDropResult {
  const folderById = new Map<string, Folder>();
  for (const f of folders) folderById.set(f.id, f);
  const bookmarkById = new Map<string, Bookmark>();
  for (const b of bookmarks) bookmarkById.set(b.id, b);

  // Deduplicate and preserve visual sort order
  const rawFolderIdSet = new Set(
    payload.folderIds.filter((id) => folderById.has(id))
  );
  // Prune dragged folders whose ancestor is also dragged
  const effectiveFolderIds = [...rawFolderIdSet].filter((id) => {
    for (const candidateAncestor of rawFolderIdSet) {
      if (candidateAncestor !== id && isDescendantFolder(folders, candidateAncestor, id)) {
        return false;
      }
    }
    return true;
  });
  const draggedFolders = sortByOrderThenName(
    effectiveFolderIds.map((id) => folderById.get(id)!)
  );
  const draggedFolderIdSet = new Set(draggedFolders.map((f) => f.id));

  const uniqueBmIds = [...new Set(payload.bookmarkIds.filter((id) => bookmarkById.has(id)))];
  const draggedBookmarks = sortByOrderThenName(
    uniqueBmIds.map((id) => bookmarkById.get(id)!)
  );
  const draggedBmIdSet = new Set(draggedBookmarks.map((b) => b.id));

  if (draggedFolders.length === 0 && draggedBookmarks.length === 0) {
    return { ok: false, reason: 'noop' };
  }

  const handleContainerDrop = (
    destFolderId: string | null
  ): SessionManagerDropResult => {
    const check = validateFolderMoves(folders, draggedFolders, destFolderId);
    if (check !== 'ok') {
      return { ok: false, reason: check };
    }

    const anyFolderMoves = draggedFolders.some(
      (f) => (f.parent_id ?? null) !== destFolderId
    );
    const anyBmMoves = draggedBookmarks.some(
      (b) => (b.folder_id ?? null) !== destFolderId
    );
    if (!anyFolderMoves && !anyBmMoves) {
      return { ok: false, reason: 'noop' };
    }

    const folderPositions: FolderPosition[] = [];
    if (draggedFolders.length > 0 && anyFolderMoves) {
      const siblings = sortByOrderThenName(
        folders.filter(
          (f) => (f.parent_id ?? null) === destFolderId && !draggedFolderIdSet.has(f.id)
        )
      );
      [...siblings, ...draggedFolders].forEach((f, idx) => {
        folderPositions.push({ id: f.id, parent_id: destFolderId, sort_order: idx });
      });
    }

    const bookmarkPositions: BookmarkPosition[] = [];
    if (draggedBookmarks.length > 0 && anyBmMoves) {
      const siblings = sortByOrderThenName(
        bookmarks.filter(
          (b) => (b.folder_id ?? null) === destFolderId && !draggedBmIdSet.has(b.id)
        )
      );
      [...siblings, ...draggedBookmarks].forEach((b, idx) => {
        bookmarkPositions.push({ id: b.id, folder_id: destFolderId, sort_order: idx });
      });
    }

    return {
      ok: true,
      folders: folderPositions,
      bookmarks: bookmarkPositions,
      isReorder: false,
    };
  };

  if (target.kind === 'container') {
    return handleContainerDrop(target.folderId);
  }

  if (target.kind === 'folder') {
    const targetFolder = folderById.get(target.folderId);
    if (!targetFolder) return { ok: false, reason: 'noop' };

    if (target.position === 'inside') {
      return handleContainerDrop(targetFolder.id);
    }

    if (draggedFolderIdSet.has(targetFolder.id)) {
      return { ok: false, reason: 'noop' };
    }

    const destParentId = targetFolder.parent_id ?? null;
    const check = validateFolderMoves(folders, draggedFolders, destParentId);
    if (check !== 'ok') {
      return { ok: false, reason: check };
    }

    const folderPositions: FolderPosition[] = [];
    if (draggedFolders.length > 0) {
      const siblings = sortByOrderThenName(
        folders.filter(
          (f) => (f.parent_id ?? null) === destParentId && !draggedFolderIdSet.has(f.id)
        )
      );
      const targetIdx = siblings.findIndex((f) => f.id === targetFolder.id);
      const insertAt =
        targetIdx === -1
          ? siblings.length
          : target.position === 'before'
            ? targetIdx
            : targetIdx + 1;
      siblings.splice(insertAt, 0, ...draggedFolders);
      siblings.forEach((f, idx) => {
        folderPositions.push({ id: f.id, parent_id: destParentId, sort_order: idx });
      });
    }

    const bookmarkPositions: BookmarkPosition[] = [];
    if (draggedBookmarks.length > 0) {
      const siblings = sortByOrderThenName(
        bookmarks.filter(
          (b) => (b.folder_id ?? null) === destParentId && !draggedBmIdSet.has(b.id)
        )
      );
      [...siblings, ...draggedBookmarks].forEach((b, idx) => {
        bookmarkPositions.push({ id: b.id, folder_id: destParentId, sort_order: idx });
      });
    }

    return {
      ok: true,
      folders: folderPositions,
      bookmarks: bookmarkPositions,
      isReorder: draggedFolders.length > 0,
    };
  }

  // target.kind === 'bookmark'
  const targetBm = bookmarkById.get(target.bookmarkId);
  if (!targetBm) return { ok: false, reason: 'noop' };
  if (draggedBmIdSet.has(targetBm.id)) {
    return { ok: false, reason: 'noop' };
  }

  const destFolderId = targetBm.folder_id ?? null;
  if (draggedFolders.length > 0) {
    const check = validateFolderMoves(folders, draggedFolders, destFolderId);
    if (check !== 'ok') {
      return { ok: false, reason: check };
    }
  }

  const bookmarkPositions: BookmarkPosition[] = [];
  if (draggedBookmarks.length > 0) {
    const siblings = sortByOrderThenName(
      bookmarks.filter(
        (b) => (b.folder_id ?? null) === destFolderId && !draggedBmIdSet.has(b.id)
      )
    );
    const targetIdx = siblings.findIndex((b) => b.id === targetBm.id);
    const insertAt =
      targetIdx === -1
        ? siblings.length
        : target.position === 'before'
          ? targetIdx
          : targetIdx + 1;
    siblings.splice(insertAt, 0, ...draggedBookmarks);
    siblings.forEach((b, idx) => {
      bookmarkPositions.push({ id: b.id, folder_id: destFolderId, sort_order: idx });
    });
  }

  const folderPositions: FolderPosition[] = [];
  if (draggedFolders.length > 0) {
    const siblings = sortByOrderThenName(
      folders.filter(
        (f) => (f.parent_id ?? null) === destFolderId && !draggedFolderIdSet.has(f.id)
      )
    );
    [...siblings, ...draggedFolders].forEach((f, idx) => {
      folderPositions.push({ id: f.id, parent_id: destFolderId, sort_order: idx });
    });
  }

  return {
    ok: true,
    folders: folderPositions,
    bookmarks: bookmarkPositions,
    isReorder: draggedBookmarks.length > 0,
  };
}

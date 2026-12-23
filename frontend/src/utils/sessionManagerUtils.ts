import type { Bookmark, Folder } from '../types';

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
 */
export function sortSessionManagerItems(
  rows: readonly SessionManagerRow[],
  sortKey: SessionManagerSortKey,
  sortDir: SessionManagerSortDir
): SessionManagerRow[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1;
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

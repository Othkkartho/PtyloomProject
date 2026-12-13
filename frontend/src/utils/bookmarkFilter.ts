import type { Bookmark, Folder } from '../types';

export type BookmarkProtocolFilter =
  | 'all'
  | 'ssh'
  | 'ftp'
  | 'db'
  | 'local_pty'
  | 'telnet'
  | 'serial';

export function matchesProtocolCategory(
  bookmark: Pick<Bookmark, 'protocol'>,
  filter: BookmarkProtocolFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'ftp') {
    return (
      bookmark.protocol === 'ftp' ||
      bookmark.protocol === 'ftps' ||
      bookmark.protocol === 'tftp'
    );
  }
  if (filter === 'db') {
    return bookmark.protocol === 'database';
  }
  return bookmark.protocol === filter;
}

export function matchesBookmarkFilter(
  bookmark: Pick<
    Bookmark,
    'name' | 'host' | 'protocol' | 'db_engine' | 'db_name' | 'db_file_path'
  >,
  protocolFilter: BookmarkProtocolFilter,
  searchQuery: string
): boolean {
  if (!matchesProtocolCategory(bookmark, protocolFilter)) {
    return false;
  }
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;

  return (
    bookmark.name.toLowerCase().includes(q) ||
    (bookmark.host ?? '').toLowerCase().includes(q) ||
    bookmark.protocol.toLowerCase().includes(q) ||
    (bookmark.db_engine ?? '').toLowerCase().includes(q) ||
    (bookmark.db_name ?? '').toLowerCase().includes(q) ||
    (bookmark.db_file_path ?? '').toLowerCase().includes(q)
  );
}

export function getVisibleFolderIds(
  folders: Array<Pick<Folder, 'id' | 'parent_id'>>,
  matchingBookmarks: Array<Pick<Bookmark, 'folder_id'>>,
  hasActiveFilter: boolean
): Set<string> | null {
  if (!hasActiveFilter) return null;

  const parentMap = new Map<string, string | null>();
  for (const folder of folders) {
    parentMap.set(folder.id, folder.parent_id ?? null);
  }

  const visible = new Set<string>();
  for (const bm of matchingBookmarks) {
    let cur = bm.folder_id ?? null;
    const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur)) break;
      seen.add(cur);
      visible.add(cur);
      cur = parentMap.get(cur) ?? null;
    }
  }
  return visible;
}

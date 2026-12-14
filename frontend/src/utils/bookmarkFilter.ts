import type { Bookmark, Folder } from '../types';

export type BookmarkProtocolFilter =
  | 'all'
  | 'ssh'
  | 'ftp'
  | 'db'
  | 'local_pty'
  | 'telnet'
  | 'serial';

export const PROTOCOL_FILTER_ORDER: BookmarkProtocolFilter[] = [
  'ssh',
  'ftp',
  'db',
  'local_pty',
  'telnet',
  'serial',
];

export function getProtocolFilterCategory(
  bookmark: Pick<Bookmark, 'protocol'>
): BookmarkProtocolFilter | null {
  const raw = bookmark.protocol as string;
  if (raw === 'ftp' || raw === 'ftps') {
    return 'ftp';
  }
  if (raw === 'database') {
    return 'db';
  }
  if (
    raw === 'ssh' ||
    raw === 'local_pty' ||
    raw === 'telnet' ||
    raw === 'serial'
  ) {
    return raw;
  }
  return null;
}

export function getAvailableProtocolFilters(
  bookmarks: Array<Pick<Bookmark, 'protocol'>>
): BookmarkProtocolFilter[] {
  const present = new Set<BookmarkProtocolFilter>();
  for (const bm of bookmarks) {
    const category = getProtocolFilterCategory(bm);
    if (category) {
      present.add(category);
    }
  }
  if (present.size === 0) {
    return [];
  }
  return ['all', ...PROTOCOL_FILTER_ORDER.filter((cat) => present.has(cat))];
}

export function matchesProtocolCategory(
  bookmark: Pick<Bookmark, 'protocol'>,
  filter: BookmarkProtocolFilter
): boolean {
  if (filter === 'all') return true;
  return getProtocolFilterCategory(bookmark) === filter;
}

export function matchesBookmarkFilter(
  bookmark: Pick<
    Bookmark,
    'name' | 'host' | 'protocol' | 'ftp_tls_mode' | 'db_engine' | 'db_name' | 'db_file_path'
  >,
  protocolFilter: BookmarkProtocolFilter,
  searchQuery: string
): boolean {
  if (!matchesProtocolCategory(bookmark, protocolFilter)) {
    return false;
  }
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;

  const ftpSubLabel =
    (bookmark.protocol as string) === 'ftp' || (bookmark.protocol as string) === 'ftps'
      ? bookmark.ftp_tls_mode === 'implicit'
        ? 'ftps'
        : bookmark.ftp_tls_mode === 'explicit'
          ? 'ftpes'
          : 'ftp'
      : '';

  return (
    bookmark.name.toLowerCase().includes(q) ||
    (bookmark.host ?? '').toLowerCase().includes(q) ||
    bookmark.protocol.toLowerCase().includes(q) ||
    ftpSubLabel.includes(q) ||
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

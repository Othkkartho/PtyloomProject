import type { Bookmark } from '../types';

export function bookmarkNeedsPasswordPrompt(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id' | 'db_engine'>
): boolean {
  if (bookmark.protocol === 'ssh') {
    const authType = bookmark.auth_type ?? 'password';
    return authType === 'password' && !bookmark.credential_id;
  }
  if (bookmark.protocol === 'ftp' || bookmark.protocol === 'ftps') {
    const authType = bookmark.auth_type ?? 'password';
    return authType === 'password' && !bookmark.credential_id;
  }
  if (bookmark.protocol === 'database') {
    if ((bookmark.db_engine ?? 'postgresql') === 'sqlite') {
      return false;
    }
    const authType = bookmark.auth_type ?? 'password';
    return authType === 'password' && !bookmark.credential_id;
  }
  return false;
}

export function shouldAutoSaveBookmarkPassword(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id' | 'db_engine'>,
  enteredPassword: string,
  connected: boolean
): boolean {
  if (!connected || !enteredPassword) return false;
  return bookmarkNeedsPasswordPrompt(bookmark);
}

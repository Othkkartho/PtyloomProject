import type { Bookmark } from '../types';

export function bookmarkNeedsPasswordPrompt(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>
): boolean {
  if (bookmark.protocol !== 'ssh') return false;
  const authType = bookmark.auth_type ?? 'password';
  return authType === 'password' && !bookmark.credential_id;
}

export function shouldAutoSaveBookmarkPassword(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>,
  enteredPassword: string,
  connected: boolean
): boolean {
  if (!connected || !enteredPassword) return false;
  return bookmarkNeedsPasswordPrompt(bookmark);
}

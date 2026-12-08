import type { Bookmark } from '../types';

export function bookmarkNeedsPasswordPrompt(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>
): boolean {
  if (bookmark.protocol !== 'ssh') return false;
  const authType = bookmark.auth_type ?? 'password';
  return authType === 'password' && !bookmark.credential_id;
}

import type { Bookmark } from '../types';

export function bookmarkNeedsPasswordPrompt(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>
): boolean {
  const protocol = bookmark.protocol as string;
  if (protocol === 'ssh' || protocol === 'ftp' || protocol === 'ftps') {
    const authType = bookmark.auth_type ?? 'password';
    return authType === 'password' && !bookmark.credential_id;
  }
  return false;
}

export function shouldAutoSaveBookmarkPassword(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>,
  enteredPassword: string,
  connected: boolean
): boolean {
  if (!connected || !enteredPassword) return false;
  return bookmarkNeedsPasswordPrompt(bookmark);
}

export function extractPrivateKeyFileName(keyPath: string): string {
  const normalized = keyPath.trim().replace(/[\\/]+$/, '');
  if (!normalized) return '';
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] ?? normalized;
}

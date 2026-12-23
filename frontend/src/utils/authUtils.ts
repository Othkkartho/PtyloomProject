import type { Bookmark } from '../types';

export function bookmarkSupportsSavedPassword(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type'>
): boolean {
  const protocol = bookmark.protocol as string;
  if (protocol === 'ssh' || protocol === 'ftp' || protocol === 'ftps') {
    const authType = bookmark.auth_type ?? 'password';
    return authType === 'password';
  }
  if (protocol === 'telnet') {
    return bookmark.auth_type === 'password';
  }
  return false;
}

export function bookmarkNeedsPasswordPrompt(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>
): boolean {
  return bookmarkSupportsSavedPassword(bookmark) && !bookmark.credential_id;
}

export function shouldAutoSaveBookmarkPassword(
  bookmark: Pick<Bookmark, 'protocol' | 'auth_type' | 'credential_id'>,
  enteredPassword: string,
  connected: boolean,
  overwriteExisting = false
): boolean {
  if (!connected || !enteredPassword) return false;
  if (overwriteExisting) {
    return bookmarkSupportsSavedPassword(bookmark);
  }
  return bookmarkNeedsPasswordPrompt(bookmark);
}

const AUTH_ERROR_PATTERNS = [
  'ssh authentication failed',
  'ftp authentication failed',
  'authentication failed',
  'auth failed',
  'login incorrect',
  'login or password',
  'login failed',
  'not logged in',
  'invalid credentials',
  'incorrect password',
  'wrong password',
  'bad password',
  'permission denied',
];

export function isAuthenticationError(
  message: string | null | undefined
): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  if (AUTH_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return true;
  }
  return /\b530\b/.test(lower);
}

export function extractPrivateKeyFileName(keyPath: string): string {
  const normalized = keyPath.trim().replace(/[\\/]+$/, '');
  if (!normalized) return '';
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] ?? normalized;
}

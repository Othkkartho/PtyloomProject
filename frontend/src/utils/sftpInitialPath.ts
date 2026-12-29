/**
 * Helpers for resolving the active terminal's working directory and mapping it
 * to an initial SFTP remote directory.
 */

export function expandRemoteInitialCwd(
  detectedCwd: string | null | undefined,
  homeDir: string
): string | null {
  const raw = (detectedCwd ?? '').trim();
  if (!raw) return null;

  const baseHome = (homeDir ?? '').trim().replace(/\/+$/, '') || '/';
  if (raw === '~') {
    return baseHome;
  }
  if (raw.startsWith('~/')) {
    const rest = raw.slice(2).replace(/^\/+/, '');
    if (!rest) return baseHome;
    return baseHome === '/' ? `/${rest}` : `${baseHome}/${rest}`;
  }
  if (raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw)) {
    return raw;
  }
  return null;
}

export function resolveInitialRemoteDir(
  initialRemotePath: string | null | undefined,
  lastPath: string | null | undefined,
  homeDir: string
): string {
  const baseHome = (homeDir ?? '').trim() || '/';
  const expanded = expandRemoteInitialCwd(initialRemotePath, baseHome);
  if (expanded) return expanded;

  const trimmedLast = (lastPath ?? '').trim();
  if (trimmedLast) return trimmedLast;

  return baseHome;
}

/**
 * Extracts a working directory path from common SSH shell prompt lines when
 * the remote shell does not emit OSC 7 or terminal title updates.
 */
export function extractCwdFromPromptLine(line: string): string | null {
  const trimmed = (line ?? '').trim();
  if (!trimmed) return null;

  // Strip trailing prompt sigils and whitespace (e.g. "$", "#", "%", ">")
  const withoutSigil = trimmed.replace(/\s*[$#%>]\s*$/, '').trim();
  if (!withoutSigil) return null;

  // Bracketed prompt: [user@host /etc/nginx] or [user@host ~/app]
  const bracketMatch = withoutSigil.match(/\[[^\s@\]]+@[^\s\]]+\s+([^\]]+)\]$/);
  if (bracketMatch) {
    const candidate = bracketMatch[1].trim();
    if (candidate === '~' || candidate.startsWith('~/') || candidate.startsWith('/')) {
      return candidate;
    }
  }

  // Standard colon prompt: user@host:/var/www/app or user@host:~/projects
  const colonMatch = withoutSigil.match(/[^\s@]+@[^\s:]+:((?:~|\/)[^\s]*)$/);
  if (colonMatch) {
    return colonMatch[1].trim();
  }

  // Space-separated prompt: root@box /opt/app
  const spaceMatch = withoutSigil.match(/[^\s@]+@[^\s]+\s+((?:~|\/)[^\s]*)$/);
  if (spaceMatch) {
    return spaceMatch[1].trim();
  }

  return null;
}

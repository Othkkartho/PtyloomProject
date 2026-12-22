export function normalizeLocalPath(path: string, sep: string): string {
  const trimmed = path.trim();
  if (!trimmed) return sep === '\\' ? 'C:\\' : '/';
  if (sep === '\\') {
    const withBackslashes = trimmed.replace(/\//g, '\\');
    const driveOnly = /^([A-Za-z]):\\?$/.exec(withBackslashes);
    if (driveOnly) {
      return `${driveOnly[1].toUpperCase()}:\\`;
    }
    const driveNormalized = withBackslashes.replace(
      /^([A-Za-z]):/,
      (_, drive: string) => `${drive.toUpperCase()}:`
    );
    return driveNormalized.replace(/\\+$/, '');
  }
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized || '/';
}

export function normalizeLocalTreeKey(path: string, sep: string): string {
  const norm = normalizeLocalPath(path, sep);
  return sep === '\\' ? norm.toLowerCase() : norm;
}

export function normalizeRemotePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === '.') return '.';
  const normalized = trimmed
    .replace(/\\/g, '/')
    .replace(/^([A-Za-z]):/, (_, drive: string) => `${drive.toUpperCase()}:`);
  if (/^[A-Za-z]:\/?$/.test(normalized)) {
    return `${normalized[0].toUpperCase()}:/`;
  }
  const stripped = normalized.replace(/\/+$/, '');
  return stripped || '/';
}

export function buildInitialLocalDirCandidates(
  lastLocalDir: string | null | undefined,
  defaultLocalDir: string | null | undefined,
  homeDir: string,
  sep: string
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of [lastLocalDir, defaultLocalDir, homeDir]) {
    const trimmed = raw?.trim() ?? '';
    if (!trimmed) continue;
    const norm = normalizeLocalPath(trimmed, sep);
    const key = normalizeLocalTreeKey(norm, sep);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(norm);
  }
  return result;
}

export function getSftpSessionStorageKey(tab: {
  bookmarkId?: string | null;
  transferProtocol?: string;
  hostLabel?: string;
}): string {
  const bookmarkId = tab.bookmarkId?.trim();
  if (bookmarkId) {
    return `bookmark:${bookmarkId}`;
  }
  const proto = (tab.transferProtocol || 'sftp').toLowerCase();
  const host = (tab.hostLabel || '').trim().toLowerCase();
  return `direct:${proto}:${host}`;
}

export function truncatePathMiddleToFit(
  path: string,
  maxWidth: number,
  measureWidth: (text: string) => number
): string {
  const trimmed = path.trim();
  if (!trimmed) return '';
  if (maxWidth <= 0 || measureWidth(trimmed) <= maxWidth) {
    return trimmed;
  }

  const buildCandidate = (keepCount: number): string => {
    const headLen = Math.floor(keepCount / 2);
    const tailLen = keepCount - headLen;
    return `${trimmed.slice(0, headLen)}...${trimmed.slice(trimmed.length - tailLen)}`;
  };

  let low = 2;
  let high = trimmed.length - 1;
  let best: string | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = buildCandidate(mid);
    if (measureWidth(candidate) <= maxWidth) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (best !== null) return best;
  const oneChar = buildCandidate(1);
  if (measureWidth(oneChar) <= maxWidth) return oneChar;
  return '...';
}

export function truncatePathMiddle(path: string, maxLength = 24): string {
  return truncatePathMiddleToFit(path, maxLength, (s) => s.length);
}

export function joinLocalPath(base: string, name: string, sep: string): string {
  const cleanName = name.replace(/^[\\/]+/, '');
  const normBase = normalizeLocalPath(base, sep);
  if (!cleanName) return normBase;
  if (sep === '\\') {
    return normBase.endsWith('\\') ? `${normBase}${cleanName}` : `${normBase}\\${cleanName}`;
  }
  return normBase === '/' ? `/${cleanName}` : `${normBase}/${cleanName}`;
}

export function getLocalParentPath(path: string, sep: string): string | null {
  const norm = normalizeLocalPath(path, sep);
  if (sep === '\\') {
    if (/^[A-Za-z]:\\$/.test(norm)) return null;
    const idx = norm.lastIndexOf('\\');
    if (idx === -1) return null;
    const parent = norm.slice(0, idx);
    if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
    return parent || null;
  }
  if (norm === '/') return null;
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

export function getLocalPathAncestors(path: string, sep: string): string[] {
  const chain: string[] = [];
  let cur: string | null = normalizeLocalPath(path, sep);
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    chain.unshift(cur);
    cur = getLocalParentPath(cur, sep);
  }
  return chain;
}

export function getRemoteRoot(homeDir: string): string {
  const trimmed = homeDir.trim();
  const winDrive = /^\/?([A-Za-z]:)[\\/]/.exec(trimmed);
  if (winDrive) {
    return `${winDrive[1].toUpperCase()}/`;
  }
  return '/';
}

export function joinRemotePath(base: string, name: string): string {
  const cleanName = name.replace(/^\/+/, '');
  const trimmed = base.trim();
  if (!trimmed || trimmed === '.') return cleanName || '.';
  if (!cleanName) return trimmed;
  if (trimmed === '/') return `/${cleanName}`;
  return `${trimmed.replace(/\/+$/, '')}/${cleanName}`;
}

export function getRemoteParentPath(path: string): string | null {
  const trimmed = path.trim();
  if (!trimmed || trimmed === '.' || trimmed === '/') return null;
  const normalized = trimmed.replace(/\\/g, '/');
  if (/^[A-Za-z]:\/?$/.test(normalized)) return null;

  const isWinAbs = /^[A-Za-z]:/.test(normalized);
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= (isWinAbs ? 1 : 0)) {
    return isWinAbs ? `${parts[0]}/` : '/';
  }
  parts.pop();
  if (normalized.startsWith('/')) {
    return `/${parts.join('/')}`;
  }
  if (isWinAbs) {
    return parts.length === 1 ? `${parts[0]}/` : parts.join('/');
  }
  return parts.join('/') || '/';
}

export function getRemotePathAncestors(path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed || trimmed === '.') return [];
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  const normRootAdjusted = /^[A-Za-z]:$/.test(normalized)
    ? `${normalized}/`
    : normalized;
  const chain: string[] = [];
  let cur: string | null = normRootAdjusted;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    chain.unshift(cur);
    cur = getRemoteParentPath(cur);
  }
  return chain;
}

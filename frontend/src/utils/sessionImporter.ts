import type {
  Bookmark,
  BookmarkExportBundle,
  ExportedBookmark,
  Folder,
  ImportMode,
  PortForwardRule,
  ProtocolType,
  SshAuthType,
} from '../types';

export type ImportSourceFormat = 'auto' | 'ptyloom' | 'xshell' | 'putty';

export interface ImportInputFile {
  relativePath: string;
  bytes: Uint8Array;
}

export interface ParsedExternalSession {
  folderSegments: string[];
  name: string;
  protocol: ProtocolType;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  shell?: string | null;
  cwd?: string | null;
  serial_port?: string | null;
  baud_rate?: number | null;
  auth_type?: SshAuthType | null;
  key_path?: string | null;
  encoding?: string | null;
  keepalive_interval_secs?: number | null;
  port_forwards: PortForwardRule[];
  notes: string;
}

export interface ParsedExternalImportResult {
  bundle: BookmarkExportBundle;
  detectedSource: 'ptyloom' | 'xshell' | 'putty';
  skippedCount: number;
}

const MAX_FOLDER_DEPTH = 3;

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Decodes a base64 string into a Uint8Array in both browser and Node environments.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function tryDecodeWithLabel(bytes: Uint8Array, encoding: string, fatal = false): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Decodes raw file bytes handling UTF-16 LE/BE (with or without BOM), UTF-8, and legacy ANSI/EUC-KR fallback.
 */
export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return tryDecodeWithLabel(bytes.subarray(2), 'utf-16le') ?? '';
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return tryDecodeWithLabel(bytes.subarray(2), 'utf-16be') ?? '';
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return tryDecodeWithLabel(bytes.subarray(3), 'utf-8') ?? '';
  }

  // Heuristic for BOM-less UTF-16LE (common on Windows exported configs)
  if (bytes.length >= 4 && bytes.length % 2 === 0) {
    let oddZeroes = 0;
    const samplePairs = Math.min(bytes.length / 2, 128);
    for (let i = 0; i < samplePairs; i += 1) {
      if (bytes[i * 2] !== 0 && bytes[i * 2 + 1] === 0) {
        oddZeroes += 1;
      }
    }
    if (samplePairs > 0 && oddZeroes / samplePairs > 0.6) {
      const decoded = tryDecodeWithLabel(bytes, 'utf-16le');
      if (decoded !== null) return decoded;
    }
  }

  const strictUtf8 = tryDecodeWithLabel(bytes, 'utf-8', true);
  if (strictUtf8 !== null) return strictUtf8;

  const eucKr = tryDecodeWithLabel(bytes, 'euc-kr');
  if (eucKr !== null) return eucKr;

  const win1252 = tryDecodeWithLabel(bytes, 'windows-1252');
  if (win1252 !== null) return win1252;

  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Normalizes external client encoding labels to Ptyloom's supported ENCODING_OPTIONS identifiers.
 */
export function normalizeEncodingName(raw?: string | null): string {
  const cleaned = (raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!cleaned) return 'utf-8';
  if (cleaned === 'utf8' || cleaned === 'utf-8' || cleaned === 'unicode(utf-8)') {
    return 'utf-8';
  }
  if (
    cleaned === 'euckr' ||
    cleaned === 'euc-kr' ||
    cleaned === 'cp949' ||
    cleaned === 'ks_c_5601-1987' ||
    cleaned.includes('korean')
  ) {
    return 'euc-kr';
  }
  if (cleaned === 'shift_jis' || cleaned === 'shift-jis' || cleaned === 'sjis' || cleaned === 'cp932') {
    return 'shift_jis';
  }
  if (cleaned === 'euc-jp' || cleaned === 'eucjp') {
    return 'euc-jp';
  }
  if (cleaned === 'gb18030') return 'gb18030';
  if (cleaned === 'gbk' || cleaned === 'cp936' || cleaned === 'gb2312') return 'gbk';
  if (cleaned === 'big5' || cleaned === 'cp950') return 'big5';
  if (cleaned === 'windows-1252' || cleaned === 'cp1252' || cleaned === 'iso-8859-1' || cleaned === 'latin1') {
    return 'windows-1252';
  }
  if (cleaned === 'iso-8859-2' || cleaned === 'latin2') return 'iso-8859-2';
  if (cleaned === 'windows-1251' || cleaned === 'cp1251') return 'windows-1251';
  if (cleaned === 'koi8-r' || cleaned === 'koi8r') return 'koi8-r';
  return 'utf-8';
}

function splitRelativeFolderAndBasename(relativePath: string, stripExtRegex?: RegExp): {
  folderSegments: string[];
  baseName: string;
} {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const parts = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0) {
    return { folderSegments: [], baseName: 'Imported Session' };
  }
  const rawFile = parts[parts.length - 1];
  const baseName = stripExtRegex ? rawFile.replace(stripExtRegex, '') : rawFile;
  const folderSegments = parts.slice(0, -1).map((seg) => seg.trim()).filter(Boolean);
  return {
    folderSegments,
    baseName: baseName.trim() || rawFile,
  };
}

function parsePositiveInt(raw?: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseIniSections(text: string): Map<string, Map<string, string>> {
  const sections = new Map<string, Map<string, string>>();
  let currentSection = '';

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.slice(1, -1).trim().toLowerCase();
      if (!sections.has(currentSection)) {
        sections.set(currentSection, new Map());
      }
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const value = line.slice(eqIdx + 1).trim();
    if (!sections.has(currentSection)) {
      sections.set(currentSection, new Map());
    }
    sections.get(currentSection)!.set(key, value);
  }
  return sections;
}

function getIniValue(
  sections: Map<string, Map<string, string>>,
  sectionNames: string[],
  keys: string[],
): string | undefined {
  for (const sec of sectionNames) {
    const map = sections.get(sec.toLowerCase());
    if (!map) continue;
    for (const k of keys) {
      const val = map.get(k.toLowerCase());
      if (val !== undefined && val !== '') {
        return val;
      }
    }
  }
  return undefined;
}

function parseXshellPortForwards(sections: Map<string, Map<string, string>>): PortForwardRule[] {
  const tunnelSec =
    sections.get('connection:ssh:tunneling') ??
    sections.get('connection:ssh:portforwarding');
  if (!tunnelSec) return [];

  const rules: PortForwardRule[] = [];
  for (const [key, val] of tunnelSec.entries()) {
    if (!key.startsWith('tunnel') && !key.startsWith('forward') && !key.startsWith('rule')) {
      continue;
    }
    const parts = val.split(',').map((p) => p.trim());
    if (parts.length < 4) continue;
    const typeToken = parts[0].toLowerCase();
    const bindHost = parts[1] || '127.0.0.1';
    const bindPort = parsePositiveInt(parts[2]);
    if (!bindPort) continue;

    if (typeToken === '2' || typeToken === 'dynamic' || typeToken === 'socks') {
      rules.push({
        id: createUuid(),
        kind: 'dynamic',
        bind_host: bindHost,
        bind_port: bindPort,
      });
      continue;
    }
    const targetHost = parts[3] || '';
    const targetPort = parsePositiveInt(parts[4]);
    if (!targetHost || !targetPort) continue;
    const ruleKind =
      typeToken === '1' || typeToken === 'remote' || typeToken === 'incoming'
        ? 'remote'
        : 'local';
    rules.push({
      id: createUuid(),
      kind: ruleKind,
      bind_host: bindHost,
      bind_port: bindPort,
      target_host: targetHost,
      target_port: targetPort,
    });
  }
  return rules;
}

/**
 * Parses a single Xshell `.xsh` session file into a normalized external session descriptor.
 */
export function parseXshellSession(
  text: string,
  relativePath: string,
): ParsedExternalSession | null {
  const sections = parseIniSections(text);
  const { folderSegments, baseName } = splitRelativeFolderAndBasename(relativePath, /\.xsh$/i);

  const rawProtocol = (
    getIniValue(sections, ['connection'], ['protocol']) ??
    (sections.has('connection:ssh') ? 'SSH' : '')
  )
    .trim()
    .toUpperCase();

  let protocol: ProtocolType;
  if (!rawProtocol || rawProtocol === 'SSH' || rawProtocol === 'SSH2' || rawProtocol === 'SSH1') {
    protocol = 'ssh';
  } else if (rawProtocol === 'TELNET') {
    protocol = 'telnet';
  } else if (rawProtocol === 'SERIAL') {
    protocol = 'serial';
  } else if (rawProtocol === 'LOCAL' || rawProtocol === 'LOCALSHELL') {
    protocol = 'local_pty';
  } else {
    return null;
  }

  const host = getIniValue(sections, ['connection'], ['host', 'hostname']) ?? null;
  const serialPort =
    getIniValue(sections, ['connection:serial'], ['port', 'comport', 'devicename']) ?? null;

  if ((protocol === 'ssh' || protocol === 'telnet') && !host) {
    return null;
  }
  if (protocol === 'serial' && !serialPort) {
    return null;
  }

  const port = parsePositiveInt(getIniValue(sections, ['connection'], ['port'])) ??
    (protocol === 'ssh' ? 22 : protocol === 'telnet' ? 23 : null);

  const username =
    getIniValue(sections, ['connection:authentication', 'connection'], ['username', 'user']) ?? null;
  const keyPath =
    getIniValue(sections, ['connection:authentication', 'connection:ssh'], ['userkey', 'privatekey', 'keyfile']) ??
    null;

  const rawAuthMethod = (
    getIniValue(sections, ['connection:authentication'], ['method', 'authtype']) ?? ''
  )
    .trim()
    .toLowerCase();

  let authType: SshAuthType | null = null;
  if (protocol === 'ssh') {
    if (rawAuthMethod === 'none' || rawAuthMethod === 'anonymous') {
      authType = 'none';
    } else if (rawAuthMethod.includes('public') || rawAuthMethod.includes('key') || keyPath) {
      authType = 'private_key';
    } else if (rawAuthMethod.includes('pass') || rawAuthMethod.includes('keyboard') || username) {
      authType = 'password';
    } else {
      authType = 'none';
    }
  }

  const baudRate =
    protocol === 'serial'
      ? parsePositiveInt(getIniValue(sections, ['connection:serial'], ['baudrate', 'speed'])) ?? 115200
      : null;

  const encodingRaw = getIniValue(sections, ['terminal'], ['encoding', 'codepage']);
  const keepalive = parsePositiveInt(
    getIniValue(sections, ['connection', 'connection:ssh'], ['keepaliveinterval', 'keepalive', 'interval']),
  );
  const notes =
    getIniValue(sections, ['sessioninfo', 'connection'], ['description', 'comment', 'notes']) ?? '';

  return {
    folderSegments,
    name: baseName,
    protocol,
    host,
    port,
    username,
    serial_port: serialPort,
    baud_rate: baudRate,
    auth_type: authType,
    key_path: keyPath,
    encoding: normalizeEncodingName(encodingRaw),
    keepalive_interval_secs: keepalive,
    port_forwards: protocol === 'ssh' ? parseXshellPortForwards(sections) : [],
    notes,
  };
}

function decodePuttySessionName(encoded: string): string {
  try {
    return decodeURIComponent(encoded.replace(/\+/g, '%2B')).trim() || 'PuTTY Session';
  } catch {
    return encoded.replace(/%20/g, ' ').trim() || 'PuTTY Session';
  }
}

/**
 * Parses PuTTY's `PortForwardings` string (e.g. `L8080=127.0.0.1:80,R9000=localhost:9000,D1080=`).
 */
export function parsePuttyPortForwardings(raw?: string | null): PortForwardRule[] {
  if (!raw) return [];
  const rules: PortForwardRule[] = [];
  for (const item of raw.split(',')) {
    const token = item.trim();
    if (!token || token.length < 2) continue;
    const eqIdx = token.indexOf('=');
    const lhs = (eqIdx >= 0 ? token.slice(0, eqIdx) : token).trim();
    const rhs = (eqIdx >= 0 ? token.slice(eqIdx + 1) : '').trim();
    const prefix = lhs[0]?.toUpperCase();
    const bindSpec = lhs.slice(1).trim();
    if (!bindSpec) continue;

    const lastBindColon = bindSpec.lastIndexOf(':');
    const bindHost = lastBindColon >= 0 ? bindSpec.slice(0, lastBindColon) || '127.0.0.1' : '127.0.0.1';
    const bindPort = parsePositiveInt(lastBindColon >= 0 ? bindSpec.slice(lastBindColon + 1) : bindSpec);
    if (!bindPort) continue;

    if (prefix === 'D') {
      rules.push({
        id: createUuid(),
        kind: 'dynamic',
        bind_host: bindHost,
        bind_port: bindPort,
      });
      continue;
    }
    if (prefix !== 'L' && prefix !== 'R') continue;

    const lastTargetColon = rhs.lastIndexOf(':');
    if (lastTargetColon <= 0) continue;
    const targetHost = rhs.slice(0, lastTargetColon).trim();
    const targetPort = parsePositiveInt(rhs.slice(lastTargetColon + 1));
    if (!targetHost || !targetPort) continue;

    rules.push({
      id: createUuid(),
      kind: prefix === 'R' ? 'remote' : 'local',
      bind_host: bindHost,
      bind_port: bindPort,
      target_host: targetHost,
      target_port: targetPort,
    });
  }
  return rules;
}

function buildSessionFromPuttyFields(
  fields: Map<string, string>,
  sessionName: string,
  folderSegments: string[],
): ParsedExternalSession | null {
  const rawProtocol = (fields.get('protocol') ?? 'ssh').trim().toLowerCase();
  let protocol: ProtocolType;
  if (rawProtocol === 'ssh' || rawProtocol === 'ssh1' || rawProtocol === 'ssh2') {
    protocol = 'ssh';
  } else if (rawProtocol === 'telnet') {
    protocol = 'telnet';
  } else if (rawProtocol === 'serial') {
    protocol = 'serial';
  } else {
    return null;
  }

  let host = (fields.get('hostname') ?? '').trim() || null;
  let username = (fields.get('username') ?? '').trim() || null;
  if (!username && host && host.includes('@')) {
    const atIdx = host.indexOf('@');
    const userPart = host.slice(0, atIdx).trim();
    const hostPart = host.slice(atIdx + 1).trim();
    if (userPart && hostPart) {
      username = userPart;
      host = hostPart;
    }
  }

  const serialPort = (fields.get('serialline') ?? '').trim() || null;
  if ((protocol === 'ssh' || protocol === 'telnet') && !host) {
    return null;
  }
  if (protocol === 'serial' && !serialPort) {
    return null;
  }

  const port =
    parsePositiveInt(fields.get('portnumber')) ??
    (protocol === 'ssh' ? 22 : protocol === 'telnet' ? 23 : null);
  const keyPath = (fields.get('publickeyfile') ?? '').trim() || null;
  const authType: SshAuthType | null =
    protocol === 'ssh'
      ? keyPath
        ? 'private_key'
        : username
          ? 'password'
          : 'none'
      : null;

  const baudRate =
    protocol === 'serial'
      ? parsePositiveInt(fields.get('serialspeed')) ?? 9600
      : null;

  const encoding = normalizeEncodingName(fields.get('linecodepage'));
  const keepalive = parsePositiveInt(fields.get('pingintervalsecs'));
  const portForwards =
    protocol === 'ssh'
      ? parsePuttyPortForwardings(fields.get('portforwardings'))
      : [];

  return {
    folderSegments,
    name: sessionName,
    protocol,
    host,
    port,
    username,
    serial_port: serialPort,
    baud_rate: baudRate,
    auth_type: authType,
    key_path: keyPath,
    encoding,
    keepalive_interval_secs: keepalive,
    port_forwards: portForwards,
    notes: '',
  };
}

function unescapeRegString(raw: string): string {
  return raw
    .replace(/\\\\/g, '\\')
    .replace(/\\"/g, '"');
}

/**
 * Parses a Windows `.reg` export containing PuTTY sessions under `...\PuTTY\Sessions\<name>`.
 */
export function parsePuttyRegExport(
  text: string,
  baseFolderSegments: string[] = [],
): ParsedExternalSession[] {
  const logicalLines: string[] = [];
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    let current = rawLines[i];
    while (current.endsWith('\\') && i + 1 < rawLines.length) {
      i += 1;
      current = current.slice(0, -1) + rawLines[i].trimStart();
    }
    logicalLines.push(current);
  }

  const sessions = new Map<string, Map<string, string>>();
  let currentKeyName: string | null = null;

  for (const rawLine of logicalLines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      const regPath = line.slice(1, -1);
      const match = regPath.match(/\\PuTTY\\Sessions\\([^\\]+)$/i);
      if (match) {
        currentKeyName = match[1];
        if (!sessions.has(currentKeyName)) {
          sessions.set(currentKeyName, new Map());
        }
      } else {
        currentKeyName = null;
      }
      continue;
    }

    if (!currentKeyName) continue;
    const eqMatch = line.match(/^"([^"]+)"\s*=\s*(.+)$/);
    if (!eqMatch) continue;
    const key = eqMatch[1].toLowerCase();
    const rawVal = eqMatch[2].trim();

    let parsedVal = '';
    if (rawVal.startsWith('"') && rawVal.endsWith('"')) {
      parsedVal = unescapeRegString(rawVal.slice(1, -1));
    } else if (/^dword:/i.test(rawVal)) {
      const hex = rawVal.slice(6).trim();
      const num = Number.parseInt(hex, 16);
      parsedVal = Number.isFinite(num) ? String(num) : '';
    } else {
      continue;
    }

    sessions.get(currentKeyName)!.set(key, parsedVal);
  }

  const results: ParsedExternalSession[] = [];
  for (const [encodedName, fields] of sessions.entries()) {
    const sessionName = decodePuttySessionName(encodedName);
    const parsed = buildSessionFromPuttyFields(fields, sessionName, baseFolderSegments);
    if (parsed) {
      results.push(parsed);
    }
  }
  return results;
}

/**
 * Parses an individual Unix/macOS PuTTY session file (`~/.putty/sessions/<name>`).
 */
export function parsePuttySessionFile(
  text: string,
  relativePath: string,
): ParsedExternalSession | null {
  const { folderSegments, baseName } = splitRelativeFolderAndBasename(relativePath);
  const fields = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const value = line.slice(eqIdx + 1).trim();
    fields.set(key, value);
  }
  if (!fields.has('hostname') && !fields.has('serialline') && !fields.has('protocol')) {
    return null;
  }
  return buildSessionFromPuttyFields(
    fields,
    decodePuttySessionName(baseName),
    folderSegments,
  );
}

/**
 * Normalizes folder path segments so folder hierarchy depth never exceeds Ptyloom's depth limit (3).
 */
export function clampFolderSegments(segments: string[]): string[] {
  const cleaned = segments.map((s) => s.trim()).filter(Boolean);
  if (cleaned.length <= MAX_FOLDER_DEPTH) {
    return cleaned;
  }
  return [
    cleaned[0],
    cleaned[1],
    cleaned.slice(2).join(' / '),
  ];
}

function disambiguateBookmarkName(name: string, usedNamesLower: Set<string>): string {
  const trimmed = name.trim() || 'Imported Session';
  const baseLower = trimmed.toLowerCase();
  if (!usedNamesLower.has(baseLower)) {
    usedNamesLower.add(baseLower);
    return trimmed;
  }
  let counter = 2;
  while (true) {
    const candidate = `${trimmed} (${counter})`;
    const candidateLower = candidate.toLowerCase();
    if (!usedNamesLower.has(candidateLower)) {
      usedNamesLower.add(candidateLower);
      return candidate;
    }
    counter += 1;
  }
}

/**
 * Converts parsed external sessions into a `BookmarkExportBundle` with depth-3 clamped folders
 * and unique bookmark names.
 */
export function buildBookmarkBundleFromParsedSessions(
  sessions: ParsedExternalSession[],
  options: {
    existingBookmarks: Bookmark[];
    mode: ImportMode;
  },
): BookmarkExportBundle {
  const folders: Folder[] = [];
  const folderIdByPath = new Map<string, string>();
  const folderSortByParent = new Map<string | null, number>();

  const ensureFolder = (segments: string[]): string | null => {
    const clamped = clampFolderSegments(segments);
    if (clamped.length === 0) return null;

    let parentId: string | null = null;
    let accumPath = '';
    for (const seg of clamped) {
      accumPath = accumPath ? `${accumPath}\0${seg.toLowerCase()}` : seg.toLowerCase();
      const existingId = folderIdByPath.get(accumPath);
      if (existingId) {
        parentId = existingId;
        continue;
      }
      const id = createUuid();
      const sortOrder = folderSortByParent.get(parentId) ?? 0;
      folderSortByParent.set(parentId, sortOrder + 1);
      folders.push({
        id,
        parent_id: parentId,
        name: seg,
        sort_order: sortOrder,
      });
      folderIdByPath.set(accumPath, id);
      parentId = id;
    }
    return parentId;
  };

  const usedNamesLower = new Set<string>();
  if (options.mode === 'merge') {
    for (const bm of options.existingBookmarks) {
      usedNamesLower.add(bm.name.trim().toLowerCase());
    }
  }

  const bookmarks: ExportedBookmark[] = [];
  const bookmarkSortByFolder = new Map<string | null, number>();

  for (const item of sessions) {
    const folderId = ensureFolder(item.folderSegments);
    const sortOrder = bookmarkSortByFolder.get(folderId) ?? 0;
    bookmarkSortByFolder.set(folderId, sortOrder + 1);
    const uniqueName = disambiguateBookmarkName(item.name, usedNamesLower);

    bookmarks.push({
      id: createUuid(),
      folder_id: folderId,
      name: uniqueName,
      protocol: item.protocol,
      host: item.host ?? null,
      port: item.port ?? null,
      username: item.username ?? null,
      shell: item.shell ?? null,
      cwd: item.cwd ?? null,
      serial_port: item.serial_port ?? null,
      baud_rate: item.baud_rate ?? null,
      auth_type: item.auth_type ?? null,
      key_path: item.key_path ?? null,
      credential_id: null,
      encoding: item.encoding ?? 'utf-8',
      sort_order: sortOrder,
      port_forwards: item.port_forwards,
      notes: item.notes,
      startup_command: null,
      keepalive_interval_secs: item.keepalive_interval_secs ?? null,
    });
  }

  return {
    version: 1,
    exported_at: new Date().toISOString(),
    folders,
    bookmarks,
  };
}

function tryParsePtyloomBundle(text: string): BookmarkExportBundle | null {
  try {
    const parsed = JSON.parse(text) as BookmarkExportBundle;
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.folders) &&
      Array.isArray(parsed.bookmarks)
    ) {
      return parsed;
    }
  } catch {
    // Not valid JSON
  }
  return null;
}

function looksLikeRegFile(text: string, relativePath: string): boolean {
  if (/\.reg$/i.test(relativePath)) return true;
  return /^(Windows Registry Editor|REGEDIT4)/im.test(text.trimStart());
}

/**
 * Parses uploaded/dropped files or registry exports according to the chosen source format.
 */
export function parseExternalImportFiles(
  files: ImportInputFile[],
  options: {
    sourceFormat: ImportSourceFormat;
    existingBookmarks: Bookmark[];
    mode: ImportMode;
  },
): ParsedExternalImportResult {
  if (files.length === 0) {
    throw new Error('No import files selected.');
  }

  if (options.sourceFormat === 'ptyloom') {
    for (const file of files) {
      const text = decodeTextBytes(file.bytes);
      const bundle = tryParsePtyloomBundle(text);
      if (bundle) {
        return { bundle, detectedSource: 'ptyloom', skippedCount: 0 };
      }
    }
    throw new Error('INVALID_PTYLOOM_JSON');
  }

  if (options.sourceFormat === 'auto') {
    const jsonFiles = files.filter((f) => /\.json$/i.test(f.relativePath));
    if (files.length === 1 || (jsonFiles.length === 1 && !files.some((f) => /\.(xsh|reg)$/i.test(f.relativePath)))) {
      for (const file of jsonFiles.length > 0 ? jsonFiles : files) {
        const text = decodeTextBytes(file.bytes);
        const bundle = tryParsePtyloomBundle(text);
        if (bundle) {
          return { bundle, detectedSource: 'ptyloom', skippedCount: 0 };
        }
      }
    }
  }

  const xshellSessions: ParsedExternalSession[] = [];
  const puttySessions: ParsedExternalSession[] = [];
  let xshellSkipped = 0;
  let puttySkipped = 0;

  for (const file of files) {
    const text = decodeTextBytes(file.bytes);
    const lowerPath = file.relativePath.toLowerCase();

    if (options.sourceFormat === 'xshell' || (options.sourceFormat === 'auto' && lowerPath.endsWith('.xsh'))) {
      if (options.sourceFormat === 'xshell' && !lowerPath.endsWith('.xsh') && !text.includes('[CONNECTION')) {
        continue;
      }
      const parsed = parseXshellSession(text, file.relativePath);
      if (parsed) {
        xshellSessions.push(parsed);
      } else {
        xshellSkipped += 1;
      }
      continue;
    }

    if (options.sourceFormat === 'putty' || options.sourceFormat === 'auto') {
      if (looksLikeRegFile(text, file.relativePath)) {
        const regParsed = parsePuttyRegExport(text, splitRelativeFolderAndBasename(file.relativePath).folderSegments);
        if (regParsed.length > 0) {
          puttySessions.push(...regParsed);
        } else {
          puttySkipped += 1;
        }
      } else if (options.sourceFormat === 'putty' || !lowerPath.includes('.')) {
        const fileParsed = parsePuttySessionFile(text, file.relativePath);
        if (fileParsed) {
          puttySessions.push(fileParsed);
        } else {
          puttySkipped += 1;
        }
      }
    }
  }

  if (options.sourceFormat === 'xshell') {
    if (xshellSessions.length === 0) {
      throw new Error('NO_VALID_SESSIONS');
    }
    return {
      bundle: buildBookmarkBundleFromParsedSessions(xshellSessions, {
        existingBookmarks: options.existingBookmarks,
        mode: options.mode,
      }),
      detectedSource: 'xshell',
      skippedCount: xshellSkipped,
    };
  }

  if (options.sourceFormat === 'putty') {
    if (puttySessions.length === 0) {
      throw new Error('NO_VALID_SESSIONS');
    }
    return {
      bundle: buildBookmarkBundleFromParsedSessions(puttySessions, {
        existingBookmarks: options.existingBookmarks,
        mode: options.mode,
      }),
      detectedSource: 'putty',
      skippedCount: puttySkipped,
    };
  }

  // Auto mode combines any found external sessions (preferring whichever matched)
  const combined = [...xshellSessions, ...puttySessions];
  if (combined.length === 0) {
    throw new Error('NO_VALID_SESSIONS');
  }
  return {
    bundle: buildBookmarkBundleFromParsedSessions(combined, {
      existingBookmarks: options.existingBookmarks,
      mode: options.mode,
    }),
    detectedSource: xshellSessions.length >= puttySessions.length ? 'xshell' : 'putty',
    skippedCount: xshellSkipped + puttySkipped,
  };
}

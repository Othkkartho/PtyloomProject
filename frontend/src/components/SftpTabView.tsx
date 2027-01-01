import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  File as FileIcon,
  Folder,
  FolderPlus,
  FolderSymlink,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type {
  LocalFsEntry,
  LocalUploadFile,
  RemoteOsKind,
  SessionId,
  SftpEntry,
  SftpSizeUnit,
  SftpTabItem,
} from '../types';
import { resizeAdjacentColumns } from '../utils/columnResize';
import {
  clampMarqueeRect,
  computeClickSelection,
  computeMarqueeSelection,
  resolveContextMenuTargets,
  type SelectionRect,
} from '../utils/fileSelection';
import { isPrimaryModifier } from '../utils/platform';
import {
  generateUniqueFileName,
  hasDuplicateEntryName,
  type SftpConflictAction,
} from '../utils/sftpConflict';
import {
  createInitialProgress,
  formatTransferBytes,
  formatTransferSpeed,
  getProgressPercent,
  updateTransferProgress,
  type TransferProgressState,
} from '../utils/transferProgress';
import { ChmodModal } from './ChmodModal';
import { SftpConflictModal } from './SftpConflictModal';
import {
  buildInitialLocalDirCandidates,
  getLocalParentPath,
  getLocalPathAncestors,
  getRemoteParentPath,
  getRemotePathAncestors,
  getRemoteRoot,
  getSftpSessionStorageKey,
  joinLocalPath,
  joinRemotePath,
  normalizeLocalPath,
  normalizeLocalTreeKey,
  normalizeRemotePath,
} from '../utils/sftpPathUtils';
import {
  expandRemoteInitialCwd,
  resolveInitialRemoteDir,
} from '../utils/sftpInitialPath';

const UPLOAD_CHUNK_BYTES = 256 * 1024;

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

type LocalSortKey = 'name' | 'size' | 'filetype' | 'modified';
type RemoteSortKey = 'name' | 'size' | 'modified' | 'permissions' | 'owner';
type SortDir = 'asc' | 'desc';
type QueueSubTab = 'queued' | 'failed' | 'success';

interface DualTransferJob {
  id: string;
  direction: 'upload' | 'download';
  fileName: string;
  localPath: string;
  remotePath: string;
  isDir: boolean;
  size: number;
  status: 'queued' | 'active' | 'success' | 'failed' | 'skipped';
  error?: string;
  timestamp: number;
  rawFile?: File;
}

type DragPayloadRef =
  | { side: 'local'; entries: LocalFsEntry[] }
  | { side: 'remote'; entries: SftpEntry[] }
  | null;

interface MarqueeBoxState {
  side: 'local' | 'remote';
  left: number;
  top: number;
  width: number;
  height: number;
}

type DualContextMenu =
  | { kind: 'local-entry'; x: number; y: number; entries: LocalFsEntry[] }
  | { kind: 'local-bg'; x: number; y: number }
  | { kind: 'remote-entry'; x: number; y: number; entries: SftpEntry[] }
  | { kind: 'remote-bg'; x: number; y: number }
  | { kind: 'size-unit'; x: number; y: number }
  | { kind: 'queue-row'; x: number; y: number; job: DualTransferJob };

function clampMenuPos(x: number, y: number, w = 210, h = 230) {
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - w)),
    top: Math.max(8, Math.min(y, window.innerHeight - h)),
  };
}

function formatSize(bytes: number, unit: SftpSizeUnit): string {
  if (unit === 'B') return `${bytes.toLocaleString()} B`;
  if (unit === 'KB') return `${(bytes / 1024).toFixed(2)} KB`;
  if (unit === 'MB') return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatModified(ts?: number | null): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatPermissions(perms?: number | null): string {
  if (perms === null || perms === undefined) return '-';
  const mode = perms & 0o777;
  const triad = (shift: number) =>
    `${(mode >> (shift + 2)) & 1 ? 'r' : '-'}${(mode >> (shift + 1)) & 1 ? 'w' : '-'}${
      (mode >> shift) & 1 ? 'x' : '-'
    }`;
  const oct = (perms & 0o7777).toString(8).padStart(3, '0');
  return `${triad(6)}${triad(3)}${triad(0)} (${oct})`;
}

function formatOwnerGroup(entry: SftpEntry): string {
  if (entry.owner && entry.group) return `${entry.owner}:${entry.group}`;
  if (entry.owner) return entry.owner;
  if (entry.group) return `:${entry.group}`;
  return '-';
}

function getTreeNodeLabel(path: string, sep: string): string {
  if (path === '/' || /^[A-Za-z]:[\\/]?$/.test(path)) return path;
  const normalized = path.replace(/[\\/]+$/, '');
  const idx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf(sep));
  return idx === -1 ? normalized : normalized.slice(idx + 1) || normalized;
}

const DEFAULT_LOCAL_COLS = [40, 16, 20, 24];
const DEFAULT_REMOTE_UNIX_COLS = [32, 13, 21, 18, 16];
const DEFAULT_REMOTE_WIN_COLS = [52, 20, 28];
const DEFAULT_QUEUE_COLS = [30, 8, 30, 12, 20];

interface SftpTabViewProps {
  tab: SftpTabItem;
  onReconnect?: () => Promise<void>;
}

export const SftpTabView: React.FC<SftpTabViewProps> = ({ tab, onReconnect }) => {
  const { t } = useI18n();
  const {
    transport,
    reconnectSftpTab,
    requestDeleteSftpEntry,
    requestDeleteLocalEntry,
  } = useAppStore();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const transferProtocol = tab.transferProtocol ?? 'sftp';
  const sessionStorageKey = useMemo(
    () => getSftpSessionStorageKey(tab),
    [tab.bookmarkId, tab.transferProtocol, tab.hostLabel]
  );
  const panesRef = useRef<HTMLDivElement | null>(null);
  const leftPaneRef = useRef<HTMLDivElement | null>(null);
  const rightPaneRef = useRef<HTMLDivElement | null>(null);
  const localTableRef = useRef<HTMLTableElement | null>(null);
  const remoteTableRef = useRef<HTMLTableElement | null>(null);
  const queueTableRef = useRef<HTMLTableElement | null>(null);
  const lastResizeEndRef = useRef(0);

  const [localCols, setLocalCols] = useState<number[]>(DEFAULT_LOCAL_COLS);
  const [remoteUnixCols, setRemoteUnixCols] = useState<number[]>(
    DEFAULT_REMOTE_UNIX_COLS
  );
  const [remoteWinCols, setRemoteWinCols] = useState<number[]>(
    DEFAULT_REMOTE_WIN_COLS
  );
  const [queueCols, setQueueCols] = useState<number[]>(DEFAULT_QUEUE_COLS);

  const [splitRatio, setSplitRatio] = useState(0.5);
  const [localTreeRatio, setLocalTreeRatio] = useState(0.38);
  const [remoteTreeRatio, setRemoteTreeRatio] = useState(0.38);
  const [queueHeight, setQueueHeight] = useState(190);
  const [sizeUnit, setSizeUnit] = useState<SftpSizeUnit>('B');

  // Local state
  const [localSep, setLocalSep] = useState('\\');
  const [localRoots, setLocalRoots] = useState<string[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [localPathInput, setLocalPathInput] = useState('');
  const [localEntries, setLocalEntries] = useState<LocalFsEntry[]>([]);
  const [localTreeChildren, setLocalTreeChildren] = useState<
    Record<string, LocalFsEntry[]>
  >({});
  const [localExpanded, setLocalExpanded] = useState<Set<string>>(new Set());
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSortKey, setLocalSortKey] = useState<LocalSortKey | null>(null);
  const [localSortDir, setLocalSortDir] = useState<SortDir | null>(null);

  // Remote state
  const [remoteRoot, setRemoteRoot] = useState('/');
  const [remoteOs, setRemoteOs] = useState<RemoteOsKind>('linux');
  const [supportsChmod, setSupportsChmod] = useState(true);
  const [protocolMode, setProtocolMode] = useState<string>(transferProtocol);
  const [remotePath, setRemotePath] = useState('.');
  const [remotePathInput, setRemotePathInput] = useState('.');
  const [remoteEntries, setRemoteEntries] = useState<SftpEntry[]>([]);
  const [remoteTreeChildren, setRemoteTreeChildren] = useState<
    Record<string, SftpEntry[]>
  >({});
  const [remoteExpanded, setRemoteExpanded] = useState<Set<string>>(new Set());
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteSortKey, setRemoteSortKey] = useState<RemoteSortKey | null>(null);
  const [remoteSortDir, setRemoteSortDir] = useState<SortDir | null>(null);

  // Selection & Marquee state
  const [selectedLocalPaths, setSelectedLocalPaths] = useState<Set<string>>(
    new Set()
  );
  const [localAnchorPath, setLocalAnchorPath] = useState<string | null>(null);
  const [selectedRemotePaths, setSelectedRemotePaths] = useState<Set<string>>(
    new Set()
  );
  const [remoteAnchorPath, setRemoteAnchorPath] = useState<string | null>(null);
  const localListBoxRef = useRef<HTMLDivElement | null>(null);
  const remoteListBoxRef = useRef<HTMLDivElement | null>(null);
  const localTreeBoxRef = useRef<HTMLDivElement | null>(null);
  const remoteTreeBoxRef = useRef<HTMLDivElement | null>(null);
  const pendingLocalTreeScrollRef = useRef<string | null>(null);
  const pendingRemoteTreeScrollRef = useRef<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<MarqueeBoxState | null>(null);
  const suppressRowClickRef = useRef(false);

  // Drag-and-drop state
  const dragRef = useRef<DragPayloadRef>(null);
  const [localDropActive, setLocalDropActive] = useState(false);
  const [remoteDropActive, setRemoteDropActive] = useState(false);
  const [treeDropPath, setTreeDropPath] = useState<string | null>(null);

  // Queue & History
  const [jobs, setJobs] = useState<DualTransferJob[]>([]);
  const [progressByJobId, setProgressByJobId] = useState<
    Record<string, TransferProgressState>
  >({});
  const chunkTransferToJobRef = useRef<Map<string, string>>(new Map());
  const [queueTab, setQueueTab] = useState<QueueSubTab>('queued');
  const activeWorkerRef = useRef(false);
  const sessionConflictPolicyRef = useRef<SftpConflictAction | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    fileName: string;
    remoteDir: string;
    renamedCandidate: string;
    resolve: (decision: { action: SftpConflictAction; remember: boolean }) => void;
  } | null>(null);

  // Context menu & Modals
  const [contextMenu, setContextMenu] = useState<DualContextMenu | null>(null);
  const [mkdirModal, setMkdirModal] = useState<{
    side: 'local' | 'remote';
    basePath: string;
  } | null>(null);
  const [mkdirName, setMkdirName] = useState('');
  const [mkdirErr, setMkdirErr] = useState<string | null>(null);

  const [renameModal, setRenameModal] = useState<{
    side: 'local' | 'remote';
    path: string;
    name: string;
  } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameErr, setRenameErr] = useState<string | null>(null);

  const [chmodTarget, setChmodTarget] = useState<SftpEntry | null>(null);

  const localPathRef = useRef(localPath);

  useEffect(() => {
    if (!transport.onTransferProgress) return;
    let cleanup: (() => void) | undefined;
    void transport
      .onTransferProgress((ev) => {
        const mappedJobId =
          chunkTransferToJobRef.current.get(ev.transfer_id) ?? ev.transfer_id;
        const nowMs = Date.now();
        setProgressByJobId((prev) => ({
          ...prev,
          [mappedJobId]: updateTransferProgress(
            prev[mappedJobId],
            ev.transferred,
            ev.total,
            nowMs
          ),
        }));
      })
      .then((unlisten) => {
        cleanup = unlisten;
      });
    return () => cleanup?.();
  }, [transport]);
  localPathRef.current = localPath;
  const remotePathRef = useRef(remotePath);
  remotePathRef.current = remotePath;
  const sessionIdRef = useRef(tab.sessionId);
  sessionIdRef.current = tab.sessionId;

  useEffect(() => {
    sessionConflictPolicyRef.current = null;
  }, [tab.sessionId]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const loadLocalDir = useCallback(
    async (
      targetPath: string,
      sepOverride?: string,
      options?: {
        scrollTree?: boolean;
        persistLastDir?: boolean;
        suppressError?: boolean;
      }
    ): Promise<boolean> => {
      const sep = sepOverride ?? localSep;
      const norm = normalizeLocalPath(targetPath, sep);
      const normKey = normalizeLocalTreeKey(norm, sep);
      const scrollTree = options?.scrollTree ?? true;
      const persistLastDir = options?.persistLastDir ?? true;
      const suppressError = options?.suppressError ?? false;
      if (!suppressError) {
        setLocalError(null);
      }
      try {
        const list = await transport.localFsListDir(norm);
        const ancestors = getLocalPathAncestors(norm, sep);
        const ancestorPairs = await Promise.allSettled(
          ancestors
            .filter((anc) => normalizeLocalTreeKey(anc, sep) !== normKey)
            .map(async (anc) => ({
              key: normalizeLocalTreeKey(anc, sep),
              dirs: (await transport.localFsListDir(anc)).filter((e) => e.is_dir),
            }))
        );

        setLocalError(null);
        setLocalEntries(list);
        setLocalPath(norm);
        setLocalPathInput(norm);
        setSelectedLocalPaths(new Set());
        setLocalAnchorPath(null);

        if (ancestors.length > 0) {
          const rootAnc = ancestors[0];
          const rootKey = normalizeLocalTreeKey(rootAnc, sep);
          setLocalRoots((prev) =>
            prev.some((r) => normalizeLocalTreeKey(r, sep) === rootKey)
              ? prev
              : [...prev, rootAnc]
          );
        }

        setLocalTreeChildren((prev) => {
          const next: Record<string, LocalFsEntry[]> = {
            ...prev,
            [normKey]: list.filter((e) => e.is_dir),
          };
          for (const settled of ancestorPairs) {
            if (settled.status === 'fulfilled') {
              next[settled.value.key] = settled.value.dirs;
            }
          }
          return next;
        });

        setLocalExpanded((prev) => {
          const next = new Set(prev);
          ancestors.forEach((a) => next.add(normalizeLocalTreeKey(a, sep)));
          return next;
        });

        if (scrollTree) {
          pendingLocalTreeScrollRef.current = normKey;
        }
        if (persistLastDir) {
          void transport
            .setSftpLastLocalDir(sessionStorageKey, norm)
            .catch(() => {});
        }
        return true;
      } catch (err: unknown) {
        if (!suppressError) {
          setLocalError(err instanceof Error ? err.message : String(err));
        }
        return false;
      }
    },
    [localSep, sessionStorageKey, transport]
  );

  // Initialize Local site (per-session last visited -> configured default -> home directory)
  useEffect(() => {
    let cancelled = false;
    const initLocal = async () => {
      try {
        const [info, loadedSettings, lastLocalDir] = await Promise.all([
          transport.localFsInfo(),
          transport.getSettings().catch(() => useAppStore.getState().settings),
          transport.getSftpLastLocalDir(sessionStorageKey).catch(() => null),
        ]);
        if (cancelled) return;
        setLocalSep(info.separator);
        setLocalRoots(info.roots);
        const candidates = buildInitialLocalDirCandidates(
          lastLocalDir,
          loadedSettings.sftp_default_local_dir,
          info.home_dir,
          info.separator
        );
        const lastDirKey = lastLocalDir?.trim()
          ? normalizeLocalTreeKey(lastLocalDir, info.separator)
          : null;
        for (let i = 0; i < candidates.length; i += 1) {
          const loaded = await loadLocalDir(candidates[i], info.separator, {
            scrollTree: true,
            persistLastDir: false,
            suppressError: i < candidates.length - 1,
          });
          if (loaded || cancelled) break;
          if (
            i === 0 &&
            lastDirKey &&
            normalizeLocalTreeKey(candidates[0], info.separator) === lastDirKey
          ) {
            void transport
              .setSftpLastLocalDir(sessionStorageKey, null)
              .catch(() => {});
          }
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLocalError(err instanceof Error ? err.message : String(err));
        }
      }
    };
    void initLocal();
    return () => {
      cancelled = true;
    };
  }, [transport, sessionStorageKey]);

  const loadRemoteDir = useCallback(
    async (
      targetPath: string,
      sidOverride?: number,
      options?: { scrollTree?: boolean; suppressError?: boolean }
    ): Promise<boolean> => {
      const sid = sidOverride ?? tab.sessionId;
      if (sid === null) return false;
      const norm = normalizeRemotePath(targetPath);
      const scrollTree = options?.scrollTree ?? true;
      const suppressError = options?.suppressError ?? false;
      if (!suppressError) {
        setRemoteError(null);
      }
      try {
        const list = await transport.sftpListDir(sid, norm);
        const ancestors = getRemotePathAncestors(norm);
        const ancestorPairs = await Promise.allSettled(
          ancestors
            .filter((anc) => anc !== norm)
            .map(async (anc) => ({
              path: anc,
              dirs: (await transport.sftpListDir(sid, anc)).filter(
                (e) => e.is_dir
              ),
            }))
        );

        setRemoteError(null);
        setRemoteEntries(list);
        setRemotePath(norm);
        setRemotePathInput(norm);
        setSelectedRemotePaths(new Set());
        setRemoteAnchorPath(null);
        setRemoteTreeChildren((prev) => {
          const next: Record<string, SftpEntry[]> = {
            ...prev,
            [norm]: list.filter((e) => e.is_dir),
          };
          for (const settled of ancestorPairs) {
            if (settled.status === 'fulfilled') {
              next[settled.value.path] = settled.value.dirs;
            }
          }
          return next;
        });

        setRemoteExpanded((prev) => {
          const next = new Set(prev);
          ancestors.forEach((a) => next.add(a));
          return next;
        });

        if (scrollTree) {
          pendingRemoteTreeScrollRef.current = norm;
        }
        return true;
      } catch (err: unknown) {
        if (!suppressError) {
          setRemoteError(err instanceof Error ? err.message : String(err));
        }
        return false;
      }
    },
    [tab.sessionId, transport]
  );

  useEffect(() => {
    const targetKey = pendingLocalTreeScrollRef.current;
    if (!targetKey || normalizeLocalTreeKey(localPath, localSep) !== targetKey) {
      return;
    }
    const selectedRow =
      localTreeBoxRef.current?.querySelector<HTMLElement>(
        '.sftp-tree-row.selected'
      );
    if (selectedRow) {
      selectedRow.scrollIntoView({ block: 'center', inline: 'nearest' });
      pendingLocalTreeScrollRef.current = null;
    }
  }, [localPath, localTreeChildren, localExpanded, localSep]);

  useEffect(() => {
    const targetPath = pendingRemoteTreeScrollRef.current;
    if (!targetPath || remotePath !== targetPath) return;
    const selectedRow =
      remoteTreeBoxRef.current?.querySelector<HTMLElement>(
        '.sftp-tree-row.selected'
      );
    if (selectedRow) {
      selectedRow.scrollIntoView({ block: 'center', inline: 'nearest' });
      pendingRemoteTreeScrollRef.current = null;
    }
  }, [remotePath, remoteTreeChildren, remoteExpanded]);

  const remoteHomeDirRef = useRef<string>('/');
  const remoteInitializedSidRef = useRef<number | null>(null);

  // Initialize Remote site when SSH/SFTP/FTP session connects
  useEffect(() => {
    if (tab.sessionId === null || tab.status !== 'connected') {
      remoteInitializedSidRef.current = null;
      return;
    }
    let cancelled = false;
    const sid = tab.sessionId;
    const initRemote = async () => {
      setRemoteError(null);
      try {
        const info = await transport.sftpInit(sid);
        if (cancelled) return;
        setRemoteOs(info.remote_os);
        setSupportsChmod(info.supports_chmod ?? info.remote_os !== 'windows');
        if (info.protocol_mode) {
          setProtocolMode(info.protocol_mode);
        }
        const home = info.home_dir || '/';
        remoteHomeDirRef.current = home;
        setRemoteRoot(getRemoteRoot(home));
        const primary = resolveInitialRemoteDir(
          tab.initialRemotePath,
          info.last_path,
          home
        );
        const candidates = [primary];
        const trimmedLast = info.last_path?.trim();
        if (trimmedLast && !candidates.includes(trimmedLast)) {
          candidates.push(trimmedLast);
        }
        if (!candidates.includes(home)) {
          candidates.push(home);
        }
        let ok = false;
        for (let i = 0; i < candidates.length; i += 1) {
          ok = await loadRemoteDir(candidates[i], sid, {
            suppressError: i < candidates.length - 1,
          });
          if (ok || cancelled) break;
        }
        if (!cancelled) {
          remoteInitializedSidRef.current = sid;
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setRemoteError(err instanceof Error ? err.message : String(err));
        }
      }
    };
    void initRemote();
    return () => {
      cancelled = true;
    };
  }, [tab.sessionId, tab.status, transport]);

  // Navigate when an already-open Dual SFTP window receives a new terminal CWD
  useEffect(() => {
    if (
      tab.sessionId === null ||
      tab.status !== 'connected' ||
      remoteInitializedSidRef.current !== tab.sessionId
    ) {
      return;
    }
    const expanded = expandRemoteInitialCwd(
      tab.initialRemotePath,
      remoteHomeDirRef.current
    );
    if (!expanded || normalizeRemotePath(expanded) === remotePath) return;
    void loadRemoteDir(expanded, tab.sessionId, { suppressError: true });
  }, [tab.initialRemotePath, tab.sessionId, tab.status, loadRemoteDir]);

  const toggleLocalTreeNode = async (nodePath: string) => {
    const nodeKey = normalizeLocalTreeKey(nodePath, localSep);
    const isExpanded = localExpanded.has(nodeKey);
    if (isExpanded) {
      setLocalExpanded((prev) => {
        const next = new Set(prev);
        next.delete(nodeKey);
        return next;
      });
      return;
    }
    setLocalExpanded((prev) => {
      const next = new Set(prev);
      next.add(nodeKey);
      return next;
    });
    if (!localTreeChildren[nodeKey]) {
      try {
        const list = await transport.localFsListDir(nodePath);
        setLocalTreeChildren((prev) => ({
          ...prev,
          [nodeKey]: list.filter((e) => e.is_dir),
        }));
      } catch {
        // Ignore unreadable directories
      }
    }
  };

  const toggleRemoteTreeNode = async (nodePath: string) => {
    if (tab.sessionId === null) return;
    const isExpanded = remoteExpanded.has(nodePath);
    if (isExpanded) {
      setRemoteExpanded((prev) => {
        const next = new Set(prev);
        next.delete(nodePath);
        return next;
      });
      return;
    }
    setRemoteExpanded((prev) => {
      const next = new Set(prev);
      next.add(nodePath);
      return next;
    });
    if (!remoteTreeChildren[nodePath]) {
      try {
        const list = await transport.sftpListDir(tab.sessionId, nodePath);
        setRemoteTreeChildren((prev) => ({
          ...prev,
          [nodePath]: list.filter((e) => e.is_dir),
        }));
      } catch {
        // Ignore unreadable remote directories
      }
    }
  };

  const enqueueUploads = useCallback(
    (entries: LocalUploadFile[], targetRemoteDir?: string) => {
      if (
        entries.length === 0 ||
        tab.sessionId === null ||
        tab.status !== 'connected'
      ) {
        return;
      }
      const destDir = targetRemoteDir ?? remotePathRef.current;
      const now = Date.now();
      const nextJobs: DualTransferJob[] = entries.map((entry, idx) => ({
        id: `job-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'upload',
        fileName: entry.name,
        localPath: entry.path,
        remotePath: joinRemotePath(destDir, entry.name),
        isDir: entry.is_dir,
        size: entry.size,
        status: 'queued',
        timestamp: now,
      }));
      setJobs((prev) => [...prev, ...nextJobs]);
    },
    [tab.sessionId, tab.status]
  );

  const enqueueUpload = useCallback(
    (entry: LocalFsEntry, targetRemoteDir?: string) => {
      enqueueUploads([entry], targetRemoteDir);
    },
    [enqueueUploads]
  );

  const enqueueExternalUploads = useCallback(
    (files: FileList | null, targetRemoteDir?: string) => {
      if (!files || files.length === 0 || tab.sessionId === null || tab.status !== 'connected') {
        return;
      }
      const destDir = targetRemoteDir ?? remotePathRef.current;
      const nextJobs: DualTransferJob[] = Array.from(files).map((file) => ({
        id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'upload',
        fileName: file.name,
        localPath: file.name,
        remotePath: joinRemotePath(destDir, file.name),
        isDir: false,
        size: file.size,
        status: 'queued',
        timestamp: Date.now(),
        rawFile: file,
      }));
      setJobs((prev) => [...prev, ...nextJobs]);
    },
    [tab.sessionId, tab.status]
  );

  // The host handles OS file drops itself, so they never arrive as DOM drop events.
  useEffect(() => {
    if (tab.status !== 'connected' || !transport.onNativeFileDrop) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void transport
      .onNativeFileDrop((paths, x, y) => {
        const target = document.elementFromPoint(x, y);
        if (!target || !rightPaneRef.current?.contains(target)) return;
        const destDir =
          target.closest<HTMLElement>('[data-remote-dir]')?.dataset.remoteDir ??
          remotePathRef.current;
        void Promise.all(
          paths.map((p) => transport.getLocalPathMeta(p).catch(() => null))
        ).then((metas) => {
          if (disposed) return;
          enqueueUploads(
            metas.filter((m): m is LocalUploadFile => m !== null),
            destDir
          );
        });
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tab.status, transport, enqueueUploads]);

  const enqueueDownloads = useCallback(
    (entries: SftpEntry[], targetLocalDir?: string) => {
      if (
        entries.length === 0 ||
        tab.sessionId === null ||
        tab.status !== 'connected'
      ) {
        return;
      }
      const destDir = targetLocalDir ?? localPathRef.current;
      if (!destDir) return;
      const now = Date.now();
      const nextJobs: DualTransferJob[] = entries.map((entry, idx) => ({
        id: `job-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'download',
        fileName: entry.name,
        localPath: joinLocalPath(destDir, entry.name, localSep),
        remotePath: entry.path,
        isDir: entry.is_dir,
        size: entry.size,
        status: 'queued',
        timestamp: now,
      }));
      setJobs((prev) => [...prev, ...nextJobs]);
    },
    [tab.sessionId, tab.status, localSep]
  );

  const enqueueDownload = useCallback(
    (entry: SftpEntry, targetLocalDir?: string) => {
      enqueueDownloads([entry], targetLocalDir);
    },
    [enqueueDownloads]
  );

  const handleDownloadToPicker = async (targets: SftpEntry[]) => {
    if (tab.sessionId === null || targets.length === 0) return;
    if (targets.length === 1 && !targets[0].is_dir) {
      const entry = targets[0];
      const destPath = await transport.pickSavePath(entry.name, []);
      if (!destPath) return;
      const job: DualTransferJob = {
        id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'download',
        fileName: entry.name,
        localPath: destPath,
        remotePath: entry.path,
        isDir: false,
        size: entry.size,
        status: 'queued',
        timestamp: Date.now(),
      };
      setJobs((prev) => [...prev, job]);
      return;
    }
    const folder = await transport.pickFolderPath();
    if (!folder) return;
    const now = Date.now();
    const nextJobs: DualTransferJob[] = targets.map((entry, idx) => ({
      id: `job-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      direction: 'download',
      fileName: entry.name,
      localPath: joinLocalPath(folder, entry.name, localSep),
      remotePath: entry.path,
      isDir: entry.is_dir,
      size: entry.size,
      status: 'queued',
      timestamp: now,
    }));
    setJobs((prev) => [...prev, ...nextJobs]);
  };

  const handlePickAndUpload = async () => {
    if (tab.sessionId === null || tab.status !== 'connected') return;
    try {
      const picked = await transport.pickUploadFiles();
      if (picked.length === 0) return;
      const destDir = remotePathRef.current;
      const nextJobs: DualTransferJob[] = picked.map((f) => ({
        id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'upload',
        fileName: f.name,
        localPath: f.path,
        remotePath: joinRemotePath(destDir, f.name),
        isDir: f.is_dir,
        size: f.size,
        status: 'queued',
        timestamp: Date.now(),
      }));
      setJobs((prev) => [...prev, ...nextJobs]);
    } catch (err: unknown) {
      setRemoteError(err instanceof Error ? err.message : String(err));
    }
  };

  // Sequential queue worker
  useEffect(() => {
    if (activeWorkerRef.current) return;
    const nextJob = jobs.find((j) => j.status === 'queued');
    if (!nextJob) return;
    const sid = sessionIdRef.current;
    if (sid === null || tab.status !== 'connected') return;

    activeWorkerRef.current = true;
    setJobs((prev) =>
      prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'active' } : j))
    );

    const resolveUploadConflict = async (
      targetDir: string,
      originalName: string
    ): Promise<{ action: SftpConflictAction; resolvedName: string }> => {
      let existingNames = new Set<string>();
      try {
        const list = await transport.sftpListDir(sid, targetDir);
        existingNames = new Set(list.map((entry) => entry.name));
      } catch {
        // Proceed when remote listing is unavailable
      }
      if (!hasDuplicateEntryName(originalName, existingNames)) {
        return { action: 'overwrite', resolvedName: originalName };
      }

      const remembered = sessionConflictPolicyRef.current;
      let chosenAction: SftpConflictAction;
      if (remembered) {
        chosenAction = remembered;
      } else {
        const renamedCandidate = generateUniqueFileName(
          originalName,
          existingNames
        );
        const decision = await new Promise<{
          action: SftpConflictAction;
          remember: boolean;
        }>((resolve) => {
          setPendingConflict({
            fileName: originalName,
            remoteDir: targetDir,
            renamedCandidate,
            resolve,
          });
        });
        setPendingConflict(null);
        chosenAction = decision.action;
        if (decision.remember) {
          sessionConflictPolicyRef.current = decision.action;
        }
      }

      if (chosenAction === 'rename') {
        return {
          action: 'rename',
          resolvedName: generateUniqueFileName(originalName, existingNames),
        };
      }
      return { action: chosenAction, resolvedName: originalName };
    };

    const run = async () => {
      try {
        let transferredBytes = nextJob.size;
        if (nextJob.direction === 'upload') {
          const targetDir =
            getRemoteParentPath(nextJob.remotePath) ?? remotePathRef.current;
          const { action, resolvedName } = await resolveUploadConflict(
            targetDir,
            nextJob.fileName
          );
          if (action === 'skip') {
            setJobs((prev) =>
              prev.map((j) =>
                j.id === nextJob.id ? { ...j, status: 'skipped' } : j
              )
            );
            return;
          }
          const finalRemotePath =
            action === 'rename'
              ? joinRemotePath(targetDir, resolvedName)
              : nextJob.remotePath;
          if (action === 'rename') {
            setJobs((prev) =>
              prev.map((j) =>
                j.id === nextJob.id
                  ? { ...j, fileName: resolvedName, remotePath: finalRemotePath }
                  : j
              )
            );
          }

          setProgressByJobId((prev) => ({
            ...prev,
            [nextJob.id]: createInitialProgress(nextJob.size, Date.now()),
          }));
          if (nextJob.rawFile) {
            let transferId: string | null = null;
            try {
              transferId = await transport.sftpUploadChunkBegin(
                sid,
                finalRemotePath
              );
              chunkTransferToJobRef.current.set(transferId, nextJob.id);
              let uploadedBytes = 0;
              for (
                let offset = 0;
                offset < nextJob.rawFile.size;
                offset += UPLOAD_CHUNK_BYTES
              ) {
                const slice = nextJob.rawFile.slice(
                  offset,
                  Math.min(offset + UPLOAD_CHUNK_BYTES, nextJob.rawFile.size)
                );
                const bytes = new Uint8Array(await slice.arrayBuffer());
                await transport.sftpUploadChunkWrite(
                  transferId,
                  uint8ToBase64(bytes)
                );
                uploadedBytes += bytes.byteLength;
                const nowMs = Date.now();
                setProgressByJobId((prev) => ({
                  ...prev,
                  [nextJob.id]: updateTransferProgress(
                    prev[nextJob.id],
                    uploadedBytes,
                    nextJob.rawFile!.size,
                    nowMs
                  ),
                }));
              }
              await transport.sftpUploadChunkFinish(transferId);
              transferredBytes = nextJob.rawFile.size;
            } catch (err) {
              if (transferId) {
                void transport.sftpUploadChunkAbort(transferId);
              }
              throw err;
            } finally {
              if (transferId) {
                chunkTransferToJobRef.current.delete(transferId);
              }
            }
          } else {
            transferredBytes = await transport.sftpUploadFromPath(
              sid,
              nextJob.localPath,
              finalRemotePath,
              nextJob.id
            );
          }
          const parentRemote = getRemoteParentPath(finalRemotePath);
          if (parentRemote && parentRemote === remotePathRef.current) {
            void loadRemoteDir(parentRemote, sid);
          }
        } else {
          setProgressByJobId((prev) => ({
            ...prev,
            [nextJob.id]: createInitialProgress(nextJob.size, Date.now()),
          }));
          transferredBytes = await transport.sftpDownloadToPath(
            sid,
            nextJob.remotePath,
            nextJob.localPath,
            nextJob.isDir,
            nextJob.id,
            nextJob.size
          );
          const parentLocal = getLocalParentPath(nextJob.localPath, localSep);
          if (parentLocal && parentLocal === localPathRef.current) {
            void loadLocalDir(parentLocal);
          }
        }
        setJobs((prev) =>
          prev.map((j) =>
            j.id === nextJob.id
              ? { ...j, status: 'success', size: transferredBytes || j.size }
              : j
          )
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setJobs((prev) =>
          prev.map((j) =>
            j.id === nextJob.id ? { ...j, status: 'failed', error: message } : j
          )
        );
      } finally {
        setProgressByJobId((prev) => {
          if (!(nextJob.id in prev)) return prev;
          const next = { ...prev };
          delete next[nextJob.id];
          return next;
        });
        activeWorkerRef.current = false;
      }
    };
    void run();
  }, [jobs, tab.status, transport, localSep, loadLocalDir, loadRemoteDir]);

  // Sorting helpers
  const toggleLocalSort = (key: LocalSortKey) => {
    if (Date.now() - lastResizeEndRef.current < 180) return;
    if (localSortKey !== key) {
      setLocalSortKey(key);
      setLocalSortDir('asc');
    } else if (localSortDir === 'asc') {
      setLocalSortDir('desc');
    } else {
      setLocalSortKey(null);
      setLocalSortDir(null);
    }
  };

  const toggleRemoteSort = (key: RemoteSortKey) => {
    if (Date.now() - lastResizeEndRef.current < 180) return;
    if (remoteSortKey !== key) {
      setRemoteSortKey(key);
      setRemoteSortDir('asc');
    } else if (remoteSortDir === 'asc') {
      setRemoteSortDir('desc');
    } else {
      setRemoteSortKey(null);
      setRemoteSortDir(null);
    }
  };

  const startColumnResize = (
    e: React.MouseEvent,
    tableRef: React.RefObject<HTMLTableElement | null>,
    colIndex: number,
    startRatios: number[],
    setter: React.Dispatch<React.SetStateAction<number[]>>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const tableWidth =
      tableRef.current?.getBoundingClientRect().width ?? 600;
    const snapshot = [...startRatios];

    const onMove = (ev: MouseEvent) => {
      const next = resizeAdjacentColumns(
        snapshot,
        colIndex,
        ev.clientX - startX,
        tableWidth
      );
      setter(next);
    };
    const onUp = () => {
      lastResizeEndRef.current = Date.now();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const sortedLocalEntries = useMemo(() => {
    const list = [...localEntries];
    if (!localSortKey || !localSortDir) {
      return list.sort(
        (a, b) =>
          Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)
      );
    }
    const mul = localSortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      let cmp = 0;
      switch (localSortKey) {
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'size':
          cmp = (a.is_dir ? -1 : a.size) - (b.is_dir ? -1 : b.size);
          break;
        case 'filetype':
          cmp = a.file_type.localeCompare(b.file_type);
          break;
        case 'modified':
          cmp = (a.modified ?? 0) - (b.modified ?? 0);
          break;
      }
      return cmp !== 0 ? cmp * mul : a.name.localeCompare(b.name);
    });
  }, [localEntries, localSortKey, localSortDir]);

  const sortedRemoteEntries = useMemo(() => {
    const list = [...remoteEntries];
    if (!remoteSortKey || !remoteSortDir) {
      return list.sort(
        (a, b) =>
          Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)
      );
    }
    const mul = remoteSortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      let cmp = 0;
      switch (remoteSortKey) {
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'size':
          cmp = (a.is_dir ? -1 : a.size) - (b.is_dir ? -1 : b.size);
          break;
        case 'modified':
          cmp = (a.modified ?? 0) - (b.modified ?? 0);
          break;
        case 'permissions':
          cmp = (a.permissions ?? 0) - (b.permissions ?? 0);
          break;
        case 'owner':
          cmp = formatOwnerGroup(a).localeCompare(formatOwnerGroup(b));
          break;
      }
      return cmp !== 0 ? cmp * mul : a.name.localeCompare(b.name);
    });
  }, [remoteEntries, remoteSortKey, remoteSortDir]);

  const localSummary = useMemo(() => {
    let files = 0;
    let dirs = 0;
    let totalBytes = 0;
    for (const e of localEntries) {
      if (e.is_dir) dirs += 1;
      else {
        files += 1;
        totalBytes += e.size;
      }
    }
    return { files, dirs, totalBytes };
  }, [localEntries]);

  const remoteSummary = useMemo(() => {
    let files = 0;
    let dirs = 0;
    let totalBytes = 0;
    for (const e of remoteEntries) {
      if (e.is_dir) dirs += 1;
      else {
        files += 1;
        totalBytes += e.size;
      }
    }
    return { files, dirs, totalBytes };
  }, [remoteEntries]);

  const queuedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'queued' || j.status === 'active'),
    [jobs]
  );
  const failedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'failed'),
    [jobs]
  );
  const successJobs = useMemo(
    () =>
      jobs.filter((j) => j.status === 'success' || j.status === 'skipped'),
    [jobs]
  );

  const displayedJobs =
    queueTab === 'queued'
      ? queuedJobs
      : queueTab === 'failed'
        ? failedJobs
        : successJobs;

  // Resizers
  const startVerticalSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = panesRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const next = (ev.clientX - rect.left) / Math.max(1, rect.width);
      setSplitRatio(Math.min(0.8, Math.max(0.2, next)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startPaneTreeDrag = (
    e: React.MouseEvent,
    paneRef: React.RefObject<HTMLDivElement | null>,
    setter: React.Dispatch<React.SetStateAction<number>>
  ) => {
    e.preventDefault();
    const el = paneRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const next = (ev.clientY - rect.top) / Math.max(1, rect.height);
      setter(Math.min(0.75, Math.max(0.18, next)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startQueueResizeDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = queueHeight;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      setQueueHeight(Math.min(420, Math.max(110, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Modal handlers
  const handleConfirmMkdir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mkdirModal) return;
    const trimmed = mkdirName.trim();
    if (!trimmed || trimmed.includes('/') || trimmed.includes('\\')) {
      setMkdirErr(t('sftpErrNameRequired'));
      return;
    }
    try {
      if (mkdirModal.side === 'local') {
        const dest = joinLocalPath(mkdirModal.basePath, trimmed, localSep);
        await transport.localFsMkdir(dest);
        setMkdirModal(null);
        await loadLocalDir(mkdirModal.basePath);
      } else {
        if (tab.sessionId === null) return;
        const dest = joinRemotePath(mkdirModal.basePath, trimmed);
        await transport.sftpMkdir(tab.sessionId, dest);
        setMkdirModal(null);
        await loadRemoteDir(mkdirModal.basePath);
      }
    } catch (err: unknown) {
      setMkdirErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameModal) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed.includes('/') || trimmed.includes('\\')) {
      setRenameErr(t('sftpErrNameRequired'));
      return;
    }
    try {
      if (renameModal.side === 'local') {
        const parent = getLocalParentPath(renameModal.path, localSep);
        if (!parent) return;
        const nextPath = joinLocalPath(parent, trimmed, localSep);
        await transport.localFsRename(renameModal.path, nextPath);
        setRenameModal(null);
        await loadLocalDir(localPath);
      } else {
        if (tab.sessionId === null) return;
        const parent = getRemoteParentPath(renameModal.path) ?? '/';
        const nextPath = joinRemotePath(parent, trimmed);
        await transport.sftpRename(tab.sessionId, renameModal.path, nextPath);
        setRenameModal(null);
        await loadRemoteDir(remotePath);
      }
    } catch (err: unknown) {
      setRenameErr(err instanceof Error ? err.message : String(err));
    }
  };

  const renderLocalTreeNode = (
    nodePath: string,
    depth: number,
    isRoot = false,
    isSymlink = false
  ): React.ReactNode => {
    const nodeKey = normalizeLocalTreeKey(nodePath, localSep);
    const expanded = localExpanded.has(nodeKey);
    const selected =
      Boolean(localPath) &&
      normalizeLocalTreeKey(localPath, localSep) === nodeKey;
    const children = localTreeChildren[nodeKey] ?? [];
    const label = isRoot ? nodePath : getTreeNodeLabel(nodePath, localSep);
    const isDropTarget = treeDropPath === `local:${nodeKey}`;

    return (
      <div key={nodeKey}>
        <div
          className={`sftp-tree-row ${selected ? 'selected' : ''} ${
            isDropTarget ? 'drop-target' : ''
          }`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() =>
            void loadLocalDir(nodePath, undefined, { scrollTree: false })
          }
          onDragOver={(e) => {
            if (dragRef.current?.side === 'remote') {
              e.preventDefault();
              e.stopPropagation();
              setTreeDropPath(`local:${nodeKey}`);
            }
          }}
          onDragLeave={() => {
            setTreeDropPath((cur) => (cur === `local:${nodeKey}` ? null : cur));
          }}
          onDrop={(e) => {
            if (dragRef.current?.side === 'remote') {
              e.preventDefault();
              e.stopPropagation();
              setTreeDropPath(null);
              enqueueDownloads(dragRef.current.entries, nodePath);
              dragRef.current = null;
            }
          }}
        >
          <button
            type="button"
            className="sftp-tree-toggle"
            onClick={(e) => {
              e.stopPropagation();
              void toggleLocalTreeNode(nodePath);
            }}
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {isRoot ? (
            <HardDrive size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : isSymlink ? (
            <FolderSymlink size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : (
            <Folder size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          )}
          <span className="sftp-tree-label" title={nodePath}>
            {label}
          </span>
        </div>
        {expanded &&
          children.map((child) =>
            renderLocalTreeNode(child.path, depth + 1, false, child.is_symlink)
          )}
      </div>
    );
  };

  const renderRemoteTreeNode = (
    nodePath: string,
    depth: number,
    isRoot = false,
    isSymlink = false
  ): React.ReactNode => {
    const expanded = remoteExpanded.has(nodePath);
    const selected = remotePath === nodePath;
    const children = remoteTreeChildren[nodePath] ?? [];
    const label = isRoot ? nodePath : getTreeNodeLabel(nodePath, '/');
    const isDropTarget = treeDropPath === `remote:${nodePath}`;

    return (
      <div key={nodePath}>
        <div
          data-remote-dir={nodePath}
          className={`sftp-tree-row ${selected ? 'selected' : ''} ${
            isDropTarget ? 'drop-target' : ''
          }`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() =>
            void loadRemoteDir(nodePath, undefined, { scrollTree: false })
          }
          onDragOver={(e) => {
            if (
              tab.status === 'connected' &&
              (dragRef.current?.side === 'local' ||
                (e.dataTransfer.types && e.dataTransfer.types.includes('Files')))
            ) {
              e.preventDefault();
              e.stopPropagation();
              setTreeDropPath(`remote:${nodePath}`);
            }
          }}
          onDragLeave={() => {
            setTreeDropPath((cur) => (cur === `remote:${nodePath}` ? null : cur));
          }}
          onDrop={(e) => {
            if (tab.status !== 'connected') return;
            e.preventDefault();
            e.stopPropagation();
            setTreeDropPath(null);
            if (dragRef.current?.side === 'local') {
              enqueueUploads(dragRef.current.entries, nodePath);
              dragRef.current = null;
            } else if (e.dataTransfer.files?.length) {
              enqueueExternalUploads(e.dataTransfer.files, nodePath);
            }
          }}
        >
          <button
            type="button"
            className="sftp-tree-toggle"
            onClick={(e) => {
              e.stopPropagation();
              void toggleRemoteTreeNode(nodePath);
            }}
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          {isSymlink ? (
            <FolderSymlink size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : (
            <Folder size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          )}
          <span className="sftp-tree-label" title={nodePath}>
            {label}
          </span>
        </div>
        {expanded &&
          children.map((child) =>
            renderRemoteTreeNode(child.path, depth + 1, false, child.is_symlink)
          )}
      </div>
    );
  };

  const renderLocalSortIcon = (key: LocalSortKey) => {
    if (localSortKey !== key || !localSortDir) return null;
    return localSortDir === 'asc' ? (
      <ArrowUp size={11} style={{ flexShrink: 0 }} />
    ) : (
      <ArrowDown size={11} style={{ flexShrink: 0 }} />
    );
  };

  const renderRemoteSortIcon = (key: RemoteSortKey) => {
    if (remoteSortKey !== key || !remoteSortDir) return null;
    return remoteSortDir === 'asc' ? (
      <ArrowUp size={11} style={{ flexShrink: 0 }} />
    ) : (
      <ArrowDown size={11} style={{ flexShrink: 0 }} />
    );
  };

  const attachMultiDragBadge = (
    e: React.DragEvent,
    count: number
  ) => {
    if (count <= 1) return;
    const badge = document.createElement('div');
    badge.textContent = t('sftpSelectedCountTitle', { count });
    badge.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;padding:4px 10px;border-radius:6px;' +
      'background:#292e42;color:#c0caf5;border:1px solid #7aa2f7;font-size:12px;font-weight:600;pointer-events:none;';
    document.body.appendChild(badge);
    e.dataTransfer.setDragImage(badge, 12, 12);
    window.setTimeout(() => badge.remove(), 0);
  };

  const startListMarquee = (
    e: React.MouseEvent<HTMLDivElement>,
    side: 'local' | 'remote',
    boxEl: HTMLDivElement | null
  ) => {
    if (e.button !== 0 || !boxEl) return;
    const targetEl = e.target as HTMLElement;
    // Never start marquee selection when clicking/dragging on filenames so users can drag directly to transfer
    if (
      targetEl.closest('thead') ||
      targetEl.closest('.sftp-col-resizer') ||
      targetEl.closest('td[data-name-cell="true"]')
    ) {
      return;
    }

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const boxRect = boxEl.getBoundingClientRect();
    // Snapshot scrollable content bounds BEFORE mounting marquee overlay so dragging never expands scrollbars
    const maxW = Math.max(boxEl.clientWidth, boxEl.scrollWidth);
    const maxH = Math.max(boxEl.clientHeight, boxEl.scrollHeight);
    const startX = startClientX - boxRect.left + boxEl.scrollLeft;
    const startY = startClientY - boxRect.top + boxEl.scrollTop;
    const additive = e.shiftKey || isPrimaryModifier(e);
    const baseSelection = new Set(
      side === 'local' ? selectedLocalPaths : selectedRemotePaths
    );
    let active = false;

    const getRowRects = (): Array<{ path: string; rect: SelectionRect }> => {
      const rows = boxEl.querySelectorAll<HTMLTableRowElement>('tr[data-entry-path]');
      const currentBoxRect = boxEl.getBoundingClientRect();
      const result: Array<{ path: string; rect: SelectionRect }> = [];
      rows.forEach((row) => {
        const entryPath = row.dataset.entryPath;
        if (!entryPath) return;
        const r = row.getBoundingClientRect();
        result.push({
          path: entryPath,
          rect: {
            left: r.left - currentBoxRect.left + boxEl.scrollLeft,
            top: r.top - currentBoxRect.top + boxEl.scrollTop,
            right: r.right - currentBoxRect.left + boxEl.scrollLeft,
            bottom: r.bottom - currentBoxRect.top + boxEl.scrollTop,
          },
        });
      });
      return result;
    };

    const onMove = (ev: MouseEvent) => {
      const dist = Math.hypot(
        ev.clientX - startClientX,
        ev.clientY - startClientY
      );
      if (!active && dist < 5) return;
      if (!active) {
        active = true;
        window.getSelection()?.removeAllRanges();
      }
      const curBoxRect = boxEl.getBoundingClientRect();
      const curX = ev.clientX - curBoxRect.left + boxEl.scrollLeft;
      const curY = ev.clientY - curBoxRect.top + boxEl.scrollTop;
      const clamped = clampMarqueeRect(startX, startY, curX, curY, maxW, maxH);

      setMarqueeBox({
        side,
        left: clamped.left,
        top: clamped.top,
        width: Math.max(1, clamped.width),
        height: Math.max(1, clamped.height),
      });

      const nextSet = computeMarqueeSelection(
        getRowRects(),
        {
          left: clamped.left,
          top: clamped.top,
          right: clamped.right,
          bottom: clamped.bottom,
        },
        additive,
        baseSelection
      );
      if (side === 'local') {
        setSelectedLocalPaths(nextSet);
      } else {
        setSelectedRemotePaths(nextSet);
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (active) {
        setMarqueeBox(null);
        suppressRowClickRef.current = true;
        window.setTimeout(() => {
          suppressRowClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const showRemoteUnixCols = remoteOs !== 'windows';
  const localParent = localPath ? getLocalParentPath(localPath, localSep) : null;
  const remoteParent = getRemoteParentPath(remotePath);

  return (
    <div ref={containerRef} className="sftp-dual-root">
      {/* Status bar */}
      <div className="sftp-dual-status-bar">
        <div className="sftp-dual-status-left">
          <span className={`sftp-status-dot status-${tab.status}`} />
          <span className="protocol-badge">{protocolMode.toUpperCase()}</span>
          <strong>{tab.bookmarkName}</strong>
          <span style={{ color: 'var(--text-muted)' }}>({tab.hostLabel})</span>
          <span className="sftp-dual-status-text">
            {tab.status === 'connecting'
              ? t('sftpConnectingStatus', {
                  protocol: transferProtocol.toUpperCase(),
                })
              : tab.status === 'connected'
                ? t('sftpConnectedStatus')
                : tab.status === 'error'
                  ? tab.errorMessage || t('error')
                  : t('sftpClosedStatus')}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {(tab.status === 'error' || tab.status === 'closed') && (
            <button
              type="button"
              className="btn-primary"
              style={{ padding: '3px 10px', fontSize: 12 }}
              onClick={() =>
                void (onReconnect ? onReconnect() : reconnectSftpTab(tab.id))
              }
            >
              <RotateCcw size={12} style={{ marginRight: 4 }} />
              {t('sftpReconnect')}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            style={{
              padding: '3px 10px',
              fontSize: 12,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
            onClick={() => {
              if (localPath) void loadLocalDir(localPath);
              if (tab.sessionId !== null && tab.status === 'connected') {
                void loadRemoteDir(remotePath);
              }
            }}
          >
            <RefreshCw size={12} />
            <span>{t('sftpRefreshBoth')}</span>
          </button>
        </div>
      </div>
      {protocolMode === 'scp' && (
        <div className="scp-fallback-banner" role="status">
          {t('scpFallbackBanner')}
        </div>
      )}

      {/* Dual Site Panes */}
      <div ref={panesRef} className="sftp-dual-panes">
        {/* LEFT: Local Site */}
        <div
          ref={leftPaneRef}
          className="sftp-dual-pane"
          style={{ width: `${(splitRatio * 100).toFixed(2)}%` }}
        >
          <div className="sftp-dual-pathbar">
            <span className="sftp-dual-site-label">{t('sftpLocalSite')}:</span>
            <button
              type="button"
              className="icon-btn"
              disabled={!localParent}
              onClick={() => localParent && void loadLocalDir(localParent)}
              title={t('sftpParentTooltip')}
            >
              <ArrowUp size={13} />
            </button>
            <input
              className="sftp-path-input"
              value={localPathInput}
              onChange={(e) => setLocalPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadLocalDir(localPathInput);
              }}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => localPath && void loadLocalDir(localPath)}
              title={t('sftpRefreshTooltip')}
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!localPath}
              onClick={() => {
                setMkdirName('');
                setMkdirErr(null);
                setMkdirModal({ side: 'local', basePath: localPath });
              }}
              title={t('sftpNewFolderTooltip')}
            >
              <FolderPlus size={13} />
            </button>
          </div>

          {localError && (
            <div className="sftp-dual-error">{localError}</div>
          )}

          {/* Local Folder Tree */}
          <div
            ref={localTreeBoxRef}
            className="sftp-dual-tree-box"
            style={{ height: `${(localTreeRatio * 100).toFixed(2)}%` }}
          >
            {localRoots.map((root) => renderLocalTreeNode(root, 0, true))}
          </div>

          <div
            className="sftp-dual-resizer-h"
            onMouseDown={(e) => startPaneTreeDrag(e, leftPaneRef, setLocalTreeRatio)}
          />

          {/* Local File List */}
          <div
            ref={localListBoxRef}
            tabIndex={0}
            className={`sftp-dual-list-box ${localDropActive ? 'drop-active' : ''}`}
            onMouseDown={(e) => startListMarquee(e, 'local', localListBoxRef.current)}
            onClick={(e) => {
              if (suppressRowClickRef.current) return;
              if (!(e.target as HTMLElement).closest('td[data-name-cell="true"]')) {
                setSelectedLocalPaths(new Set());
                setLocalAnchorPath(null);
              }
            }}
            onKeyDown={(e) => {
              if (isPrimaryModifier(e) && e.key.toUpperCase() === 'A') {
                e.preventDefault();
                setSelectedLocalPaths(
                  new Set(sortedLocalEntries.map((item) => item.path))
                );
              }
            }}
            onDragOver={(e) => {
              if (dragRef.current?.side === 'remote') {
                e.preventDefault();
                setLocalDropActive(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setLocalDropActive(false);
              }
            }}
            onDrop={(e) => {
              setLocalDropActive(false);
              if (dragRef.current?.side === 'remote') {
                e.preventDefault();
                enqueueDownloads(dragRef.current.entries, localPath);
                dragRef.current = null;
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu({ kind: 'local-bg', x: e.clientX, y: e.clientY });
            }}
          >
            <table
              ref={localTableRef}
              className="sftp-table sftp-table-resizable"
            >
              <colgroup>
                {localCols.map((w, idx) => (
                  <col key={idx} style={{ width: `${w.toFixed(2)}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleLocalSort('name')}
                  >
                    <span className="sftp-th-inner">
                      <span>{t('sftpColName')}</span>
                      {renderLocalSortIcon('name')}
                    </span>
                    <span
                      className="sftp-col-resizer"
                      title={t('sftpColResizeTooltip')}
                      onMouseDown={(e) =>
                        startColumnResize(
                          e,
                          localTableRef,
                          0,
                          localCols,
                          setLocalCols
                        )
                      }
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setLocalCols(DEFAULT_LOCAL_COLS);
                      }}
                    />
                  </th>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleLocalSort('size')}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: 'size-unit',
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                  >
                    <span className="sftp-th-inner">
                      <span>
                        {t('sftpColSize')} ({sizeUnit})
                      </span>
                      {renderLocalSortIcon('size')}
                    </span>
                    <span
                      className="sftp-col-resizer"
                      title={t('sftpColResizeTooltip')}
                      onMouseDown={(e) =>
                        startColumnResize(
                          e,
                          localTableRef,
                          1,
                          localCols,
                          setLocalCols
                        )
                      }
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setLocalCols(DEFAULT_LOCAL_COLS);
                      }}
                    />
                  </th>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleLocalSort('filetype')}
                  >
                    <span className="sftp-th-inner">
                      <span>{t('sftpColFiletype')}</span>
                      {renderLocalSortIcon('filetype')}
                    </span>
                    <span
                      className="sftp-col-resizer"
                      title={t('sftpColResizeTooltip')}
                      onMouseDown={(e) =>
                        startColumnResize(
                          e,
                          localTableRef,
                          2,
                          localCols,
                          setLocalCols
                        )
                      }
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setLocalCols(DEFAULT_LOCAL_COLS);
                      }}
                    />
                  </th>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleLocalSort('modified')}
                  >
                    <span className="sftp-th-inner">
                      <span>{t('sftpColModified')}</span>
                      {renderLocalSortIcon('modified')}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {localParent && (
                  <tr
                    className="sftp-row-interactive sftp-parent-row"
                    onDoubleClick={() => void loadLocalDir(localParent)}
                  >
                    <td colSpan={4}>
                      <div className="sftp-name-cell">
                        <Folder
                          size={14}
                          style={{ color: 'var(--accent)', flexShrink: 0 }}
                        />
                        <span>..</span>
                      </div>
                    </td>
                  </tr>
                )}
                {sortedLocalEntries.map((entry) => {
                  const isSelected = selectedLocalPaths.has(entry.path);
                  return (
                  <tr
                    key={entry.path}
                    data-entry-path={entry.path}
                    data-selected={isSelected ? 'true' : 'false'}
                    className={`sftp-row-interactive ${
                      isSelected ? 'sftp-row-selected' : ''
                    }`}
                    onContextMenu={(e) => {
                      const targetEl = e.target as HTMLElement;
                      if (!isSelected && !targetEl.closest('td[data-name-cell="true"]')) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      const resolved = resolveContextMenuTargets(
                        sortedLocalEntries,
                        selectedLocalPaths,
                        entry
                      );
                      setSelectedLocalPaths(resolved.nextSelected);
                      setLocalAnchorPath(resolved.nextAnchor);
                      setContextMenu({
                        kind: 'local-entry',
                        x: e.clientX,
                        y: e.clientY,
                        entries: resolved.targets,
                      });
                    }}
                  >
                    <td
                      data-name-cell="true"
                      className="sftp-name-td"
                      draggable
                      onClick={(e) => {
                        if (suppressRowClickRef.current) return;
                        const ordered = sortedLocalEntries.map((item) => item.path);
                        const next = computeClickSelection(
                          ordered,
                          selectedLocalPaths,
                          localAnchorPath,
                          entry.path,
                          {
                            shiftKey: e.shiftKey,
                            ctrlOrMetaKey: isPrimaryModifier(e),
                          }
                        );
                        setSelectedLocalPaths(next.selected);
                        setLocalAnchorPath(next.anchor);
                      }}
                      onDragStart={(e) => {
                        let entries: LocalFsEntry[];
                        if (
                          selectedLocalPaths.has(entry.path) &&
                          selectedLocalPaths.size > 0
                        ) {
                          entries = sortedLocalEntries.filter((item) =>
                            selectedLocalPaths.has(item.path)
                          );
                        } else {
                          entries = [entry];
                          setSelectedLocalPaths(new Set([entry.path]));
                          setLocalAnchorPath(entry.path);
                        }
                        dragRef.current = { side: 'local', entries };
                        e.dataTransfer.effectAllowed = 'copy';
                        e.dataTransfer.setData('text/plain', entry.path);
                        attachMultiDragBadge(e, entries.length);
                      }}
                      onDragEnd={() => {
                        dragRef.current = null;
                        setLocalDropActive(false);
                        setRemoteDropActive(false);
                        setTreeDropPath(null);
                      }}
                      onDoubleClick={() => {
                        if (entry.is_dir) {
                          void loadLocalDir(entry.path);
                        } else {
                          enqueueUpload(entry);
                        }
                      }}
                    >
                      <div className="sftp-name-cell">
                        {entry.is_dir ? (
                          entry.is_symlink ? (
                            <FolderSymlink
                              size={14}
                              style={{ color: 'var(--accent)', flexShrink: 0 }}
                            />
                          ) : (
                            <Folder
                              size={14}
                              style={{ color: 'var(--accent)', flexShrink: 0 }}
                            />
                          )
                        ) : (
                          <FileIcon size={14} style={{ flexShrink: 0 }} />
                        )}
                        <span className="sftp-name-text" title={entry.name}>
                          {entry.name}
                        </span>
                      </div>
                    </td>
                    <td>{entry.is_dir ? '' : formatSize(entry.size, sizeUnit)}</td>
                    <td style={{ color: 'var(--text-muted)' }}>
                      {entry.file_type}
                    </td>
                    <td>{formatModified(entry.modified)}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
            {marqueeBox?.side === 'local' && (
              <div
                className="sftp-marquee-box"
                style={{
                  left: marqueeBox.left,
                  top: marqueeBox.top,
                  width: marqueeBox.width,
                  height: marqueeBox.height,
                }}
              />
            )}
          </div>

          <div className="sftp-dual-summary">
            {t('sftpPaneSummary', {
              files: localSummary.files,
              dirs: localSummary.dirs,
              size: formatSize(localSummary.totalBytes, sizeUnit),
            })}
            {selectedLocalPaths.size > 0 &&
              ` · ${t('sftpSelectedCountTitle', {
                count: selectedLocalPaths.size,
              })}`}
          </div>
        </div>

        {/* Vertical Splitter between Local & Remote */}
        <div
          className="sftp-dual-resizer-v"
          onMouseDown={startVerticalSplitDrag}
        />

        {/* RIGHT: Remote Site */}
        <div
          ref={rightPaneRef}
          className="sftp-dual-pane"
          style={{ width: `${((1 - splitRatio) * 100).toFixed(2)}%` }}
        >
          <div className="sftp-dual-pathbar">
            <span className="sftp-dual-site-label">{t('sftpRemoteSite')}:</span>
            <button
              type="button"
              className="icon-btn"
              disabled={!remoteParent || tab.status !== 'connected'}
              onClick={() => remoteParent && void loadRemoteDir(remoteParent)}
              title={t('sftpParentTooltip')}
            >
              <ArrowUp size={13} />
            </button>
            <input
              className="sftp-path-input"
              value={remotePathInput}
              disabled={tab.status !== 'connected'}
              onChange={(e) => setRemotePathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadRemoteDir(remotePathInput);
              }}
            />
            <button
              type="button"
              className="icon-btn"
              disabled={tab.status !== 'connected'}
              onClick={() => void loadRemoteDir(remotePath)}
              title={t('sftpRefreshTooltip')}
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={tab.status !== 'connected'}
              onClick={() => {
                setMkdirName('');
                setMkdirErr(null);
                setMkdirModal({ side: 'remote', basePath: remotePath });
              }}
              title={t('sftpNewFolderTooltip')}
            >
              <FolderPlus size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={tab.status !== 'connected'}
              onClick={() => void handlePickAndUpload()}
              title={t('sftpUploadTooltip')}
            >
              <Upload size={13} />
            </button>
          </div>

          {remoteError && (
            <div className="sftp-dual-error">{remoteError}</div>
          )}

          {/* Remote Folder Tree */}
          <div
            ref={remoteTreeBoxRef}
            className="sftp-dual-tree-box"
            style={{ height: `${(remoteTreeRatio * 100).toFixed(2)}%` }}
          >
            {tab.status === 'connected' ? (
              renderRemoteTreeNode(remoteRoot, 0, true)
            ) : (
              <div style={{ padding: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                {tab.status === 'connecting'
                  ? t('sftpConnectingStatus', {
                      protocol: transferProtocol.toUpperCase(),
                    })
                  : tab.errorMessage || t('sftpClosedStatus')}
              </div>
            )}
          </div>

          <div
            className="sftp-dual-resizer-h"
            onMouseDown={(e) => startPaneTreeDrag(e, rightPaneRef, setRemoteTreeRatio)}
          />

          {/* Remote File List */}
          <div
            ref={remoteListBoxRef}
            tabIndex={0}
            className={`sftp-dual-list-box ${remoteDropActive ? 'drop-active' : ''}`}
            onMouseDown={(e) =>
              startListMarquee(e, 'remote', remoteListBoxRef.current)
            }
            onClick={(e) => {
              if (suppressRowClickRef.current) return;
              if (!(e.target as HTMLElement).closest('td[data-name-cell="true"]')) {
                setSelectedRemotePaths(new Set());
                setRemoteAnchorPath(null);
              }
            }}
            onKeyDown={(e) => {
              if (isPrimaryModifier(e) && e.key.toUpperCase() === 'A') {
                e.preventDefault();
                setSelectedRemotePaths(
                  new Set(sortedRemoteEntries.map((item) => item.path))
                );
              }
            }}
            onDragOver={(e) => {
              if (tab.status !== 'connected') return;
              if (
                dragRef.current?.side === 'local' ||
                (e.dataTransfer.types && e.dataTransfer.types.includes('Files'))
              ) {
                e.preventDefault();
                setRemoteDropActive(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setRemoteDropActive(false);
              }
            }}
            onDrop={(e) => {
              setRemoteDropActive(false);
              if (tab.status !== 'connected') return;
              e.preventDefault();
              if (dragRef.current?.side === 'local') {
                enqueueUploads(dragRef.current.entries, remotePath);
                dragRef.current = null;
              } else if (e.dataTransfer.files?.length) {
                enqueueExternalUploads(e.dataTransfer.files, remotePath);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu({ kind: 'remote-bg', x: e.clientX, y: e.clientY });
            }}
          >
            <table
              ref={remoteTableRef}
              className="sftp-table sftp-table-resizable"
            >
              <colgroup>
                {(showRemoteUnixCols ? remoteUnixCols : remoteWinCols).map(
                  (w, idx) => (
                    <col key={idx} style={{ width: `${w.toFixed(2)}%` }} />
                  )
                )}
              </colgroup>
              <thead>
                <tr>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleRemoteSort('name')}
                  >
                    <span className="sftp-th-inner">
                      <span>{t('sftpColName')}</span>
                      {renderRemoteSortIcon('name')}
                    </span>
                    <span
                      className="sftp-col-resizer"
                      title={t('sftpColResizeTooltip')}
                      onMouseDown={(e) =>
                        startColumnResize(
                          e,
                          remoteTableRef,
                          0,
                          showRemoteUnixCols ? remoteUnixCols : remoteWinCols,
                          showRemoteUnixCols
                            ? setRemoteUnixCols
                            : setRemoteWinCols
                        )
                      }
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (showRemoteUnixCols) {
                          setRemoteUnixCols(DEFAULT_REMOTE_UNIX_COLS);
                        } else {
                          setRemoteWinCols(DEFAULT_REMOTE_WIN_COLS);
                        }
                      }}
                    />
                  </th>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleRemoteSort('size')}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: 'size-unit',
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                  >
                    <span className="sftp-th-inner">
                      <span>
                        {t('sftpColSize')} ({sizeUnit})
                      </span>
                      {renderRemoteSortIcon('size')}
                    </span>
                    <span
                      className="sftp-col-resizer"
                      title={t('sftpColResizeTooltip')}
                      onMouseDown={(e) =>
                        startColumnResize(
                          e,
                          remoteTableRef,
                          1,
                          showRemoteUnixCols ? remoteUnixCols : remoteWinCols,
                          showRemoteUnixCols
                            ? setRemoteUnixCols
                            : setRemoteWinCols
                        )
                      }
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (showRemoteUnixCols) {
                          setRemoteUnixCols(DEFAULT_REMOTE_UNIX_COLS);
                        } else {
                          setRemoteWinCols(DEFAULT_REMOTE_WIN_COLS);
                        }
                      }}
                    />
                  </th>
                  <th
                    className="sftp-th-sortable"
                    onClick={() => toggleRemoteSort('modified')}
                  >
                    <span className="sftp-th-inner">
                      <span>{t('sftpColModified')}</span>
                      {renderRemoteSortIcon('modified')}
                    </span>
                    {showRemoteUnixCols && (
                      <span
                        className="sftp-col-resizer"
                        title={t('sftpColResizeTooltip')}
                        onMouseDown={(e) =>
                          startColumnResize(
                            e,
                            remoteTableRef,
                            2,
                            remoteUnixCols,
                            setRemoteUnixCols
                          )
                        }
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setRemoteUnixCols(DEFAULT_REMOTE_UNIX_COLS);
                        }}
                      />
                    )}
                  </th>
                  {showRemoteUnixCols && (
                    <>
                      <th
                        className="sftp-th-sortable"
                        onClick={() => toggleRemoteSort('permissions')}
                      >
                        <span className="sftp-th-inner">
                          <span>{t('sftpColPermissions')}</span>
                          {renderRemoteSortIcon('permissions')}
                        </span>
                        <span
                          className="sftp-col-resizer"
                          title={t('sftpColResizeTooltip')}
                          onMouseDown={(e) =>
                            startColumnResize(
                              e,
                              remoteTableRef,
                              3,
                              remoteUnixCols,
                              setRemoteUnixCols
                            )
                          }
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRemoteUnixCols(DEFAULT_REMOTE_UNIX_COLS);
                          }}
                        />
                      </th>
                      <th
                        className="sftp-th-sortable"
                        onClick={() => toggleRemoteSort('owner')}
                      >
                        <span className="sftp-th-inner">
                          <span>{t('sftpColOwnerGroup')}</span>
                          {renderRemoteSortIcon('owner')}
                        </span>
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {remoteParent && tab.status === 'connected' && (
                  <tr
                    className="sftp-row-interactive sftp-parent-row"
                    onDoubleClick={() => void loadRemoteDir(remoteParent)}
                  >
                    <td colSpan={showRemoteUnixCols ? 5 : 3}>
                      <div className="sftp-name-cell">
                        <Folder
                          size={14}
                          style={{ color: 'var(--accent)', flexShrink: 0 }}
                        />
                        <span>..</span>
                      </div>
                    </td>
                  </tr>
                )}
                {sortedRemoteEntries.map((entry) => {
                  const isSelected = selectedRemotePaths.has(entry.path);
                  return (
                  <tr
                    key={entry.path}
                    data-entry-path={entry.path}
                    data-selected={isSelected ? 'true' : 'false'}
                    className={`sftp-row-interactive ${
                      isSelected ? 'sftp-row-selected' : ''
                    }`}
                    onContextMenu={(e) => {
                      const targetEl = e.target as HTMLElement;
                      if (!isSelected && !targetEl.closest('td[data-name-cell="true"]')) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      const resolved = resolveContextMenuTargets(
                        sortedRemoteEntries,
                        selectedRemotePaths,
                        entry
                      );
                      setSelectedRemotePaths(resolved.nextSelected);
                      setRemoteAnchorPath(resolved.nextAnchor);
                      setContextMenu({
                        kind: 'remote-entry',
                        x: e.clientX,
                        y: e.clientY,
                        entries: resolved.targets,
                      });
                    }}
                  >
                    <td
                      data-name-cell="true"
                      className="sftp-name-td"
                      draggable
                      onClick={(e) => {
                        if (suppressRowClickRef.current) return;
                        const ordered = sortedRemoteEntries.map((item) => item.path);
                        const next = computeClickSelection(
                          ordered,
                          selectedRemotePaths,
                          remoteAnchorPath,
                          entry.path,
                          {
                            shiftKey: e.shiftKey,
                            ctrlOrMetaKey: isPrimaryModifier(e),
                          }
                        );
                        setSelectedRemotePaths(next.selected);
                        setRemoteAnchorPath(next.anchor);
                      }}
                      onDragStart={(e) => {
                        let entries: SftpEntry[];
                        if (
                          selectedRemotePaths.has(entry.path) &&
                          selectedRemotePaths.size > 0
                        ) {
                          entries = sortedRemoteEntries.filter((item) =>
                            selectedRemotePaths.has(item.path)
                          );
                        } else {
                          entries = [entry];
                          setSelectedRemotePaths(new Set([entry.path]));
                          setRemoteAnchorPath(entry.path);
                        }
                        dragRef.current = { side: 'remote', entries };
                        e.dataTransfer.effectAllowed = 'copy';
                        e.dataTransfer.setData('text/plain', entry.path);
                        attachMultiDragBadge(e, entries.length);
                      }}
                      onDragEnd={() => {
                        dragRef.current = null;
                        setLocalDropActive(false);
                        setRemoteDropActive(false);
                        setTreeDropPath(null);
                      }}
                      onDoubleClick={() => {
                        if (entry.is_dir) {
                          void loadRemoteDir(entry.path);
                        } else {
                          enqueueDownload(entry);
                        }
                      }}
                    >
                      <div className="sftp-name-cell">
                        {entry.is_dir ? (
                          entry.is_symlink ? (
                            <FolderSymlink
                              size={14}
                              style={{ color: 'var(--accent)', flexShrink: 0 }}
                            />
                          ) : (
                            <Folder
                              size={14}
                              style={{ color: 'var(--accent)', flexShrink: 0 }}
                            />
                          )
                        ) : (
                          <FileIcon size={14} style={{ flexShrink: 0 }} />
                        )}
                        <span className="sftp-name-text" title={entry.name}>
                          {entry.name}
                        </span>
                      </div>
                    </td>
                    <td>{entry.is_dir ? '' : formatSize(entry.size, sizeUnit)}</td>
                    <td>{formatModified(entry.modified)}</td>
                    {showRemoteUnixCols && (
                      <>
                        <td className="sftp-mono-cell">
                          {formatPermissions(entry.permissions)}
                        </td>
                        <td className="sftp-mono-cell">
                          {formatOwnerGroup(entry)}
                        </td>
                      </>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
            {marqueeBox?.side === 'remote' && (
              <div
                className="sftp-marquee-box"
                style={{
                  left: marqueeBox.left,
                  top: marqueeBox.top,
                  width: marqueeBox.width,
                  height: marqueeBox.height,
                }}
              />
            )}
          </div>

          <div className="sftp-dual-summary">
            {t('sftpPaneSummary', {
              files: remoteSummary.files,
              dirs: remoteSummary.dirs,
              size: formatSize(remoteSummary.totalBytes, sizeUnit),
            })}
            {selectedRemotePaths.size > 0 &&
              ` · ${t('sftpSelectedCountTitle', {
                count: selectedRemotePaths.size,
              })}`}
          </div>
        </div>
      </div>

      {/* Horizontal Resizer above Queue */}
      <div className="sftp-dual-resizer-h" onMouseDown={startQueueResizeDrag} />

      {/* Bottom Queue & Transfer History Panel */}
      <div className="sftp-dual-queue" style={{ height: queueHeight }}>
        <div className="sftp-dual-queue-table-wrap">
          <table
            ref={queueTableRef}
            className="sftp-table sftp-table-resizable"
          >
            <colgroup>
              {queueCols.map((w, idx) => (
                <col key={idx} style={{ width: `${w.toFixed(2)}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th>
                  <span className="sftp-th-inner">
                    <span>{t('sftpQueueColLocal')}</span>
                  </span>
                  <span
                    className="sftp-col-resizer"
                    title={t('sftpColResizeTooltip')}
                    onMouseDown={(e) =>
                      startColumnResize(
                        e,
                        queueTableRef,
                        0,
                        queueCols,
                        setQueueCols
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setQueueCols(DEFAULT_QUEUE_COLS);
                    }}
                  />
                </th>
                <th style={{ textAlign: 'center' }}>
                  <span>{t('sftpQueueColDirection')}</span>
                  <span
                    className="sftp-col-resizer"
                    title={t('sftpColResizeTooltip')}
                    onMouseDown={(e) =>
                      startColumnResize(
                        e,
                        queueTableRef,
                        1,
                        queueCols,
                        setQueueCols
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setQueueCols(DEFAULT_QUEUE_COLS);
                    }}
                  />
                </th>
                <th>
                  <span className="sftp-th-inner">
                    <span>{t('sftpQueueColRemote')}</span>
                  </span>
                  <span
                    className="sftp-col-resizer"
                    title={t('sftpColResizeTooltip')}
                    onMouseDown={(e) =>
                      startColumnResize(
                        e,
                        queueTableRef,
                        2,
                        queueCols,
                        setQueueCols
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setQueueCols(DEFAULT_QUEUE_COLS);
                    }}
                  />
                </th>
                <th>
                  <span className="sftp-th-inner">
                    <span>{t('sftpColSize')}</span>
                  </span>
                  <span
                    className="sftp-col-resizer"
                    title={t('sftpColResizeTooltip')}
                    onMouseDown={(e) =>
                      startColumnResize(
                        e,
                        queueTableRef,
                        3,
                        queueCols,
                        setQueueCols
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setQueueCols(DEFAULT_QUEUE_COLS);
                    }}
                  />
                </th>
                <th>{t('sftpHistoryColStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {displayedJobs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="sftp-empty-cell">
                    {t('sftpQueueEmpty')}
                  </td>
                </tr>
              ) : (
                displayedJobs.map((job) => {
                  const prog =
                    job.status === 'active' ? progressByJobId[job.id] : undefined;
                  const totalBytes = prog?.total || job.size;
                  const transferredBytes = prog?.transferred ?? 0;
                  const pct = getProgressPercent(transferredBytes, totalBytes);
                  return (
                    <React.Fragment key={job.id}>
                      <tr
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({
                            kind: 'queue-row',
                            x: e.clientX,
                            y: e.clientY,
                            job,
                          });
                        }}
                      >
                        <td title={job.localPath}>{job.localPath}</td>
                        <td style={{ textAlign: 'center' }}>
                          {job.direction === 'upload' ? (
                            <ArrowRight size={13} style={{ color: 'var(--accent)' }} />
                          ) : (
                            <ArrowLeft size={13} style={{ color: '#22c55e' }} />
                          )}
                        </td>
                        <td title={job.remotePath}>{job.remotePath}</td>
                        <td>{formatSize(job.size, sizeUnit)}</td>
                        <td>
                          <span className={`sftp-tx-status status-${job.status === 'active' ? 'pending' : job.status === 'queued' ? 'pending' : job.status}`}>
                            {job.status === 'queued'
                              ? t('sftpStatusQueued')
                              : job.status === 'active'
                                ? t('sftpStatusActive')
                                : job.status === 'success'
                                  ? t('sftpHistorySuccess')
                                  : job.status === 'skipped'
                                    ? t('sftpStatusSkipped')
                                    : t('sftpHistoryFailed')}
                          </span>
                          {job.error && (
                            <span
                              style={{
                                marginLeft: 6,
                                fontSize: 11,
                                color: 'var(--danger)',
                              }}
                              title={job.error}
                            >
                              ({job.error})
                            </span>
                          )}
                        </td>
                      </tr>
                      {job.status === 'active' && (
                        <tr className="sftp-progress-subrow">
                          <td colSpan={5}>
                            <div className="sftp-progress-wrap">
                              <div className="sftp-progress-track">
                                <div
                                  className="sftp-progress-fill"
                                  style={{ width: `${pct.toFixed(1)}%` }}
                                />
                              </div>
                              <span className="sftp-progress-text">
                                {`${pct.toFixed(1)}% ${formatTransferBytes(transferredBytes)}/${formatTransferBytes(totalBytes)} (${formatTransferSpeed(prog?.bytesPerSec ?? 0)})`}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="sftp-dual-queue-footer">
          <div className="sftp-dual-queue-tabs">
            <button
              type="button"
              className={`sftp-queue-tab ${queueTab === 'queued' ? 'active' : ''}`}
              onClick={() => setQueueTab('queued')}
            >
              <span>{t('sftpQueueTabQueued')}</span>
              {queuedJobs.length > 0 && (
                <span className="sftp-tab-badge">{queuedJobs.length}</span>
              )}
            </button>
            <button
              type="button"
              className={`sftp-queue-tab ${queueTab === 'failed' ? 'active' : ''}`}
              onClick={() => setQueueTab('failed')}
            >
              <span>{t('sftpQueueTabFailed')}</span>
              {failedJobs.length > 0 && (
                <span className="sftp-tab-badge">!{failedJobs.length}</span>
              )}
            </button>
            <button
              type="button"
              className={`sftp-queue-tab ${queueTab === 'success' ? 'active' : ''}`}
              onClick={() => setQueueTab('success')}
            >
              <span>{t('sftpQueueTabSuccess')}</span>
              {successJobs.length > 0 && (
                <span className="sftp-tab-badge">{successJobs.length}</span>
              )}
            </button>
          </div>

          <div className="sftp-dual-queue-meta">
            {jobs.some(
              (j) =>
                j.status === 'failed' ||
                j.status === 'success' ||
                j.status === 'skipped'
            ) && (
              <button
                type="button"
                className="icon-btn"
                style={{ fontSize: 11, padding: '2px 8px' }}
                onClick={() =>
                  setJobs((prev) =>
                    prev.filter(
                      (j) => j.status === 'queued' || j.status === 'active'
                    )
                  )
                }
              >
                <Trash2 size={11} />
                <span>{t('sftpHistoryClearAll')}</span>
              </button>
            )}
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {queuedJobs.length === 0
                ? t('sftpQueueSummaryEmpty')
                : t('sftpQueueSummaryCount', { count: queuedJobs.length })}
            </span>
          </div>
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="context-menu"
          style={clampMenuPos(contextMenu.x, contextMenu.y)}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'local-entry' && (() => {
            const targets = contextMenu.entries;
            const isMulti = targets.length > 1;
            const single = targets[0];
            return (
              <>
                <div className="context-menu-title">
                  {isMulti
                    ? t('sftpSelectedCountTitle', { count: targets.length })
                    : single.name}
                </div>
                {tab.status === 'connected' && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      enqueueUploads(targets);
                    }}
                  >
                    <Upload size={13} />
                    <span>
                      {isMulti
                        ? `${t('sftpUploadToRemote')} (${targets.length})`
                        : t('sftpUploadToRemote')}
                    </span>
                  </button>
                )}
                {!isMulti && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      setRenameValue(single.name);
                      setRenameErr(null);
                      setRenameModal({
                        side: 'local',
                        path: single.path,
                        name: single.name,
                      });
                    }}
                  >
                    <Edit3 size={13} />
                    <span>{t('sftpRename')}</span>
                  </button>
                )}
                <button
                  className="context-menu-item danger"
                  onClick={() => {
                    setContextMenu(null);
                    requestDeleteLocalEntry({
                      path: single.path,
                      name: single.name,
                      isDir: single.is_dir,
                      items: targets.map((item) => ({
                        path: item.path,
                        name: item.name,
                        isDir: item.is_dir,
                      })),
                      onDone: () => void loadLocalDir(localPath),
                    });
                  }}
                >
                  <Trash2 size={13} />
                  <span>
                    {isMulti ? `${t('delete')} (${targets.length})` : t('delete')}
                  </span>
                </button>
              </>
            );
          })()}

          {contextMenu.kind === 'local-bg' && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  setMkdirName('');
                  setMkdirErr(null);
                  setMkdirModal({ side: 'local', basePath: localPath });
                }}
              >
                <FolderPlus size={13} />
                <span>{t('sftpNewFolderBtn')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  void loadLocalDir(localPath);
                }}
              >
                <RefreshCw size={13} />
                <span>{t('sftpRefreshTooltip')}</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'remote-entry' && (() => {
            const targets = contextMenu.entries;
            const isMulti = targets.length > 1;
            const single = targets[0];
            return (
              <>
                <div className="context-menu-title">
                  {isMulti
                    ? t('sftpSelectedCountTitle', { count: targets.length })
                    : single.name}
                </div>
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    enqueueDownloads(targets);
                  }}
                >
                  <Download size={13} />
                  <span>
                    {isMulti
                      ? `${t('sftpDownloadToLocal')} (${targets.length})`
                      : t('sftpDownloadToLocal')}
                  </span>
                </button>
                <button
                  className="context-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    void handleDownloadToPicker(targets);
                  }}
                >
                  <Download size={13} />
                  <span>
                    {isMulti
                      ? `${t('sftpDownloadToFolder')} (${targets.length})`
                      : t('sftpDownloadTo')}
                  </span>
                </button>
                {!isMulti && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      setRenameValue(single.name);
                      setRenameErr(null);
                      setRenameModal({
                        side: 'remote',
                        path: single.path,
                        name: single.name,
                      });
                    }}
                  >
                    <Edit3 size={13} />
                    <span>{t('sftpRename')}</span>
                  </button>
                )}
                {!isMulti && showRemoteUnixCols && supportsChmod && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      setChmodTarget(single);
                    }}
                  >
                    <Shield size={13} />
                    <span>{t('sftpChmod')}</span>
                  </button>
                )}
                <button
                  className="context-menu-item danger"
                  onClick={() => {
                    setContextMenu(null);
                    if (tab.sessionId === null) return;
                    requestDeleteSftpEntry({
                      sessionId: tab.sessionId,
                      path: single.path,
                      name: single.name,
                      isDir: single.is_dir,
                      items: targets.map((item) => ({
                        path: item.path,
                        name: item.name,
                        isDir: item.is_dir,
                      })),
                      onDone: () => void loadRemoteDir(remotePath),
                    });
                  }}
                >
                  <Trash2 size={13} />
                  <span>
                    {isMulti ? `${t('delete')} (${targets.length})` : t('delete')}
                  </span>
                </button>
              </>
            );
          })()}

          {contextMenu.kind === 'remote-bg' && tab.status === 'connected' && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  setMkdirName('');
                  setMkdirErr(null);
                  setMkdirModal({ side: 'remote', basePath: remotePath });
                }}
              >
                <FolderPlus size={13} />
                <span>{t('sftpNewFolderBtn')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  void handlePickAndUpload();
                }}
              >
                <Upload size={13} />
                <span>{t('sftpUploadBtn')}</span>
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  setContextMenu(null);
                  void loadRemoteDir(remotePath);
                }}
              >
                <RefreshCw size={13} />
                <span>{t('sftpRefreshTooltip')}</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'size-unit' && (
            <>
              <div className="context-menu-title">
                {t('sftpSizeUnitMenuTitle')}
              </div>
              {(['B', 'KB', 'MB', 'GB'] as SftpSizeUnit[]).map((u) => (
                <button
                  key={u}
                  className="context-menu-item"
                  onClick={() => {
                    setSizeUnit(u);
                    setContextMenu(null);
                  }}
                >
                  <span style={{ width: 14, display: 'inline-flex' }}>
                    {sizeUnit === u && <Check size={13} />}
                  </span>
                  <span>{u}</span>
                </button>
              ))}
            </>
          )}

          {contextMenu.kind === 'queue-row' && (
            <>
              {contextMenu.job.status === 'failed' && (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    const id = contextMenu.job.id;
                    setContextMenu(null);
                    setJobs((prev) =>
                      prev.map((j) =>
                        j.id === id
                          ? { ...j, status: 'queued', error: undefined }
                          : j
                      )
                    );
                    setQueueTab('queued');
                  }}
                >
                  <RotateCcw size={13} />
                  <span>{t('sftpRetry')}</span>
                </button>
              )}
              <button
                className="context-menu-item danger"
                onClick={() => {
                  setContextMenu(null);
                  setJobs((prev) =>
                    prev.filter(
                      (j) => j.status === 'queued' || j.status === 'active'
                    )
                  );
                }}
              >
                <Trash2 size={13} />
                <span>{t('sftpHistoryClearAll')}</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* New Folder Modal */}
      {mkdirModal && (
        <div
          className="modal-backdrop"
          onClick={() => setMkdirModal(null)}
        >
          <div
            className="modal-card"
            style={{ width: 360 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>{t('sftpNewFolderBtn')}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMkdirModal(null)}
              >
                <X size={15} />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmMkdir(e)}>
              <div className="modal-body">
                <div className="form-field">
                  <label>{t('sftpPromptMkdir')}</label>
                  <input
                    type="text"
                    autoFocus
                    value={mkdirName}
                    onChange={(e) => setMkdirName(e.target.value)}
                  />
                </div>
                {mkdirErr && <div className="error-text">{mkdirErr}</div>}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setMkdirModal(null)}
                >
                  {t('cancel')}
                </button>
                <button type="submit" className="btn-primary">
                  {t('confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renameModal && (
        <div
          className="modal-backdrop"
          onClick={() => setRenameModal(null)}
        >
          <div
            className="modal-card"
            style={{ width: 360 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>{t('sftpRenameTitle')}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRenameModal(null)}
              >
                <X size={15} />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmRename(e)}>
              <div className="modal-body">
                <div className="form-field">
                  <label>{t('sftpRenamePrompt')}</label>
                  <input
                    type="text"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                  />
                </div>
                {renameErr && <div className="error-text">{renameErr}</div>}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setRenameModal(null)}
                >
                  {t('cancel')}
                </button>
                <button type="submit" className="btn-primary">
                  {t('confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Chmod Modal */}
      {chmodTarget && tab.sessionId !== null && (
        <ChmodModal
          target={chmodTarget}
          onClose={() => setChmodTarget(null)}
          onSubmit={async (mode, recursiveMode) => {
            if (tab.sessionId === null) return;
            await transport.sftpChmod(
              tab.sessionId,
              chmodTarget.path,
              mode,
              recursiveMode
            );
            setChmodTarget(null);
            await loadRemoteDir(remotePath);
          }}
        />
      )}

      {pendingConflict && (
        <SftpConflictModal
          fileName={pendingConflict.fileName}
          remoteDir={pendingConflict.remoteDir}
          renamedCandidate={pendingConflict.renamedCandidate}
          onResolve={(action, remember) =>
            pendingConflict.resolve({ action, remember })
          }
        />
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Edit3,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderPlus,
  History,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { resizeAdjacentColumns } from '../utils/columnResize';
import {
  computeClickSelection,
  resolveContextMenuTargets,
} from '../utils/fileSelection';
import { isPrimaryModifier } from '../utils/platform';
import {
  generateUniqueFileName,
  hasDuplicateEntryName,
  type SftpConflictAction,
} from '../utils/sftpConflict';
import { SftpConflictModal } from './SftpConflictModal';
import type {
  LocalUploadFile,
  RemoteOsKind,
  SessionId,
  SftpEntry,
  SftpSizeUnit,
  SftpTransferItem,
} from '../types';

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

type SftpSubTab = 'files' | 'history';
type SortKey = 'name' | 'size' | 'modified' | 'permissions' | 'owner';
type SortDir = 'asc' | 'desc';
type HistoryFilter = 'all' | 'pending' | 'success' | 'failed';

type SftpContextMenu =
  | { kind: 'entry'; x: number; y: number; entries: SftpEntry[] }
  | { kind: 'size-unit'; x: number; y: number }
  | { kind: 'history'; x: number; y: number };

function clampMenuPos(x: number, y: number, w = 200, h = 210) {
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - w)),
    top: Math.max(8, Math.min(y, window.innerHeight - h)),
  };
}

function joinRemote(base: string, name: string): string {
  const trimmed = base.trim();
  if (!trimmed || trimmed === '.') return name;
  if (trimmed === '/') return `/${name}`;
  return `${trimmed.replace(/\/+$/, '')}/${name}`;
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

function expandInitialCwd(
  detectedCwd: string | undefined,
  homeDir: string
): string | null {
  const raw = detectedCwd?.trim();
  if (!raw) return null;
  if (raw === '~') return homeDir;
  if (raw.startsWith('~/')) {
    return homeDir === '/'
      ? `/${raw.slice(2)}`
      : `${homeDir.replace(/\/+$/, '')}/${raw.slice(2)}`;
  }
  return raw;
}

const DEFAULT_DRAWER_UNIX_COLS = [32, 13, 21, 18, 16];
const DEFAULT_DRAWER_WIN_COLS = [52, 20, 28];

export interface SftpDrawerProps {
  mode?: 'dock' | 'tab' | 'window';
  standaloneSessionId?: SessionId;
  standaloneTitle?: string;
  standaloneInitialCwd?: string | null;
  standaloneSessionClosed?: boolean;
}

export const SftpDrawer: React.FC<SftpDrawerProps> = ({
  mode,
  standaloneSessionId,
  standaloneTitle,
  standaloneInitialCwd,
  standaloneSessionClosed = false,
}) => {
  const { t } = useI18n();
  const { transport, getActivePane, requestDeleteSftpEntry } = useAppStore();
  const activePane = getActivePane();
  const effectiveMode =
    mode ?? (standaloneSessionId !== undefined ? 'window' : 'dock');
  const isStandaloneWindow = effectiveMode === 'window';

  const rootRef = useRef<HTMLDivElement | null>(null);
  const detectedCwdRef = useRef<string | undefined>(
    standaloneInitialCwd ?? activePane?.detectedCwd
  );
  detectedCwdRef.current = standaloneInitialCwd ?? activePane?.detectedCwd;
  const currentPathRef = useRef<string>('.');

  const [panelWidth, setPanelWidth] = useState(0);
  const [subTab, setSubTab] = useState<SftpSubTab>('files');
  const [path, setPath] = useState('.');
  const [homeDir, setHomeDir] = useState('.');
  const [remoteOs, setRemoteOs] = useState<RemoteOsKind>('linux');
  const [supportsChmod, setSupportsChmod] = useState(true);
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir | null>(null);
  const [sizeUnit, setSizeUnit] = useState<SftpSizeUnit>('B');
  const tableRef = useRef<HTMLTableElement | null>(null);
  const lastResizeEndRef = useRef(0);
  const [unixCols, setUnixCols] = useState<number[]>(DEFAULT_DRAWER_UNIX_COLS);
  const [winCols, setWinCols] = useState<number[]>(DEFAULT_DRAWER_WIN_COLS);

  const [transfers, setTransfers] = useState<SftpTransferItem[]>([]);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [contextMenu, setContextMenu] = useState<SftpContextMenu | null>(null);

  const [mkdirModalOpen, setMkdirModalOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState('');
  const [mkdirErr, setMkdirErr] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<SftpEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameErr, setRenameErr] = useState<string | null>(null);

  const [chmodTarget, setChmodTarget] = useState<SftpEntry | null>(null);
  const [chmodMode, setChmodMode] = useState(0o644);
  const [chmodOctal, setChmodOctal] = useState('0644');
  const [chmodErr, setChmodErr] = useState<string | null>(null);

  const sessionConflictPolicyRef = useRef<SftpConflictAction | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    fileName: string;
    remoteDir: string;
    renamedCandidate: string;
    resolve: (decision: { action: SftpConflictAction; remember: boolean }) => void;
  } | null>(null);

  const sshSessionId =
    effectiveMode === 'dock'
      ? activePane?.protocol === 'ssh' && activePane.sessionId !== null
        ? activePane.sessionId
        : null
      : standaloneSessionId ?? null;

  currentPathRef.current = path;

  useEffect(() => {
    sessionConflictPolicyRef.current = null;
  }, [sshSessionId]);

  const resolveUploadConflict = useCallback(
    async (
      sid: SessionId,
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
    },
    [transport]
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    setPanelWidth(el.clientWidth);
    const observer = new ResizeObserver((items) => {
      for (const item of items) {
        setPanelWidth(item.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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

  const refresh = useCallback(
    async (targetPath?: string) => {
      if (sshSessionId === null) return;
      const nextTarget = targetPath ?? path;
      setLoading(true);
      setError(null);
      try {
        const list = await transport.sftpListDir(sshSessionId, nextTarget);
        setEntries(list);
        setPath(nextTarget);
        setSelectedPaths(new Set());
        setAnchorPath(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [sshSessionId, path, transport]
  );

  useEffect(() => {
    if (sshSessionId === null) return;
    let cancelled = false;
    const initSession = async () => {
      setLoading(true);
      setError(null);
      try {
        const info = await transport.sftpInit(sshSessionId);
        if (cancelled) return;
        const baseHome = info.home_dir || '.';
        setHomeDir(baseHome);
        setRemoteOs(info.remote_os);
        setSupportsChmod(info.supports_chmod ?? info.remote_os !== 'windows');

        const candidate =
          info.last_path?.trim() ||
          expandInitialCwd(detectedCwdRef.current, baseHome);
        if (candidate && candidate !== baseHome) {
          try {
            const list = await transport.sftpListDir(sshSessionId, candidate);
            if (!cancelled) {
              setEntries(list);
              setPath(candidate);
            }
            return;
          } catch {
            // Fall back to home_dir if remembered path or detected CWD is unreachable
          }
        }

        const list = await transport.sftpListDir(sshSessionId, baseHome);
        if (!cancelled) {
          setEntries(list);
          setPath(baseHome);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void initSession();
    return () => {
      cancelled = true;
    };
  }, [sshSessionId, transport]);

  const addTransfer = (item: SftpTransferItem) => {
    setTransfers((prev) => [item, ...prev]);
  };

  const updateTransfer = (
    id: string,
    patch: Partial<
      Pick<SftpTransferItem, 'fileName' | 'remotePath' | 'status' | 'size' | 'error'>
    >
  ) => {
    setTransfers((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const uploadLocalFiles = useCallback(
    async (localFiles: LocalUploadFile[]) => {
      if (localFiles.length === 0 || sshSessionId === null) return;
      const targetDir = currentPathRef.current;
      const queued = localFiles.map((file) => {
        const id = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const remotePath = joinRemote(targetDir, file.name);
        addTransfer({
          id,
          direction: 'upload',
          fileName: file.name,
          remotePath,
          localPath: file.path,
          size: file.size,
          status: 'pending',
          timestamp: Date.now(),
        });
        return { id, file, remotePath };
      });

      for (const job of queued) {
        try {
          const { action, resolvedName } = await resolveUploadConflict(
            sshSessionId,
            targetDir,
            job.file.name
          );
          if (action === 'skip') {
            updateTransfer(job.id, { status: 'skipped' });
            continue;
          }
          const finalRemotePath =
            action === 'rename'
              ? joinRemote(targetDir, resolvedName)
              : job.remotePath;
          if (action === 'rename') {
            updateTransfer(job.id, {
              fileName: resolvedName,
              remotePath: finalRemotePath,
            });
          }

          const uploadedBytes = await transport.sftpUploadFromPath(
            sshSessionId,
            job.file.path,
            finalRemotePath
          );
          updateTransfer(job.id, {
            status: 'success',
            size: uploadedBytes || job.file.size,
          });
        } catch (err: unknown) {
          updateTransfer(job.id, {
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (currentPathRef.current === targetDir) {
        void refresh(targetDir);
      }
    },
    [sshSessionId, transport, refresh, resolveUploadConflict]
  );

  const handlePickAndUpload = async () => {
    if (sshSessionId === null) return;
    try {
      const selected = await transport.pickUploadFiles();
      if (selected.length > 0) {
        void uploadLocalFiles(selected);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || sshSessionId === null) return;
    const targetDir = currentPathRef.current;
    const fileArr = Array.from(files);
    const queued = fileArr.map((file) => {
      const id = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const remotePath = joinRemote(targetDir, file.name);
      addTransfer({
        id,
        direction: 'upload',
        fileName: file.name,
        remotePath,
        size: file.size,
        status: 'pending',
        timestamp: Date.now(),
      });
      return { id, file, remotePath };
    });

    for (const job of queued) {
      let transferId: string | null = null;
      try {
        const { action, resolvedName } = await resolveUploadConflict(
          sshSessionId,
          targetDir,
          job.file.name
        );
        if (action === 'skip') {
          updateTransfer(job.id, { status: 'skipped' });
          continue;
        }
        const finalRemotePath =
          action === 'rename'
            ? joinRemote(targetDir, resolvedName)
            : job.remotePath;
        if (action === 'rename') {
          updateTransfer(job.id, {
            fileName: resolvedName,
            remotePath: finalRemotePath,
          });
        }

        transferId = await transport.sftpUploadChunkBegin(
          sshSessionId,
          finalRemotePath
        );
        for (
          let offset = 0;
          offset < job.file.size;
          offset += UPLOAD_CHUNK_BYTES
        ) {
          const slice = job.file.slice(
            offset,
            Math.min(offset + UPLOAD_CHUNK_BYTES, job.file.size)
          );
          const bytes = new Uint8Array(await slice.arrayBuffer());
          const chunkB64 = uint8ToBase64(bytes);
          await transport.sftpUploadChunkWrite(transferId, chunkB64);
        }
        await transport.sftpUploadChunkFinish(transferId);
        transferId = null;
        updateTransfer(job.id, { status: 'success' });
      } catch (err: unknown) {
        if (transferId) {
          void transport.sftpUploadChunkAbort(transferId);
        }
        updateTransfer(job.id, {
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (currentPathRef.current === targetDir) {
      void refresh(targetDir);
    }
  };

  useEffect(() => {
    if (!isStandaloneWindow || sshSessionId === null) return;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          setDragging(true);
        } else if (payload.type === 'leave') {
          setDragging(false);
        } else if (payload.type === 'drop') {
          setDragging(false);
          const paths = payload.paths;
          if (paths.length === 0) return;
          void Promise.all(
            paths.map((p) => transport.getLocalPathMeta(p).catch(() => null))
          ).then((metas) => {
            const valid = metas.filter(
              (m): m is LocalUploadFile => m !== null
            );
            if (valid.length > 0) {
              void uploadLocalFiles(valid);
            }
          });
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, [isStandaloneWindow, sshSessionId, transport, uploadLocalFiles]);

  const handleDownloadEntry = async (entry: SftpEntry) => {
    if (sshSessionId === null) return;
    let localPath: string | null = null;
    if (entry.is_dir) {
      const folder = await transport.pickFolderPath();
      if (!folder) return;
      const sep = folder.includes('\\') ? '\\' : '/';
      localPath = `${folder.replace(/[\\/]+$/, '')}${sep}${entry.name}`;
    } else {
      localPath = await transport.pickSavePath(entry.name, []);
      if (!localPath) return;
    }

    const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    addTransfer({
      id: txId,
      direction: 'download',
      fileName: entry.name,
      remotePath: entry.path,
      localPath,
      size: entry.size,
      status: 'pending',
      timestamp: Date.now(),
    });

    try {
      const bytesWritten = await transport.sftpDownloadToPath(
        sshSessionId,
        entry.path,
        localPath,
        entry.is_dir
      );
      updateTransfer(txId, { status: 'success', size: bytesWritten });
    } catch (err: unknown) {
      updateTransfer(txId, {
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleDownloadMultiple = async (targets: SftpEntry[]) => {
    if (sshSessionId === null || targets.length === 0) return;
    if (targets.length === 1) {
      await handleDownloadEntry(targets[0]);
      return;
    }
    const folder = await transport.pickFolderPath();
    if (!folder) return;
    const sep = folder.includes('\\') ? '\\' : '/';
    const cleanFolder = folder.replace(/[\\/]+$/, '');
    for (const entry of targets) {
      const localPath = `${cleanFolder}${sep}${entry.name}`;
      const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      addTransfer({
        id: txId,
        direction: 'download',
        fileName: entry.name,
        remotePath: entry.path,
        localPath,
        size: entry.size,
        status: 'pending',
        timestamp: Date.now(),
      });
      try {
        const bytesWritten = await transport.sftpDownloadToPath(
          sshSessionId,
          entry.path,
          localPath,
          entry.is_dir
        );
        updateTransfer(txId, { status: 'success', size: bytesWritten });
      } catch (err: unknown) {
        updateTransfer(txId, {
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  const goParent = () => {
    if (path === '.' || path === '/') return;
    if (/^[A-Za-z]:[\\/]?$/.test(path)) return;
    const isWinAbs = /^[A-Za-z]:/.test(path);
    const normalized = path.replace(/\\/g, '/');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length <= (isWinAbs ? 1 : 0)) {
      void refresh(isWinAbs ? `${parts[0]}/` : '/');
      return;
    }
    parts.pop();
    const next = path.startsWith('/')
      ? `/${parts.join('/')}`
      : isWinAbs
        ? parts.length === 1
          ? `${parts[0]}/`
          : parts.join('/')
        : parts.join('/') || homeDir || '.';
    void refresh(next);
  };

  const handleConfirmMkdir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sshSessionId === null) return;
    const trimmed = mkdirName.trim();
    if (!trimmed || trimmed.includes('/')) {
      setMkdirErr(t('sftpErrNameRequired'));
      return;
    }
    try {
      await transport.sftpMkdir(sshSessionId, joinRemote(path, trimmed));
      setMkdirModalOpen(false);
      setMkdirName('');
      setMkdirErr(null);
      await refresh(path);
    } catch (err: unknown) {
      setMkdirErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || sshSessionId === null) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed.includes('/')) {
      setRenameErr(t('sftpErrNameRequired'));
      return;
    }
    const parent = renameTarget.path.includes('/')
      ? renameTarget.path.slice(0, renameTarget.path.lastIndexOf('/')) || '/'
      : '';
    const nextPath = parent ? joinRemote(parent, trimmed) : trimmed;
    try {
      await transport.sftpRename(sshSessionId, renameTarget.path, nextPath);
      setRenameTarget(null);
      setRenameErr(null);
      await refresh(path);
    } catch (err: unknown) {
      setRenameErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmChmod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chmodTarget || sshSessionId === null) return;
    try {
      await transport.sftpChmod(sshSessionId, chmodTarget.path, chmodMode);
      setChmodTarget(null);
      setChmodErr(null);
      await refresh(path);
    } catch (err: unknown) {
      setChmodErr(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleSort = (key: SortKey) => {
    if (Date.now() - lastResizeEndRef.current < 180) return;
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
      setSortDir(null);
    }
  };

  const startColumnResize = (
    e: React.MouseEvent,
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

  const sortedEntries = useMemo(() => {
    const list = [...entries];
    if (!sortKey || !sortDir) {
      return list.sort(
        (a, b) =>
          Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)
      );
    }
    const dirMul = sortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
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
      return cmp !== 0 ? cmp * dirMul : a.name.localeCompare(b.name);
    });
  }, [entries, sortKey, sortDir]);

  const filteredTransfers = useMemo(() => {
    if (historyFilter === 'all') return transfers;
    return transfers.filter((item) => item.status === historyFilter);
  }, [transfers, historyFilter]);

  const pendingCount = useMemo(
    () => transfers.filter((i) => i.status === 'pending').length,
    [transfers]
  );
  const failedCount = useMemo(
    () => transfers.filter((i) => i.status === 'failed').length,
    [transfers]
  );

  const showUnixCols = remoteOs !== 'windows';
  const isCompact = panelWidth > 0 && panelWidth < 360;

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key || !sortDir) return null;
    return sortDir === 'asc' ? (
      <ArrowUp size={11} style={{ flexShrink: 0 }} />
    ) : (
      <ArrowDown size={11} style={{ flexShrink: 0 }} />
    );
  };

  const togglePermBit = (bit: number) => {
    const next = chmodMode ^ bit;
    setChmodMode(next);
    setChmodOctal((next & 0o7777).toString(8).padStart(4, '0'));
  };

  return (
    <div
      ref={rootRef}
      className={`sftp-drawer ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        if (sshSessionId !== null) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {isStandaloneWindow && (
        <div className="sftp-standalone-header">
          <span>
            SFTP — {standaloneTitle ?? `Session #${sshSessionId ?? ''}`}
          </span>
        </div>
      )}

      {standaloneSessionClosed && (
        <div className="sftp-standalone-closed">
          {t('sftpSessionClosedBanner')}
        </div>
      )}

      <div className="sftp-tabs">
        <button
          type="button"
          className={`sftp-tab-btn ${subTab === 'files' ? 'active' : ''}`}
          onClick={() => setSubTab('files')}
        >
          <Folder size={13} />
          <span>{t('sftpFilesTab')}</span>
        </button>
        <button
          type="button"
          className={`sftp-tab-btn ${subTab === 'history' ? 'active' : ''}`}
          onClick={() => setSubTab('history')}
        >
          <History size={13} />
          <span>{t('sftpHistoryTab')}</span>
          {(pendingCount > 0 || failedCount > 0 || transfers.length > 0) && (
            <span className="sftp-tab-badge">
              {pendingCount > 0
                ? `${pendingCount}`
                : failedCount > 0
                  ? `!${failedCount}`
                  : transfers.length}
            </span>
          )}
        </button>

        {!isStandaloneWindow && sshSessionId !== null && (
          <button
            type="button"
            className="icon-btn"
            style={{ marginLeft: 'auto', padding: '3px 8px', fontSize: 12 }}
            onClick={() =>
              void transport.openSftpWindow(
                sshSessionId,
                standaloneTitle || activePane?.title || 'SSH',
                standaloneInitialCwd ?? activePane?.detectedCwd ?? null
              )
            }
            title={t('sftpPopoutTooltip')}
          >
            <ExternalLink size={13} />
            {!isCompact && <span>{t('sftpPopoutBtn')}</span>}
          </button>
        )}
      </div>

      {subTab === 'files' ? (
        <>
          <div className="sftp-toolbar">
            {sshSessionId === null ? (
              <span style={{ color: 'var(--text-muted)' }}>
                {t('sftpSelectSshHint')}
              </span>
            ) : (
              <>
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0 }}
                  onClick={goParent}
                  title={t('sftpParentTooltip')}
                >
                  <ArrowUp size={14} />
                </button>
                <input
                  className="sftp-path-input"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void refresh(path)}
                />
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0 }}
                  onClick={() => void refresh(path)}
                  title={t('sftpRefreshTooltip')}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0 }}
                  onClick={() => {
                    setMkdirName('');
                    setMkdirErr(null);
                    setMkdirModalOpen(true);
                  }}
                  title={t('sftpNewFolderTooltip')}
                >
                  <FolderPlus size={14} />
                  {!isCompact && <span>{t('sftpNewFolderBtn')}</span>}
                </button>
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0 }}
                  onClick={() => void handlePickAndUpload()}
                  title={t('sftpUploadTooltip')}
                >
                  <Upload size={14} />
                  {!isCompact && <span>{t('sftpUploadBtn')}</span>}
                </button>
              </>
            )}
          </div>

          {error && (
            <div style={{ padding: '6px 10px', color: 'var(--danger)' }}>
              {error}
            </div>
          )}

          {sshSessionId !== null && (
            <div className="sftp-table-wrap">
              <table
                ref={tableRef}
                className="sftp-table sftp-table-resizable"
              >
                <colgroup>
                  {(showUnixCols ? unixCols : winCols).map((w, idx) => (
                    <col key={idx} style={{ width: `${w.toFixed(2)}%` }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th
                      className="sftp-th-sortable"
                      onClick={() => toggleSort('name')}
                    >
                      <span className="sftp-th-inner">
                        <span>{t('sftpColName')}</span>
                        {renderSortIcon('name')}
                      </span>
                      <span
                        className="sftp-col-resizer"
                        title={t('sftpColResizeTooltip')}
                        onMouseDown={(e) =>
                          startColumnResize(
                            e,
                            0,
                            showUnixCols ? unixCols : winCols,
                            showUnixCols ? setUnixCols : setWinCols
                          )
                        }
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (showUnixCols) {
                            setUnixCols(DEFAULT_DRAWER_UNIX_COLS);
                          } else {
                            setWinCols(DEFAULT_DRAWER_WIN_COLS);
                          }
                        }}
                      />
                    </th>
                    <th
                      className="sftp-th-sortable"
                      onClick={() => toggleSort('size')}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setContextMenu({
                          kind: 'size-unit',
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      title={`${t('sftpColSize')} (${sizeUnit})`}
                    >
                      <span className="sftp-th-inner">
                        <span>
                          {t('sftpColSize')} ({sizeUnit})
                        </span>
                        {renderSortIcon('size')}
                      </span>
                      <span
                        className="sftp-col-resizer"
                        title={t('sftpColResizeTooltip')}
                        onMouseDown={(e) =>
                          startColumnResize(
                            e,
                            1,
                            showUnixCols ? unixCols : winCols,
                            showUnixCols ? setUnixCols : setWinCols
                          )
                        }
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (showUnixCols) {
                            setUnixCols(DEFAULT_DRAWER_UNIX_COLS);
                          } else {
                            setWinCols(DEFAULT_DRAWER_WIN_COLS);
                          }
                        }}
                      />
                    </th>
                    <th
                      className="sftp-th-sortable"
                      onClick={() => toggleSort('modified')}
                    >
                      <span className="sftp-th-inner">
                        <span>{t('sftpColModified')}</span>
                        {renderSortIcon('modified')}
                      </span>
                      {showUnixCols && (
                        <span
                          className="sftp-col-resizer"
                          title={t('sftpColResizeTooltip')}
                          onMouseDown={(e) =>
                            startColumnResize(e, 2, unixCols, setUnixCols)
                          }
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setUnixCols(DEFAULT_DRAWER_UNIX_COLS);
                          }}
                        />
                      )}
                    </th>
                    {showUnixCols && (
                      <>
                        <th
                          className="sftp-th-sortable"
                          onClick={() => toggleSort('permissions')}
                        >
                          <span className="sftp-th-inner">
                            <span>{t('sftpColPermissions')}</span>
                            {renderSortIcon('permissions')}
                          </span>
                          <span
                            className="sftp-col-resizer"
                            title={t('sftpColResizeTooltip')}
                            onMouseDown={(e) =>
                              startColumnResize(e, 3, unixCols, setUnixCols)
                            }
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setUnixCols(DEFAULT_DRAWER_UNIX_COLS);
                            }}
                          />
                        </th>
                        <th
                          className="sftp-th-sortable"
                          onClick={() => toggleSort('owner')}
                        >
                          <span className="sftp-th-inner">
                            <span>{t('sftpColOwnerGroup')}</span>
                            {renderSortIcon('owner')}
                          </span>
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {loading && (
                    <tr>
                      <td colSpan={showUnixCols ? 5 : 3}>{t('loading')}</td>
                    </tr>
                  )}
                  {!loading && sortedEntries.length === 0 && (
                    <tr>
                      <td
                        colSpan={showUnixCols ? 5 : 3}
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {t('sftpDirEmpty')}
                      </td>
                    </tr>
                  )}
                  {!loading &&
                    sortedEntries.map((entry) => {
                      const isSelected = selectedPaths.has(entry.path);
                      return (
                        <tr
                          key={entry.path}
                          className={isSelected ? 'sftp-row-selected' : undefined}
                          onClick={(e) => {
                            const ordered = sortedEntries.map((item) => item.path);
                            const next = computeClickSelection(
                              ordered,
                              selectedPaths,
                              anchorPath,
                              entry.path,
                              {
                                shiftKey: e.shiftKey,
                                ctrlOrMetaKey: isPrimaryModifier(e),
                              }
                            );
                            setSelectedPaths(next.selected);
                            setAnchorPath(next.anchor);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const resolved = resolveContextMenuTargets(
                              sortedEntries,
                              selectedPaths,
                              entry
                            );
                            setSelectedPaths(resolved.nextSelected);
                            setAnchorPath(resolved.nextAnchor);
                            setContextMenu({
                              kind: 'entry',
                              x: e.clientX,
                              y: e.clientY,
                              entries: resolved.targets,
                            });
                          }}
                        >
                        <td>
                          <div
                            className="row-main"
                            onDoubleClick={() =>
                              entry.is_dir
                                ? void refresh(entry.path)
                                : void handleDownloadEntry(entry)
                            }
                          >
                            {entry.is_dir ? (
                              <Folder
                                size={14}
                                style={{ color: 'var(--accent)', flexShrink: 0 }}
                              />
                            ) : (
                              <FileIcon size={14} style={{ flexShrink: 0 }} />
                            )}
                            <span className="row-label">{entry.name}</span>
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {entry.is_dir ? '-' : formatSize(entry.size, sizeUnit)}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {formatModified(entry.modified)}
                        </td>
                        {showUnixCols && (
                          <>
                            <td
                              style={{
                                whiteSpace: 'nowrap',
                                fontFamily: 'monospace',
                                fontSize: 12,
                              }}
                            >
                              {formatPermissions(entry.permissions)}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {formatOwnerGroup(entry)}
                            </td>
                          </>
                        )}
                      </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div
          className="sftp-history-view"
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ kind: 'history', x: e.clientX, y: e.clientY });
          }}
        >
          <div className="sftp-history-filters">
            {(['all', 'pending', 'success', 'failed'] as HistoryFilter[]).map(
              (f) => (
                <button
                  key={f}
                  type="button"
                  className={`mode-chip ${historyFilter === f ? 'active' : ''}`}
                  onClick={() => setHistoryFilter(f)}
                >
                  {f === 'all'
                    ? `${t('sftpHistoryAll')} (${transfers.length})`
                    : f === 'pending'
                      ? `${t('sftpHistoryPending')} (${pendingCount})`
                      : f === 'success'
                        ? `${t('sftpHistorySuccess')} (${
                            transfers.filter((x) => x.status === 'success').length
                          })`
                        : `${t('sftpHistoryFailed')} (${failedCount})`}
                </button>
              )
            )}
          </div>

          <div className="sftp-table-wrap">
            <table className="sftp-table">
              <thead>
                <tr>
                  <th>{t('sftpHistoryColDirection')}</th>
                  <th>{t('sftpHistoryColFile')}</th>
                  <th>{t('sftpHistoryColPath')}</th>
                  <th>{t('sftpHistoryColSize')}</th>
                  <th>{t('sftpHistoryColStatus')}</th>
                  <th>{t('sftpHistoryColTime')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                      {t('sftpHistoryEmpty')}
                    </td>
                  </tr>
                ) : (
                  filteredTransfers.map((item) => (
                    <tr key={item.id}>
                      <td>
                        {item.direction === 'upload' ? (
                          <Upload size={13} style={{ color: 'var(--accent)' }} />
                        ) : (
                          <Download
                            size={13}
                            style={{ color: 'var(--broadcast)' }}
                          />
                        )}
                      </td>
                      <td>{item.fileName}</td>
                      <td
                        title={item.remotePath}
                        style={{
                          maxWidth: 180,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.remotePath}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {formatSize(item.size, sizeUnit)}
                      </td>
                      <td>
                        <span
                          className={`sftp-status-badge status-${item.status}`}
                          title={item.error}
                        >
                          {item.status === 'pending'
                            ? t('sftpHistoryPending')
                            : item.status === 'success'
                              ? t('sftpHistorySuccess')
                              : item.status === 'skipped'
                                ? t('sftpStatusSkipped')
                                : t('sftpHistoryFailed')}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          className="context-menu"
          style={clampMenuPos(contextMenu.x, contextMenu.y)}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'entry' && sshSessionId !== null && (() => {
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
                    void handleDownloadMultiple(targets);
                  }}
                >
                  <Download size={13} />
                  <span>
                    {isMulti
                      ? `${t('sftpDownloadTooltip')} (${targets.length})`
                      : t('sftpDownloadTooltip')}
                  </span>
                </button>
                {!isMulti && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setContextMenu(null);
                      setRenameTarget(single);
                      setRenameValue(single.name);
                      setRenameErr(null);
                    }}
                  >
                    <Edit3 size={13} />
                    <span>{t('sftpRename')}</span>
                  </button>
                )}
                {!isMulti && showUnixCols && supportsChmod && (
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      const mode =
                        (single.permissions ?? (single.is_dir ? 0o755 : 0o644)) &
                        0o7777;
                      setContextMenu(null);
                      setChmodTarget(single);
                      setChmodMode(mode);
                      setChmodOctal(mode.toString(8).padStart(4, '0'));
                      setChmodErr(null);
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
                    requestDeleteSftpEntry({
                      sessionId: sshSessionId,
                      path: single.path,
                      name: single.name,
                      isDir: single.is_dir,
                      items: targets.map((item) => ({
                        path: item.path,
                        name: item.name,
                        isDir: item.is_dir,
                      })),
                      onDone: () => void refresh(path),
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

          {contextMenu.kind === 'size-unit' && (
            <>
              <div className="context-menu-title">
                {t('sftpSizeUnitMenuTitle')}
              </div>
              {(['B', 'KB', 'MB', 'GB'] as SftpSizeUnit[]).map((unit) => (
                <button
                  key={unit}
                  className="context-menu-item"
                  onClick={() => {
                    setSizeUnit(unit);
                    setContextMenu(null);
                  }}
                >
                  <span style={{ width: 14, display: 'inline-flex' }}>
                    {sizeUnit === unit && <Check size={13} />}
                  </span>
                  <span>{unit}</span>
                </button>
              ))}
            </>
          )}

          {contextMenu.kind === 'history' && (
            <button
              className="context-menu-item danger"
              onClick={() => {
                setTransfers([]);
                setContextMenu(null);
              }}
            >
              <Trash2 size={13} />
              <span>{t('sftpHistoryClearAll')}</span>
            </button>
          )}
        </div>
      )}

      {mkdirModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setMkdirModalOpen(false)}
        >
          <form
            className="ssh-password-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleConfirmMkdir(e)}
          >
            <div className="modal-header" style={{ padding: '0 0 8px' }}>
              <span>{t('sftpNewFolderTooltip')}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMkdirModalOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('sftpPromptMkdir')}
            </label>
            <input
              type="text"
              className="ssh-password-input"
              autoFocus
              value={mkdirName}
              onChange={(e) => {
                setMkdirName(e.target.value);
                setMkdirErr(null);
              }}
            />
            {mkdirErr && <div className="modal-error-banner">{mkdirErr}</div>}
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setMkdirModalOpen(false)}
              >
                {t('cancel')}
              </button>
              <button type="submit" className="btn-primary">
                {t('confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {renameTarget && (
        <div
          className="modal-backdrop"
          onClick={() => setRenameTarget(null)}
        >
          <form
            className="ssh-password-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleConfirmRename(e)}
          >
            <div className="modal-header" style={{ padding: '0 0 8px' }}>
              <span>{t('sftpRenameTitle')}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRenameTarget(null)}
              >
                <X size={15} />
              </button>
            </div>
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('sftpRenamePrompt')}
            </label>
            <input
              type="text"
              className="ssh-password-input"
              autoFocus
              value={renameValue}
              onChange={(e) => {
                setRenameValue(e.target.value);
                setRenameErr(null);
              }}
            />
            {renameErr && <div className="modal-error-banner">{renameErr}</div>}
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setRenameTarget(null)}
              >
                {t('cancel')}
              </button>
              <button type="submit" className="btn-primary">
                {t('confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {chmodTarget && (
        <div
          className="modal-backdrop"
          onClick={() => setChmodTarget(null)}
        >
          <form
            className="ssh-password-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleConfirmChmod(e)}
          >
            <div className="modal-header" style={{ padding: '0 0 8px' }}>
              <span>
                {t('sftpChmodTitle')}: {chmodTarget.name}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setChmodTarget(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="chmod-grid">
              <div />
              <div className="chmod-head">{t('sftpPermRead')}</div>
              <div className="chmod-head">{t('sftpPermWrite')}</div>
              <div className="chmod-head">{t('sftpPermExec')}</div>

              {[
                { label: t('sftpPermOwner'), bits: [0o400, 0o200, 0o100] },
                { label: t('sftpPermGroup'), bits: [0o040, 0o020, 0o010] },
                { label: t('sftpPermOther'), bits: [0o004, 0o002, 0o001] },
              ].map((row) => (
                <React.Fragment key={row.label}>
                  <div className="chmod-row-label">{row.label}</div>
                  {row.bits.map((bit) => (
                    <label key={bit} className="chmod-cell">
                      <input
                        type="checkbox"
                        checked={(chmodMode & bit) !== 0}
                        onChange={() => togglePermBit(bit)}
                      />
                    </label>
                  ))}
                </React.Fragment>
              ))}
            </div>

            <div className="form-field">
              <label>{t('sftpChmodOctal')}</label>
              <input
                type="text"
                value={chmodOctal}
                maxLength={4}
                onChange={(e) => {
                  const val = e.target.value;
                  setChmodOctal(val);
                  if (/^[0-7]{3,4}$/.test(val)) {
                    setChmodMode(parseInt(val, 8) & 0o7777);
                  }
                }}
              />
            </div>

            {chmodErr && <div className="modal-error-banner">{chmodErr}</div>}
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setChmodTarget(null)}
              >
                {t('cancel')}
              </button>
              <button type="submit" className="btn-primary">
                {t('confirm')}
              </button>
            </div>
          </form>
        </div>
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

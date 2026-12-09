import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, MonitorDown, Upload, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { BookmarkExportBundle, ImportMode } from '../types';
import { isMacPlatform } from '../utils/platform';
import {
  base64ToBytes,
  parseExternalImportFiles,
  type ImportInputFile,
  type ImportSourceFormat,
} from '../utils/sessionImporter';

async function readFileAsInput(
  file: File,
  relativePathOverride?: string
): Promise<ImportInputFile> {
  const buf = await file.arrayBuffer();
  const rel =
    relativePathOverride ??
    ((file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name);
  return {
    relativePath: rel,
    bytes: new Uint8Array(buf),
  };
}

async function collectWebkitEntryFiles(
  entry: FileSystemEntry,
  prefix = ''
): Promise<ImportInputFile[]> {
  const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    return [await readFileAsInput(file, relPath)];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const children: FileSystemEntry[] = [];
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) break;
      children.push(...batch);
    }
    const nested = await Promise.all(
      children.map((child) => collectWebkitEntryFiles(child, relPath))
    );
    return nested.flat();
  }
  return [];
}

async function readDroppedInputs(
  dataTransfer: DataTransfer
): Promise<ImportInputFile[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length > 0 && entries.some((entry) => entry.isDirectory)) {
    const nested = await Promise.all(
      entries.map((entry) => collectWebkitEntryFiles(entry))
    );
    return nested.flat();
  }

  const files = Array.from(dataTransfer.files ?? []);
  return Promise.all(files.map((file) => readFileAsInput(file)));
}

export const BookmarkTransferModal: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    bookmarkTree,
    bookmarkTransferModal,
    openBookmarkTransfer,
    closeBookmarkTransfer,
    exportBookmarksBundle,
    importBookmarksBundle,
  } = useAppStore();

  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [importSource, setImportSource] = useState<ImportSourceFormat>('auto');
  const [rawImportInputs, setRawImportInputs] = useState<{
    label: string;
    files: ImportInputFile[];
  } | null>(null);
  const [parsedBundle, setParsedBundle] = useState<BookmarkExportBundle | null>(
    null
  );
  const [detectedSource, setDetectedSource] = useState<
    'ptyloom' | 'xshell' | 'putty' | null
  >(null);
  const [fileName, setFileName] = useState<string>('');
  const [dragging, setDragging] = useState(false);
  const [loadingExternal, setLoadingExternal] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!bookmarkTransferModal) return;
    setStatusMsg(null);
    setErrorMsg(null);
    setParsedBundle(null);
    setFileName('');

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeBookmarkTransfer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bookmarkTransferModal, closeBookmarkTransfer]);

  if (!bookmarkTransferModal) return null;

  const handleExport = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const bundle = await exportBookmarksBundle(includeSecrets);
      const json = JSON.stringify(bundle, null, 2);
      const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const savedPath = await transport.saveFileWithDialog(
        `ptyloom-bookmarks-${dateStamp}.json`,
        [{ name: 'JSON', extensions: ['json'] }],
        new TextEncoder().encode(json)
      );
      if (!savedPath) return;
      setStatusMsg(
        `${t('exportDoneMsg', {
          folders: bundle.folders.length,
          bookmarks: bundle.bookmarks.length,
        })} (${t('exportSavedPathMsg', { path: savedPath })})`
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const applyImportInputs = (
    label: string,
    files: ImportInputFile[],
    source: ImportSourceFormat,
    mode: ImportMode
  ) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setRawImportInputs({ label, files });
    try {
      const result = parseExternalImportFiles(files, {
        sourceFormat: source,
        existingBookmarks: bookmarkTree.bookmarks,
        mode,
      });
      setParsedBundle(result.bundle);
      setDetectedSource(result.detectedSource);
      setFileName(label);
    } catch (err: unknown) {
      setParsedBundle(null);
      setDetectedSource(null);
      setFileName('');
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'INVALID_PTYLOOM_JSON') {
        setErrorMsg(t('invalidBookmarkJsonErr'));
      } else if (msg === 'NO_VALID_SESSIONS') {
        setErrorMsg(t('noValidSessionsErr'));
      } else {
        setErrorMsg(msg);
      }
    }
  };

  const handleReadFiles = async (files: FileList | File[] | null | undefined) => {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const inputs = await Promise.all(list.map((file) => readFileAsInput(file)));
      const label =
        list.length === 1 ? list[0].name : `${list[0].name} (+${list.length - 1})`;
      applyImportInputs(label, inputs, importSource, importMode);
    } catch (err: unknown) {
      setParsedBundle(null);
      setDetectedSource(null);
      setFileName('');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropTransfer = async (dataTransfer: DataTransfer) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setLoadingExternal(true);
    try {
      const inputs = await readDroppedInputs(dataTransfer);
      if (inputs.length === 0) return;
      const label =
        inputs.length === 1
          ? inputs[0].relativePath
          : `${inputs[0].relativePath.split('/')[0]} (${inputs.length} files)`;
      applyImportInputs(label, inputs, importSource, importMode);
    } catch (err: unknown) {
      setParsedBundle(null);
      setDetectedSource(null);
      setFileName('');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExternal(false);
    }
  };

  const handleSelectFolder = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setLoadingExternal(true);
    try {
      const dirPath = await transport.pickFolderPath();
      if (!dirPath) return;
      const rawFiles = await transport.readImportFolderFiles(dirPath);
      const inputs: ImportInputFile[] = rawFiles.map((f) => ({
        relativePath: f.relative_path,
        bytes: base64ToBytes(f.data_base64),
      }));
      const baseFolder = dirPath.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || dirPath;
      applyImportInputs(baseFolder, inputs, importSource, importMode);
    } catch (err: unknown) {
      setParsedBundle(null);
      setDetectedSource(null);
      setFileName('');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExternal(false);
    }
  };

  const handleLoadPuttyRegistry = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setLoadingExternal(true);
    try {
      const regText = await transport.readPuttyRegistrySessions();
      const bytes = new TextEncoder().encode(regText);
      setImportSource('putty');
      applyImportInputs(
        'PuTTY Registry',
        [{ relativePath: 'PuTTY-Registry.reg', bytes }],
        'putty',
        importMode
      );
    } catch (err: unknown) {
      setParsedBundle(null);
      setDetectedSource(null);
      setFileName('');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExternal(false);
    }
  };

  const handleImport = async () => {
    if (!parsedBundle) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await importBookmarksBundle(parsedBundle, importMode);
      setStatusMsg(
        t('importDoneMsg', {
          folders: res.folders_imported,
          bookmarks: res.bookmarks_imported,
        })
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(520px, 100%)' }}>
        <div className="modal-header">
          <span>{t('transferModalTitle')}</span>
          <button
            className="icon-btn"
            onClick={closeBookmarkTransfer}
            title={t('closeEscTooltip')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`mode-chip ${
                bookmarkTransferModal === 'export' ? 'active' : ''
              }`}
              onClick={() => openBookmarkTransfer('export')}
            >
              <Download size={13} />
              <span>{t('exportTab')}</span>
            </button>
            <button
              className={`mode-chip ${
                bookmarkTransferModal === 'import' ? 'active' : ''
              }`}
              onClick={() => openBookmarkTransfer('import')}
            >
              <Upload size={13} />
              <span>{t('importTab')}</span>
            </button>
          </div>

          {bookmarkTransferModal === 'export' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                {t('exportDesc')}
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={includeSecrets}
                  onChange={(e) => setIncludeSecrets(e.target.checked)}
                />
                <span>{t('includeSecretsLabel')}</span>
              </label>
              {includeSecrets && (
                <div className="manual-tip">{t('includeSecretsWarning')}</div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-field">
                <label>{t('importModeLabel')}</label>
                <select
                  value={importMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as ImportMode;
                    setImportMode(nextMode);
                    if (rawImportInputs) {
                      applyImportInputs(
                        rawImportInputs.label,
                        rawImportInputs.files,
                        importSource,
                        nextMode
                      );
                    }
                  }}
                >
                  <option value="merge">{t('importModeMerge')}</option>
                  <option value="replace">{t('importModeReplace')}</option>
                </select>
              </div>

              <div className="form-field">
                <label>{t('importSourceLabel')}</label>
                <select
                  value={importSource}
                  onChange={(e) => {
                    const nextSource = e.target.value as ImportSourceFormat;
                    setImportSource(nextSource);
                    if (rawImportInputs) {
                      applyImportInputs(
                        rawImportInputs.label,
                        rawImportInputs.files,
                        nextSource,
                        importMode
                      );
                    }
                  }}
                >
                  <option value="auto">{t('importSourceAuto')}</option>
                  <option value="ptyloom">{t('importSourcePtyloom')}</option>
                  <option value="xshell">{t('importSourceXshell')}</option>
                  <option value="putty">{t('importSourcePutty')}</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={loadingExternal}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={() => void handleSelectFolder()}
                >
                  <FolderOpen size={14} />
                  {t('importSelectFolderBtn')}
                </button>
                {!isMacPlatform() && (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={loadingExternal}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    onClick={() => void handleLoadPuttyRegistry()}
                  >
                    <MonitorDown size={14} />
                    {t('importPuttyRegistryBtn')}
                  </button>
                )}
              </div>

              <div
                className={`transfer-dropzone ${dragging ? 'dragging' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  void handleDropTransfer(e.dataTransfer);
                }}
              >
                <Upload size={18} />
                <div>
                  {parsedBundle
                    ? detectedSource
                      ? t('importDetectedSummary', {
                          fileName,
                          source:
                            detectedSource === 'xshell'
                              ? 'Xshell'
                              : detectedSource === 'putty'
                                ? 'PuTTY'
                                : 'Ptyloom',
                          folders: parsedBundle.folders.length,
                          bookmarks: parsedBundle.bookmarks.length,
                        })
                      : t('transferParsedSummary', {
                          fileName,
                          folders: parsedBundle.folders.length,
                          bookmarks: parsedBundle.bookmarks.length,
                        })
                    : t('transferDropzoneHint')}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={
                    importSource === 'ptyloom'
                      ? '.json,application/json'
                      : importSource === 'xshell'
                        ? '.xsh'
                        : undefined
                  }
                  hidden
                  onChange={(e) => void handleReadFiles(e.target.files)}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div style={{ color: 'var(--danger)', fontSize: 12 }}>{errorMsg}</div>
          )}
          {statusMsg && (
            <div style={{ color: 'var(--accent)', fontSize: 12 }}>{statusMsg}</div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={closeBookmarkTransfer}>
            {t('close')}
          </button>
          {bookmarkTransferModal === 'export' ? (
            <button
              className="btn-primary"
              onClick={() => void handleExport()}
            >
              {t('exportDownloadBtn')}
            </button>
          ) : (
            <button
              className="btn-primary"
              disabled={!parsedBundle}
              style={{ opacity: parsedBundle ? 1 : 0.5 }}
              onClick={() => void handleImport()}
            >
              {t('importExecuteBtn')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

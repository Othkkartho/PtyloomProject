import React, { useEffect, useRef, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { BookmarkExportBundle, ImportMode } from '../types';

export const BookmarkTransferModal: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    bookmarkTransferModal,
    openBookmarkTransfer,
    closeBookmarkTransfer,
    exportBookmarksBundle,
    importBookmarksBundle,
  } = useAppStore();

  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [parsedBundle, setParsedBundle] = useState<BookmarkExportBundle | null>(
    null
  );
  const [fileName, setFileName] = useState<string>('');
  const [dragging, setDragging] = useState(false);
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

  const handleReadFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text) as Partial<BookmarkExportBundle>;
      if (!Array.isArray(data.folders) || !Array.isArray(data.bookmarks)) {
        throw new Error(t('invalidBookmarkJsonErr'));
      }
      setParsedBundle({
        version: typeof data.version === 'number' ? data.version : 1,
        exported_at:
          typeof data.exported_at === 'string'
            ? data.exported_at
            : new Date().toISOString(),
        folders: data.folders,
        bookmarks: data.bookmarks,
      });
      setFileName(file.name);
    } catch (err: unknown) {
      setParsedBundle(null);
      setFileName('');
      setErrorMsg(err instanceof Error ? err.message : String(err));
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
                  onChange={(e) => setImportMode(e.target.value as ImportMode)}
                >
                  <option value="merge">{t('importModeMerge')}</option>
                  <option value="replace">{t('importModeReplace')}</option>
                </select>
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
                  void handleReadFile(e.dataTransfer.files[0]);
                }}
              >
                <Upload size={18} />
                <div>
                  {parsedBundle
                    ? t('transferParsedSummary', {
                        fileName,
                        folders: parsedBundle.folders.length,
                        bookmarks: parsedBundle.bookmarks.length,
                      })
                    : t('transferDropzoneHint')}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => void handleReadFile(e.target.files?.[0])}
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

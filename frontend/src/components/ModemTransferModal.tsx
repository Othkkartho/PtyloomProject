import React, { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { ModemProtocol } from '../types';
import { formatTransferBytes } from '../utils/transferProgress';

export const ModemTransferModal: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    modemModalState,
    modemProgress,
    closeModemModal,
    setModemProgress,
  } = useAppStore();

  const [protocol, setProtocol] = useState<ModemProtocol>('zmodem');
  const [direction, setDirection] = useState<'send' | 'receive'>('send');
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [destPath, setDestPath] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!modemModalState) return;
    setProtocol(modemModalState.protocol);
    setDirection(modemModalState.direction);
    setSelectedPaths([]);
    setDestPath('');
    setRunning(false);
    setError(null);
    setModemProgress(null);
  }, [modemModalState, setModemProgress]);

  if (!modemModalState) return null;

  const pickFiles = async () => {
    try {
      const files = await transport.pickUploadFiles();
      setSelectedPaths(files.filter((f) => !f.is_dir).map((f) => f.path));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const pickDest = async () => {
    try {
      if (protocol === 'xmodem') {
        const file = await transport.pickSavePath('received.bin', [
          { name: 'All Files', extensions: ['*'] },
        ]);
        if (file) setDestPath(file);
      } else {
        const folder = await transport.pickFolderPath();
        if (folder) setDestPath(folder);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStart = async () => {
    setError(null);
    setRunning(true);
    try {
      if (direction === 'send') {
        if (selectedPaths.length === 0) {
          setError(t('modemSelectFilesBtn'));
          setRunning(false);
          return;
        }
        await transport.modemSendFiles(
          modemModalState.sessionId,
          protocol,
          selectedPaths
        );
      } else {
        if (!destPath.trim()) {
          setError(t('modemSelectDestBtn'));
          setRunning(false);
          return;
        }
        await transport.modemReceiveFiles(
          modemModalState.sessionId,
          protocol,
          destPath.trim()
        );
      }
      setRunning(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRunning(false);
    }
  };

  const handleCancel = async () => {
    await transport.modemCancel(modemModalState.sessionId);
    setRunning(false);
  };

  const pct =
    modemProgress && modemProgress.total > 0
      ? Math.min(100, Math.round((modemProgress.transferred / modemProgress.total) * 100))
      : 0;

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(480px, 94vw)' }}>
        <div className="modal-header">
          <span>{t('modemTitle')}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              if (running) void handleCancel();
              closeModemModal();
            }}
            aria-label={t('close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {modemModalState.autoDetected && (
            <div className="manual-tip" style={{ margin: 0, fontSize: 12 }}>
              {t('modemAutoDetectedBanner', { direction })}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10 }}>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('modemProtocolLabel')}</span>
              <select
                value={protocol}
                disabled={running}
                onChange={(e) => setProtocol(e.target.value as ModemProtocol)}
              >
                <option value="xmodem">XMODEM</option>
                <option value="ymodem">YMODEM</option>
                <option value="zmodem">ZMODEM</option>
              </select>
            </label>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('modemDirectionLabel')}</span>
              <select
                value={direction}
                disabled={running}
                onChange={(e) => setDirection(e.target.value as 'send' | 'receive')}
              >
                <option value="send">{t('ctxModemSend')}</option>
                <option value="receive">{t('ctxModemReceive')}</option>
              </select>
            </label>
          </div>

          {direction === 'send' ? (
            <div className="form-field">
              <button
                type="button"
                className="btn-secondary"
                disabled={running}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}
                onClick={() => void pickFiles()}
              >
                <FolderOpen size={14} />
                <span>{t('modemSelectFilesBtn')}</span>
              </button>
              {selectedPaths.length > 0 && (
                <div className="modem-path-list">
                  {selectedPaths.map((p) => (
                    <div key={p} className="modem-path-item">
                      {p}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="form-field">
              <button
                type="button"
                className="btn-secondary"
                disabled={running}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}
                onClick={() => void pickDest()}
              >
                <FolderOpen size={14} />
                <span>{t('modemSelectDestBtn')}</span>
              </button>
              {destPath && <div className="modem-path-item">{destPath}</div>}
            </div>
          )}

          {modemProgress && (
            <div className="modem-progress-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>{modemProgress.file_name || modemProgress.protocol.toUpperCase()}</span>
                <span>
                  {formatTransferBytes(modemProgress.transferred)}
                  {modemProgress.total > 0
                    ? ` / ${formatTransferBytes(modemProgress.total)} (${pct}%)`
                    : ''}
                </span>
              </div>
              <div className="transfer-progress-track">
                <div
                  className="transfer-progress-fill"
                  style={{ width: `${modemProgress.total > 0 ? pct : running ? 45 : 100}%` }}
                />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {modemProgress.status}
              </div>
            </div>
          )}

          {error && <div className="modal-error-banner">{error}</div>}
        </div>

        <div className="modal-footer">
          {running ? (
            <button type="button" className="btn-danger" onClick={() => void handleCancel()}>
              {t('modemCancelBtn')}
            </button>
          ) : (
            <>
              <button type="button" className="btn-secondary" onClick={closeModemModal}>
                {t('close')}
              </button>
              <button type="button" className="btn-primary" onClick={() => void handleStart()}>
                {t('modemStartBtn')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { AlertTriangle, FilePlus2, Replace, SkipForward, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { SftpConflictAction } from '../utils/sftpConflict';

export interface SftpConflictModalProps {
  fileName: string;
  remoteDir: string;
  renamedCandidate: string;
  onResolve: (action: SftpConflictAction, rememberForSession: boolean) => void;
}

export const SftpConflictModal: React.FC<SftpConflictModalProps> = ({
  fileName,
  remoteDir,
  renamedCandidate,
  onResolve,
}) => {
  const { t } = useI18n();
  const [rememberForSession, setRememberForSession] = useState(false);

  return (
    <div
      className="modal-backdrop"
      onClick={() => onResolve('skip', false)}
    >
      <div
        className="modal-card"
        style={{ width: 'min(460px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} style={{ color: 'var(--broadcast)' }} />
            <span>{t('sftpConflictTitle')}</span>
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onResolve('skip', false)}
          >
            <X size={15} />
          </button>
        </div>

        <div
          className="modal-body"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div style={{ fontSize: 13, lineHeight: 1.55 }}>
            {t('sftpConflictMessage', { fileName, remoteDir })}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="sftp-conflict-option-btn primary"
              onClick={() => onResolve('overwrite', rememberForSession)}
            >
              <Replace size={15} />
              <span>{t('sftpConflictOverwrite')}</span>
            </button>

            <button
              type="button"
              className="sftp-conflict-option-btn"
              onClick={() => onResolve('rename', rememberForSession)}
            >
              <FilePlus2 size={15} />
              <span>{t('sftpConflictRename', { newName: renamedCandidate })}</span>
            </button>

            <button
              type="button"
              className="sftp-conflict-option-btn"
              onClick={() => onResolve('skip', rememberForSession)}
            >
              <SkipForward size={15} />
              <span>{t('sftpConflictSkip')}</span>
            </button>
          </div>

          <label className="sftp-conflict-remember">
            <input
              type="checkbox"
              checked={rememberForSession}
              onChange={(e) => setRememberForSession(e.target.checked)}
            />
            <span>{t('sftpConflictRememberSession')}</span>
          </label>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export const ConfirmDeleteModal: React.FC = () => {
  const { t } = useI18n();
  const { pendingDelete, confirmPendingDelete, cancelPendingDelete } =
    useAppStore();

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelPendingDelete();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void confirmPendingDelete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDelete, confirmPendingDelete, cancelPendingDelete]);

  if (!pendingDelete) return null;

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(430px, 100%)' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} style={{ color: 'var(--danger)' }} />
            <span>{t('confirmDeleteTitle')}</span>
          </div>
          <button className="icon-btn" onClick={cancelPendingDelete}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {pendingDelete.kind === 'bookmark' && (
            <p style={{ margin: 0, lineHeight: 1.55 }}>
              {t('confirmDeleteBookmarkMsg', { name: pendingDelete.name })}
            </p>
          )}
          {(pendingDelete.kind === 'folder' ||
            pendingDelete.kind === 'quick-cmd-folder') && (
            <>
              <p style={{ margin: 0, lineHeight: 1.55 }}>
                {t('confirmDeleteFolderMsg', { name: pendingDelete.name })}
              </p>
              {pendingDelete.childCount > 0 && (
                <p style={{ margin: 0, color: 'var(--danger)', fontSize: 12 }}>
                  {t('confirmDeleteFolderChildrenHint', {
                    count: pendingDelete.childCount,
                  })}
                </p>
              )}
            </>
          )}
          {pendingDelete.kind === 'sftp' && (
            <p style={{ margin: 0, lineHeight: 1.55 }}>
              {pendingDelete.items && pendingDelete.items.length > 1
                ? t('confirmDeleteSftpMultiMsg', {
                    count: pendingDelete.items.length,
                  })
                : t('confirmDeleteSftpMsg', {
                    kind: pendingDelete.isDir
                      ? t('remoteFolder')
                      : t('remoteFile'),
                    name: pendingDelete.name,
                  })}
            </p>
          )}
          {pendingDelete.kind === 'local-fs' && (
            <p style={{ margin: 0, lineHeight: 1.55 }}>
              {pendingDelete.items && pendingDelete.items.length > 1
                ? t('confirmDeleteLocalMultiMsg', {
                    count: pendingDelete.items.length,
                  })
                : t('confirmDeleteLocalMsg', {
                    kind: pendingDelete.isDir ? t('localFolder') : t('localFile'),
                    name: pendingDelete.name,
                  })}
            </p>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={cancelPendingDelete}>
            {t('cancel')}
          </button>
          <button
            className="btn-danger"
            onClick={() => void confirmPendingDelete()}
          >
            {t('delete')}
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export const ConfirmCloseModal: React.FC = () => {
  const { t } = useI18n();
  const { pendingClose, confirmPendingClose, cancelPendingClose } =
    useAppStore();

  useEffect(() => {
    if (!pendingClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelPendingClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        confirmPendingClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingClose, confirmPendingClose, cancelPendingClose]);

  if (!pendingClose) return null;

  const isAppExit = pendingClose.kind === 'app';

  return (
    <div className="modal-backdrop" style={{ zIndex: 150 }}>
      <div className="modal-card" style={{ width: 'min(440px, 100%)' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} style={{ color: 'var(--danger)' }} />
            <span>
              {isAppExit ? t('confirmCloseAppTitle') : t('confirmCloseTitle')}
            </span>
          </div>
          <button className="icon-btn" onClick={cancelPendingClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, lineHeight: 1.55 }}>
            {pendingClose.kind === 'app'
              ? t('confirmCloseAppMsg', {
                  sessions: pendingClose.sessionCount,
                  tabs: pendingClose.tabCount,
                })
              : pendingClose.kind === 'tab'
                ? t('confirmCloseTabMsg', {
                    title: pendingClose.title,
                    count: pendingClose.paneCount,
                  })
                : t('confirmClosePaneMsg', { title: pendingClose.title })}
          </p>
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={cancelPendingClose}>
            {t('cancel')}
          </button>
          <button className="btn-danger" onClick={confirmPendingClose}>
            {isAppExit ? t('confirmCloseAppBtn') : t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};

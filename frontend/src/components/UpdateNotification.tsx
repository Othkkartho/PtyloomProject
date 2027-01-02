import React, { useEffect, useMemo } from 'react';
import { ArrowDownToLine, Sparkles, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { formatReleaseNotes } from '../utils/releaseNotesFormatter';
import { shouldShowUpdateNotification } from '../utils/updateUtils';

/** Localized summary of the release, with the original Markdown behind a toggle. */
export const ReleaseNotesView: React.FC<{ notes: string }> = ({ notes }) => {
  const { language, t } = useI18n();
  const { sections } = useMemo(() => formatReleaseNotes(notes, language), [notes, language]);

  return (
    <div className="form-field">
      <label>{t('updateReleaseNotesLabel')}</label>
      {sections.length > 0 && (
        <div className="update-notes-summary">
          {sections.map((section) => (
            <section key={section.title}>
              <h4>{section.title}</h4>
              <ul>
                {section.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <details className="update-notes-raw" open={sections.length === 0}>
        <summary>{t('updateReleaseNotesRaw')}</summary>
        <pre className="update-release-notes">{notes}</pre>
      </details>
    </div>
  );
};

export const UpdateNotification: React.FC = () => {
  const { t } = useI18n();
  const {
    isStoreManaged,
    availableUpdate,
    updateNotificationDismissed,
    updateConfirmOpen,
    updateInstalling,
    updateInstallError,
    dismissUpdateNotification,
    openUpdateConfirm,
    closeUpdateConfirm,
    confirmAndInstallUpdate,
  } = useAppStore();

  useEffect(() => {
    if (!updateConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !updateInstalling) {
        e.stopPropagation();
        closeUpdateConfirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [updateConfirmOpen, updateInstalling, closeUpdateConfirm]);

  const showToast = shouldShowUpdateNotification(
    availableUpdate,
    updateNotificationDismissed,
    isStoreManaged
  );

  if (isStoreManaged || (!showToast && !updateConfirmOpen)) {
    return null;
  }

  return (
    <>
      {showToast && availableUpdate && (
        <div
          className="update-toast-pill"
          role="status"
          tabIndex={0}
          onClick={openUpdateConfirm}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openUpdateConfirm();
            }
          }}
        >
          <Sparkles size={15} className="update-toast-icon" />
          <span className="update-toast-text">
            {t('updateAvailableToast', {
              version: availableUpdate.latest_version,
            })}
          </span>
          <button
            type="button"
            className="update-toast-dismiss"
            title={t('updateDismissTooltip')}
            aria-label={t('updateDismissTooltip')}
            onClick={(e) => {
              e.stopPropagation();
              dismissUpdateNotification();
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {updateConfirmOpen && availableUpdate && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!updateInstalling) closeUpdateConfirm();
          }}
        >
          <div
            className="modal-card"
            style={{ width: 'min(480px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>{t('updateConfirmTitle')}</span>
              <button
                type="button"
                className="icon-btn"
                disabled={updateInstalling}
                onClick={closeUpdateConfirm}
              >
                <X size={15} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                {t('updateConfirmBody', {
                  current: availableUpdate.current_version,
                  latest: availableUpdate.latest_version,
                })}
              </div>

              {availableUpdate.asset_name && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {availableUpdate.asset_name}
                </div>
              )}

              {availableUpdate.release_notes && (
                <ReleaseNotesView notes={availableUpdate.release_notes} />
              )}

              <div className="manual-tip" style={{ marginTop: 0 }}>
                {t('updateAutoCloseNotice')}
              </div>

              {updateInstallError && (
                <div className="modal-error-banner" role="alert">
                  {updateInstallError}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn-secondary"
                disabled={updateInstalling}
                onClick={closeUpdateConfirm}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={updateInstalling}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => void confirmAndInstallUpdate()}
              >
                <ArrowDownToLine size={14} />
                <span>
                  {updateInstalling
                    ? t('updateInstallingBtn')
                    : t('updateConfirmBtn')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

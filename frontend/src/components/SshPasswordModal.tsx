import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { getBookmarkBadge, useAppStore } from '../store/useAppStore';
import { parseSshTarget } from '../utils/sshParser';

export const SshPasswordModal: React.FC = () => {
  const { t } = useI18n();
  const {
    quickSshModal,
    openQuickSshModal,
    proceedQuickSshToPassword,
    closeQuickSshModal,
    submitSshPassword,
  } = useAppStore();

  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [startupCommand, setStartupCommand] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!quickSshModal) return;
    setSubmitError(null);
    setSubmitting(false);
    if (quickSshModal.step === 'address') {
      setAddress('');
      setAddressError(null);
      window.setTimeout(() => addressInputRef.current?.focus(), 20);
    } else {
      setPassword('');
      setStartupCommand('');
      window.setTimeout(() => passwordInputRef.current?.focus(), 20);
    }
  }, [quickSshModal]);

  useEffect(() => {
    if (!quickSshModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeQuickSshModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickSshModal, closeQuickSshModal]);

  if (!quickSshModal) return null;

  if (quickSshModal.step === 'address') {
    const handleAddressSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = parseSshTarget(address);
      if (!parsed?.host) {
        setAddressError(t('quickSshInvalidTarget'));
        return;
      }
      setAddressError(null);
      proceedQuickSshToPassword({
        username: parsed.username ?? 'root',
        host: parsed.host,
        port: parsed.port ?? 22,
      });
    };

    return (
      <div className="modal-backdrop">
        <form className="ssh-password-card" onSubmit={handleAddressSubmit}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>
            {t('quickSshTitle')}
          </div>
          <input
            ref={addressInputRef}
            type="text"
            className="ssh-password-input"
            placeholder={t('quickSshPlaceholder')}
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              if (addressError) setAddressError(null);
            }}
          />
          {addressError && (
            <div style={{ color: 'var(--danger)', fontSize: 12 }}>
              {addressError}
            </div>
          )}
          <div className="ssh-password-footer">
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              {t('quickSshNoBookmarkHint')}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={closeQuickSshModal}
              >
                {t('cancel')}
              </button>
              <button type="submit" className="btn-primary">
                {t('next')}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  const target = quickSshModal.target;
  const targetLabel =
    target.port === 22 && (!target.bookmark || target.bookmark.protocol === 'ssh')
      ? `${target.username}@${target.host}`
      : `${target.username}@${target.host}:${target.port}`;

  const isBookmarkOrReconnect = Boolean(target.reconnectPaneId || target.bookmark);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      await submitSshPassword(password, startupCommand);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <form
        className="ssh-password-card"
        onSubmit={(e) => void handlePasswordSubmit(e)}
      >
        {target.bookmark && (
          <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{t('bookmarkPasswordTitle', { name: target.bookmark.name })}</span>
            <span className="protocol-badge">{getBookmarkBadge(target.bookmark)}</span>
          </div>
        )}
        <input
          ref={passwordInputRef}
          type="password"
          className="ssh-password-input"
          placeholder={t('passwordPromptPlaceholder', { target: targetLabel })}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (submitError) setSubmitError(null);
          }}
        />
        {!isBookmarkOrReconnect && (
          <input
            type="text"
            placeholder={t('quickSshStartupCmdPlaceholder')}
            value={startupCommand}
            onChange={(e) => setStartupCommand(e.target.value)}
            style={{ width: '100%', fontSize: 12 }}
          />
        )}
        {submitError && (
          <div className="modal-error-banner" role="alert">
            {submitError}
          </div>
        )}
        <div
          className="ssh-password-footer"
          style={{ justifyContent: 'flex-end', gap: 8 }}
        >
          {!isBookmarkOrReconnect && (
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={openQuickSshModal}
            >
              {t('back')}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={submitting}
            onClick={closeQuickSshModal}
          >
            {t('cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? t('connecting') : t('ok')}
          </button>
        </div>
      </form>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { getBookmarkBadge, useAppStore } from '../store/useAppStore';
import type { QuickConnectProtocol } from '../types';
import {
  getQuickConnectDefaults,
  parseQuickConnectTarget,
} from '../utils/sshParser';

const QUICK_PROTOCOLS: Array<{ id: QuickConnectProtocol; label: string }> = [
  { id: 'ssh', label: 'SSH' },
  { id: 'sftp', label: 'SFTP' },
  { id: 'ftp', label: 'FTP' },
  { id: 'ftps', label: 'FTPS' },
  { id: 'ftpes', label: 'FTPES' },
];

export const SshPasswordModal: React.FC = () => {
  const { t } = useI18n();
  const {
    quickSshModal,
    openQuickSshModal,
    proceedQuickSshToPassword,
    closeQuickSshModal,
    submitSshPassword,
  } = useAppStore();

  const [quickProtocol, setQuickProtocol] =
    useState<QuickConnectProtocol>('ssh');
  const [address, setAddress] = useState('');
  const [ignoreCert, setIgnoreCert] = useState(false);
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
      setQuickProtocol('ssh');
      setAddress('');
      setIgnoreCert(false);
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
    const placeholder =
      quickProtocol === 'sftp'
        ? t('quickPlaceholderSftp')
        : quickProtocol === 'ftp'
          ? t('quickPlaceholderFtp')
          : quickProtocol === 'ftps'
            ? t('quickPlaceholderFtps')
            : quickProtocol === 'ftpes'
              ? t('quickPlaceholderFtpes')
              : t('quickPlaceholderSsh');

    const handleAddressSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = parseQuickConnectTarget(address, quickProtocol);
      if (!parsed?.host) {
        setAddressError(t('quickConnectInvalidTarget'));
        return;
      }
      const effectiveProto = parsed.protocol;
      const defaults = getQuickConnectDefaults(effectiveProto);
      setAddressError(null);
      proceedQuickSshToPassword({
        username: parsed.username ?? defaults.username,
        host: parsed.host,
        port: parsed.port ?? defaults.port,
        quickProtocol: effectiveProto,
        ignoreCert:
          effectiveProto === 'ftps' || effectiveProto === 'ftpes'
            ? ignoreCert
            : false,
      });
    };

    return (
      <div className="modal-backdrop">
        <form className="ssh-password-card" onSubmit={handleAddressSubmit}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 13 }}>
              {t('quickSshTitle')}
            </span>
            <div className="quick-proto-pills">
              {QUICK_PROTOCOLS.map((proto) => (
                <button
                  key={proto.id}
                  type="button"
                  className={`mode-chip ${
                    quickProtocol === proto.id ? 'active' : ''
                  }`}
                  onClick={() => {
                    setQuickProtocol(proto.id);
                    if (addressError) setAddressError(null);
                  }}
                >
                  {proto.label}
                </button>
              ))}
            </div>
          </div>

          <input
            ref={addressInputRef}
            type="text"
            className="ssh-password-input"
            placeholder={placeholder}
            value={address}
            onChange={(e) => {
              const nextVal = e.target.value;
              setAddress(nextVal);
              const schemeMatch = nextVal
                .trim()
                .match(/^(ssh|sftp|ftpes|ftps|ftp)(?::\/\/|\s+)/i);
              if (schemeMatch) {
                setQuickProtocol(
                  schemeMatch[1].toLowerCase() as QuickConnectProtocol
                );
              }
              if (addressError) setAddressError(null);
            }}
          />

          {(quickProtocol === 'ftps' || quickProtocol === 'ftpes') && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={ignoreCert}
                onChange={(e) => setIgnoreCert(e.target.checked)}
              />
              <span>{t('fieldFtpIgnoreCert')}</span>
            </label>
          )}

          {addressError && (
            <div style={{ color: 'var(--danger)', fontSize: 12 }}>
              {addressError}
            </div>
          )}

          <div
            className="ssh-password-footer"
            style={{ justifyContent: 'flex-end', gap: 8 }}
          >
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
        </form>
      </div>
    );
  }

  const target = quickSshModal.target;
  const effectiveProto: QuickConnectProtocol = target.quickProtocol ?? 'ssh';
  const targetLabel =
    target.port === 22 && !target.bookmark && effectiveProto === 'ssh'
      ? `${target.username}@${target.host}`
      : `${target.username}@${target.host}:${target.port}`;

  const isBookmarkOrReconnect = Boolean(
    target.reconnectPaneId || target.retryTabId || target.bookmark
  );
  const showStartupCmd = !isBookmarkOrReconnect && effectiveProto === 'ssh';
  const authRetryHint = target.authErrorMessage
    ? target.bookmark
      ? t('authRetryPromptHint')
      : t('authRetryDirectHint')
    : null;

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
        {target.bookmark ? (
          <div
            style={{
              fontWeight: 600,
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>
              {t('bookmarkPasswordTitle', { name: target.bookmark.name })}
            </span>
            <span className="protocol-badge">
              {getBookmarkBadge(target.bookmark)}
            </span>
          </div>
        ) : (
          <div
            style={{
              fontWeight: 600,
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>{t('quickSshTitle')}</span>
            <span className="protocol-badge">
              {effectiveProto.toUpperCase()}
            </span>
          </div>
        )}
        {authRetryHint && !submitError && (
          <div className="modal-error-banner" role="alert">
            <div>{authRetryHint}</div>
            <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>
              {target.authErrorMessage}
            </div>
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
        {showStartupCmd && (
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

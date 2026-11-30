import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export const MasterPasswordLockScreen: React.FC = () => {
  const { t } = useI18n();
  const { unlockWithMasterPassword } = useAppStore();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const ok = await unlockWithMasterPassword(password);
      if (!ok) {
        setError(t('lockScreenWrongPw'));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={(e) => void handleUnlock(e)}>
        <div className="lock-header">
          <div className="lock-icon-badge">
            <Lock size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {t('lockScreenTitle')}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('lockScreenDesc')}
            </div>
          </div>
        </div>

        <input
          type="password"
          className="ssh-password-input"
          placeholder={t('lockScreenPlaceholder')}
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
        />

        {error && (
          <div className="modal-error-banner" role="alert">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="btn-primary"
          disabled={!password || submitting}
          style={{ width: '100%', padding: '9px 14px' }}
        >
          {submitting ? t('lockScreenChecking') : t('lockScreenUnlockBtn')}
        </button>
      </form>
    </div>
  );
};

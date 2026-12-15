import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ChmodRecursiveMode, SftpEntry } from '../types';

interface ChmodModalProps {
  target: SftpEntry;
  onClose: () => void;
  onSubmit: (
    mode: number,
    recursiveMode: ChmodRecursiveMode | null
  ) => Promise<void>;
}

const formatOctalMode = (mode: number): string => {
  const masked = mode & 0o7777;
  return masked > 0o777
    ? masked.toString(8).padStart(4, '0')
    : (masked & 0o777).toString(8).padStart(3, '0');
};

export const ChmodModal: React.FC<ChmodModalProps> = ({
  target,
  onClose,
  onSubmit,
}) => {
  const { t } = useI18n();
  const initialMode =
    (target.permissions ?? (target.is_dir ? 0o755 : 0o644)) & 0o7777;

  const [mode, setMode] = useState<number>(initialMode);
  const [octal, setOctal] = useState<string>(formatOctalMode(initialMode));
  const [applyRecursive, setApplyRecursive] = useState<boolean>(false);
  const [recursiveMode, setRecursiveMode] =
    useState<ChmodRecursiveMode>('all');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const togglePermBit = (bit: number) => {
    const next = mode ^ bit;
    setMode(next);
    setOctal(formatOctalMode(next));
    setError(null);
  };

  const handleOctalChange = (raw: string) => {
    setOctal(raw);
    setError(null);
    const trimmed = raw.trim();
    if (/^[0-7]{3,4}$/.test(trimmed)) {
      setMode(parseInt(trimmed, 8) & 0o7777);
    }
  };

  const isOctalValid = /^[0-7]{3,4}$/.test(octal.trim());

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOctalValid || submitting) return;
    const numericMode = parseInt(octal.trim(), 8) & 0o7777;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(
        numericMode,
        target.is_dir && applyRecursive ? recursiveMode : null
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const groups = [
    {
      key: 'owner',
      legend: t('sftpPermOwnerGroup'),
      bits: [0o400, 0o200, 0o100] as const,
    },
    {
      key: 'group',
      legend: t('sftpPermGroupGroup'),
      bits: [0o040, 0o020, 0o010] as const,
    },
    {
      key: 'public',
      legend: t('sftpPermPublicGroup'),
      bits: [0o004, 0o002, 0o001] as const,
    },
  ];

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ width: 380 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={`${t('sftpChmodTitle')} — ${target.name}`}
          >
            {t('sftpChmodTitle')} — {target.name}
          </span>
          <button
            type="button"
            className="icon-btn"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={(e) => void handleFormSubmit(e)}>
          <div className="modal-body" style={{ gap: 10 }}>
            {groups.map((grp) => (
              <fieldset key={grp.key} className="chmod-group-box">
                <legend className="chmod-group-legend">{grp.legend}</legend>
                <div className="chmod-checkbox-row">
                  <label className="chmod-check-item">
                    <input
                      type="checkbox"
                      disabled={submitting}
                      checked={(mode & grp.bits[0]) !== 0}
                      onChange={() => togglePermBit(grp.bits[0])}
                    />
                    <span>{t('sftpPermRead')}</span>
                  </label>
                  <label className="chmod-check-item">
                    <input
                      type="checkbox"
                      disabled={submitting}
                      checked={(mode & grp.bits[1]) !== 0}
                      onChange={() => togglePermBit(grp.bits[1])}
                    />
                    <span>{t('sftpPermWrite')}</span>
                  </label>
                  <label className="chmod-check-item">
                    <input
                      type="checkbox"
                      disabled={submitting}
                      checked={(mode & grp.bits[2]) !== 0}
                      onChange={() => togglePermBit(grp.bits[2])}
                    />
                    <span>{t('sftpPermExec')}</span>
                  </label>
                </div>
              </fieldset>
            ))}

            <div className="chmod-octal-row">
              <label htmlFor="chmod-octal-input">{t('sftpChmodOctal')}</label>
              <input
                id="chmod-octal-input"
                type="text"
                maxLength={4}
                disabled={submitting}
                value={octal}
                onChange={(e) => handleOctalChange(e.target.value)}
              />
            </div>

            {target.is_dir && (
              <div className="chmod-recurse-section">
                <label className="chmod-check-item chmod-recurse-toggle">
                  <input
                    type="checkbox"
                    disabled={submitting}
                    checked={applyRecursive}
                    onChange={(e) => setApplyRecursive(e.target.checked)}
                  />
                  <span>{t('sftpChmodRecurseLabel')}</span>
                </label>

                <div
                  className={`chmod-radio-group ${
                    !applyRecursive ? 'is-disabled' : ''
                  }`}
                >
                  {(
                    [
                      { value: 'all', label: t('sftpChmodRecurseAll') },
                      { value: 'files_only', label: t('sftpChmodRecurseFiles') },
                      { value: 'dirs_only', label: t('sftpChmodRecurseDirs') },
                    ] as const
                  ).map((opt) => (
                    <label key={opt.value} className="chmod-radio-item">
                      <input
                        type="radio"
                        name="chmod-recursive-mode"
                        value={opt.value}
                        disabled={!applyRecursive || submitting}
                        checked={recursiveMode === opt.value}
                        onChange={() => setRecursiveMode(opt.value)}
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {error && <div className="error-text">{error}</div>}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={onClose}
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={submitting || !isOctalValid}
            >
              {submitting ? t('sftpChmodApplying') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

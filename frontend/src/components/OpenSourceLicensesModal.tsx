import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Scale, Search, X } from 'lucide-react';
import {
  getLicenseText,
  OPEN_SOURCE_LICENSES,
  QT_REPOSITORY_URL,
  QT_SOURCE_URL,
  type LicenseCategory,
} from '../data/openSourceLicenses';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';

type CategoryFilter = 'all' | LicenseCategory;

const CATEGORIES: ReadonlyArray<{ id: CategoryFilter; labelKey: MessageKey }> = [
  { id: 'all', labelKey: 'licensesCategoryAll' },
  { id: 'qt', labelKey: 'licensesCategoryQt' },
  { id: 'runtime', labelKey: 'licensesCategoryRuntime' },
  { id: 'rust', labelKey: 'licensesCategoryRust' },
  { id: 'frontend', labelKey: 'licensesCategoryFrontend' },
];

interface OpenSourceLicensesModalProps {
  onClose: () => void;
}

export const OpenSourceLicensesModal: React.FC<OpenSourceLicensesModalProps> = ({
  onClose,
}) => {
  const { t } = useI18n();
  const transport = useAppStore((s) => s.transport);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return OPEN_SOURCE_LICENSES.filter(
      (entry) =>
        (category === 'all' || entry.category === category) &&
        [entry.name, entry.license, entry.copyright, entry.summary].some((text) =>
          text.toLowerCase().includes(q)
        )
    );
  }, [query, category]);

  const openUrl = (url: string) => {
    const openInBrowser = () => window.open(url, '_blank', 'noopener,noreferrer');
    if (transport.openExternalUrl) {
      void transport.openExternalUrl(url).catch(openInBrowser);
    } else {
      openInBrowser();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('aboutLicensesLabel')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Scale size={16} />
            <span>{t('aboutLicensesLabel')}</span>
          </div>
          <button className="icon-btn" onClick={onClose} title={t('close')}>
            <X size={16} />
          </button>
        </div>

        <div className="licenses-toolbar">
          <div className="licenses-search">
            <Search size={13} aria-hidden="true" />
            <input
              type="text"
              value={query}
              autoFocus
              placeholder={t('licensesSearchPlaceholder')}
              aria-label={t('licensesSearchPlaceholder')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="licenses-tabs">
            {CATEGORIES.map(({ id, labelKey }) => (
              <button
                key={id}
                type="button"
                className={`licenses-tab ${category === id ? 'active' : ''}`}
                aria-pressed={category === id}
                onClick={() => setCategory(id)}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className="licenses-body">
          {(category === 'all' || category === 'qt') && (
            <div className="licenses-lgpl-banner">
              <strong>{t('licensesLgplTitle')}</strong>
              <p>{t('licensesLgplBody')}</p>
              <div className="licenses-links">
                <button type="button" onClick={() => openUrl(QT_SOURCE_URL)}>
                  <ExternalLink size={12} />
                  {t('licensesQtSource')}
                </button>
                <button type="button" onClick={() => openUrl(QT_REPOSITORY_URL)}>
                  <ExternalLink size={12} />
                  {t('licensesQtRepos')}
                </button>
              </div>
            </div>
          )}

          {entries.length === 0 && <p className="licenses-empty">{t('licensesEmpty')}</p>}

          {entries.map((entry) => {
            const expanded = expandedId === entry.id;
            return (
              <div key={entry.id} className="license-card">
                <button
                  type="button"
                  className="license-card-head"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : entry.id)}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <strong>{entry.name}</strong>
                  <span className="license-version">{entry.version}</span>
                  <span className="mode-badge license-badge">{entry.license}</span>
                </button>
                {expanded && (
                  <div className="license-card-body">
                    <p>{entry.summary}</p>
                    <p className="license-copyright">{entry.copyright}</p>
                    <div className="licenses-links">
                      <button
                        type="button"
                        title={t('licensesRepoLink')}
                        onClick={() => openUrl(entry.url)}
                      >
                        <ExternalLink size={12} />
                        {entry.url}
                      </button>
                    </div>
                    <pre tabIndex={0}>{getLicenseText(entry)}</pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={onClose}>
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { BookOpen, Bug, ExternalLink, Info, Scale, Tag, X } from 'lucide-react';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import { OpenSourceLicensesModal } from './OpenSourceLicensesModal';

const GITHUB_REPO_URL = 'https://github.com/Othkkartho/PtyloomProject';
const GITHUB_ISSUES_URL = 'https://github.com/Othkkartho/PtyloomProject/issues';
const GITHUB_RELEASES_URL = 'https://github.com/Othkkartho/PtyloomProject/releases';

export const AboutModal: React.FC = () => {
  const { t } = useI18n();
  const { aboutOpen, setAboutOpen, openManual, transport, settings } = useAppStore();
  const [version, setVersion] = useState('0.12.1');
  const [licensesOpen, setLicensesOpen] = useState(false);

  useEffect(() => {
    if (!aboutOpen) return;
    let active = true;
    void transport
      .getAppVersion()
      .then((v) => {
        if (active && v) setVersion(v);
      })
      .catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      // The licenses dialog on top handles its own Escape.
      if (e.key === 'Escape' && !licensesOpen) setAboutOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey);
    };
  }, [aboutOpen, licensesOpen, setAboutOpen, transport]);

  if (!aboutOpen) return null;

  const isLight = getThemePreset(settings.theme, settings.custom_themes).isLight;
  const appIconSrc = isLight ? iconLight : iconDark;

  const handleOpenUrl = (url: string) => {
    if (transport.openExternalUrl) {
      void transport.openExternalUrl(url).catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  if (licensesOpen) {
    return <OpenSourceLicensesModal onClose={() => setLicensesOpen(false)} />;
  }

  return (
    <div className="modal-backdrop" onClick={() => setAboutOpen(false)}>
      <div className="modal-card about-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Info size={16} />
            <span>{t('aboutModalTitle')}</span>
          </div>
          <button className="icon-btn" onClick={() => setAboutOpen(false)} title={t('close')}>
            <X size={16} />
          </button>
        </div>

        <div className="about-modal-body">
          <div className="about-hero">
            <img src={appIconSrc} alt="Ptyloom" className="about-app-icon" />
            <div className="about-hero-text">
              <h2 className="about-app-name">Ptyloom Terminal</h2>
              <div className="about-version-row">
                <span className="mode-badge">v{version}</span>
                <span className="about-license">{t('aboutLicenseLabel')}</span>
              </div>
              <p className="about-tagline">{t('aboutTagline')}</p>
            </div>
          </div>

          <div className="about-links-grid">
            <button
              type="button"
              className="about-link-btn"
              onClick={() => handleOpenUrl(GITHUB_REPO_URL)}
            >
              <ExternalLink size={15} />
              <div className="about-link-text">
                <strong>{t('aboutRepoLabel')}</strong>
                <span>{GITHUB_REPO_URL}</span>
              </div>
            </button>

            <button
              type="button"
              className="about-link-btn"
              onClick={() => handleOpenUrl(GITHUB_ISSUES_URL)}
            >
              <Bug size={15} />
              <div className="about-link-text">
                <strong>{t('aboutIssuesLabel')}</strong>
                <span>{GITHUB_ISSUES_URL}</span>
              </div>
            </button>

            <button
              type="button"
              className="about-link-btn"
              onClick={() => handleOpenUrl(GITHUB_RELEASES_URL)}
            >
              <Tag size={15} />
              <div className="about-link-text">
                <strong>{t('aboutReleasesLabel')}</strong>
                <span>{GITHUB_RELEASES_URL}</span>
              </div>
            </button>

            <button
              type="button"
              className="about-link-btn"
              onClick={() => {
                setAboutOpen(false);
                openManual();
              }}
            >
              <BookOpen size={15} />
              <div className="about-link-text">
                <strong>{t('aboutManualLabel')}</strong>
                <span>{t('aboutManualHint')}</span>
              </div>
            </button>

            <button
              type="button"
              className="about-link-btn"
              onClick={() => setLicensesOpen(true)}
            >
              <Scale size={15} />
              <div className="about-link-text">
                <strong>{t('aboutLicensesLabel')}</strong>
                <span>{t('aboutLicensesHint')}</span>
              </div>
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={() => setAboutOpen(false)}>
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};

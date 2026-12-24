import React from 'react';
import { BookOpen, FolderOpen, Info, Plus, Settings, Zap } from 'lucide-react';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import { formatShortcutLabel } from '../utils/platform';

const LayoutLeftIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect
      x="1.75"
      y="2.75"
      width="14.5"
      height="12.5"
      rx="2.5"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    {active ? (
      <path
        d="M2.2 5.2C2.2 3.85 3.1 3.1 4.4 3.1H6.5V14.9H4.4C3.1 14.9 2.2 14.15 2.2 12.8V5.2Z"
        fill="currentColor"
      />
    ) : (
      <line x1="6.5" y1="3" x2="6.5" y2="15" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

const LayoutBottomIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect
      x="1.75"
      y="2.75"
      width="14.5"
      height="12.5"
      rx="2.5"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    {active ? (
      <path
        d="M2.2 11H15.8V12.8C15.8 14.15 14.9 14.9 13.6 14.9H4.4C3.1 14.9 2.2 14.15 2.2 12.8V11Z"
        fill="currentColor"
      />
    ) : (
      <line x1="2" y1="11" x2="16" y2="11" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

const LayoutRightIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect
      x="1.75"
      y="2.75"
      width="14.5"
      height="12.5"
      rx="2.5"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    {active ? (
      <path
        d="M11.5 3.1H13.6C14.9 3.1 15.8 3.85 15.8 5.2V12.8C15.8 14.15 14.9 14.9 13.6 14.9H11.5V3.1Z"
        fill="currentColor"
      />
    ) : (
      <line x1="11.5" y1="3" x2="11.5" y2="15" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

export const TopBar: React.FC = () => {
  const { t } = useI18n();
  const {
    leftOpen,
    rightOpen,
    bottomOpen,
    openLocalTab,
    openQuickSshModal,
    settings,
    transport,
    toggleZoneOpen,
    setSettingsOpen,
    setAboutOpen,
    openManual,
  } = useAppStore();

  const isLightTheme = getThemePreset(settings.theme, settings.custom_themes).isLight;
  const appIconSrc = isLightTheme ? iconDark : iconLight;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-pill">
          <img src={appIconSrc} alt="Ptyloom" className="brand-app-icon" />
          <span>Ptyloom</span>
        </div>
        <button
          className="icon-btn"
          onClick={openLocalTab}
          title={formatShortcutLabel(t('newLocalTabTooltip'))}
        >
          <Plus size={15} />
        </button>
      </div>

      <div className="topbar-actions">
        <button
          className="icon-btn"
          onClick={() => void transport.openSessionManagerWindow()}
          title={formatShortcutLabel(t('openSessionsTooltip'))}
        >
          <FolderOpen size={15} />
          <span>{t('openSessionsBtn')}</span>
        </button>

        <button
          className="icon-btn"
          onClick={openQuickSshModal}
          title={formatShortcutLabel(t('quickSshTooltip'))}
        >
          <Zap size={15} />
          <span>{t('quickSshBtn')}</span>
        </button>

        <div className="layout-toggle-group" aria-label={t('layoutToggleAria')}>
          <button
            className={`layout-toggle-btn ${leftOpen ? 'is-on' : ''}`}
            onClick={() => toggleZoneOpen('left')}
            title={formatShortcutLabel(t('toggleLeftSidebarTooltip'))}
          >
            <LayoutLeftIcon active={leftOpen} />
          </button>
          <button
            className={`layout-toggle-btn ${bottomOpen ? 'is-on' : ''}`}
            onClick={() => toggleZoneOpen('bottom')}
            title={formatShortcutLabel(t('toggleBottomPanelTooltip'))}
          >
            <LayoutBottomIcon active={bottomOpen} />
          </button>
          <button
            className={`layout-toggle-btn ${rightOpen ? 'is-on' : ''}`}
            onClick={() => toggleZoneOpen('right')}
            title={formatShortcutLabel(t('toggleRightSidebarTooltip'))}
          >
            <LayoutRightIcon active={rightOpen} />
          </button>
        </div>

        <button
          className="icon-btn"
          onClick={() => setSettingsOpen(true)}
          title={formatShortcutLabel(t('settingsTooltip'))}
        >
          <Settings size={15} />
        </button>

        <button
          className="icon-btn"
          onClick={() => openManual()}
          title={t('manualTooltip')}
        >
          <BookOpen size={15} />
          <span>{t('manualBtn')}</span>
        </button>

        <button
          className="icon-btn"
          onClick={() => setAboutOpen(true)}
          title={t('aboutTooltip')}
        >
          <Info size={15} />
        </button>
      </div>
    </header>
  );
};

import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FolderOpen,
  Info,
  Maximize2,
  Minimize2,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  TerminalSquare,
  Zap,
  Command,
} from 'lucide-react';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import { formatShortcutLabel } from '../utils/platform';
import {
  DEFAULT_TOOLBAR_BUTTONS,
  TOOLBAR_BUTTON_CATALOG,
  moveToolbarButton,
  resolveVisibleToolbarButtons,
  toggleToolbarButton,
} from '../utils/toolbarConfig';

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
    isFullscreen,
    openLocalTab,
    openQuickSshModal,
    openSftpForActiveSession,
    settings,
    transport,
    toggleZoneOpen,
    toggleQuickCommandBar,
    toggleFullscreen,
    updateSettings,
    setSettingsOpen,
    setAboutOpen,
    openManual,
  } = useAppStore();

  const [ctxPos, setCtxPos] = useState<{ x: number; y: number } | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    if (!ctxPos && !customizeOpen) return;
    const close = () => {
      setCtxPos(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxPos(null);
        setCustomizeOpen(false);
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxPos, customizeOpen]);

  const isLightTheme = getThemePreset(settings.theme, settings.custom_themes).isLight;
  const appIconSrc = isLightTheme ? iconDark : iconLight;
  const visibleButtons = resolveVisibleToolbarButtons(settings.toolbar_buttons);

  const renderButton = (id: string) => {
    switch (id) {
      case 'session_manager':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => void transport.openSessionManagerWindow()}
            title={formatShortcutLabel(t('openSessionsTooltip'))}
          >
            <FolderOpen size={15} />
            <span>{t('openSessionsBtn')}</span>
          </button>
        );
      case 'quick_connect':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={openQuickSshModal}
            title={formatShortcutLabel(t('quickSshTooltip'))}
          >
            <Zap size={15} />
            <span>{t('quickSshBtn')}</span>
          </button>
        );
      case 'new_local':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={openLocalTab}
            title={formatShortcutLabel(t('newLocalTabTooltip'))}
          >
            <TerminalSquare size={15} />
          </button>
        );
      case 'open_sftp':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => void openSftpForActiveSession()}
            title={formatShortcutLabel(t('openActiveSftpTooltip'))}
          >
            <FolderOpen size={14} />
            <span>SFTP</span>
          </button>
        );
      case 'quick_commands':
        return (
          <button
            key={id}
            className={`icon-btn ${settings.show_quick_command_bar ? 'is-active-toggle' : ''}`}
            onClick={() => void toggleQuickCommandBar()}
            title={t('quickCmdBarTitle')}
          >
            <Command size={14} />
          </button>
        );
      case 'layout_toggles':
        return (
          <div key={id} className="layout-toggle-group" aria-label={t('layoutToggleAria')}>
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
        );
      case 'fullscreen':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => void toggleFullscreen()}
            title={formatShortcutLabel(t('fullscreenTooltip'))}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        );
      case 'settings':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            title={formatShortcutLabel(t('settingsTooltip'))}
          >
            <Settings size={15} />
          </button>
        );
      case 'manual':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => openManual()}
            title={t('manualTooltip')}
          >
            <BookOpen size={15} />
            <span>{t('manualBtn')}</span>
          </button>
        );
      case 'about':
        return (
          <button
            key={id}
            className="icon-btn"
            onClick={() => setAboutOpen(true)}
            title={t('aboutTooltip')}
          >
            <Info size={15} />
          </button>
        );
      default:
        return null;
    }
  };

  const orderedCatalog = [
    ...visibleButtons
      .map((id) => TOOLBAR_BUTTON_CATALOG.find((b) => b.id === id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b)),
    ...TOOLBAR_BUTTON_CATALOG.filter((b) => !visibleButtons.includes(b.id)),
  ];

  return (
    <header
      className="topbar"
      onContextMenu={(e) => {
        e.preventDefault();
        setCtxPos({
          x: Math.min(e.clientX, window.innerWidth - 220),
          y: Math.min(e.clientY, window.innerHeight - 80),
        });
      }}
    >
      <div className="topbar-left">
        <div className="brand-pill">
          <img src={appIconSrc} alt="Ptyloom" className="brand-app-icon" />
          <span>Ptyloom</span>
        </div>
      </div>

      <div className="topbar-actions">
        {visibleButtons.map(renderButton)}
        <button
          type="button"
          className="icon-btn"
          style={{ padding: 4, opacity: 0.65 }}
          title={t('toolbarCustomizeMenu')}
          onClick={(e) => {
            e.stopPropagation();
            setCustomizeOpen((prev) => !prev);
          }}
        >
          <SlidersHorizontal size={13} />
        </button>
      </div>

      {ctxPos && (
        <div
          className="context-menu"
          style={{ left: ctxPos.x, top: ctxPos.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              setCtxPos(null);
              setCustomizeOpen(true);
            }}
          >
            <SlidersHorizontal size={13} />
            <span>{t('toolbarCustomizeMenu')}</span>
          </button>
        </div>
      )}

      {customizeOpen && (
        <div
          className="toolbar-customize-popover"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="toolbar-customize-header">
            <span>{t('fieldToolbarButtons')}</span>
            <button
              type="button"
              className="icon-btn"
              title={t('toolbarResetBtn')}
              onClick={() =>
                void updateSettings({
                  ...settings,
                  toolbar_buttons: [...DEFAULT_TOOLBAR_BUTTONS],
                })
              }
            >
              <RotateCcw size={13} />
            </button>
          </div>
          <div className="toolbar-customize-list">
            {orderedCatalog.map((item) => {
              const checked = visibleButtons.includes(item.id);
              const idx = visibleButtons.indexOf(item.id);
              return (
                <div key={item.id} className="toolbar-customize-row">
                  <label className="toolbar-customize-label">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        void updateSettings({
                          ...settings,
                          toolbar_buttons: toggleToolbarButton(
                            settings.toolbar_buttons,
                            item.id
                          ),
                        })
                      }
                    />
                    <span>{t(item.labelKey as MessageKey)}</span>
                  </label>
                  {checked && (
                    <div className="toolbar-customize-order">
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={idx <= 0}
                        onClick={() =>
                          void updateSettings({
                            ...settings,
                            toolbar_buttons: moveToolbarButton(
                              settings.toolbar_buttons,
                              item.id,
                              -1
                            ),
                          })
                        }
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={idx >= visibleButtons.length - 1}
                        onClick={() =>
                          void updateSettings({
                            ...settings,
                            toolbar_buttons: moveToolbarButton(
                              settings.toolbar_buttons,
                              item.id,
                              1
                            ),
                          })
                        }
                      >
                        <ArrowDown size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 6 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 10px', fontSize: 12 }}
              onClick={() => setCustomizeOpen(false)}
            >
              {t('close')}
            </button>
          </div>
        </div>
      )}
    </header>
  );
};

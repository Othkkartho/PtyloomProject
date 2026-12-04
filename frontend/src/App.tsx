import React, { useEffect } from 'react';
import { ActivityBar } from './components/ActivityBar';
import { BookmarkTransferModal } from './components/BookmarkTransferModal';
import { ConfirmCloseModal } from './components/ConfirmCloseModal';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal';
import { BottomPanel, SidePanel } from './components/DockPanels';
import { MasterPasswordLockScreen } from './components/MasterPasswordLockScreen';
import { QuickConnectModal } from './components/QuickConnectModal';
import { SettingsModal } from './components/SettingsModal';
import { SftpDrawer } from './components/SftpDrawer';
import { SplitLayout } from './components/SplitLayout';
import { SshPasswordModal } from './components/SshPasswordModal';
import { TopBar } from './components/TopBar';
import { UserManualModal } from './components/UserManualModal';
import { useI18n } from './i18n';
import {
  collectPanes,
  isSftpTab,
  isTerminalTab,
  useAppStore,
} from './store/useAppStore';
import { getThemePreset } from './themes/presets';

export const App: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    tabs,
    activeTabId,
    settings,
    appLockState,
    initialize,
    openLocalTab,
    cycleTab,
    openQuickSshModal,
    openSaveBookmarkFromPane,
    toggleZoneOpen,
    toggleView,
    setSettingsOpen,
    openManual,
    toggleSearchPane,
    getActivePane,
    requestAppExit,
  } = useAppStore();

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Apply selected theme CSS variables to document root
  useEffect(() => {
    const preset = getThemePreset(settings.theme, settings.custom_themes);
    const root = document.documentElement.style;
    root.setProperty('--bg-base', preset.ui.bgBase);
    root.setProperty('--bg-surface', preset.ui.bgSurface);
    root.setProperty('--bg-elevated', preset.ui.bgElevated);
    root.setProperty('--border-color', preset.ui.border);
    root.setProperty('--text-primary', preset.ui.textPrimary);
    root.setProperty('--text-muted', preset.ui.textMuted);
    root.setProperty('--accent', preset.ui.accent);
    root.setProperty('--accent-text', preset.ui.accentText);
    root.setProperty('--broadcast', preset.ui.broadcast);
    root.setProperty('--danger', preset.ui.danger);
  }, [settings.theme, settings.custom_themes]);

  // Native Desktop menu bar & window close events
  useEffect(() => {
    if (!transport.onHostMenuEvent) return;
    let cleanup: (() => void) | undefined;
    void transport
      .onHostMenuEvent((event) => {
        if (event === 'app-close-requested') {
          void requestAppExit();
          return;
        }
        if (useAppStore.getState().appLockState !== 'unlocked') return;
        switch (event) {
          case 'open-user-manual':
            openManual();
            break;
          case 'open-settings':
            setSettingsOpen(true);
            break;
          case 'open-quick-ssh':
            openQuickSshModal();
            break;
          case 'save-bookmark-from-pane': {
            const pane = getActivePane();
            if (pane) openSaveBookmarkFromPane(pane);
            break;
          }
          case 'toggle-left-sidebar':
            toggleZoneOpen('left');
            break;
          case 'toggle-right-sidebar':
            toggleZoneOpen('right');
            break;
          case 'toggle-bottom-panel':
            toggleZoneOpen('bottom');
            break;
          case 'toggle-view-bookmarks':
            toggleView('bookmarks');
            break;
          case 'toggle-view-broadcast':
            toggleView('broadcast');
            break;
          case 'toggle-view-sftp':
            toggleView('sftp');
            break;
        }
      })
      .then((fn) => {
        cleanup = fn;
      });
    return () => cleanup?.();
  }, [
    transport,
    requestAppExit,
    openManual,
    setSettingsOpen,
    openQuickSshModal,
    openSaveBookmarkFromPane,
    getActivePane,
    toggleZoneOpen,
    toggleView,
  ]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (appLockState !== 'unlocked') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        cycleTab(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === 'F1') {
        e.preventDefault();
        openManual();
        return;
      }
      if (e.ctrlKey && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (!e.ctrlKey) return;

      const key = e.key.toUpperCase();
      if (e.altKey && key === 'B') {
        e.preventDefault();
        toggleZoneOpen('right');
        return;
      }
      if (!e.shiftKey && !e.altKey) {
        if (key === 'B') {
          e.preventDefault();
          toggleZoneOpen('left');
          return;
        }
        if (key === 'J') {
          e.preventDefault();
          toggleZoneOpen('bottom');
          return;
        }
      }

      if (!e.shiftKey) return;
      if (key === 'T') {
        e.preventDefault();
        openLocalTab();
      } else if (key === 'E') {
        e.preventDefault();
        openQuickSshModal();
      } else if (key === 'D') {
        e.preventDefault();
        const pane = getActivePane();
        if (pane) openSaveBookmarkFromPane(pane);
      } else if (key === 'B') {
        e.preventDefault();
        toggleView('bookmarks');
      } else if (key === 'M') {
        e.preventDefault();
        toggleView('broadcast');
      } else if (key === 'S') {
        e.preventDefault();
        toggleView('sftp');
      } else if (key === 'F') {
        e.preventDefault();
        const pane = getActivePane();
        if (pane) toggleSearchPane(pane.id);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    appLockState,
    cycleTab,
    openManual,
    setSettingsOpen,
    openLocalTab,
    openQuickSshModal,
    openSaveBookmarkFromPane,
    toggleZoneOpen,
    toggleView,
    getActivePane,
    toggleSearchPane,
  ]);

  if (appLockState === 'checking') {
    return <div className="lock-screen" />;
  }

  if (appLockState === 'locked') {
    return (
      <>
        <MasterPasswordLockScreen />
        <ConfirmCloseModal />
      </>
    );
  }

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const sftpTabSessionClosed =
    activeTab && isSftpTab(activeTab) && activeTab.sessionId !== null
      ? !tabs.some(
          (tab) =>
            isTerminalTab(tab) &&
            collectPanes(tab.root).some(
              (p) => p.sessionId === activeTab.sessionId && p.status === 'connected'
            )
        )
      : false;

  return (
    <div className="app-shell">
      <TopBar />
      <div className="workspace-body">
        <ActivityBar zone="left" />
        <SidePanel zone="left" />

        <main className="center-column">
          <div className="terminal-stage">
            {activeTab && isSftpTab(activeTab) ? (
              <SftpDrawer
                key={activeTab.id}
                mode="tab"
                standaloneSessionId={activeTab.sessionId ?? undefined}
                standaloneTitle={activeTab.sourceTitle}
                standaloneInitialCwd={activeTab.initialCwd}
                standaloneSessionClosed={sftpTabSessionClosed}
              />
            ) : activeTab && isTerminalTab(activeTab) ? (
              <SplitLayout tabId={activeTab.id} node={activeTab.root} />
            ) : (
              <div className="empty-state">
                <p>{t('noOpenSessions')}</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-primary" onClick={openLocalTab}>
                    {t('openNewLocalTerminal')}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={openQuickSshModal}
                  >
                    {t('openQuickSsh')}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={() => openManual()}
                  >
                    {t('openUserManualBtn')}
                  </button>
                </div>
              </div>
            )}
          </div>
          <BottomPanel />
          <ActivityBar zone="bottom" />
        </main>

        <SidePanel zone="right" />
        <ActivityBar zone="right" />
      </div>

      <QuickConnectModal />
      <SshPasswordModal />
      <SettingsModal />
      <UserManualModal />
      <ConfirmCloseModal />
      <ConfirmDeleteModal />
      <BookmarkTransferModal />
    </div>
  );
};

export default App;

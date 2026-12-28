import React, { useEffect } from 'react';
import iconDark from './assets/icon-dark.png';
import iconLight from './assets/icon-light.png';
import { AboutModal } from './components/AboutModal';
import { ActivityBar } from './components/ActivityBar';
import { BookmarkTransferModal } from './components/BookmarkTransferModal';
import { ConfirmCloseModal } from './components/ConfirmCloseModal';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal';
import { BottomPanel, SidePanel } from './components/DockPanels';
import { MasterPasswordLockScreen } from './components/MasterPasswordLockScreen';
import { ModemTransferModal } from './components/ModemTransferModal';
import { QuickCommandBar } from './components/QuickCommandBar';
import { QuickCommandModal } from './components/QuickCommandModal';
import { QuickConnectModal } from './components/QuickConnectModal';
import { SshPasswordModal } from './components/SshPasswordModal';
import { StatusBar } from './components/StatusBar';
import { TaskNotificationToasts } from './components/TaskNotificationToasts';
import { TopBar } from './components/TopBar';
import { UpdateNotification } from './components/UpdateNotification';
import { UserManualModal } from './components/UserManualModal';
import { WorkspaceSplitLayout } from './components/WorkspaceSplitLayout';
import { useI18n } from './i18n';
import { useAppStore } from './store/useAppStore';
import { getThemePreset } from './themes/presets';
import { classifyFontZoomKeyEvent } from './utils/fontZoom';
import { matchesShortcut } from './utils/keybindings';
import { formatShortcutLabel, isMacPlatform, isPrimaryModifier } from './utils/platform';

export const App: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    workspaceTree,
    fontZoomBadge,
    settings,
    appLockState,
    initialize,
    refreshBookmarks,
    openLocalTab,
    cycleTab,
    openQuickSshModal,
    connectBookmarks,
    draggingItem,
    setDraggingItem,
    openSaveBookmarkFromPane,
    toggleZoneOpen,
    toggleView,
    toggleStatusBar,
    toggleQuickCommandBar,
    toggleFullscreen,
    openModemModal,
    setModemProgress,
    setDelayedSendProgress,
    openSftpForActiveSession,
    adjustFontSize,
    setSettingsOpen,
    setAboutOpen,
    openManual,
    toggleSearchPane,
    getActivePane,
    navigateSplitPane,
    requestCloseActiveSession,
    requestAppExit,
  } = useAppStore();

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Apply selected theme CSS variables to document root
  useEffect(() => {
    const preset = getThemePreset(settings.theme, settings.custom_themes);
    const root = document.documentElement.style;
    root.colorScheme = preset.isLight ? 'light' : 'dark';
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
    root.setProperty('--scrollbar-track', 'transparent');
    root.setProperty(
      '--scrollbar-thumb',
      preset.isLight ? 'rgba(31, 35, 40, 0.24)' : 'rgba(205, 214, 244, 0.22)'
    );
    root.setProperty(
      '--scrollbar-thumb-hover',
      preset.isLight ? 'rgba(31, 35, 40, 0.42)' : 'rgba(205, 214, 244, 0.38)'
    );
    let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      iconLink.type = 'image/png';
      document.head.appendChild(iconLink);
    }
    iconLink.href = preset.isLight ? iconLight : iconDark;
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
          case 'open-about':
            setAboutOpen(true);
            break;
          case 'open-settings':
            setSettingsOpen(true);
            break;
          case 'open-session-manager':
            void transport.openSessionManagerWindow();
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
          case 'toggle-view-quick-commands':
            toggleView('quick_commands');
            break;
          case 'toggle-view-broadcast':
            toggleView('broadcast');
            break;
          case 'toggle-status-bar':
            void toggleStatusBar();
            break;
          case 'toggle-quick-command-bar':
            void toggleQuickCommandBar();
            break;
          case 'toggle-fullscreen':
            void toggleFullscreen();
            break;
          case 'open-active-sftp':
            void openSftpForActiveSession();
            break;
          case 'font-size-increase':
            adjustFontSize('increase');
            break;
          case 'font-size-decrease':
            adjustFontSize('decrease');
            break;
          case 'font-size-reset':
            adjustFontSize('reset');
            break;
          case 'close-active-session':
            requestCloseActiveSession();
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
    requestCloseActiveSession,
    openManual,
    setAboutOpen,
    setSettingsOpen,
    openQuickSshModal,
    openSaveBookmarkFromPane,
    getActivePane,
    toggleZoneOpen,
    toggleView,
    toggleStatusBar,
    toggleQuickCommandBar,
    toggleFullscreen,
    openSftpForActiveSession,
    adjustFontSize,
  ]);

  // Modem & Delayed Send backend event streams
  useEffect(() => {
    let cleanupAuto: (() => void) | undefined;
    let cleanupModem: (() => void) | undefined;
    let cleanupDelay: (() => void) | undefined;

    if (transport.onModemAutoDetect) {
      void transport
        .onModemAutoDetect((ev) => {
          openModemModal({
            sessionId: ev.session_id,
            protocol: 'zmodem',
            direction: ev.direction === 'send' ? 'send' : 'receive',
            autoDetected: true,
          });
        })
        .then((fn) => {
          cleanupAuto = fn;
        });
    }
    if (transport.onModemTransferProgress) {
      void transport
        .onModemTransferProgress((ev) => setModemProgress(ev))
        .then((fn) => {
          cleanupModem = fn;
        });
    }
    if (transport.onDelayedSendProgress) {
      void transport
        .onDelayedSendProgress((ev) => setDelayedSendProgress(ev))
        .then((fn) => {
          cleanupDelay = fn;
        });
    }

    return () => {
      cleanupAuto?.();
      cleanupModem?.();
      cleanupDelay?.();
    };
  }, [transport, openModemModal, setModemProgress, setDelayedSendProgress]);

  // Cross-window bookmark, settings sync and connect requests from auxiliary windows
  useEffect(() => {
    let cleanupSettings: (() => void) | undefined;
    let cleanupBookmarks: (() => void) | undefined;
    let cleanupConnect: (() => void) | undefined;

    if (transport.onSettingsUpdated) {
      void transport
        .onSettingsUpdated((nextSettings) => {
          useAppStore.getState().applyExternalSettings(nextSettings);
        })
        .then((fn) => {
          cleanupSettings = fn;
        });
    }

    if (transport.onBookmarksUpdated) {
      void transport
        .onBookmarksUpdated(() => {
          if (useAppStore.getState().appLockState === 'unlocked') {
            void refreshBookmarks();
          }
        })
        .then((fn) => {
          cleanupBookmarks = fn;
        });
    }

    if (transport.onConnectBookmarksRequested) {
      void transport
        .onConnectBookmarksRequested((bookmarkIds) => {
          if (
            useAppStore.getState().appLockState !== 'unlocked' ||
            bookmarkIds.length === 0
          ) {
            return;
          }
          void (async () => {
            let tree = useAppStore.getState().bookmarkTree;
            const byId = new Map(tree.bookmarks.map((b) => [b.id, b]));
            if (bookmarkIds.some((id) => !byId.has(id))) {
              await refreshBookmarks();
              tree = useAppStore.getState().bookmarkTree;
            }
            const refreshedById = new Map(tree.bookmarks.map((b) => [b.id, b]));
            const targets = bookmarkIds
              .map((id) => refreshedById.get(id))
              .filter((b): b is NonNullable<typeof b> => Boolean(b));
            if (targets.length > 0) {
              await connectBookmarks(targets);
            }
          })();
        })
        .then((fn) => {
          cleanupConnect = fn;
        });
    }

    return () => {
      cleanupSettings?.();
      cleanupBookmarks?.();
      cleanupConnect?.();
    };
  }, [transport, refreshBookmarks, connectBookmarks]);

  // Global keyboard shortcuts driven by customizable settings.shortcuts
  useEffect(() => {
    if (appLockState !== 'unlocked') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (useAppStore.getState().keybindCapturing) return;

      const isMac = isMacPlatform();
      const sc = useAppStore.getState().settings.shortcuts;

      if (matchesShortcut(e, sc.next_tab ?? 'Ctrl+Tab', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        cycleTab(1);
        return;
      }
      if (matchesShortcut(e, sc.prev_tab ?? 'Ctrl+Shift+Tab', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        cycleTab(-1);
        return;
      }
      if (matchesShortcut(e, sc.manual ?? 'F1', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        openManual();
        return;
      }
      if (matchesShortcut(e, sc.toggle_fullscreen ?? 'Alt+Enter', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        void toggleFullscreen();
        return;
      }
      if (matchesShortcut(e, sc.open_settings ?? 'Ctrl+,', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(true);
        return;
      }
      if (matchesShortcut(e, sc.open_session_manager ?? 'Ctrl+O', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        void transport.openSessionManagerWindow();
        return;
      }
      if (matchesShortcut(e, sc.close_session ?? 'Ctrl+W', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        requestCloseActiveSession();
        return;
      }
      if (matchesShortcut(e, sc.new_tab ?? 'Ctrl+Shift+T', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        openLocalTab();
        return;
      }
      if (matchesShortcut(e, sc.quick_connect ?? 'Ctrl+Shift+E', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        openQuickSshModal();
        return;
      }
      if (matchesShortcut(e, sc.save_bookmark ?? 'Ctrl+Shift+D', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        const pane = getActivePane();
        if (pane) openSaveBookmarkFromPane(pane);
        return;
      }
      if (matchesShortcut(e, sc.toggle_bookmarks ?? 'Ctrl+Shift+B', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleView('bookmarks');
        return;
      }
      if (matchesShortcut(e, sc.toggle_broadcast ?? 'Ctrl+Shift+M', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleView('broadcast');
        return;
      }
      if (matchesShortcut(e, sc.toggle_quick_commands ?? 'Ctrl+Shift+Q', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleView('quick_commands');
        return;
      }
      if (matchesShortcut(e, sc.open_sftp ?? 'Ctrl+Shift+S', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        void openSftpForActiveSession();
        return;
      }
      if (matchesShortcut(e, sc.search_terminal ?? 'Ctrl+Shift+F', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        const pane = getActivePane();
        if (pane) toggleSearchPane(pane.id);
        return;
      }
      if (matchesShortcut(e, sc.toggle_left_sidebar ?? 'Ctrl+B', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleZoneOpen('left');
        return;
      }
      if (matchesShortcut(e, sc.toggle_bottom_panel ?? 'Ctrl+J', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleZoneOpen('bottom');
        return;
      }
      if (matchesShortcut(e, sc.toggle_right_sidebar ?? 'Ctrl+Alt+B', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        toggleZoneOpen('right');
        return;
      }
      if (matchesShortcut(e, sc.font_size_increase ?? 'Ctrl+=', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        adjustFontSize('increase');
        return;
      }
      if (matchesShortcut(e, sc.font_size_decrease ?? 'Ctrl+-', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        adjustFontSize('decrease');
        return;
      }
      if (matchesShortcut(e, sc.font_size_reset ?? 'Ctrl+0', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        adjustFontSize('reset');
        return;
      }

      const zoomAction = classifyFontZoomKeyEvent(e);
      if (zoomAction) {
        e.preventDefault();
        e.stopPropagation();
        adjustFontSize(zoomAction);
        return;
      }

      if (!isPrimaryModifier(e)) return;

      if (
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        const activeEl = document.activeElement as HTMLElement | null;
        const isFormInput =
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'SELECT' ||
            (activeEl.tagName === 'TEXTAREA' &&
              !activeEl.classList.contains('xterm-helper-textarea')));
        if (!isFormInput) {
          const dir =
            e.key === 'ArrowUp'
              ? 'up'
              : e.key === 'ArrowDown'
                ? 'down'
                : e.key === 'ArrowLeft'
                  ? 'left'
                  : 'right';
          if (navigateSplitPane(dir)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    appLockState,
    transport,
    cycleTab,
    openManual,
    setAboutOpen,
    setSettingsOpen,
    requestCloseActiveSession,
    openLocalTab,
    openQuickSshModal,
    openSaveBookmarkFromPane,
    toggleZoneOpen,
    toggleView,
    toggleFullscreen,
    getActivePane,
    navigateSplitPane,
    toggleSearchPane,
    openSftpForActiveSession,
    adjustFontSize,
  ]);

  // Ctrl/Cmd + Mouse Wheel font size zoom (Issue #31)
  useEffect(() => {
    if (appLockState !== 'unlocked') return;
    const onWheel = (e: WheelEvent) => {
      if (!isPrimaryModifier(e) || e.altKey || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      adjustFontSize(e.deltaY < 0 ? 'increase' : 'decrease');
    };
    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () =>
      window.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions);
  }, [appLockState, adjustFontSize]);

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

  return (
    <div className="app-shell">
      <TopBar />
      <div className="workspace-body">
        <ActivityBar zone="left" />
        <SidePanel zone="left" />

        <main className="center-column">
          <div
            className="terminal-stage"
            onDragOver={(e) => {
              if (!workspaceTree && draggingItem?.kind === 'bookmark') {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(e) => {
              if (!workspaceTree && draggingItem?.kind === 'bookmark') {
                e.preventDefault();
                const list =
                  draggingItem.bookmarks && draggingItem.bookmarks.length > 0
                    ? draggingItem.bookmarks
                    : [draggingItem.bookmark];
                setDraggingItem(null);
                void connectBookmarks(list);
              }
            }}
          >
            {workspaceTree ? (
              <WorkspaceSplitLayout node={workspaceTree} />
            ) : (
              <div className="empty-state">
                <p>{t('noOpenSessions')}</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-primary" onClick={openLocalTab}>
                    {formatShortcutLabel(t('openNewLocalTerminal'))}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={openQuickSshModal}
                  >
                    {formatShortcutLabel(t('openQuickSsh'))}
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
          <QuickCommandBar />
          <ActivityBar zone="bottom" />
        </main>

        <SidePanel zone="right" />
        <ActivityBar zone="right" />
      </div>

      <StatusBar />

      <QuickConnectModal />
      <SshPasswordModal />
      <AboutModal />
      <UserManualModal />
      <ConfirmCloseModal />
      <ConfirmDeleteModal />
      <BookmarkTransferModal />
      <QuickCommandModal />
      <ModemTransferModal />
      <TaskNotificationToasts />
      <UpdateNotification />
      {fontZoomBadge !== null && (
        <div className="font-zoom-hud" aria-live="polite">
          {t('fontZoomBadge', { size: fontZoomBadge })}
        </div>
      )}
    </div>
  );
};

export default App;

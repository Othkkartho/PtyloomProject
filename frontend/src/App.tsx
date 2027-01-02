import React, { useEffect, useRef } from 'react';
import { Minimize2 } from 'lucide-react';
import iconDark from './assets/icon-dark.png';
import iconLight from './assets/icon-light.png';
import { AboutModal } from './components/AboutModal';
import { ActivityBar } from './components/ActivityBar';
import { BookmarkTransferModal } from './components/BookmarkTransferModal';
import { ConfirmCloseModal } from './components/ConfirmCloseModal';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal';
import { BottomPanel, SidePanel } from './components/DockPanels';
import { MasterPasswordLockScreen } from './components/MasterPasswordLockScreen';
import { OnboardingTutorial } from './components/OnboardingTutorial';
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
import { useI18n, type MessageKey } from './i18n';
import { collectPanes, isTerminalTab, useAppStore } from './store/useAppStore';
import { getThemePreset } from './themes/presets';
import type {
  ModemTriggerEvent,
  PaneNode,
  SessionId,
  TaskNotificationVariant,
} from './types';
import { classifyFontZoomKeyEvent } from './utils/fontZoom';
import { matchCustomKeyMapping, matchesShortcut } from './utils/keybindings';
import { formatShortcutLabel, isMacPlatform, isPrimaryModifier } from './utils/platform';
import {
  clearTerminalBuffer,
  copyTerminalSelection,
  getTerminalColumnMode,
  getTerminalSelectedText,
  pasteClipboardToTerminal,
  saveTerminalLog,
  setTerminalColumnMode,
} from './utils/terminalRegistry';

/** How long a dropped upload waits for the remote `rz` to start. */
const MODEM_TRIGGER_TIMEOUT_MS = 5000;

interface PendingModemUpload {
  paths: string[];
  timerId: number;
}

interface ModemTransferState {
  started: boolean;
  failed: boolean;
  completed: string[];
  skipped: number;
}

function findTerminalPane(
  match: (pane: PaneNode) => boolean
): { tabId: string; pane: PaneNode } | null {
  for (const tab of useAppStore.getState().tabs) {
    if (!isTerminalTab(tab)) continue;
    const pane = collectPanes(tab.root).find(match);
    if (pane) return { tabId: tab.id, pane };
  }
  return null;
}

/** True while typing in a text field other than the terminal itself. */
function isFormInputFocused(): boolean {
  const el = document.activeElement;
  return (
    el !== null &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'SELECT' ||
      (el.tagName === 'TEXTAREA' && !el.classList.contains('xterm-helper-textarea')))
  );
}

/** Runs an action that has no default binding. Returns false to let the key through. */
function runUnboundByDefaultAction(id: string): boolean {
  const state = useAppStore.getState();
  const pane = state.getActivePane();
  switch (id) {
    case 'duplicate_session':
      if (state.activeGroupId && state.activeTabId) {
        state.duplicateTab(state.activeGroupId, state.activeTabId);
      }
      return true;
    case 'reconnect_session':
      state.reconnectActiveSession();
      return true;
    case 'disconnect_session':
      state.disconnectActiveSession();
      return true;
    case 'terminal_copy':
      if (!pane || isFormInputFocused() || !getTerminalSelectedText(pane.id)) return false;
      copyTerminalSelection(pane.id);
      return true;
    case 'terminal_paste':
      if (!pane || isFormInputFocused()) return false;
      pasteClipboardToTerminal(pane.id);
      return true;
    case 'terminal_clear':
      if (pane) clearTerminalBuffer(pane.id);
      return true;
    case 'toggle_column_mode':
      if (pane) setTerminalColumnMode(pane.id, !getTerminalColumnMode(pane.id));
      return true;
    case 'export_log':
      if (pane) void saveTerminalLog(state.transport, pane.id, pane.title);
      return true;
    case 'toggle_input_sync':
      state.setInputSyncMode(
        state.inputSyncMode === 'off' ? state.lastInputSyncScope : 'off'
      );
      return true;
    case 'focus_pane_left':
      state.navigateSplitPane('left');
      return true;
    case 'focus_pane_right':
      state.navigateSplitPane('right');
      return true;
    case 'focus_pane_up':
      state.navigateSplitPane('up');
      return true;
    case 'focus_pane_down':
      state.navigateSplitPane('down');
      return true;
    default:
      return false;
  }
}

export const App: React.FC = () => {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const pendingModemUploadsRef = useRef(new Map<SessionId, PendingModemUpload>());
  const {
    transport,
    workspaceTree,
    fontZoomBadge,
    fullscreenMode,
    settings,
    settingsLoaded,
    appLockState,
    tutorialOpen,
    setTutorialOpen,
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

  // Show the tutorial once on first launch. The demo preview (E2E) must not be covered by it.
  const tutorialAutoShownRef = useRef(false);
  useEffect(() => {
    if (tutorialAutoShownRef.current || appLockState !== 'unlocked' || !settingsLoaded) return;
    tutorialAutoShownRef.current = true;
    const isDemo = new URLSearchParams(window.location.search).get('preview') === 'demo';
    if (!settings.tutorial_completed && !isDemo) setTutorialOpen(true);
  }, [appLockState, settingsLoaded, settings.tutorial_completed, setTutorialOpen]);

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
            void toggleFullscreen('terminal');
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

  // Delayed Send backend event stream
  useEffect(() => {
    let cleanupDelay: (() => void) | undefined;

    if (transport.onDelayedSendProgress) {
      void transport
        .onDelayedSendProgress((ev) => setDelayedSendProgress(ev))
        .then((fn) => {
          cleanupDelay = fn;
        });
    }

    return () => {
      cleanupDelay?.();
    };
  }, [transport, setDelayedSendProgress]);

  // lrzsz transfers: files dropped on a terminal, and rz/sz typed in the shell
  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];
    const pendingUploads = pendingModemUploadsRef.current;
    const probing = new Set<SessionId>();
    const transfers = new Map<SessionId, ModemTransferState>();

    const track = (subscription: Promise<() => void> | undefined) => {
      void subscription?.then((unsubscribe) => {
        if (disposed) unsubscribe();
        else cleanups.push(unsubscribe);
      });
    };
    const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
    const notify = (
      sessionId: SessionId,
      titleKey: MessageKey,
      message: string,
      variant: TaskNotificationVariant
    ) => {
      const found = findTerminalPane((p) => p.sessionId === sessionId);
      if (disposed || !found) return;
      useAppStore.getState().addTaskNotification({
        tabId: found.tabId,
        paneId: found.pane.id,
        title: tRef.current(titleKey),
        message,
        variant,
      });
    };
    const notifyError = (sessionId: SessionId, message: string) =>
      notify(sessionId, 'modemErrorTitle', message, 'error');
    const takePendingUpload = (sessionId: SessionId): string[] | null => {
      const pending = pendingUploads.get(sessionId);
      if (!pending) return null;
      window.clearTimeout(pending.timerId);
      pendingUploads.delete(sessionId);
      return pending.paths;
    };

    const handleDrop = async (sessionId: SessionId, droppedPaths: string[]) => {
      if (
        probing.has(sessionId) ||
        pendingUploads.has(sessionId) ||
        transfers.has(sessionId)
      ) {
        notifyError(sessionId, tRef.current('modemBusy'));
        return;
      }
      probing.add(sessionId);
      try {
        const metas = await Promise.all(
          droppedPaths.map((path) => transport.getLocalPathMeta(path))
        );
        const paths = metas.filter((m) => !m.is_dir).map((m) => m.path);
        if (paths.length < metas.length) {
          notifyError(sessionId, tRef.current('modemFoldersUnsupported'));
        }
        if (paths.length === 0) return;
        if (!(await transport.checkSessionLrzsz(sessionId))) {
          notifyError(sessionId, tRef.current('modemLrzszMissing'));
          return;
        }
        // A transfer typed by the user may have started during the probe.
        if (disposed || transfers.has(sessionId)) return;
        const timerId = window.setTimeout(() => {
          pendingUploads.delete(sessionId);
          notifyError(sessionId, tRef.current('modemNoResponse'));
        }, MODEM_TRIGGER_TIMEOUT_MS);
        pendingUploads.set(sessionId, { paths, timerId });
        await transport.write(sessionId, new TextEncoder().encode('rz -be\r'));
      } catch (err) {
        takePendingUpload(sessionId);
        notifyError(sessionId, errorText(err));
      } finally {
        probing.delete(sessionId);
      }
    };

    const handleTrigger = async (event: ModemTriggerEvent) => {
      const { session_id: sessionId, protocol, direction } = event;
      const titleKey = direction === 'send' ? 'modemUploadTitle' : 'modemDownloadTitle';
      const state: ModemTransferState = {
        started: false,
        failed: false,
        completed: [],
        skipped: 0,
      };
      transfers.set(sessionId, state);
      try {
        if (direction === 'send') {
          const paths =
            takePendingUpload(sessionId) ??
            (await transport.pickUploadFiles()).map((f) => f.path);
          if (paths.length === 0) {
            await transport.modemCancel(sessionId);
            return;
          }
          await transport.modemSendFiles(sessionId, protocol, paths);
        } else {
          // The backend names the files itself, so every protocol takes a folder.
          const saveDir = await transport.pickFolderPath();
          if (!saveDir) {
            await transport.modemCancel(sessionId);
            return;
          }
          await transport.modemReceiveFiles(sessionId, protocol, saveDir);
        }
        const { completed, skipped } = state;
        if (completed.length > 0) {
          notify(
            sessionId,
            titleKey,
            completed.length === 1
              ? tRef.current('modemCompleted', { name: completed[0] })
              : tRef.current('modemCompletedCount', { count: completed.length }),
            'success'
          );
        }
        if (skipped > 0) {
          notify(
            sessionId,
            titleKey,
            tRef.current('modemSkipped', { count: skipped }),
            'info'
          );
        }
      } catch (err) {
        // Failures before the transfer starts emit no progress event and leave the remote waiting.
        if (!state.failed) notifyError(sessionId, errorText(err));
        void transport.modemCancel(sessionId).catch(() => {});
      } finally {
        if (transfers.get(sessionId) === state) transfers.delete(sessionId);
      }
    };

    track(
      transport.onNativeFileDrop?.((paths, x, y) => {
        const target = document.elementFromPoint(x, y);
        const paneEl = target?.closest<HTMLElement>('.pane-wrapper[data-pane-id]');
        if (!paneEl || target?.closest('.sftp-drawer, .sftp-dual-root')) return;
        const pane = findTerminalPane((p) => p.id === paneEl.dataset.paneId)?.pane;
        if (!pane || pane.status !== 'connected' || pane.sessionId === null) return;
        const { protocol } = pane.config;
        if (paths.length === 0 || (protocol !== 'ssh' && protocol !== 'telnet')) return;
        void handleDrop(pane.sessionId, paths);
      })
    );
    track(transport.onModemTrigger?.((event) => void handleTrigger(event)));
    track(
      transport.onModemProgress?.((event) => {
        const state = transfers.get(event.session_id);
        if (!state) return;
        switch (event.status) {
          case 'running':
            if (state.started || !event.file_name) return;
            state.started = true;
            notify(
              event.session_id,
              event.direction === 'send' ? 'modemUploadTitle' : 'modemDownloadTitle',
              tRef.current('modemStarted', { name: event.file_name }),
              'info'
            );
            break;
          case 'completed':
            // Reported once for the whole batch when the transfer ends.
            state.completed.push(event.file_name);
            break;
          case 'skipped':
            state.skipped += 1;
            break;
          case 'cancelled':
            state.failed = true;
            notify(
              event.session_id,
              event.direction === 'send' ? 'modemUploadTitle' : 'modemDownloadTitle',
              tRef.current('modemCancelled'),
              'info'
            );
            break;
          case 'error':
            state.failed = true;
            notifyError(event.session_id, event.error || tRef.current('modemCancelled'));
            break;
        }
      })
    );

    return () => {
      disposed = true;
      cleanups.forEach((cleanup) => cleanup());
      pendingUploads.forEach(({ timerId }) => window.clearTimeout(timerId));
      pendingUploads.clear();
    };
  }, [transport]);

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
      if (useAppStore.getState().tutorialOpen) return;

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
        void toggleFullscreen('terminal');
        return;
      }
      if (matchesShortcut(e, sc.toggle_multi_fullscreen ?? 'Alt+Shift+Enter', isMac)) {
        e.preventDefault();
        e.stopPropagation();
        void toggleFullscreen('multi');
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

      for (const [id, binding] of Object.entries(sc)) {
        if (matchesShortcut(e, binding, isMac) && runUnboundByDefaultAction(id)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      // Custom key mappings win over the fixed keys below; the terminal sends their sequence.
      if (
        !isFormInputFocused() &&
        matchCustomKeyMapping(e, useAppStore.getState().settings.custom_key_mappings, isMac)
      ) {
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
        if (!isFormInputFocused()) {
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
    <div
      className={`app-shell ${
        fullscreenMode === 'none' ? '' : `is-fullscreen workspace-fs-${fullscreenMode}`
      }`}
    >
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

      {fullscreenMode !== 'none' && (
        <button
          type="button"
          className="fullscreen-exit-btn"
          title={t('exitFullscreen')}
          aria-label={t('exitFullscreen')}
          onClick={() => void toggleFullscreen(fullscreenMode)}
        >
          <Minimize2 size={15} />
        </button>
      )}

      <QuickConnectModal />
      <SshPasswordModal />
      <AboutModal />
      <UserManualModal />
      <ConfirmCloseModal />
      <ConfirmDeleteModal />
      <BookmarkTransferModal />
      <QuickCommandModal />
      <TaskNotificationToasts />
      <UpdateNotification />
      {tutorialOpen && <OnboardingTutorial />}
      {fontZoomBadge !== null && (
        <div className="font-zoom-hud" aria-live="polite">
          {t('fontZoomBadge', { size: fontZoomBadge })}
        </div>
      )}
    </div>
  );
};

export default App;

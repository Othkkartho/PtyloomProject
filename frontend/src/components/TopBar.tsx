import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardPaste,
  Columns,
  Copy,
  FileDown,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  SquarePlus,
  Trash2,
  Unlink2,
  Zap,
} from 'lucide-react';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import {
  DEFAULT_ENCODING,
  ENCODING_OPTIONS,
  getEncodingLabel,
} from '../constants/encodings';
import { useI18n, type MessageKey } from '../i18n';
import { isSftpTab, isTerminalTab, useAppStore } from '../store/useAppStore';
import { THEME_PRESETS, getThemePreset } from '../themes/presets';
import { formatShortcutLabel } from '../utils/platform';
import { firstPane } from '../utils/splitTree';
import {
  clearTerminalBuffer,
  exportTerminalLog,
  focusTerminal,
  getTerminalColumnMode,
  getTerminalSelectedText,
  pasteTextToTerminal,
  setTerminalColumnMode,
} from '../utils/terminalRegistry';
import {
  DEFAULT_TOOLBAR_BUTTONS,
  TOOLBAR_BUTTON_CATALOG,
  moveToolbarButton,
  resolveVisibleToolbarButtons,
  toggleToolbarButton,
} from '../utils/toolbarConfig';

type TopMenuId = 'file' | 'edit' | 'view' | 'tools' | 'help';
type ToolbarDropdownId = 'sessions' | 'sftp' | 'encoding' | 'appearance' | null;

const LayoutLeftIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
    {active ? (
      <path d="M2.2 5.2C2.2 3.85 3.1 3.1 4.4 3.1H6.5V14.9H4.4C3.1 14.9 2.2 14.15 2.2 12.8V5.2Z" fill="currentColor" />
    ) : (
      <line x1="6.5" y1="3" x2="6.5" y2="15" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

const LayoutBottomIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
    {active ? (
      <path d="M2.2 11H15.8V12.8C15.8 14.15 14.9 14.9 13.6 14.9H4.4C3.1 14.9 2.2 14.15 2.2 12.8V11Z" fill="currentColor" />
    ) : (
      <line x1="2" y1="11" x2="16" y2="11" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

const LayoutRightIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
    {active ? (
      <path d="M11.5 3.1H13.6C14.9 3.1 15.8 3.85 15.8 5.2V12.8C15.8 14.15 14.9 14.9 13.6 14.9H11.5V3.1Z" fill="currentColor" />
    ) : (
      <line x1="11.5" y1="3" x2="11.5" y2="15" stroke="currentColor" strokeWidth="1.5" />
    )}
  </svg>
);

interface MenuItemDef {
  kind?: 'item' | 'sep';
  label?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  icon?: React.ReactNode;
  onSelect?: () => void;
}

export const TopBar: React.FC = () => {
  const { t } = useI18n();
  const shellRef = useRef<HTMLElement | null>(null);

  const {
    leftOpen,
    leftActiveView,
    rightOpen,
    rightActiveView,
    bottomOpen,
    bottomActiveView,
    isFullscreen,
    tabs,
    activeTabId,
    bookmarkTree,
    settings,
    transport,
    openLocalTab,
    openQuickSshModal,
    openSftpForActiveSession,
    openSaveBookmarkFromPane,
    openModemModal,
    openBookmarkTransfer,
    disconnectActiveSession,
    reconnectActiveSession,
    requestCloseActiveSession,
    requestAppExit,
    toggleZoneOpen,
    toggleView,
    toggleStatusBar,
    toggleQuickCommandBar,
    toggleFullscreen,
    toggleSearchPane,
    setPaneEncoding,
    adjustFontSize,
    updateSettings,
    setSettingsOpen,
    setAboutOpen,
    openManual,
    connectBookmark,
  } = useAppStore();

  const [openMenu, setOpenMenu] = useState<TopMenuId | null>(null);
  const [toolbarDropdown, setToolbarDropdown] = useState<ToolbarDropdownId>(null);
  const [ctxPos, setCtxPos] = useState<{ x: number; y: number } | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    if (!openMenu && !toolbarDropdown && !ctxPos && !customizeOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (shellRef.current && target && !shellRef.current.contains(target)) {
        setOpenMenu(null);
        setToolbarDropdown(null);
        setCtxPos(null);
        setCustomizeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setToolbarDropdown(null);
        setCtxPos(null);
        setCustomizeOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu, toolbarDropdown, ctxPos, customizeOpen]);

  const activeTab = tabs.find((item) => item.id === activeTabId) ?? null;
  const activePane =
    activeTab && isTerminalTab(activeTab) ? firstPane(activeTab.root) : null;
  const activeIsSftp = Boolean(activeTab && isSftpTab(activeTab));
  const isConnected = activeTab
    ? isSftpTab(activeTab)
      ? activeTab.status === 'connected'
      : activePane?.status === 'connected'
    : false;
  const canReconnect = Boolean(activePane || activeIsSftp);

  const isViewVisible = (id: 'bookmarks' | 'quick_commands' | 'broadcast') =>
    (leftOpen && leftActiveView === id) ||
    (rightOpen && rightActiveView === id) ||
    (bottomOpen && bottomActiveView === id);

  const sc = settings.shortcuts ?? {};
  const fmtSc = (key: string, fallback: string) =>
    formatShortcutLabel(sc[key] ?? fallback);

  const isLightTheme = getThemePreset(settings.theme, settings.custom_themes).isLight;
  const appIconSrc = isLightTheme ? iconDark : iconLight;
  const visibleButtons = resolveVisibleToolbarButtons(settings.toolbar_buttons);

  const handleExportLog = async () => {
    if (!activePane) return;
    const content = exportTerminalLog(activePane.id);
    if (content === null) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safeTitle =
      activePane.title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
      'session';
    try {
      await transport.saveFileWithDialog(
        `ptyloom-${safeTitle}-${stamp}.log`,
        [{ name: 'Log File', extensions: ['log', 'txt'] }],
        new TextEncoder().encode(content)
      );
    } catch (err) {
      console.error('Export log failed:', err);
    }
  };

  const handleCopy = () => {
    if (!activePane) return;
    const selected = getTerminalSelectedText(activePane.id);
    if (selected) {
      void transport.writeClipboardText(selected);
    }
    focusTerminal(activePane.id);
  };

  const handlePaste = () => {
    if (!activePane) return;
    void transport
      .readClipboardText()
      .then((text) => {
        if (text) pasteTextToTerminal(activePane.id, text);
      })
      .catch(() => {});
  };

  const colModeActive = activePane ? getTerminalColumnMode(activePane.id) : false;

  const menus: Record<TopMenuId, { label: string; items: MenuItemDef[] }> = {
    file: {
      label: t('menuFile'),
      items: [
        {
          label: t('menuNewLocalTerminal'),
          shortcut: fmtSc('new_tab', 'Ctrl+Shift+T'),
          icon: <SquarePlus size={13} />,
          onSelect: openLocalTab,
        },
        {
          label: t('quickSshBtn'),
          shortcut: fmtSc('quick_connect', 'Ctrl+Shift+E'),
          icon: <Zap size={13} />,
          onSelect: openQuickSshModal,
        },
        {
          label: t('menuOpenSessionManager'),
          shortcut: fmtSc('open_session_manager', 'Ctrl+O'),
          icon: <FolderOpen size={13} />,
          onSelect: () => void transport.openSessionManagerWindow(),
        },
        { kind: 'sep' },
        {
          label: t('menuSaveBookmark'),
          shortcut: fmtSc('save_bookmark', 'Ctrl+Shift+D'),
          disabled: !activePane,
          onSelect: () => {
            if (activePane) openSaveBookmarkFromPane(activePane);
          },
        },
        {
          label: t('menuOpenActiveSftp'),
          shortcut: fmtSc('open_sftp', 'Ctrl+Shift+S'),
          icon: <HardDrive size={13} />,
          disabled: !activePane || activePane.config.protocol !== 'ssh',
          onSelect: () => void openSftpForActiveSession(),
        },
        {
          label: t('exportLogTooltip'),
          icon: <FileDown size={13} />,
          disabled: !activePane,
          onSelect: () => void handleExportLog(),
        },
        { kind: 'sep' },
        {
          label: t('menuDisconnect'),
          icon: <Unlink2 size={13} />,
          disabled: !isConnected,
          onSelect: disconnectActiveSession,
        },
        {
          label: t('menuReconnect'),
          icon: <Link2 size={13} />,
          disabled: !canReconnect,
          onSelect: reconnectActiveSession,
        },
        {
          label: t('closeTabTooltip'),
          shortcut: fmtSc('close_session', 'Ctrl+W'),
          disabled: !activeTab,
          onSelect: requestCloseActiveSession,
        },
        { kind: 'sep' },
        {
          label: t('menuExit'),
          danger: true,
          onSelect: () => void requestAppExit(),
        },
      ],
    },
    edit: {
      label: t('menuEdit'),
      items: [
        {
          label: t('ctxCopy'),
          icon: <Copy size={13} />,
          disabled: !activePane,
          onSelect: handleCopy,
        },
        {
          label: t('ctxPaste'),
          icon: <ClipboardPaste size={13} />,
          disabled: !activePane,
          onSelect: handlePaste,
        },
        { kind: 'sep' },
        {
          label: t('menuFindInTerminal'),
          shortcut: fmtSc('search_terminal', 'Ctrl+Shift+F'),
          icon: <Search size={13} />,
          disabled: !activePane,
          onSelect: () => {
            if (activePane) toggleSearchPane(activePane.id);
          },
        },
        {
          label: t('ctxColumnSelectMode'),
          icon: <Columns size={13} />,
          checked: colModeActive,
          disabled: !activePane,
          onSelect: () => {
            if (activePane) {
              setTerminalColumnMode(activePane.id, !colModeActive);
            }
          },
        },
        { kind: 'sep' },
        {
          label: t('ctxClearTerminal'),
          icon: <Trash2 size={13} />,
          disabled: !activePane,
          onSelect: () => {
            if (activePane) {
              clearTerminalBuffer(activePane.id);
              focusTerminal(activePane.id);
            }
          },
        },
      ],
    },
    view: {
      label: t('menuView'),
      items: [
        {
          label: t('menuLeftSidebar'),
          shortcut: fmtSc('toggle_left_sidebar', 'Ctrl+B'),
          checked: leftOpen,
          onSelect: () => toggleZoneOpen('left'),
        },
        {
          label: t('menuRightSidebar'),
          shortcut: fmtSc('toggle_right_sidebar', 'Ctrl+Alt+B'),
          checked: rightOpen,
          onSelect: () => toggleZoneOpen('right'),
        },
        {
          label: t('menuBottomPanel'),
          shortcut: fmtSc('toggle_bottom_panel', 'Ctrl+J'),
          checked: bottomOpen,
          onSelect: () => toggleZoneOpen('bottom'),
        },
        { kind: 'sep' },
        {
          label: t('viewBookmarks'),
          shortcut: fmtSc('toggle_bookmarks', 'Ctrl+Shift+B'),
          checked: isViewVisible('bookmarks'),
          onSelect: () => toggleView('bookmarks'),
        },
        {
          label: t('viewQuickCommands'),
          shortcut: fmtSc('toggle_quick_commands', 'Ctrl+Shift+Q'),
          checked: isViewVisible('quick_commands'),
          onSelect: () => toggleView('quick_commands'),
        },
        {
          label: t('viewBroadcast'),
          shortcut: fmtSc('toggle_broadcast', 'Ctrl+Shift+M'),
          checked: isViewVisible('broadcast'),
          onSelect: () => toggleView('broadcast'),
        },
        { kind: 'sep' },
        {
          label: t('menuStatusBar'),
          checked: settings.show_status_bar !== false,
          onSelect: () => void toggleStatusBar(),
        },
        {
          label: t('menuQuickCommandBar'),
          checked: Boolean(settings.show_quick_command_bar),
          onSelect: () => void toggleQuickCommandBar(),
        },
        {
          label: t('toolbarBtnFullscreen'),
          shortcut: fmtSc('toggle_fullscreen', 'Alt+Enter'),
          checked: isFullscreen,
          onSelect: () => void toggleFullscreen(),
        },
        { kind: 'sep' },
        {
          label: t('shortcutFontSizeIncrease'),
          shortcut: fmtSc('font_size_increase', 'Ctrl+='),
          onSelect: () => adjustFontSize('increase'),
        },
        {
          label: t('shortcutFontSizeDecrease'),
          shortcut: fmtSc('font_size_decrease', 'Ctrl+-'),
          onSelect: () => adjustFontSize('decrease'),
        },
        {
          label: t('shortcutFontSizeReset'),
          shortcut: fmtSc('font_size_reset', 'Ctrl+0'),
          onSelect: () => adjustFontSize('reset'),
        },
      ],
    },
    tools: {
      label: t('menuTools'),
      items: [
        {
          label: t('settingsTitle'),
          shortcut: fmtSc('open_settings', 'Ctrl+,'),
          icon: <Settings size={13} />,
          onSelect: () => setSettingsOpen(true),
        },
        {
          label: t('toolbarCustomizeMenu'),
          icon: <SlidersHorizontal size={13} />,
          onSelect: () => setCustomizeOpen(true),
        },
        { kind: 'sep' },
        {
          label: t('ctxModemTransfer'),
          icon: <Send size={13} />,
          disabled: !activePane || activePane.sessionId === null,
          onSelect: () => {
            if (activePane?.sessionId !== null && activePane?.sessionId !== undefined) {
              openModemModal({
                sessionId: activePane.sessionId,
                protocol: 'zmodem',
                direction: 'send',
              });
            }
          },
        },
        {
          label: t('menuImportExportBookmarks'),
          onSelect: () => openBookmarkTransfer('export'),
        },
      ],
    },
    help: {
      label: t('menuHelp'),
      items: [
        {
          label: t('manualBtn'),
          shortcut: fmtSc('manual', 'F1'),
          icon: <BookOpen size={13} />,
          onSelect: () => openManual(),
        },
        { kind: 'sep' },
        {
          label: t('toolbarBtnAbout'),
          icon: <Info size={13} />,
          onSelect: () => setAboutOpen(true),
        },
      ],
    },
  };

  const quickBookmarks = useMemo(
    () => bookmarkTree.bookmarks.slice(0, 12),
    [bookmarkTree.bookmarks]
  );

  const toggleDropdown = (id: ToolbarDropdownId) => {
    setOpenMenu(null);
    setCustomizeOpen(false);
    setToolbarDropdown((prev) => (prev === id ? null : id));
  };

  const needsDividerBefore = new Set(['disconnect', 'open_sftp', 'search', 'layout_toggles']);

  const renderToolbarItem = (id: string, index: number) => {
    const showSep = index > 0 && needsDividerBefore.has(id);
    const wrap = (node: React.ReactNode) => (
      <React.Fragment key={id}>
        {showSep && <span className="toolbar-sep" aria-hidden="true" />}
        {node}
      </React.Fragment>
    );

    switch (id) {
      case 'new_local':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={openLocalTab}
            title={formatShortcutLabel(t('newLocalTabTooltip'))}
            aria-label={t('toolbarBtnNewLocal')}
          >
            <SquarePlus size={16} />
          </button>
        );
      case 'session_manager':
        return wrap(
          <div className="tb-split-wrap">
            <button
              type="button"
              className="tb-btn tb-btn-split-main"
              onClick={() => void transport.openSessionManagerWindow()}
              title={formatShortcutLabel(t('openSessionsTooltip'))}
              aria-label={t('toolbarBtnSessionManager')}
            >
              <FolderOpen size={16} />
            </button>
            <button
              type="button"
              className={`tb-btn tb-btn-split-caret ${toolbarDropdown === 'sessions' ? 'is-open' : ''}`}
              onClick={() => toggleDropdown('sessions')}
              aria-label={t('menuOpenSessionManager')}
            >
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'sessions' && (
              <div className="menubar-dropdown toolbar-dropdown">
                <button
                  type="button"
                  className="menubar-item"
                  onClick={() => {
                    setToolbarDropdown(null);
                    void transport.openSessionManagerWindow();
                  }}
                >
                  <span className="menubar-item-icon"><FolderOpen size={13} /></span>
                  <span className="menubar-item-label">{t('menuOpenSessionManager')}</span>
                  <span className="menubar-item-shortcut">{fmtSc('open_session_manager', 'Ctrl+O')}</span>
                </button>
                <button
                  type="button"
                  className="menubar-item"
                  onClick={() => {
                    setToolbarDropdown(null);
                    openQuickSshModal();
                  }}
                >
                  <span className="menubar-item-icon"><Zap size={13} /></span>
                  <span className="menubar-item-label">{t('quickSshBtn')}</span>
                  <span className="menubar-item-shortcut">{fmtSc('quick_connect', 'Ctrl+Shift+E')}</span>
                </button>
                {quickBookmarks.length > 0 && (
                  <>
                    <div className="menubar-sep" />
                    {quickBookmarks.map((bm) => (
                      <button
                        key={bm.id}
                        type="button"
                        className="menubar-item"
                        onClick={() => {
                          setToolbarDropdown(null);
                          void connectBookmark(bm);
                        }}
                      >
                        <span className="menubar-item-label">{bm.name}</span>
                        <span className="menubar-item-shortcut">{bm.protocol.toUpperCase()}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        );
      case 'quick_connect':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={openQuickSshModal}
            title={formatShortcutLabel(t('quickSshTooltip'))}
            aria-label={t('toolbarBtnQuickConnect')}
          >
            <Zap size={15} />
          </button>
        );
      case 'disconnect':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            disabled={!isConnected}
            onClick={disconnectActiveSession}
            title={t('menuDisconnect')}
            aria-label={t('menuDisconnect')}
          >
            <Unlink2 size={15} />
          </button>
        );
      case 'reconnect':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            disabled={!canReconnect}
            onClick={reconnectActiveSession}
            title={t('menuReconnect')}
            aria-label={t('menuReconnect')}
          >
            <Link2 size={15} />
          </button>
        );
      case 'open_sftp':
        return wrap(
          <div className="tb-split-wrap">
            <button
              type="button"
              className="tb-btn tb-btn-split-main"
              onClick={() => void openSftpForActiveSession()}
              title={formatShortcutLabel(t('openActiveSftpTooltip'))}
              aria-label={t('toolbarBtnOpenSftp')}
            >
              <HardDrive size={15} />
            </button>
            <button
              type="button"
              className={`tb-btn tb-btn-split-caret ${toolbarDropdown === 'sftp' ? 'is-open' : ''}`}
              onClick={() => toggleDropdown('sftp')}
              aria-label={t('menuOpenActiveSftp')}
            >
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'sftp' && (
              <div className="menubar-dropdown toolbar-dropdown">
                <button
                  type="button"
                  className="menubar-item"
                  disabled={!activePane || activePane.config.protocol !== 'ssh'}
                  onClick={() => {
                    setToolbarDropdown(null);
                    void openSftpForActiveSession();
                  }}
                >
                  <span className="menubar-item-icon"><HardDrive size={13} /></span>
                  <span className="menubar-item-label">{t('menuOpenActiveSftp')}</span>
                </button>
                <button
                  type="button"
                  className="menubar-item"
                  disabled={!activePane || activePane.sessionId === null}
                  onClick={() => {
                    setToolbarDropdown(null);
                    if (activePane?.sessionId !== null && activePane?.sessionId !== undefined) {
                      openModemModal({
                        sessionId: activePane.sessionId,
                        protocol: 'zmodem',
                        direction: 'send',
                      });
                    }
                  }}
                >
                  <span className="menubar-item-icon"><Send size={13} /></span>
                  <span className="menubar-item-label">{t('ctxModemTransfer')}</span>
                </button>
                <button
                  type="button"
                  className="menubar-item"
                  disabled={!activePane}
                  onClick={() => {
                    setToolbarDropdown(null);
                    void handleExportLog();
                  }}
                >
                  <span className="menubar-item-icon"><FileDown size={13} /></span>
                  <span className="menubar-item-label">{t('exportLogTooltip')}</span>
                </button>
              </div>
            )}
          </div>
        );
      case 'search':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            disabled={!activePane}
            onClick={() => {
              if (activePane) toggleSearchPane(activePane.id);
            }}
            title={formatShortcutLabel(t('searchTooltip'))}
            aria-label={t('toolbarBtnSearch')}
          >
            <Search size={15} />
          </button>
        );
      case 'encoding': {
        const currentEnc = activePane?.config.encoding ?? DEFAULT_ENCODING;
        return wrap(
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-combo ${toolbarDropdown === 'encoding' ? 'is-open' : ''}`}
              disabled={!activePane}
              onClick={() => toggleDropdown('encoding')}
              title={t('paneEncodingTooltip')}
              aria-label={t('toolbarBtnEncoding')}
            >
              <Globe size={15} />
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'encoding' && activePane && (
              <div className="menubar-dropdown toolbar-dropdown">
                {ENCODING_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="menubar-item"
                    onClick={() => {
                      setToolbarDropdown(null);
                      void setPaneEncoding(activePane.id, opt.value);
                    }}
                  >
                    <span className="menubar-item-icon">
                      {currentEnc === opt.value ? <Check size={13} /> : null}
                    </span>
                    <span className="menubar-item-label">
                      {getEncodingLabel(opt, settings.language)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      }
      case 'appearance':
        return wrap(
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-combo tb-btn-aa ${toolbarDropdown === 'appearance' ? 'is-open' : ''}`}
              onClick={() => toggleDropdown('appearance')}
              title={t('toolbarBtnAppearance')}
              aria-label={t('toolbarBtnAppearance')}
            >
              <span>Aa</span>
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'appearance' && (
              <div className="menubar-dropdown toolbar-dropdown">
                <div className="toolbar-aa-font-row">
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => adjustFontSize('decrease')}
                    title={t('shortcutFontSizeDecrease')}
                  >
                    <Minus size={13} />
                  </button>
                  <span className="toolbar-aa-size">{settings.font_size}px</span>
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => adjustFontSize('increase')}
                    title={t('shortcutFontSizeIncrease')}
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => adjustFontSize('reset')}
                    title={t('shortcutFontSizeReset')}
                  >
                    <RotateCcw size={12} />
                  </button>
                </div>
                <div className="menubar-sep" />
                {THEME_PRESETS.slice(0, 6).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="menubar-item"
                    onClick={() => {
                      setToolbarDropdown(null);
                      void updateSettings({ ...settings, theme: preset.id });
                    }}
                  >
                    <span className="menubar-item-icon">
                      {settings.theme === preset.id ? <Check size={13} /> : null}
                    </span>
                    <span className="menubar-item-label">{preset.name}</span>
                  </button>
                ))}
                <div className="menubar-sep" />
                <button
                  type="button"
                  className="menubar-item"
                  onClick={() => {
                    setToolbarDropdown(null);
                    setSettingsOpen(true);
                  }}
                >
                  <span className="menubar-item-icon"><Settings size={13} /></span>
                  <span className="menubar-item-label">{t('menuOpenAllSettings')}</span>
                </button>
              </div>
            )}
          </div>
        );
      case 'layout_toggles':
        return wrap(
          <div className="layout-toggle-group" aria-label={t('layoutToggleAria')}>
            <button
              type="button"
              className={`layout-toggle-btn ${leftOpen ? 'is-on' : ''}`}
              onClick={() => toggleZoneOpen('left')}
              title={formatShortcutLabel(t('toggleLeftSidebarTooltip'))}
            >
              <LayoutLeftIcon active={leftOpen} />
            </button>
            <button
              type="button"
              className={`layout-toggle-btn ${bottomOpen ? 'is-on' : ''}`}
              onClick={() => toggleZoneOpen('bottom')}
              title={formatShortcutLabel(t('toggleBottomPanelTooltip'))}
            >
              <LayoutBottomIcon active={bottomOpen} />
            </button>
            <button
              type="button"
              className={`layout-toggle-btn ${rightOpen ? 'is-on' : ''}`}
              onClick={() => toggleZoneOpen('right')}
              title={formatShortcutLabel(t('toggleRightSidebarTooltip'))}
            >
              <LayoutRightIcon active={rightOpen} />
            </button>
          </div>
        );
      case 'fullscreen':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={() => void toggleFullscreen()}
            title={formatShortcutLabel(t('fullscreenTooltip'))}
            aria-label={t('toolbarBtnFullscreen')}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        );
      case 'settings':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={() => setSettingsOpen(true)}
            title={formatShortcutLabel(t('settingsTooltip'))}
            aria-label={t('toolbarBtnSettings')}
          >
            <Settings size={15} />
          </button>
        );
      case 'manual':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={() => openManual()}
            title={t('manualTooltip')}
            aria-label={t('toolbarBtnManual')}
          >
            <BookOpen size={15} />
          </button>
        );
      case 'about':
        return wrap(
          <button
            type="button"
            className="tb-btn"
            onClick={() => setAboutOpen(true)}
            title={t('aboutTooltip')}
            aria-label={t('toolbarBtnAbout')}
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

  const menuOrder: TopMenuId[] = ['file', 'edit', 'view', 'tools', 'help'];

  return (
    <header ref={shellRef} className="topbar-shell">
      <div className="app-menubar" role="menubar">
        <span className="bar-grip" aria-hidden="true" />
        <img src={appIconSrc} alt="Ptyloom" className="menubar-app-icon" />
        {menuOrder.map((menuId) => {
          const def = menus[menuId];
          const isOpen = openMenu === menuId;
          return (
            <div key={menuId} className="menubar-entry">
              <button
                type="button"
                role="menuitem"
                aria-expanded={isOpen}
                className={`menubar-trigger ${isOpen ? 'active' : ''}`}
                onClick={() => {
                  setToolbarDropdown(null);
                  setCustomizeOpen(false);
                  setOpenMenu((prev) => (prev === menuId ? null : menuId));
                }}
                onMouseEnter={() => {
                  if (openMenu && openMenu !== menuId) {
                    setOpenMenu(menuId);
                  }
                }}
              >
                {def.label}
              </button>
              {isOpen && (
                <div className="menubar-dropdown" role="menu">
                  {def.items.map((item, idx) =>
                    item.kind === 'sep' ? (
                      <div key={`sep-${idx}`} className="menubar-sep" />
                    ) : (
                      <button
                        key={`${menuId}-${idx}`}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        className={`menubar-item ${item.danger ? 'danger' : ''}`}
                        onClick={() => {
                          setOpenMenu(null);
                          item.onSelect?.();
                        }}
                      >
                        <span className="menubar-item-icon">
                          {item.checked ? <Check size={13} /> : item.icon ?? null}
                        </span>
                        <span className="menubar-item-label">{item.label}</span>
                        {item.shortcut && (
                          <span className="menubar-item-shortcut">{item.shortcut}</span>
                        )}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div
        className="app-toolbar"
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxPos({
            x: Math.min(e.clientX, window.innerWidth - 220),
            y: Math.min(e.clientY, window.innerHeight - 80),
          });
        }}
      >
        <span className="bar-grip" aria-hidden="true" />
        <div className="app-toolbar-items">
          {visibleButtons.map((id, idx) => renderToolbarItem(id, idx))}
        </div>
        <button
          type="button"
          className="tb-btn tb-btn-customize"
          title={t('toolbarCustomizeMenu')}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenu(null);
            setToolbarDropdown(null);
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

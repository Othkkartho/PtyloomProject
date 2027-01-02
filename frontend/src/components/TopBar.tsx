import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Keyboard,
  Link2,
  Maximize2,
  MessageCircleQuestionMark,
  Minimize2,
  Palette,
  Search,
  Settings,
  SquarePlus,
  Trash2,
  Unlink2,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_ENCODING,
  getEncodingLabel,
  splitEncodingOptions,
} from '../constants/encodings';
import { useI18n } from '../i18n';
import { isSftpTab, isTerminalTab, useAppStore } from '../store/useAppStore';
import { THEME_PRESETS } from '../themes/presets';
import type { AppSettings, InputSyncMode } from '../types';
import {
  extractPrimaryFontName,
  FONT_SIZE_PRESETS,
  formatFontFamilyValue,
  resolveFontDisplayName,
} from '../utils/fontUtils';
import { formatShortcutLabel } from '../utils/platform';
import { firstPane } from '../utils/splitTree';
import {
  clearTerminalBuffer,
  focusTerminal,
  getTerminalColumnMode,
  getTerminalSelectedText,
  pasteTextToTerminal,
  saveTerminalLog,
  setTerminalColumnMode,
} from '../utils/terminalRegistry';
import { INPUT_SYNC_OPTIONS, KeyInputSyncMenu } from './KeyInputSyncMenu';

type TopMenuId = 'file' | 'edit' | 'view' | 'tools' | 'help';
type ToolbarDropdownId =
  | 'sessions'
  | 'sftp'
  | 'input_sync'
  | 'encoding'
  | 'font'
  | 'theme'
  | null;

interface EncodingMenuItemsProps {
  value: string;
  onSelect: (encoding: string) => void;
}

/** Menu rows for picking an encoding; the less common ones stay behind a "More" toggle. */
export const EncodingMenuItems: React.FC<EncodingMenuItemsProps> = ({ value, onSelect }) => {
  const { language, t } = useI18n();
  const [encodingShowMore, setEncodingShowMore] = useState(false);
  const { primary, more } = splitEncodingOptions(language, value);

  const renderOption = (opt: (typeof primary)[number]) => (
    <button
      key={opt.value}
      type="button"
      className="menubar-item"
      onClick={() => onSelect(opt.value)}
    >
      <span className="menubar-item-icon">
        {value === opt.value ? <Check size={13} /> : null}
      </span>
      <span className="menubar-item-label">{getEncodingLabel(opt, language)}</span>
    </button>
  );

  return (
    <>
      {primary.map(renderOption)}
      <div className="menubar-sep" />
      <button
        type="button"
        className="menubar-item"
        aria-expanded={encodingShowMore}
        onClick={() => setEncodingShowMore((prev) => !prev)}
      >
        <span className="menubar-item-icon" />
        <span className="menubar-item-label">
          {t('encodingMore')} {encodingShowMore ? '\u25be' : '\u25b8'}
        </span>
      </button>
      {encodingShowMore && more.map(renderOption)}
    </>
  );
};

interface FontOption {
  family: string;
  label: string;
}

interface FontFamilyMenuProps {
  options: FontOption[];
  current: string;
  onSelect: (family: string) => void;
}

const FontFamilyMenu: React.FC<FontFamilyMenuProps> = ({ options, current, onSelect }) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? options.filter(
        (opt) =>
          opt.label.toLowerCase().includes(needle) ||
          opt.family.toLowerCase().includes(needle)
      )
    : options;

  return (
    <div className="menubar-dropdown toolbar-dropdown tb-font-menu">
      <input
        type="text"
        className="tb-font-search"
        autoFocus
        value={query}
        placeholder={t('toolbarFontSearch')}
        aria-label={t('toolbarFontSearch')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length > 0) {
            e.preventDefault();
            onSelect(matches[0].family);
          }
        }}
      />
      <div className="tb-font-list">
        {matches.map((opt) => (
          <button
            key={opt.family}
            type="button"
            className="menubar-item"
            title={opt.label}
            onClick={() => onSelect(opt.family)}
          >
            <span className="menubar-item-icon">
              {opt.family.toLowerCase() === current.toLowerCase() ? (
                <Check size={13} />
              ) : null}
            </span>
            <span className="menubar-item-label">{opt.label}</span>
          </button>
        ))}
        {matches.length === 0 && (
          <div className="tb-font-empty">{t('toolbarFontEmpty')}</div>
        )}
      </div>
    </div>
  );
};

interface FontPopoverProps {
  options: FontOption[];
  currentFamily: string;
  currentLabel: string;
  currentSize: number;
  onChange: (patch: Partial<AppSettings>) => void;
  onOpenSettings: () => void;
}

/** Font family and size pickers. Stays open after a choice so both can be adjusted. */
const FontPopover: React.FC<FontPopoverProps> = ({
  options,
  currentFamily,
  currentLabel,
  currentSize,
  onChange,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const [openList, setOpenList] = useState<'family' | 'size' | null>(null);
  const toggleList = (id: 'family' | 'size') =>
    setOpenList((prev) => (prev === id ? null : id));
  const sizes = FONT_SIZE_PRESETS.includes(currentSize)
    ? FONT_SIZE_PRESETS
    : [...FONT_SIZE_PRESETS, currentSize].sort((a, b) => a - b);

  return (
    <div className="menubar-dropdown toolbar-dropdown tb-font-popover">
      <div className="tb-font-row">
        <div className="tb-split-wrap tb-font-family">
          <button
            type="button"
            className={`tb-btn tb-font-btn ${openList === 'family' ? 'is-open' : ''}`}
            onClick={() => toggleList('family')}
            title={currentLabel}
            aria-label={t('toolbarFontFamily')}
            aria-expanded={openList === 'family'}
          >
            <span className="tb-font-label">{currentLabel}</span>
            <ChevronDown size={11} />
          </button>
          {openList === 'family' && (
            <FontFamilyMenu
              options={options}
              current={currentFamily}
              onSelect={(family) => {
                setOpenList(null);
                onChange({ font_family: formatFontFamilyValue(family) });
              }}
            />
          )}
        </div>
        <div className="tb-split-wrap tb-font-size">
          <button
            type="button"
            className={`tb-btn tb-font-btn ${openList === 'size' ? 'is-open' : ''}`}
            onClick={() => toggleList('size')}
            title={t('fieldFontSize')}
            aria-label={t('fieldFontSize')}
            aria-expanded={openList === 'size'}
          >
            <span className="tb-font-label">{currentSize}</span>
            <ChevronDown size={11} />
          </button>
          {openList === 'size' && (
            <div className="menubar-dropdown toolbar-dropdown tb-font-size-menu">
              {sizes.map((size) => (
                <button
                  key={size}
                  type="button"
                  className="menubar-item"
                  onClick={() => {
                    setOpenList(null);
                    onChange({ font_size: size });
                  }}
                >
                  <span className="menubar-item-icon">
                    {currentSize === size ? <Check size={13} /> : null}
                  </span>
                  <span className="menubar-item-label">{size}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="menubar-sep" />
      <button type="button" className="menubar-item" onClick={onOpenSettings}>
        <span className="menubar-item-icon"><Settings size={13} /></span>
        <span className="menubar-item-label">{t('menuOpenAllSettings')}</span>
      </button>
    </div>
  );
};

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
  kind?: 'item' | 'sep' | 'custom';
  /** Rendered as is for `custom` entries, e.g. cascading submenus. */
  content?: React.ReactNode;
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
    fullscreenMode,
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
    setTutorialOpen,
    connectBookmark,
    inputSyncMode,
    lastInputSyncScope,
    systemFonts,
    loadSystemFonts,
    setInputSyncMode,
  } = useAppStore();

  const [openMenu, setOpenMenu] = useState<TopMenuId | null>(null);
  const [toolbarDropdown, setToolbarDropdown] = useState<ToolbarDropdownId>(null);

  // Loaded up front so the toolbar can show the localized name of the current font.
  useEffect(() => {
    void loadSystemFonts();
  }, [loadSystemFonts]);

  const currentFont = extractPrimaryFontName(settings.font_family);
  const fontOptions = useMemo<FontOption[]>(() => {
    const known = systemFonts.some(
      (font) => font.family.toLowerCase() === currentFont.toLowerCase()
    );
    return (known ? systemFonts : [{ family: currentFont }, ...systemFonts])
      .map((font) => ({
        family: font.family,
        label: resolveFontDisplayName(font, settings.language),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, settings.language));
  }, [systemFonts, currentFont, settings.language]);
  const fontLabel =
    fontOptions.find((opt) => opt.family.toLowerCase() === currentFont.toLowerCase())
      ?.label ?? currentFont;

  useEffect(() => {
    if (!openMenu && !toolbarDropdown) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (shellRef.current && target && !shellRef.current.contains(target)) {
        setOpenMenu(null);
        setToolbarDropdown(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      // Escape during IME composition only cancels the composition in the font search box.
      if (e.key === 'Escape' && !e.isComposing) {
        setOpenMenu(null);
        setToolbarDropdown(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu, toolbarDropdown]);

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

  const handleExportLog = async () => {
    if (activePane) await saveTerminalLog(transport, activePane.id, activePane.title);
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

  const selectInputSync = (mode: InputSyncMode) => {
    setToolbarDropdown(null);
    setInputSyncMode(mode);
    if (activePane) focusTerminal(activePane.id);
  };

  const toggleInputSync = () =>
    selectInputSync(inputSyncMode === 'off' ? lastInputSyncScope : 'off');

  const applyFontSettings = (patch: Partial<AppSettings>) => {
    void updateSettings({ ...useAppStore.getState().settings, ...patch });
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
          shortcut: fmtSc('export_log', ''),
          icon: <FileDown size={13} />,
          disabled: !activePane,
          onSelect: () => void handleExportLog(),
        },
        { kind: 'sep' },
        {
          label: t('menuDisconnect'),
          shortcut: fmtSc('disconnect_session', ''),
          icon: <Unlink2 size={13} />,
          disabled: !isConnected,
          onSelect: disconnectActiveSession,
        },
        {
          label: t('menuReconnect'),
          shortcut: fmtSc('reconnect_session', ''),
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
          shortcut: fmtSc('terminal_copy', ''),
          icon: <Copy size={13} />,
          disabled: !activePane,
          onSelect: handleCopy,
        },
        {
          label: t('ctxPaste'),
          shortcut: fmtSc('terminal_paste', ''),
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
          shortcut: fmtSc('toggle_column_mode', ''),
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
          shortcut: fmtSc('terminal_clear', ''),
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
          checked: fullscreenMode === 'terminal',
          onSelect: () => void toggleFullscreen('terminal'),
        },
        {
          label: t('menuMultiFullscreen'),
          shortcut: fmtSc('toggle_multi_fullscreen', 'Alt+Shift+Enter'),
          checked: fullscreenMode === 'multi',
          onSelect: () => void toggleFullscreen('multi'),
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
        { kind: 'sep' },
        {
          kind: 'custom',
          content: <KeyInputSyncMenu variant="menubar" onDone={() => setOpenMenu(null)} />,
        },
        { kind: 'sep' },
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
        {
          label: t('tutorialReplay'),
          icon: <MessageCircleQuestionMark size={13} />,
          onSelect: () => setTutorialOpen(true),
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
    setToolbarDropdown((prev) => (prev === id ? null : id));
  };

  const renderToolbarItem = (id: string) => {
    switch (id) {
      case 'new_local':
        return (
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
        return (
          <div className="tb-split-wrap">
            <button
              type="button"
              className="tb-btn tb-btn-split-main"
              data-tutorial-id="session-manager-btn"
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
        return (
          <button
            type="button"
            className="tb-btn"
            data-tutorial-id="quick-connect-btn"
            onClick={openQuickSshModal}
            title={formatShortcutLabel(t('quickSshTooltip'))}
            aria-label={t('toolbarBtnQuickConnect')}
          >
            <Zap size={15} />
          </button>
        );
      case 'disconnect':
        return (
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
        return (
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
        return (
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
      case 'input_sync': {
        const active = inputSyncMode !== 'off';
        const activeClass = active ? 'is-sync-active' : '';
        return (
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-split-main ${activeClass}`}
              data-tutorial-id="input-sync-btn"
              onClick={toggleInputSync}
              title={t('inputSyncTooltip')}
              aria-label={t('inputSyncTitle')}
              aria-pressed={active}
            >
              <Keyboard size={15} />
            </button>
            <button
              type="button"
              className={`tb-btn tb-btn-split-caret ${activeClass} ${
                toolbarDropdown === 'input_sync' ? 'is-open' : ''
              }`}
              onClick={() => toggleDropdown('input_sync')}
              aria-label={t('inputSyncSelect')}
            >
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'input_sync' && (
              <div className="menubar-dropdown toolbar-dropdown">
                {INPUT_SYNC_OPTIONS.map(({ mode, labelKey }) => (
                  <button
                    key={mode}
                    type="button"
                    className="menubar-item"
                    onClick={() => selectInputSync(mode)}
                  >
                    <span className="menubar-item-icon">
                      {lastInputSyncScope === mode ? <Check size={13} /> : null}
                    </span>
                    <span className="menubar-item-label">{t(labelKey)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      }
      case 'search':
        return (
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
        return (
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-combo ${toolbarDropdown === 'encoding' ? 'is-open' : ''}`}
              data-tutorial-id="encoding-btn"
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
                <EncodingMenuItems
                  value={currentEnc}
                  onSelect={(encoding) => {
                    setToolbarDropdown(null);
                    void setPaneEncoding(activePane.id, encoding);
                    focusTerminal(activePane.id);
                  }}
                />
              </div>
            )}
          </div>
        );
      }
      case 'font':
        return (
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-combo tb-btn-aa ${toolbarDropdown === 'font' ? 'is-open' : ''}`}
              data-tutorial-id="font-toolbar"
              onClick={() => toggleDropdown('font')}
              title={`${t('toolbarFontFamily')}: ${fontLabel}, ${settings.font_size}px`}
              aria-label={t('toolbarFontFamily')}
              aria-expanded={toolbarDropdown === 'font'}
            >
              <span>Aa</span>
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'font' && (
              <FontPopover
                options={fontOptions}
                currentFamily={currentFont}
                currentLabel={fontLabel}
                currentSize={settings.font_size}
                onChange={applyFontSettings}
                onOpenSettings={() => {
                  setToolbarDropdown(null);
                  setSettingsOpen(true);
                }}
              />
            )}
          </div>
        );
      case 'theme':
        return (
          <div className="tb-split-wrap">
            <button
              type="button"
              className={`tb-btn tb-btn-combo ${toolbarDropdown === 'theme' ? 'is-open' : ''}`}
              onClick={() => toggleDropdown('theme')}
              title={t('toolbarBtnTheme')}
              aria-label={t('toolbarBtnTheme')}
            >
              <Palette size={15} />
              <ChevronDown size={11} />
            </button>
            {toolbarDropdown === 'theme' && (
              <div className="menubar-dropdown toolbar-dropdown">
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
                {(settings.custom_themes ?? []).length > 0 && (
                  <>
                    <div className="menubar-sep" />
                    {(settings.custom_themes ?? []).map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        className="menubar-item"
                        onClick={() => {
                          setToolbarDropdown(null);
                          void updateSettings({ ...settings, theme: tpl.id });
                        }}
                      >
                        <span className="menubar-item-icon">
                          {settings.theme === tpl.id ? <Check size={13} /> : null}
                        </span>
                        <span className="menubar-item-label">{tpl.name}</span>
                      </button>
                    ))}
                  </>
                )}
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
        return (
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
        return (
          <button
            type="button"
            className="tb-btn"
            onClick={() => void toggleFullscreen('terminal')}
            title={formatShortcutLabel(t('fullscreenTooltip'))}
            aria-label={t('toolbarBtnFullscreen')}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        );
      case 'settings':
        return (
          <button
            type="button"
            className="tb-btn"
            data-tutorial-id="settings-btn"
            onClick={() => setSettingsOpen(true)}
            title={formatShortcutLabel(t('settingsTooltip'))}
            aria-label={t('toolbarBtnSettings')}
          >
            <Settings size={15} />
          </button>
        );
      default:
        return null;
    }
  };

  const menuOrder: TopMenuId[] = ['file', 'edit', 'view', 'tools', 'help'];

  return (
    <header ref={shellRef} className="topbar-shell">
      <div className="app-menubar" role="menubar">
        <span className="bar-grip" aria-hidden="true" />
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
                <div
                  className={`menubar-dropdown ${
                    def.items.some((item) => item.kind === 'custom') ? 'has-submenu' : ''
                  }`}
                  role="menu"
                >
                  {def.items.map((item, idx) =>
                    item.kind === 'sep' ? (
                      <div key={`sep-${idx}`} className="menubar-sep" />
                    ) : item.kind === 'custom' ? (
                      <React.Fragment key={`custom-${idx}`}>{item.content}</React.Fragment>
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

      <div className="app-toolbar">
        <div className="app-toolbar-left">
          <span className="bar-grip" aria-hidden="true" />
          {renderToolbarItem('new_local')}
          {renderToolbarItem('session_manager')}
          {renderToolbarItem('quick_connect')}
          <span className="toolbar-sep" aria-hidden="true" />
          {renderToolbarItem('disconnect')}
          {renderToolbarItem('reconnect')}
          <span className="toolbar-sep" aria-hidden="true" />
          {renderToolbarItem('open_sftp')}
          {renderToolbarItem('input_sync')}
          <span className="toolbar-sep" aria-hidden="true" />
          {renderToolbarItem('search')}
          {renderToolbarItem('encoding')}
          {renderToolbarItem('font')}
          {renderToolbarItem('theme')}
        </div>
        <div className="app-toolbar-right">
          {renderToolbarItem('layout_toggles')}
          {renderToolbarItem('fullscreen')}
          {renderToolbarItem('settings')}
        </div>
      </div>
    </header>
  );
};

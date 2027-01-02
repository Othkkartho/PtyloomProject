import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CircleAlert,
  Download,
  FolderOpen,
  Keyboard,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  Shield,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SHORTCUTS_MAP,
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  findCustomMappingConflict,
  findShortcutConflict,
  isTypingShortcut,
  keyboardEventToShortcut,
  sanitizeShortcuts,
  validateShortcutsNoDuplicates,
  type ShortcutCategory,
} from '../utils/keybindings';
import { isMacPlatform } from '../utils/platform';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import {
  MAX_CUSTOM_TEMPLATES,
  THEME_PRESETS,
  customTemplateToPreset,
  getThemePreset,
} from '../themes/presets';
import type {
  AppLanguage,
  AppSettings,
  CustomKeyMapping,
  CustomThemeTemplate,
  MasterKeyMode,
  UpdateCheckResult,
} from '../types';
import {
  FONT_SIZE_PRESETS,
  buildEffectiveTerminalFontFamily,
  extractPrimaryFontName,
  formatFontFamilyValue,
  measureFontCharacteristics,
  resolveFontDisplayName,
} from '../utils/fontUtils';
import {
  truncatePathMiddle,
  truncatePathMiddleToFit,
} from '../utils/sftpPathUtils';
import { CustomThemeModal } from './CustomThemeModal';
import { SearchableComboBox } from './SearchableComboBox';
import { ReleaseNotesView } from './UpdateNotification';

/** Marks the key capture target as a custom mapping instead of an app action. */
const CUSTOM_CAPTURE_PREFIX = 'custom:';

const SHORTCUT_CATEGORY_LABELS: Record<ShortcutCategory, MessageKey> = {
  session: 'shortcutCategorySession',
  view: 'shortcutCategoryView',
  terminal: 'shortcutCategoryTerminal',
  sync: 'shortcutCategorySync',
  navigation: 'shortcutCategoryNavigation',
};

type SettingsTab =
  | 'general'
  | 'appearance'
  | 'terminal'
  | 'keybindings'
  | 'security'
  | 'updates';

interface SettingsCategoryMeta {
  id: SettingsTab;
  labelKey: MessageKey;
  icon: React.FC<{ size?: number }>;
}

interface SearchableSettingMeta {
  id: string;
  category: SettingsTab;
  titleKey: MessageKey;
  descKey: MessageKey;
  keywords: string[];
}

const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    id: 'general',
    labelKey: 'tabGeneral',
    icon: ({ size = 15 }) => <SettingsIcon size={size} />,
  },
  {
    id: 'appearance',
    labelKey: 'tabAppearance',
    icon: ({ size = 15 }) => <Palette size={size} />,
  },
  {
    id: 'terminal',
    labelKey: 'tabTerminal',
    icon: ({ size = 15 }) => <Terminal size={size} />,
  },
  {
    id: 'keybindings',
    labelKey: 'tabKeybindings',
    icon: ({ size = 15 }) => <Keyboard size={size} />,
  },
  {
    id: 'security',
    labelKey: 'tabSecurity',
    icon: ({ size = 15 }) => <Shield size={size} />,
  },
  {
    id: 'updates',
    labelKey: 'tabUpdates',
    icon: ({ size = 15 }) => <RefreshCw size={size} />,
  },
];

const SETTINGS_SEARCH_ITEMS: SearchableSettingMeta[] = [
  {
    id: 'language',
    category: 'general',
    titleKey: 'fieldLanguage',
    descKey: 'fieldLanguageDesc',
    keywords: ['language', 'en', 'ko', '언어', '한국어', 'english'],
  },
  {
    id: 'close-behavior',
    category: 'general',
    titleKey: 'fieldCloseBehavior',
    descKey: 'fieldCloseBehaviorDesc',
    keywords: ['close', 'confirm', 'exit', '종료', '확인'],
  },
  {
    id: 'keepalive',
    category: 'general',
    titleKey: 'fieldKeepaliveInterval',
    descKey: 'fieldKeepaliveIntervalDesc',
    keywords: ['keepalive', 'keep-alive', 'interval', 'enter', '세션 유지', '주기'],
  },
  {
    id: 'sftp-default-local-dir',
    category: 'general',
    titleKey: 'fieldSftpDefaultLocalDir',
    descKey: 'fieldSftpDefaultLocalDirDesc',
    keywords: [
      'sftp',
      'local',
      'default',
      'folder',
      'directory',
      'path',
      '로컬',
      '기본',
      '폴더',
      '경로',
    ],
  },
  {
    id: 'reset-defaults',
    category: 'general',
    titleKey: 'resetDefaultsRowTitle',
    descKey: 'resetDefaultsRowDesc',
    keywords: ['reset', 'default', '초기화', '기본값'],
  },
  {
    id: 'color-templates',
    category: 'appearance',
    titleKey: 'fieldColorTemplates',
    descKey: 'fieldColorTemplatesDesc',
    keywords: [
      'theme',
      'color',
      'template',
      'palette',
      'dracula',
      'tokyo',
      'light',
      '테마',
      '색깔',
      '색상',
      '템플릿',
      '커스텀',
    ],
  },
  {
    id: 'font-family',
    category: 'appearance',
    titleKey: 'fieldFont',
    descKey: 'fieldFontDesc',
    keywords: ['font', 'nerd', 'mono', '폰트', '글꼴'],
  },
  {
    id: 'font-size',
    category: 'appearance',
    titleKey: 'fieldFontSize',
    descKey: 'fieldFontSizeDesc',
    keywords: ['font size', 'px', 'size', '폰트 크기', '글자 크기'],
  },
  {
    id: 'cursor-style',
    category: 'terminal',
    titleKey: 'fieldCursorStyle',
    descKey: 'fieldCursorStyleDesc',
    keywords: ['cursor', 'block', 'bar', 'underline', '커서'],
  },
  {
    id: 'cursor-blink',
    category: 'terminal',
    titleKey: 'optCursorBlink',
    descKey: 'optCursorBlinkDesc',
    keywords: ['cursor', 'blink', '깜빡임'],
  },
  {
    id: 'scrollback',
    category: 'terminal',
    titleKey: 'fieldScrollback',
    descKey: 'fieldScrollbackDesc',
    keywords: ['scrollback', 'buffer', 'lines', '스크롤백', '버퍼'],
  },
  {
    id: 'master-password',
    category: 'security',
    titleKey: 'masterPwLabel',
    descKey: 'masterPwDesc',
    keywords: ['master', 'password', 'lock', 'security', '마스터', '패스워드', '보안', '잠금'],
  },
  {
    id: 'reset-sessions',
    category: 'security',
    titleKey: 'dangerResetTitle',
    descKey: 'dangerResetDesc',
    keywords: ['reset', 'bookmark', 'sqlite', 'delete', '세션 초기화', '삭제'],
  },
  {
    id: 'updates',
    category: 'updates',
    titleKey: 'tabUpdates',
    descKey: 'updateSectionDesc',
    keywords: ['update', 'version', 'release', '업데이트', '버전'],
  },
  {
    id: 'non-ascii-font',
    category: 'appearance',
    titleKey: 'fieldNonAsciiFont',
    descKey: 'fieldNonAsciiFontDesc',
    keywords: ['non-ascii', 'korean', 'cjk', 'hangul', '한글', '비ascii', '글꼴'],
  },
  {
    id: 'ligatures',
    category: 'appearance',
    titleKey: 'fieldLigatures',
    descKey: 'fieldLigaturesDesc',
    keywords: ['ligature', '합자', 'font'],
  },
  {
    id: 'cursor-color',
    category: 'appearance',
    titleKey: 'fieldCursorColor',
    descKey: 'fieldCursorColorDesc',
    keywords: ['cursor', 'color', '커서', '색'],
  },
  {
    id: 'status-bar',
    category: 'appearance',
    titleKey: 'fieldShowStatusBar',
    descKey: 'fieldShowStatusBarDesc',
    keywords: ['status bar', 'traffic', 'lock', '상태 표시줄', '트래픽', '자물쇠'],
  },
  {
    id: 'quick-cmd-bar',
    category: 'appearance',
    titleKey: 'fieldShowQuickCommandBar',
    descKey: 'fieldShowQuickCommandBarDesc',
    keywords: ['quick command', 'snippet', '빠른 명령'],
  },
  {
    id: 'line-height',
    category: 'terminal',
    titleKey: 'fieldLineHeight',
    descKey: 'fieldLineHeightDesc',
    keywords: ['line height', 'spacing', '줄 간격'],
  },
  {
    id: 'terminal-padding',
    category: 'terminal',
    titleKey: 'fieldTerminalPadding',
    descKey: 'fieldTerminalPaddingDesc',
    keywords: ['padding', 'margin', '여백'],
  },
  {
    id: 'ctrl-cv',
    category: 'terminal',
    titleKey: 'fieldCtrlCV',
    descKey: 'fieldCtrlCVDesc',
    keywords: ['ctrl+c', 'ctrl+v', 'copy', 'paste', '복사', '붙여넣기'],
  },
  {
    id: 'right-click-paste',
    category: 'terminal',
    titleKey: 'fieldRightClickPaste',
    descKey: 'fieldRightClickPasteDesc',
    keywords: [
      'right click',
      'paste',
      'context menu',
      'zmodem',
      '우클릭',
      '오른쪽 버튼',
      '붙여넣기',
      '메뉴',
    ],
  },
  {
    id: 'task-progress',
    category: 'terminal',
    titleKey: 'fieldTaskProgressDefault',
    descKey: 'fieldTaskProgressDefaultDesc',
    keywords: ['progress', 'notification', '진행률', '알림'],
  },
  {
    id: 'keybindings',
    category: 'keybindings',
    titleKey: 'tabKeybindings',
    descKey: 'keybindingsDesc',
    keywords: ['shortcut', 'keybinding', 'hotkey', '단축키', '키 매핑'],
  },
  {
    id: 'custom-key-mappings',
    category: 'keybindings',
    titleKey: 'customKeyTitle',
    descKey: 'customKeyDesc',
    keywords: ['escape', 'sequence', 'macro', 'key mapping', '시퀀스', '사용자 지정', '키 매핑'],
  },
];

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;

function measureElementTextWidth(text: string, font: string): number {
  if (typeof document !== 'undefined') {
    if (!cachedMeasureCtx) {
      cachedMeasureCtx = document.createElement('canvas').getContext('2d');
    }
    if (cachedMeasureCtx) {
      cachedMeasureCtx.font = font;
      return cachedMeasureCtx.measureText(text).width;
    }
  }
  return text.length * 7.5;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <strong>{text.slice(idx, idx + q.length)}</strong>
      {text.slice(idx + q.length)}
    </>
  );
}

const SettingInfoTip: React.FC<{ text: string }> = ({ text }) => {
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);

  const show = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const above = rect.top > 90;
    setPos({
      left: Math.max(12, Math.min(rect.left + rect.width / 2, window.innerWidth - 150)),
      top: above ? rect.top - 8 : rect.bottom + 8,
      above,
    });
  };

  const hide = () => setPos(null);

  return (
    <>
      <span
        ref={triggerRef}
        className="setting-info-tip-trigger"
        tabIndex={0}
        role="img"
        aria-label={text}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        <CircleAlert size={13} />
      </span>
      {pos &&
        createPortal(
          <div
            className={`setting-info-tooltip ${pos.above ? 'is-above' : 'is-below'}`}
            style={{ left: pos.left, top: pos.top }}
            role="tooltip"
          >
            {text}
          </div>,
          document.body
        )}
    </>
  );
};

export const SettingsView: React.FC<{
  onClose?: () => void;
  standaloneWindow?: boolean;
}> = ({ onClose, standaloneWindow = false }) => {
  const { t } = useI18n();
  const {
    transport,
    settings,
    masterPasswordEnabled,
    masterKeyMode,
    systemFonts,
    systemFontsLoading,
    loadSystemFonts,
    updateSettings,
    resetTerminalSettings,
    setMasterKeyMode,
    resetSavedSessions,
    setKeybindCapturing,
    isStoreManaged,
    availableUpdate,
    setAvailableUpdate,
  } = useAppStore();
  void availableUpdate;

  const [capturingActionId, setCapturingActionId] = useState<string | null>(null);
  const [keybindError, setKeybindError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(
    null
  );
  const [draft, setDraft] = useState<AppSettings>(() => ({
    ...settings,
    shortcuts: sanitizeShortcuts(settings.shortcuts),
  }));

  const highlightTimerRef = useRef<number | undefined>(undefined);
  const savedTimerRef = useRef<number | undefined>(undefined);
  const settingsContentRef = useRef<HTMLDivElement | null>(null);
  const sftpDefaultLabelRef = useRef<HTMLSpanElement | null>(null);
  const [sftpDefaultLabelWidth, setSftpDefaultLabelWidth] = useState(0);

  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [editingCustomTheme, setEditingCustomTheme] =
    useState<CustomThemeTemplate | null>(null);

  const [resetDefaultsConfirmOpen, setResetDefaultsConfirmOpen] =
    useState(false);
  const [resetDefaultsDone, setResetDefaultsDone] = useState(false);

  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetDoneMessage, setResetDoneMessage] = useState<string | null>(null);

  const [mpMode, setMpMode] = useState<
    'idle' | 'enable' | 'change' | 'disable'
  >('idle');
  const [mpTargetMode, setMpTargetMode] = useState<MasterKeyMode>('default');
  const [mpCurrent, setMpCurrent] = useState('');
  const [mpNew, setMpNew] = useState('');
  const [mpConfirm, setMpConfirm] = useState('');
  const [mpBusy, setMpBusy] = useState(false);
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpStatusMessage, setMpStatusMessage] = useState<string | null>(null);

  const [appVersion, setAppVersion] = useState('');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(
    null
  );
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    const snapshot = useAppStore.getState();
    setDraft({
      ...snapshot.settings,
      shortcuts: sanitizeShortcuts(snapshot.settings.shortcuts),
    });
    setUpdateResult(snapshot.availableUpdate);
    setKeybindCapturing(false);
    void loadSystemFonts();
    void transport
      .getAppVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion('0.12.1'));
  }, [loadSystemFonts, transport, setKeybindCapturing]);

  useEffect(() => {
    setKeybindCapturing(capturingActionId !== null);
    return () => setKeybindCapturing(false);
  }, [capturingActionId, setKeybindCapturing]);

  useEffect(() => {
    if (settingsContentRef.current) {
      settingsContentRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  const customMappings = draft.custom_key_mappings ?? [];

  const customMappingName = (mapping: CustomKeyMapping) =>
    mapping.label.trim() || mapping.sequence || t('customKeyTitle');

  /** Describes what already uses the binding, or returns null when it is free. */
  const describeBindingConflict = (
    shortcuts: Record<string, string>,
    mappings: readonly CustomKeyMapping[],
    ownerId: string,
    binding: string
  ): string | null => {
    const actionId = findShortcutConflict(shortcuts, ownerId, binding);
    const mapping = findCustomMappingConflict(
      mappings,
      binding,
      ownerId.startsWith(CUSTOM_CAPTURE_PREFIX)
        ? ownerId.slice(CUSTOM_CAPTURE_PREFIX.length)
        : undefined
    );
    if (!actionId && !mapping) return null;
    const meta = SHORTCUT_ACTIONS.find((a) => a.id === actionId);
    return t('keybindingConflictErr', {
      binding,
      action: meta ? t(meta.labelKey as MessageKey) : customMappingName(mapping!),
    });
  };

  const updateCustomMapping = (id: string, patch: Partial<CustomKeyMapping>) =>
    setDraft((prev) => ({
      ...prev,
      custom_key_mappings: (prev.custom_key_mappings ?? []).map((m) =>
        m.id === id ? { ...m, ...patch } : m
      ),
    }));

  const addCustomMapping = () => {
    setKeybindError(null);
    const id = `ckm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setDraft((prev) => ({
      ...prev,
      custom_key_mappings: [
        ...(prev.custom_key_mappings ?? []),
        { id, shortcut: '', sequence: '', label: '' },
      ],
    }));
  };

  const removeCustomMapping = (id: string) => {
    setKeybindError(null);
    setCapturingActionId(null);
    setDraft((prev) => ({
      ...prev,
      custom_key_mappings: (prev.custom_key_mappings ?? []).filter((m) => m.id !== id),
    }));
  };

  useEffect(() => {
    if (!capturingActionId) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingActionId(null);
        setKeybindError(null);
        return;
      }
      const recorded = keyboardEventToShortcut(e, isMacPlatform());
      if (!recorded) return;
      const isCustom = capturingActionId.startsWith(CUSTOM_CAPTURE_PREFIX);
      if (isCustom && isTypingShortcut(recorded)) {
        setKeybindError(t('customKeyNeedsModifierErr', { binding: recorded }));
        return;
      }
      const conflict = describeBindingConflict(
        draft.shortcuts,
        customMappings,
        capturingActionId,
        recorded
      );
      if (conflict) {
        setKeybindError(conflict);
        return;
      }
      setKeybindError(null);
      if (isCustom) {
        updateCustomMapping(capturingActionId.slice(CUSTOM_CAPTURE_PREFIX.length), {
          shortcut: recorded,
        });
      } else {
        setDraft((prev) => ({
          ...prev,
          shortcuts: { ...prev.shortcuts, [capturingActionId]: recorded },
        }));
      }
      setCapturingActionId(null);
    };
    window.addEventListener('keydown', onCaptureKey, true);
    return () => window.removeEventListener('keydown', onCaptureKey, true);
  }, [capturingActionId, draft.shortcuts, draft.custom_key_mappings, t]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (customModalOpen || capturingActionId) return;
        if (resetDefaultsConfirmOpen) {
          setResetDefaultsConfirmOpen(false);
        } else if (resetModalOpen) {
          setResetModalOpen(false);
          setResetConfirmText('');
        } else if (searchQuery.trim()) {
          setSearchQuery('');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    customModalOpen,
    capturingActionId,
    resetDefaultsConfirmOpen,
    resetModalOpen,
    searchQuery,
  ]);

  useEffect(() => {
    if (isStoreManaged && activeTab === 'updates') {
      setActiveTab('general');
    }
  }, [isStoreManaged, activeTab]);

  useEffect(() => {
    return () => {
      window.clearTimeout(highlightTimerRef.current);
      window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'general') return;
    const el = sftpDefaultLabelRef.current;
    if (!el) return;
    const updateWidth = () => {
      setSftpDefaultLabelWidth(el.clientWidth);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeTab, draft.sftp_default_local_dir]);

  const sftpDefaultDir = (draft.sftp_default_local_dir ?? '').trim();

  const sftpDefaultDirLabel = useMemo(() => {
    if (!sftpDefaultDir) return '';
    const el = sftpDefaultLabelRef.current;
    if (sftpDefaultLabelWidth > 0 && el && typeof window !== 'undefined') {
      const font = window.getComputedStyle(el).font;
      return truncatePathMiddleToFit(
        sftpDefaultDir,
        Math.max(0, sftpDefaultLabelWidth - 2),
        (text) => measureElementTextWidth(text, font)
      );
    }
    return truncatePathMiddle(sftpDefaultDir, 22);
  }, [sftpDefaultDir, sftpDefaultLabelWidth]);

  const currentFontName = useMemo(
    () => extractPrimaryFontName(draft.font_family),
    [draft.font_family]
  );

  const fontComboOptions = useMemo(() => {
    const base =
      systemFonts.length > 0 ? systemFonts : [{ family: currentFontName }];
    const seen = new Set(base.map((f) => f.family.toLowerCase()));
    const combined = seen.has(currentFontName.toLowerCase())
      ? base
      : [{ family: currentFontName }, ...base];
    const locale = draft.language === 'ko' ? 'ko' : 'en';
    return combined
      .map((font) => ({
        value: font.family,
        label: resolveFontDisplayName(font, draft.language),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, locale));
  }, [systemFonts, currentFontName, draft.language]);

  const currentNonAsciiFontName = useMemo(
    () =>
      draft.non_ascii_font_family
        ? extractPrimaryFontName(draft.non_ascii_font_family)
        : '',
    [draft.non_ascii_font_family]
  );

  const currentNonAsciiFontDisplayLabel = useMemo(() => {
    if (!currentNonAsciiFontName) return t('fieldNonAsciiFontAuto');
    const match = fontComboOptions.find(
      (opt) => opt.value.toLowerCase() === currentNonAsciiFontName.toLowerCase()
    );
    return match?.label ?? currentNonAsciiFontName;
  }, [fontComboOptions, currentNonAsciiFontName, t]);

  const previewFontFamily = useMemo(() => {
    const metrics = measureFontCharacteristics(
      draft.font_family,
      draft.font_size || 14
    );
    const mac = isMacPlatform();
    return buildEffectiveTerminalFontFamily(
      draft.font_family,
      draft.non_ascii_font_family,
      true,
      {
        isMac: mac,
        asciiIsProportional: metrics.isProportional,
        useAsciiUnicodeRangeAlias: false,
      }
    );
  }, [draft.font_family, draft.non_ascii_font_family, draft.font_size]);

  const currentFontDisplayLabel = useMemo(() => {
    const match = fontComboOptions.find(
      (opt) => opt.value.toLowerCase() === currentFontName.toLowerCase()
    );
    return match?.label ?? currentFontName;
  }, [fontComboOptions, currentFontName]);

  const fontSizeOptions = useMemo(
    () =>
      FONT_SIZE_PRESETS.map((sz) => ({
        value: String(sz),
        label: `${sz}px`,
      })),
    []
  );

  const previewPreset = useMemo(
    () => getThemePreset(draft.theme, draft.custom_themes),
    [draft.theme, draft.custom_themes]
  );

  const visibleCategories = useMemo(
    () =>
      isStoreManaged
        ? SETTINGS_CATEGORIES.filter((cat) => cat.id !== 'updates')
        : SETTINGS_CATEGORIES,
    [isStoreManaged]
  );

  const visibleSearchItems = useMemo(
    () =>
      isStoreManaged
        ? SETTINGS_SEARCH_ITEMS.filter((item) => item.category !== 'updates')
        : SETTINGS_SEARCH_ITEMS,
    [isStoreManaged]
  );

  const groupedSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const byCategory = new Map<
      SettingsTab,
      Array<SearchableSettingMeta & { title: string }>
    >();

    for (const item of visibleSearchItems) {
      const catMeta = visibleCategories.find((c) => c.id === item.category);
      if (!catMeta) continue;
      const title = t(item.titleKey);
      const desc = t(item.descKey);
      const catLabel = t(catMeta.labelKey);
      const matched =
        title.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q) ||
        catLabel.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q));
      if (!matched) continue;
      const bucket = byCategory.get(item.category) ?? [];
      bucket.push({ ...item, title });
      byCategory.set(item.category, bucket);
    }

    return visibleCategories
      .filter((cat) => byCategory.has(cat.id))
      .map((cat) => ({
        category: cat,
        items: byCategory.get(cat.id)!,
      }));
  }, [searchQuery, t, visibleCategories, visibleSearchItems]);

  const jumpToSetting = (tab: SettingsTab, settingId: string) => {
    setActiveTab(tab);
    setHighlightedSettingId(settingId);
    window.clearTimeout(highlightTimerRef.current);
    window.setTimeout(() => {
      const el = document.getElementById(`setting-item-${settingId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 30);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSettingId((cur) => (cur === settingId ? null : cur));
    }, 1800);
  };

  const handleCheckUpdates = async () => {
    if (isStoreManaged || updateChecking || updateInstalling) return;
    setUpdateChecking(true);
    setUpdateError(null);
    try {
      const res = await transport.checkForUpdates();
      setUpdateResult(res);
      setAvailableUpdate(res);
    } catch (err: unknown) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (
      isStoreManaged ||
      !updateResult?.has_update ||
      !updateResult.download_url ||
      !updateResult.asset_name ||
      updateInstalling
    ) {
      return;
    }
    setUpdateInstalling(true);
    setUpdateError(null);
    try {
      await transport.installAppUpdate(
        updateResult.download_url,
        updateResult.asset_name
      );
    } catch (err: unknown) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setUpdateInstalling(false);
    }
  };

  const resetKeyword = t('dangerResetKeyword');
  const canConfirmReset =
    resetConfirmText.trim().toUpperCase() === resetKeyword.toUpperCase() &&
    !resetting;

  const handleConfirmReset = async () => {
    if (!canConfirmReset) return;
    setResetting(true);
    try {
      await resetSavedSessions();
      setResetModalOpen(false);
      setResetConfirmText('');
      setResetDoneMessage(t('dangerResetDone'));
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmResetDefaults = async () => {
    await resetTerminalSettings();
    const updated = useAppStore.getState().settings;
    setDraft(updated);
    setResetDefaultsConfirmOpen(false);
    setResetDefaultsDone(true);
  };

  const closeMpForm = () => {
    setMpMode('idle');
    setMpCurrent('');
    setMpNew('');
    setMpConfirm('');
    setMpError(null);
  };

  const handleSelectMasterKeyMode = async (target: MasterKeyMode) => {
    setMpError(null);
    setMpStatusMessage(null);
    if (target === masterKeyMode) {
      closeMpForm();
      return;
    }
    if (target === 'vault') {
      setMpTargetMode('vault');
      setMpCurrent('');
      setMpNew('');
      setMpConfirm('');
      setMpMode('enable');
      return;
    }
    if (masterKeyMode === 'vault') {
      setMpTargetMode(target);
      setMpCurrent('');
      setMpNew('');
      setMpConfirm('');
      setMpMode('disable');
      return;
    }
    // Switching between default <-> convenience directly
    setMpBusy(true);
    try {
      await setMasterKeyMode(target, null, null);
      closeMpForm();
      setMpStatusMessage(
        t('masterKeyModeSwitchedMsg', {
          mode:
            target === 'convenience'
              ? t('masterKeyModeConvenience')
              : t('masterKeyModeDefault'),
        })
      );
    } catch (err: unknown) {
      setMpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMpBusy(false);
    }
  };

  const handleSaveMasterPassword = async () => {
    setMpError(null);
    setMpStatusMessage(null);
    if (mpMode === 'change' && !mpCurrent) {
      setMpError(t('errEnterCurrentMasterPw'));
      return;
    }
    if (!mpNew) {
      setMpError(t('errEnterNewMasterPw'));
      return;
    }
    if (mpNew !== mpConfirm) {
      setMpError(t('errMasterPwMismatch'));
      return;
    }
    setMpBusy(true);
    try {
      await setMasterKeyMode(
        'vault',
        mpNew,
        mpMode === 'change' ? mpCurrent : null
      );
      closeMpForm();
      setMpStatusMessage(
        mpMode === 'change' ? t('msgMasterPwChanged') : t('msgMasterPwEnabled')
      );
    } catch (err: unknown) {
      setMpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMpBusy(false);
    }
  };

  const handleDisableMasterPassword = async () => {
    setMpError(null);
    setMpStatusMessage(null);
    if (!mpCurrent) {
      setMpError(t('errEnterCurrentMasterPw'));
      return;
    }
    setMpBusy(true);
    try {
      await setMasterKeyMode(mpTargetMode, null, mpCurrent);
      closeMpForm();
      setMpStatusMessage(
        t('masterKeyModeSwitchedMsg', {
          mode:
            mpTargetMode === 'convenience'
              ? t('masterKeyModeConvenience')
              : t('masterKeyModeDefault'),
        })
      );
    } catch (err: unknown) {
      setMpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMpBusy(false);
    }
  };

  const handleSaveCustomTemplate = (tpl: CustomThemeTemplate) => {
    const exists = draft.custom_themes.some((c) => c.id === tpl.id);
    const nextCustom = exists
      ? draft.custom_themes.map((c) => (c.id === tpl.id ? tpl : c))
      : [...draft.custom_themes, tpl].slice(0, MAX_CUSTOM_TEMPLATES);
    setDraft({ ...draft, custom_themes: nextCustom, theme: tpl.id });
    setCustomModalOpen(false);
    setEditingCustomTheme(null);
  };

  const handleDeleteCustomTemplate = (id: string) => {
    const nextCustom = draft.custom_themes.filter((c) => c.id !== id);
    const nextTheme = draft.theme === id ? 'tokyo-night' : draft.theme;
    setDraft({ ...draft, custom_themes: nextCustom, theme: nextTheme });
  };

  const saveAndClose = async () => {
    const cleanShortcuts = sanitizeShortcuts(draft.shortcuts);
    const dupCheck = validateShortcutsNoDuplicates(cleanShortcuts);
    if (!dupCheck.valid) {
      setActiveTab('keybindings');
      const meta = SHORTCUT_ACTIONS.find((a) => a.id === dupCheck.duplicateA);
      setKeybindError(
        t('keybindingConflictErr', {
          binding: dupCheck.binding ?? '',
          action: meta ? t(meta.labelKey as MessageKey) : dupCheck.duplicateA ?? '',
        })
      );
      return;
    }
    // Rows that were added but never filled in are dropped.
    const cleanMappings = customMappings
      .map((m) => ({ ...m, label: m.label.trim() }))
      .filter((m) => m.shortcut || m.sequence || m.label);
    for (const mapping of cleanMappings) {
      const error =
        !mapping.shortcut || !mapping.sequence
          ? t('customKeyIncompleteErr')
          : describeBindingConflict(
              cleanShortcuts,
              cleanMappings,
              `${CUSTOM_CAPTURE_PREFIX}${mapping.id}`,
              mapping.shortcut
            );
      if (error) {
        setActiveTab('keybindings');
        setKeybindError(error);
        return;
      }
    }
    setKeybindError(null);
    const clampedFontSize = Math.min(
      48,
      Math.max(8, Number(draft.font_size) || 14)
    );
    const clampedLineHeight = Math.min(
      2.5,
      Math.max(1.0, Number(draft.line_height ?? 1.0) || 1.0)
    );
    const clampedPadding = Math.min(
      40,
      Math.max(0, Math.round(Number(draft.terminal_padding ?? 6)))
    );
    setCapturingActionId(null);
    setKeybindCapturing(false);
    await updateSettings({
      ...draft,
      // The tutorial may have been finished in the main window since this draft was made.
      tutorial_completed:
        draft.tutorial_completed || useAppStore.getState().settings.tutorial_completed,
      shortcuts: cleanShortcuts,
      custom_key_mappings: cleanMappings,
      font_size: clampedFontSize,
      line_height: clampedLineHeight,
      terminal_padding: clampedPadding,
    });
    setDraft((prev) => ({
      ...prev,
      shortcuts: cleanShortcuts,
      custom_key_mappings: cleanMappings,
      font_size: clampedFontSize,
      line_height: clampedLineHeight,
      terminal_padding: clampedPadding,
    }));
    setSavedNotice(true);
    window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedNotice(false), 2000);
  };

  const hasSearch = searchQuery.trim().length > 0;

  const setShortcut = (actionId: string, binding: string) => {
    const conflict = describeBindingConflict(
      draft.shortcuts,
      customMappings,
      actionId,
      binding
    );
    setKeybindError(conflict);
    if (conflict) return;
    setDraft((prev) => ({
      ...prev,
      shortcuts: { ...prev.shortcuts, [actionId]: binding },
    }));
  };

  const renderShortcutRow = (action: (typeof SHORTCUT_ACTIONS)[number]) => {
    const isCapturing = capturingActionId === action.id;
    return (
      <div key={action.id} className="keybinding-row">
        <span className="keybinding-label">{t(action.labelKey as MessageKey)}</span>
        <div className="keybinding-controls">
          <button
            type="button"
            className={`keybinding-record-btn ${isCapturing ? 'recording' : ''}`}
            onClick={() => {
              setKeybindError(null);
              setCapturingActionId(isCapturing ? null : action.id);
            }}
          >
            {isCapturing
              ? t('keybindingPressKeys')
              : draft.shortcuts[action.id] || t('keybindingUnassigned')}
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: 4, fontSize: 11 }}
            title={t('keybindingClearBtn')}
            aria-label={t('keybindingClearBtn')}
            onClick={() => setShortcut(action.id, '')}
          >
            <X size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: 4 }}
            title={t('keybindingResetBtn')}
            aria-label={t('keybindingResetBtn')}
            onClick={() => setShortcut(action.id, action.defaultBinding)}
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="settings-tab-view" aria-label={t('settingsTitle')}>
      <div className="settings-tab-card">
        {!standaloneWindow && (
          <div className="modal-header settings-tab-header">
            <span>{t('settingsTitle')}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onClose?.()}
              aria-label={t('close')}
            >
              <X size={16} />
            </button>
          </div>
        )}

        <div className="obsidian-settings-layout">
          <aside className="obsidian-settings-sidebar">
            <div className="obsidian-search-box">
              <Search size={14} style={{ flexShrink: 0 }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('settingsSearchPlaceholder')}
              />
              {hasSearch && (
                <button
                  type="button"
                  className="obsidian-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label={t('close')}
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {!hasSearch ? (
              <>
                <div className="obsidian-nav-group-label">
                  {t('settingsGroupOptions')}
                </div>
                <div className="obsidian-nav-list">
                  {visibleCategories.map((cat) => {
                    const Icon = cat.icon;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        className={`obsidian-nav-item ${
                          activeTab === cat.id ? 'active' : ''
                        }`}
                        onClick={() => setActiveTab(cat.id)}
                      >
                        <Icon size={15} />
                        <span>{t(cat.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="obsidian-search-results">
                {groupedSearchResults.length === 0 ? (
                  <div
                    style={{
                      padding: '12px 8px',
                      fontSize: 12,
                      color: 'var(--text-muted)',
                    }}
                  >
                    {t('settingsSearchEmpty')}
                  </div>
                ) : (
                  groupedSearchResults.map(({ category, items }) => {
                    const Icon = category.icon;
                    return (
                      <div key={category.id} className="obsidian-search-cat">
                        <div className="obsidian-search-cat-header">
                          <Icon size={14} />
                          <span>{t(category.labelKey)}</span>
                        </div>
                        {items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="obsidian-search-hit"
                            onClick={() => jumpToSetting(item.category, item.id)}
                          >
                            {renderHighlightedText(item.title, searchQuery)}
                          </button>
                        ))}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </aside>

          <div ref={settingsContentRef} className="obsidian-settings-content">
            {resetDefaultsDone && (
              <div
                className="manual-tip"
                style={{ marginTop: 0, fontSize: 12, color: 'var(--accent)' }}
              >
                {t('resetDefaultsDoneMsg')}
              </div>
            )}

            {activeTab === 'general' && (
              <>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-language"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'language' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldLanguage')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={draft.language}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            language: e.target.value as AppLanguage,
                          })
                        }
                      >
                        <option value="en">{t('langEn')}</option>
                        <option value="ko">{t('langKo')}</option>
                      </select>
                    </div>
                  </div>

                  <div
                    id="setting-item-close-behavior"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'close-behavior'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldCloseBehavior')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={draft.confirm_on_close ? 'ask' : 'immediate'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            confirm_on_close: e.target.value === 'ask',
                          })
                        }
                      >
                        <option value="immediate">
                          {t('closeBehaviorImmediate')}
                        </option>
                        <option value="ask">{t('closeBehaviorAsk')}</option>
                      </select>
                    </div>
                  </div>

                  <div
                    id="setting-item-keepalive"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'keepalive' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name setting-name-with-tip">
                        <span>{t('fieldKeepaliveInterval')}</span>
                        <SettingInfoTip text={t('fieldKeepaliveIntervalDesc')} />
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="number"
                        min={0}
                        max={86400}
                        value={draft.keepalive_interval_secs ?? 0}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            keepalive_interval_secs: Math.max(
                              0,
                              Number(e.target.value) || 0
                            ),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-sftp-default-local-dir"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'sftp-default-local-dir'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldSftpDefaultLocalDir')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        className="folder-picker-trigger private-key-picker-trigger"
                        title={sftpDefaultDir || undefined}
                        onClick={() => {
                          void transport
                            .pickFolderPath()
                            .then((picked) => {
                              if (picked) {
                                setDraft((prev) => ({
                                  ...prev,
                                  sftp_default_local_dir: picked,
                                }));
                              }
                            })
                            .catch(() => {});
                        }}
                      >
                        <span
                          ref={sftpDefaultLabelRef}
                          className={`private-key-picker-label ${
                            sftpDefaultDir ? '' : 'placeholder'
                          }`}
                        >
                          {sftpDefaultDir
                            ? sftpDefaultDirLabel
                            : t('sftpDefaultLocalDirPlaceholder')}
                        </span>
                        {sftpDefaultDir && (
                          <span
                            role="button"
                            tabIndex={-1}
                            className="picker-inline-clear"
                            title={t('clearBtn')}
                            aria-label={t('clearBtn')}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDraft((prev) => ({
                                ...prev,
                                sftp_default_local_dir: '',
                              }));
                            }}
                          >
                            <X size={12} />
                          </span>
                        )}
                        <FolderOpen
                          size={14}
                          style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="obsidian-section-heading">
                  {t('resetDefaultsBtn')}
                </div>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-reset-defaults"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'reset-defaults'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('resetDefaultsRowTitle')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                        onClick={() => setResetDefaultsConfirmOpen(true)}
                      >
                        <RotateCcw size={13} />
                        <span>{t('resetDefaultsBtn')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-font-family"
                    className={`obsidian-setting-row vertical ${
                      highlightedSettingId === 'font-family'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                      }}
                    >
                      <div className="obsidian-setting-info">
                        <div className="obsidian-setting-name">
                          {t('fieldFont')}
                        </div>
                      </div>
                      <div
                        className="obsidian-setting-control"
                        style={{ width: 250 }}
                      >
                        <SearchableComboBox
                          options={fontComboOptions}
                          value={currentFontName}
                          displayLabel={currentFontDisplayLabel}
                          onChange={(fontName) =>
                            setDraft({
                              ...draft,
                              font_family: formatFontFamilyValue(fontName),
                            })
                          }
                          searchPlaceholder={t('fontSearchPlaceholder')}
                          emptyText={t('noMatchingFonts')}
                          loading={systemFontsLoading}
                          loadingText={t('loadingFonts')}
                        />
                      </div>
                    </div>
                    <div
                      className="font-sample-preview"
                      style={{
                        fontFamily: previewFontFamily,
                        fontSize: Math.min(
                          22,
                          Math.max(11, draft.font_size || 14)
                        ),
                      }}
                    >
                      0123456789 ABCDEFG != =&gt; -&gt; 한글 日本語 🚀
                    </div>
                  </div>

                  <div
                    id="setting-item-non-ascii-font"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'non-ascii-font' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldNonAsciiFont')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control" style={{ width: 250 }}>
                      <SearchableComboBox
                        options={[
                          { value: '', label: t('fieldNonAsciiFontAuto') },
                          ...fontComboOptions,
                        ]}
                        value={draft.non_ascii_font_family || ''}
                        displayLabel={currentNonAsciiFontDisplayLabel}
                        onChange={(val) =>
                          setDraft({
                            ...draft,
                            non_ascii_font_family: val,
                          })
                        }
                        searchPlaceholder={t('fontSearchPlaceholder')}
                        emptyText={t('noMatchingFonts')}
                        loading={systemFontsLoading}
                        loadingText={t('loadingFonts')}
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-ligatures"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'ligatures' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldLigatures')}</div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(draft.ligatures)}
                        className={`obsidian-switch ${draft.ligatures ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({ ...draft, ligatures: !draft.ligatures })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-cursor-color"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'cursor-color' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldCursorColor')}</div>
                    </div>
                    <div
                      className="obsidian-setting-control"
                      style={{
                        width: 250,
                        display: 'flex',
                        gap: 6,
                        alignItems: 'center',
                      }}
                    >
                      <input
                        type="color"
                        className="color-swatch-input"
                        style={{ flexShrink: 0 }}
                        value={draft.cursor_color || previewPreset.xterm.cursor || '#7aa2f7'}
                        onChange={(e) =>
                          setDraft({ ...draft, cursor_color: e.target.value })
                        }
                      />
                      <input
                        type="text"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          width: 0,
                          fontSize: 12,
                          fontFamily: 'monospace',
                        }}
                        placeholder={previewPreset.xterm.cursor}
                        value={draft.cursor_color || ''}
                        onChange={(e) =>
                          setDraft({ ...draft, cursor_color: e.target.value })
                        }
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          padding: '4px 8px',
                          fontSize: 11,
                          flexShrink: 0,
                          whiteSpace: 'nowrap',
                        }}
                        onClick={() => setDraft({ ...draft, cursor_color: '' })}
                      >
                        {t('fieldCursorColorReset')}
                      </button>
                    </div>
                  </div>

                  <div
                    id="setting-item-status-bar"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'status-bar' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldShowStatusBar')}</div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.show_status_bar !== false}
                        className={`obsidian-switch ${draft.show_status_bar !== false ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({ ...draft, show_status_bar: draft.show_status_bar === false })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-quick-cmd-bar"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'quick-cmd-bar' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldShowQuickCommandBar')}</div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(draft.show_quick_command_bar)}
                        className={`obsidian-switch ${draft.show_quick_command_bar ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            show_quick_command_bar: !draft.show_quick_command_bar,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-font-size"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'font-size' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldFontSize')}
                      </div>
                    </div>
                    <div
                      className="obsidian-setting-control"
                      style={{ width: 170 }}
                    >
                      <SearchableComboBox
                        options={fontSizeOptions}
                        value={String(draft.font_size || 14)}
                        displayLabel={`${draft.font_size || 14}px`}
                        onChange={(val) =>
                          setDraft({
                            ...draft,
                            font_size: Number(val) || 14,
                          })
                        }
                        searchPlaceholder={t('fontSizePresetLabel')}
                        emptyText={t('noMatchingFonts')}
                        allowCustomNumeric={{ min: 8, max: 48, suffix: 'px' }}
                      />
                    </div>
                  </div>
                </div>

                <div className="obsidian-section-heading">
                  {t('fieldColorTemplates')}
                </div>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-color-templates"
                    className={`obsidian-setting-row vertical ${
                      highlightedSettingId === 'color-templates'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('builtInTemplatesLabel')}
                      </div>
                    </div>
                    <div className="theme-grid">
                      {THEME_PRESETS.map((preset) => (
                        <button
                          type="button"
                          key={preset.id}
                          className={`theme-card ${
                            draft.theme === preset.id ? 'active' : ''
                          }`}
                          onClick={() =>
                            setDraft({ ...draft, theme: preset.id })
                          }
                        >
                          <strong>{preset.name}</strong>
                          <div className="swatch-row">
                            <span
                              className="swatch-dot"
                              style={{ background: preset.ui.bgElevated }}
                            />
                            <span
                              className="swatch-dot"
                              style={{ background: preset.ui.accent }}
                            />
                            <span
                              className="swatch-dot"
                              style={{ background: preset.xterm.green }}
                            />
                            <span
                              className="swatch-dot"
                              style={{ background: preset.ui.broadcast }}
                            />
                          </div>
                        </button>
                      ))}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                        }}
                      >
                        {t('customTemplatesLabel', {
                          count: draft.custom_themes.length,
                        })}
                      </span>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          padding: '4px 10px',
                          fontSize: 12,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                        disabled={
                          draft.custom_themes.length >= MAX_CUSTOM_TEMPLATES
                        }
                        title={
                          draft.custom_themes.length >= MAX_CUSTOM_TEMPLATES
                            ? t('customTemplateLimitReached')
                            : undefined
                        }
                        onClick={() => {
                          setEditingCustomTheme(null);
                          setCustomModalOpen(true);
                        }}
                      >
                        <Plus size={13} />
                        <span>{t('newCustomTemplateBtn')}</span>
                      </button>
                    </div>

                    {draft.custom_themes.length > 0 && (
                      <div className="theme-grid">
                        {draft.custom_themes.map((tpl) => {
                          const preset = customTemplateToPreset(tpl);
                          return (
                            <div
                              key={tpl.id}
                              className={`theme-card custom-theme-card ${
                                draft.theme === tpl.id ? 'active' : ''
                              }`}
                              onClick={() =>
                                setDraft({ ...draft, theme: tpl.id })
                              }
                              role="button"
                              tabIndex={0}
                            >
                              <div className="custom-theme-card-top">
                                <strong className="row-label">
                                  {tpl.name}
                                </strong>
                                <div className="custom-theme-card-actions">
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    style={{ padding: 2 }}
                                    title={t('customTemplateEditTooltip')}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingCustomTheme(tpl);
                                      setCustomModalOpen(true);
                                    }}
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    style={{ padding: 2 }}
                                    title={t('customTemplateDeleteTooltip')}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteCustomTemplate(tpl.id);
                                    }}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <div className="swatch-row">
                                <span
                                  className="swatch-dot"
                                  style={{ background: preset.ui.bgElevated }}
                                />
                                <span
                                  className="swatch-dot"
                                  style={{ background: preset.ui.accent }}
                                />
                                <span
                                  className="swatch-dot"
                                  style={{ background: preset.xterm.green }}
                                />
                                <span
                                  className="swatch-dot"
                                  style={{ background: preset.xterm.magenta }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        marginTop: 4,
                      }}
                    >
                      {t('previewLabel')}
                    </div>
                    <div
                      className="terminal-preview-box"
                      style={{
                        background: previewPreset.xterm.background,
                        color: previewPreset.xterm.foreground,
                        borderColor: previewPreset.ui.border,
                        fontFamily: previewFontFamily,
                        fontSize: Math.min(
                          18,
                          Math.max(11, draft.font_size || 14)
                        ),
                      }}
                    >
                      <div
                        className="terminal-preview-header"
                        style={{
                          background: previewPreset.ui.bgSurface,
                          borderColor: previewPreset.ui.border,
                          color: previewPreset.ui.textPrimary,
                        }}
                      >
                        <span
                          style={{
                            color: previewPreset.ui.accent,
                            fontWeight: 700,
                          }}
                        >
                          SSH
                        </span>
                        <span>{previewPreset.name}</span>
                      </div>
                      <div className="terminal-preview-body">
                        <div>
                          <span style={{ color: previewPreset.xterm.green }}>
                            admin@prod-01
                          </span>
                          <span>:</span>
                          <span style={{ color: previewPreset.xterm.blue }}>
                            /var/log
                          </span>
                          <span>$ tail -n 2 app.log</span>
                        </div>
                        <div>
                          <span style={{ color: previewPreset.xterm.cyan }}>
                            [INFO]
                          </span>{' '}
                          <span>Server listening on :22</span>{' '}
                          <span style={{ color: previewPreset.xterm.yellow }}>
                            [WARN]
                          </span>{' '}
                          <span style={{ color: previewPreset.xterm.red }}>
                            [ERR]
                          </span>{' '}
                          <span
                            style={{
                              background:
                                previewPreset.xterm.selectionBackground,
                              padding: '0 4px',
                            }}
                          >
                            selected-text
                          </span>
                          <span
                            style={{
                              display: 'inline-block',
                              width: 7,
                              height: 14,
                              background: previewPreset.xterm.cursor,
                              marginLeft: 4,
                              verticalAlign: 'middle',
                            }}
                          />
                        </div>
                      </div>
                    </div>
                    {draft.theme !== settings.theme && (
                      <span style={{ fontSize: 12, color: 'var(--accent)' }}>
                        {t('previewPendingNotice', {
                          name: previewPreset.name,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            {activeTab === 'terminal' && (
              <>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-cursor-style"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'cursor-style'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldCursorStyle')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <div
                        className="cursor-style-options"
                        role="radiogroup"
                        aria-label={t('fieldCursorStyle')}
                      >
                        {(['block', 'underline', 'bar'] as const).map(
                          (styleId) => {
                            const label =
                              styleId === 'block'
                                ? 'Block'
                                : styleId === 'underline'
                                  ? 'Underline'
                                  : 'Bar';
                            const isSelected = draft.cursor_style === styleId;
                            return (
                              <button
                                key={styleId}
                                type="button"
                                role="radio"
                                aria-checked={isSelected}
                                className={`cursor-style-option ${
                                  isSelected ? 'active' : ''
                                }`}
                                onClick={() =>
                                  setDraft({ ...draft, cursor_style: styleId })
                                }
                              >
                                <span>{label}</span>
                                <span
                                  className={`cursor-preview-box ${
                                    draft.cursor_blink ? 'blink' : ''
                                  }`}
                                  aria-hidden="true"
                                >
                                  <span className="cursor-preview-char">a</span>
                                  <span
                                    className={`cursor-preview-glyph is-${styleId}`}
                                  />
                                </span>
                              </button>
                            );
                          }
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    id="setting-item-cursor-blink"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'cursor-blink'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('optCursorBlink')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.cursor_blink}
                        className={`obsidian-switch ${
                          draft.cursor_blink ? 'on' : ''
                        }`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            cursor_blink: !draft.cursor_blink,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-scrollback"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'scrollback' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldScrollback')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="number"
                        min={500}
                        max={100000}
                        step={500}
                        value={draft.scrollback}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            scrollback: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-line-height"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'line-height' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldLineHeight')}</div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="number"
                        min={1.0}
                        max={2.5}
                        step={0.1}
                        value={draft.line_height ?? 1.0}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            line_height: Number(e.target.value) || 1.0,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-terminal-padding"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'terminal-padding' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldTerminalPadding')}</div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="number"
                        min={0}
                        max={40}
                        step={1}
                        value={draft.terminal_padding ?? 6}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            terminal_padding: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-ctrl-cv"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'ctrl-cv' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name setting-name-with-tip">
                        <span>{t('fieldCtrlCV')}</span>
                        <SettingInfoTip text={t('fieldCtrlCVDesc')} />
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.ctrl_c_v_copy_paste !== false}
                        className={`obsidian-switch ${draft.ctrl_c_v_copy_paste !== false ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            ctrl_c_v_copy_paste: draft.ctrl_c_v_copy_paste === false,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-right-click-paste"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'right-click-paste' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('fieldRightClickPaste')}</div>
                      <div className="obsidian-setting-desc">
                        {t('fieldRightClickPasteDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.right_click_paste !== false}
                        aria-label={t('fieldRightClickPaste')}
                        className={`obsidian-switch ${draft.right_click_paste !== false ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            right_click_paste: draft.right_click_paste === false,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-task-progress"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'task-progress' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name setting-name-with-tip">
                        <span>{t('fieldTaskProgressDefault')}</span>
                        <SettingInfoTip text={t('fieldTaskProgressDefaultDesc')} />
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.task_progress_enabled !== false}
                        className={`obsidian-switch ${draft.task_progress_enabled !== false ? 'on' : ''}`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            task_progress_enabled: draft.task_progress_enabled === false,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'keybindings' && (
              <div id="setting-item-keybindings" className="obsidian-settings-group">
                <div className="obsidian-setting-row vertical">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div className="obsidian-setting-name setting-name-with-tip">
                      <span>{t('tabKeybindings')}</span>
                      <SettingInfoTip text={t('keybindingsDesc')} />
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => {
                        setKeybindError(null);
                        setDraft({ ...draft, shortcuts: { ...DEFAULT_SHORTCUTS_MAP } });
                      }}
                    >
                      {t('keybindingResetAllBtn')}
                    </button>
                  </div>
                  {keybindError && (
                    <div className="modal-error-banner" role="alert">
                      {keybindError}
                    </div>
                  )}
                  <div className="keybindings-list">
                    {SHORTCUT_CATEGORIES.map((category) => (
                      <section key={category} className="keybinding-group">
                        <h4 className="keybinding-group-title">
                          {t(SHORTCUT_CATEGORY_LABELS[category])}
                        </h4>
                        {SHORTCUT_ACTIONS.filter((a) => a.category === category).map(
                          renderShortcutRow
                        )}
                      </section>
                    ))}
                  </div>
                </div>

                <div
                  id="setting-item-custom-key-mappings"
                  className={`obsidian-setting-row vertical ${
                    highlightedSettingId === 'custom-key-mappings' ? 'highlighted' : ''
                  }`}
                >
                  <div className="custom-key-header">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">{t('customKeyTitle')}</div>
                      <div className="obsidian-setting-desc">{t('customKeyDesc')}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary custom-key-add"
                      onClick={addCustomMapping}
                    >
                      <Plus size={13} />
                      <span>{t('customKeyAddBtn')}</span>
                    </button>
                  </div>
                  {customMappings.length === 0 ? (
                    <div className="obsidian-setting-desc">{t('customKeyEmpty')}</div>
                  ) : (
                    customMappings.map((mapping) => {
                      const captureId = `${CUSTOM_CAPTURE_PREFIX}${mapping.id}`;
                      const isCapturing = capturingActionId === captureId;
                      return (
                        <div key={mapping.id} className="keybinding-row custom-key-row">
                          <button
                            type="button"
                            className={`keybinding-record-btn ${isCapturing ? 'recording' : ''}`}
                            onClick={() => {
                              setKeybindError(null);
                              setCapturingActionId(isCapturing ? null : captureId);
                            }}
                          >
                            {isCapturing
                              ? t('keybindingPressKeys')
                              : mapping.shortcut || t('customKeyRecord')}
                          </button>
                          <input
                            type="text"
                            className="custom-key-sequence"
                            value={mapping.sequence}
                            placeholder={t('customKeySequence')}
                            aria-label={t('customKeySequence')}
                            spellCheck={false}
                            autoComplete="off"
                            onChange={(e) =>
                              updateCustomMapping(mapping.id, { sequence: e.target.value })
                            }
                          />
                          <input
                            type="text"
                            value={mapping.label}
                            placeholder={t('customKeyLabel')}
                            aria-label={t('customKeyLabel')}
                            onChange={(e) =>
                              updateCustomMapping(mapping.id, { label: e.target.value })
                            }
                          />
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ padding: 4 }}
                            title={t('delete')}
                            aria-label={t('delete')}
                            onClick={() => removeCustomMapping(mapping.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {activeTab === 'security' && (
              <>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-master-password"
                    className={`obsidian-setting-row vertical ${
                      highlightedSettingId === 'master-password'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                      }}
                    >
                      <div className="obsidian-setting-info">
                        <div className="obsidian-setting-name">
                          {t('masterKeyModeTitle')}
                        </div>
                      </div>
                      <div className="obsidian-setting-control">
                        <span
                          className={`status-pill ${
                            masterPasswordEnabled ? 'on' : ''
                          }`}
                        >
                          {masterKeyMode === 'vault'
                            ? t('masterKeyModeVault')
                            : masterKeyMode === 'convenience'
                              ? t('masterKeyModeConvenience')
                              : t('masterKeyModeDefault')}
                        </span>
                        {masterKeyMode === 'vault' && mpMode === 'idle' && (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            onClick={() => {
                              setMpStatusMessage(null);
                              setMpError(null);
                              setMpMode('change');
                            }}
                          >
                            {t('changeMasterPwBtn')}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="master-key-mode-list">
                      {(
                        [
                          {
                            id: 'default' as MasterKeyMode,
                            label: t('masterKeyModeDefault'),
                            desc: t('masterKeyModeDefaultDesc'),
                          },
                          {
                            id: 'vault' as MasterKeyMode,
                            label: t('masterKeyModeVault'),
                            desc: t('masterKeyModeVaultDesc'),
                          },
                          {
                            id: 'convenience' as MasterKeyMode,
                            label: t('masterKeyModeConvenience'),
                            desc: t('masterKeyModeConvenienceDesc'),
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = masterKeyMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={mpBusy}
                            className={`master-key-mode-card ${
                              selected ? 'active' : ''
                            }`}
                            onClick={() => void handleSelectMasterKeyMode(opt.id)}
                          >
                            <div className="master-key-mode-radio" />
                            <div className="master-key-mode-body">
                              <div className="master-key-mode-title">
                                {opt.label}
                              </div>
                              <div className="master-key-mode-desc">
                                {opt.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {mpStatusMessage && (
                      <span style={{ fontSize: 12, color: 'var(--accent)' }}>
                        {mpStatusMessage}
                      </span>
                    )}

                    {(mpMode === 'enable' || mpMode === 'change') && (
                      <div className="form-grid" style={{ marginTop: 4 }}>
                        {mpMode === 'change' && (
                          <div className="form-field full">
                            <label>{t('currentMasterPwLabel')}</label>
                            <input
                              type="password"
                              value={mpCurrent}
                              onChange={(e) => setMpCurrent(e.target.value)}
                            />
                          </div>
                        )}
                        <div className="form-field">
                          <label>{t('newMasterPwLabel')}</label>
                          <input
                            type="password"
                            value={mpNew}
                            onChange={(e) => setMpNew(e.target.value)}
                          />
                        </div>
                        <div className="form-field">
                          <label>{t('confirmNewMasterPwLabel')}</label>
                          <input
                            type="password"
                            value={mpConfirm}
                            onChange={(e) => setMpConfirm(e.target.value)}
                          />
                        </div>
                        {mpError && (
                          <div className="form-field full">
                            <div className="modal-error-banner">{mpError}</div>
                          </div>
                        )}
                        <div
                          className="form-field full"
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'flex-end',
                            gap: 8,
                          }}
                        >
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={mpBusy}
                            onClick={closeMpForm}
                          >
                            {t('cancel')}
                          </button>
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={mpBusy}
                            onClick={() => void handleSaveMasterPassword()}
                          >
                            {mpBusy ? t('savingBtn') : t('applyMasterPwBtn')}
                          </button>
                        </div>
                      </div>
                    )}

                    {mpMode === 'disable' && (
                      <div className="form-grid" style={{ marginTop: 4 }}>
                        <div className="form-field full">
                          <label>{t('leaveVaultVerifyHint')}</label>
                          <input
                            type="password"
                            value={mpCurrent}
                            onChange={(e) => setMpCurrent(e.target.value)}
                          />
                        </div>
                        {mpError && (
                          <div className="form-field full">
                            <div className="modal-error-banner">{mpError}</div>
                          </div>
                        )}
                        <div
                          className="form-field full"
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'flex-end',
                            gap: 8,
                          }}
                        >
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={mpBusy}
                            onClick={closeMpForm}
                          >
                            {t('cancel')}
                          </button>
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={mpBusy}
                            onClick={() => void handleDisableMasterPassword()}
                          >
                            {mpBusy
                              ? t('processingBtn')
                              : t('confirmSwitchModeBtn')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div
                  id="setting-item-reset-sessions"
                  className={`danger-zone-card ${
                    highlightedSettingId === 'reset-sessions'
                      ? 'highlighted'
                      : ''
                  }`}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <strong style={{ color: 'var(--danger)' }}>
                      {t('dangerResetTitle')}
                    </strong>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {t('dangerResetDesc')}
                    </span>
                    {resetDoneMessage && (
                      <span style={{ fontSize: 12, color: 'var(--accent)' }}>
                        {resetDoneMessage}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn-danger"
                    style={{ flexShrink: 0 }}
                    onClick={() => {
                      setResetConfirmText('');
                      setResetModalOpen(true);
                    }}
                  >
                    {t('dangerResetBtn')}
                  </button>
                </div>
              </>
            )}

            {!isStoreManaged && activeTab === 'updates' && (
              <div className="obsidian-settings-group">
                <div
                  id="setting-item-updates"
                  className={`obsidian-setting-row vertical ${
                    highlightedSettingId === 'updates' ? 'highlighted' : ''
                  }`}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('updateCurrentVersionLabel')}: v
                        {updateResult?.current_version ??
                          (appVersion || '0.12.1')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                      disabled={updateChecking || updateInstalling}
                      onClick={() => void handleCheckUpdates()}
                    >
                      <RefreshCw size={13} />
                      <span>
                        {updateChecking
                          ? t('updateCheckingBtn')
                          : t('updateCheckBtn')}
                      </span>
                    </button>
                  </div>

                  {updateError && (
                    <div className="modal-error-banner">{updateError}</div>
                  )}

                  {updateResult && !updateResult.has_update && (
                    <div className="manual-tip" style={{ marginTop: 0 }}>
                      {t('updateUpToDateMsg', {
                        version: updateResult.current_version,
                      })}
                    </div>
                  )}

                  {updateResult && updateResult.has_update && (
                    <div className="update-available-card">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <div
                            style={{ fontWeight: 700, color: 'var(--accent)' }}
                          >
                            {t('updateAvailableTitle', {
                              version: updateResult.latest_version,
                            })}
                          </div>
                          <div
                            style={{ fontSize: 12, color: 'var(--text-muted)' }}
                          >
                            {t('updateLatestVersionLabel')}: v
                            {updateResult.latest_version}
                            {updateResult.asset_name
                              ? ` (${updateResult.asset_name})`
                              : ''}
                          </div>
                        </div>

                        {updateResult.download_url ? (
                          <button
                            type="button"
                            className="btn-primary"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                            }}
                            disabled={updateInstalling}
                            onClick={() => void handleInstallUpdate()}
                          >
                            <Download size={14} />
                            <span>
                              {updateInstalling
                                ? t('updateInstallingBtn')
                                : t('updateInstallBtn')}
                            </span>
                          </button>
                        ) : (
                          <div style={{ color: 'var(--danger)', fontSize: 12 }}>
                            {t('updateNoAssetErr')}
                          </div>
                        )}
                      </div>

                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {t('updateAutoCloseNotice')}
                      </div>

                      {updateResult.release_notes && (
                        <ReleaseNotesView notes={updateResult.release_notes} />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer settings-tab-footer">
          {savedNotice && (
            <span className="settings-saved-badge" role="status">
              {t('settingsSavedMsg')}
            </span>
          )}
          <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onClose?.()}
            >
              {t('close')}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void saveAndClose()}
            >
              {t('saveAndApply')}
            </button>
          </div>
        </div>
      </div>

      <CustomThemeModal
        open={customModalOpen}
        initialTemplate={editingCustomTheme}
        onClose={() => {
          setCustomModalOpen(false);
          setEditingCustomTheme(null);
        }}
        onSave={handleSaveCustomTemplate}
      />

      {resetDefaultsConfirmOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ssh-password-card">
            <div style={{ fontWeight: 600 }}>
              {t('resetDefaultsConfirmTitle')}
            </div>
            <div
              style={{
                fontSize: 12,
                color: 'var(--text-muted)',
                lineHeight: 1.5,
              }}
            >
              {t('resetDefaultsConfirmBody')}
            </div>
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setResetDefaultsConfirmOpen(false)}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleConfirmResetDefaults()}
              >
                {t('confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {resetModalOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ssh-password-card">
            <div style={{ fontWeight: 600, color: 'var(--danger)' }}>
              {t('dangerResetConfirmTitle')}
            </div>
            <div
              style={{
                fontSize: 12,
                color: 'var(--text-muted)',
                lineHeight: 1.5,
              }}
            >
              {t('dangerResetConfirmBody', { word: resetKeyword })}
            </div>
            <input
              type="text"
              className="ssh-password-input"
              placeholder={resetKeyword}
              autoFocus
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canConfirmReset) {
                  e.preventDefault();
                  void handleConfirmReset();
                }
              }}
            />
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                disabled={resetting}
                onClick={() => {
                  setResetModalOpen(false);
                  setResetConfirmText('');
                }}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={!canConfirmReset}
                onClick={() => void handleConfirmReset()}
              >
                {resetting ? t('resettingBtn') : t('confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

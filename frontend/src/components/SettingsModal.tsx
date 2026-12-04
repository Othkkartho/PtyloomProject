import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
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
  CustomThemeTemplate,
  SftpOpenMode,
  UpdateCheckResult,
} from '../types';
import {
  FONT_SIZE_PRESETS,
  extractPrimaryFontName,
  formatFontFamilyValue,
} from '../utils/fontUtils';
import { CustomThemeModal } from './CustomThemeModal';
import { SearchableComboBox } from './SearchableComboBox';

type SettingsTab = 'general' | 'appearance' | 'terminal' | 'security' | 'updates';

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
    id: 'sftp-open-mode',
    category: 'general',
    titleKey: 'fieldSftpOpenMode',
    descKey: 'fieldSftpOpenModeDesc',
    keywords: ['sftp', 'sidebar', 'tab', 'panel', 'explorer', '사이드바', '새 탭', '탭', '열기'],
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
    id: 'ligatures',
    category: 'appearance',
    titleKey: 'optLigatures',
    descKey: 'optLigaturesDesc',
    keywords: ['ligature', '합자'],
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
    id: 'copy-on-select',
    category: 'terminal',
    titleKey: 'optCopyOnSelect',
    descKey: 'optCopyOnSelectHint',
    keywords: ['mouse', 'copy', 'select', 'clipboard', '마우스', '복사'],
  },
  {
    id: 'right-click-paste',
    category: 'terminal',
    titleKey: 'optRightClickPaste',
    descKey: 'optRightClickPasteHint',
    keywords: ['mouse', 'paste', 'right-click', '우클릭', '붙여넣기'],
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
];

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

export const SettingsModal: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    settingsOpen,
    setSettingsOpen,
    settings,
    masterPasswordEnabled,
    systemFonts,
    systemFontsLoading,
    loadSystemFonts,
    updateSettings,
    resetTerminalSettings,
    setMasterPassword,
    disableMasterPassword,
    resetSavedSessions,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(
    null
  );
  const [draft, setDraft] = useState<AppSettings>(settings);

  const highlightTimerRef = useRef<number | undefined>(undefined);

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
    if (settingsOpen) {
      setDraft(settings);
      setActiveTab('general');
      setSearchQuery('');
      setHighlightedSettingId(null);
      setCustomModalOpen(false);
      setEditingCustomTheme(null);
      setResetDefaultsConfirmOpen(false);
      setResetDefaultsDone(false);
      setResetModalOpen(false);
      setResetConfirmText('');
      setResetDoneMessage(null);
      setMpMode('idle');
      setMpCurrent('');
      setMpNew('');
      setMpConfirm('');
      setMpError(null);
      setMpStatusMessage(null);
      setUpdateResult(null);
      setUpdateError(null);
      setUpdateChecking(false);
      setUpdateInstalling(false);
      void loadSystemFonts();
      void transport
        .getAppVersion()
        .then(setAppVersion)
        .catch(() => setAppVersion('0.7.0'));
    }
  }, [settingsOpen, settings, loadSystemFonts, transport]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (customModalOpen) return;
        if (resetDefaultsConfirmOpen) {
          setResetDefaultsConfirmOpen(false);
        } else if (resetModalOpen) {
          setResetModalOpen(false);
          setResetConfirmText('');
        } else if (searchQuery.trim()) {
          setSearchQuery('');
        } else {
          setSettingsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    settingsOpen,
    customModalOpen,
    resetDefaultsConfirmOpen,
    resetModalOpen,
    searchQuery,
    setSettingsOpen,
  ]);

  useEffect(() => {
    return () => window.clearTimeout(highlightTimerRef.current);
  }, []);

  const currentFontName = useMemo(
    () => extractPrimaryFontName(draft.font_family),
    [draft.font_family]
  );

  const fontComboOptions = useMemo(() => {
    const base = systemFonts.length > 0 ? systemFonts : [currentFontName];
    const seen = new Set(base.map((f) => f.toLowerCase()));
    const combined = seen.has(currentFontName.toLowerCase())
      ? base
      : [currentFontName, ...base];
    return combined.map((name) => ({ value: name, label: name }));
  }, [systemFonts, currentFontName]);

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

  const groupedSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const byCategory = new Map<
      SettingsTab,
      Array<SearchableSettingMeta & { title: string }>
    >();

    for (const item of SETTINGS_SEARCH_ITEMS) {
      const catMeta = SETTINGS_CATEGORIES.find((c) => c.id === item.category)!;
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

    return SETTINGS_CATEGORIES.filter((cat) => byCategory.has(cat.id)).map(
      (cat) => ({
        category: cat,
        items: byCategory.get(cat.id)!,
      })
    );
  }, [searchQuery, t]);

  if (!settingsOpen) return null;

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
    if (updateChecking || updateInstalling) return;
    setUpdateChecking(true);
    setUpdateError(null);
    try {
      const res = await transport.checkForUpdates();
      setUpdateResult(res);
    } catch (err: unknown) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (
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

  const handleSaveMasterPassword = async () => {
    setMpError(null);
    setMpStatusMessage(null);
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
      await setMasterPassword(mpNew, mpMode === 'change' ? mpCurrent : null);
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
      await disableMasterPassword(mpCurrent);
      closeMpForm();
      setMpStatusMessage(t('msgMasterPwDisabled'));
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
    const clampedFontSize = Math.min(
      48,
      Math.max(8, Number(draft.font_size) || 14)
    );
    await updateSettings({ ...draft, font_size: clampedFontSize });
    setSettingsOpen(false);
  };

  const hasSearch = searchQuery.trim().length > 0;

  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        style={{ width: 'min(880px, 95vw)', height: 'min(640px, 88vh)' }}
      >
        <div className="modal-header">
          <span>{t('settingsTitle')}</span>
          <button
            className="icon-btn"
            onClick={() => setSettingsOpen(false)}
            aria-label={t('close')}
          >
            <X size={16} />
          </button>
        </div>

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
                  {SETTINGS_CATEGORIES.map((cat) => {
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

          <div className="obsidian-settings-content">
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
                      <div className="obsidian-setting-desc">
                        {t('fieldLanguageDesc')}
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
                      <div className="obsidian-setting-desc">
                        {t('fieldCloseBehaviorDesc')}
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
                      <div className="obsidian-setting-name">
                        {t('fieldKeepaliveInterval')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('fieldKeepaliveIntervalDesc')}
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
                    id="setting-item-sftp-open-mode"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'sftp-open-mode'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldSftpOpenMode')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('fieldSftpOpenModeDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={draft.sftp_open_mode ?? 'sidebar'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            sftp_open_mode: e.target.value as SftpOpenMode,
                          })
                        }
                      >
                        <option value="sidebar">
                          {t('sftpOpenModeSidebar')}
                        </option>
                        <option value="tab">{t('sftpOpenModeTab')}</option>
                      </select>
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
                      <div className="obsidian-setting-desc">
                        {t('resetDefaultsRowDesc')}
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
                        <div className="obsidian-setting-desc">
                          {t('fieldFontDesc')}
                        </div>
                      </div>
                      <div
                        className="obsidian-setting-control"
                        style={{ width: 250 }}
                      >
                        <SearchableComboBox
                          options={fontComboOptions}
                          value={currentFontName}
                          displayLabel={currentFontName}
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
                        fontFamily: draft.font_family,
                        fontSize: Math.min(
                          22,
                          Math.max(11, draft.font_size || 14)
                        ),
                      }}
                    >
                      0123456789 ABCDEFG abcdefg != =&gt; -&gt; {'{}'} [] ()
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
                      <div className="obsidian-setting-desc">
                        {t('fieldFontSizeDesc')}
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

                  <div
                    id="setting-item-ligatures"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'ligatures' ? 'highlighted' : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('optLigatures')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('optLigaturesDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.ligatures}
                        className={`obsidian-switch ${
                          draft.ligatures ? 'on' : ''
                        }`}
                        onClick={() =>
                          setDraft({ ...draft, ligatures: !draft.ligatures })
                        }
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
                      <div className="obsidian-setting-desc">
                        {t('fieldColorTemplatesDesc')}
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
                        fontFamily: draft.font_family,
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
                      <div className="obsidian-setting-desc">
                        {t('fieldCursorStyleDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={draft.cursor_style}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            cursor_style: e.target
                              .value as AppSettings['cursor_style'],
                          })
                        }
                      >
                        <option value="block">Block</option>
                        <option value="underline">Underline</option>
                        <option value="bar">Bar</option>
                      </select>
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
                      <div className="obsidian-setting-desc">
                        {t('optCursorBlinkDesc')}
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
                      <div className="obsidian-setting-desc">
                        {t('fieldScrollbackDesc')}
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
                </div>

                <div className="obsidian-section-heading">
                  {t('mouseInteractionTitle')}
                </div>
                <div className="obsidian-settings-group">
                  <div
                    id="setting-item-copy-on-select"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'copy-on-select'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('optCopyOnSelect')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('optCopyOnSelectHint')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.copy_on_select}
                        className={`obsidian-switch ${
                          draft.copy_on_select ? 'on' : ''
                        }`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            copy_on_select: !draft.copy_on_select,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div
                    id="setting-item-right-click-paste"
                    className={`obsidian-setting-row ${
                      highlightedSettingId === 'right-click-paste'
                        ? 'highlighted'
                        : ''
                    }`}
                  >
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('optRightClickPaste')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('optRightClickPasteHint')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.right_click_paste}
                        className={`obsidian-switch ${
                          draft.right_click_paste ? 'on' : ''
                        }`}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            right_click_paste: !draft.right_click_paste,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </>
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
                          {t('masterPwLabel')}
                        </div>
                        <div className="obsidian-setting-desc">
                          {t('masterPwDesc')}
                        </div>
                      </div>
                      <div className="obsidian-setting-control">
                        <span
                          className={`status-pill ${
                            masterPasswordEnabled ? 'on' : ''
                          }`}
                        >
                          {masterPasswordEnabled
                            ? t('statusEnabled')
                            : t('statusDisabledDefault')}
                        </span>
                        {masterPasswordEnabled && mpMode === 'idle' && (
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
                        <button
                          type="button"
                          role="switch"
                          aria-checked={masterPasswordEnabled}
                          className={`obsidian-switch ${
                            masterPasswordEnabled ? 'on' : ''
                          }`}
                          onClick={() => {
                            setMpStatusMessage(null);
                            setMpError(null);
                            if (!masterPasswordEnabled) {
                              setMpMode(
                                mpMode === 'enable' ? 'idle' : 'enable'
                              );
                            } else {
                              setMpMode(
                                mpMode === 'disable' ? 'idle' : 'disable'
                              );
                            }
                          }}
                        />
                      </div>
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
                          <label>{t('disableMasterPwHint')}</label>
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
                            className="btn-danger"
                            disabled={mpBusy}
                            onClick={() => void handleDisableMasterPassword()}
                          >
                            {mpBusy
                              ? t('processingBtn')
                              : t('disableMasterPwBtn')}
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

            {activeTab === 'updates' && (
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
                          (appVersion || '0.6.0')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('updateSectionDesc')}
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
                        <div className="form-field">
                          <label>{t('updateReleaseNotesLabel')}</label>
                          <pre className="update-release-notes">
                            {updateResult.release_notes}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setSettingsOpen(false)}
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

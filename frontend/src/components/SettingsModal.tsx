import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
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
  UpdateCheckResult,
} from '../types';
import {
  FONT_SIZE_PRESETS,
  extractPrimaryFontName,
  formatFontFamilyValue,
} from '../utils/fontUtils';
import { CustomThemeModal } from './CustomThemeModal';
import { SearchableComboBox } from './SearchableComboBox';

type SettingsTab = 'general' | 'colors' | 'security' | 'updates';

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
  const [draft, setDraft] = useState<AppSettings>(settings);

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
        .catch(() => setAppVersion('0.5.0'));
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
    setSettingsOpen,
  ]);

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

  if (!settingsOpen) return null;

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
    const clampedFontSize = Math.min(48, Math.max(8, Number(draft.font_size) || 14));
    await updateSettings({ ...draft, font_size: clampedFontSize });
    setSettingsOpen(false);
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(740px, 100%)' }}>
        <div className="modal-header">
          <span>{t('settingsTitle')}</span>
          <button className="icon-btn" onClick={() => setSettingsOpen(false)}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            type="button"
            className={`settings-tab-btn ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            {t('tabGeneral')}
          </button>
          <button
            type="button"
            className={`settings-tab-btn ${activeTab === 'colors' ? 'active' : ''}`}
            onClick={() => setActiveTab('colors')}
          >
            {t('tabColors')}
          </button>
          <button
            type="button"
            className={`settings-tab-btn ${activeTab === 'security' ? 'active' : ''}`}
            onClick={() => setActiveTab('security')}
          >
            {t('tabSecurity')}
          </button>
          <button
            type="button"
            className={`settings-tab-btn ${activeTab === 'updates' ? 'active' : ''}`}
            onClick={() => setActiveTab('updates')}
          >
            {t('tabUpdates')}
          </button>
        </div>

        <div className="modal-body">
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
              <div className="form-grid">
                <div className="form-field">
                  <label>{t('fieldLanguage')}</label>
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

                <div className="form-field">
                  <label>{t('fieldFontSize')}</label>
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

                <div className="form-field full">
                  <label>{t('fieldFont')}</label>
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
                  <div
                    className="font-sample-preview"
                    style={{
                      fontFamily: draft.font_family,
                      fontSize: Math.min(22, Math.max(11, draft.font_size || 14)),
                    }}
                  >
                    0123456789 ABCDEFG abcdefg != =&gt; -&gt; {'{}'} [] ()
                  </div>
                </div>

                <div className="form-field">
                  <label>{t('fieldCursorStyle')}</label>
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

                <div className="form-field">
                  <label>{t('fieldScrollback')}</label>
                  <input
                    type="number"
                    min={500}
                    max={100000}
                    step={500}
                    value={draft.scrollback}
                    onChange={(e) =>
                      setDraft({ ...draft, scrollback: Number(e.target.value) })
                    }
                  />
                </div>

                <div className="form-field">
                  <label>{t('fieldCloseBehavior')}</label>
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

                <div className="form-field">
                  <label>{t('fieldKeepaliveInterval')}</label>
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
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {t('keepaliveIntervalHint')}
                  </span>
                </div>

                <div
                  className="form-field full"
                  style={{ flexDirection: 'row', gap: 18, flexWrap: 'wrap' }}
                >
                  <label
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <input
                      type="checkbox"
                      checked={draft.ligatures}
                      onChange={(e) =>
                        setDraft({ ...draft, ligatures: e.target.checked })
                      }
                    />
                    <span>{t('optLigatures')}</span>
                  </label>
                  <label
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <input
                      type="checkbox"
                      checked={draft.cursor_blink}
                      onChange={(e) =>
                        setDraft({ ...draft, cursor_blink: e.target.checked })
                      }
                    />
                    <span>{t('optCursorBlink')}</span>
                  </label>
                </div>
              </div>

              <div className="settings-section-card">
                <div className="settings-section-title">
                  {t('mouseInteractionTitle')}
                </div>
                <div className="toggle-row">
                  <div>
                    <div className="toggle-row-title">
                      {t('optCopyOnSelect')}
                    </div>
                    <div className="toggle-row-hint">
                      {t('optCopyOnSelectHint')}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.copy_on_select}
                    className={`switch-btn ${draft.copy_on_select ? 'on' : ''}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        copy_on_select: !draft.copy_on_select,
                      })
                    }
                  >
                    <span className="switch-knob" />
                    <span className="switch-label">
                      {draft.copy_on_select ? t('on') : t('off')}
                    </span>
                  </button>
                </div>

                <div className="toggle-row">
                  <div>
                    <div className="toggle-row-title">
                      {t('optRightClickPaste')}
                    </div>
                    <div className="toggle-row-hint">
                      {t('optRightClickPasteHint')}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.right_click_paste}
                    className={`switch-btn ${draft.right_click_paste ? 'on' : ''}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        right_click_paste: !draft.right_click_paste,
                      })
                    }
                  >
                    <span className="switch-knob" />
                    <span className="switch-label">
                      {draft.right_click_paste ? t('on') : t('off')}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'colors' && (
            <>
              <div className="form-field">
                <label>{t('builtInTemplatesLabel')}</label>
                <div className="theme-grid">
                  {THEME_PRESETS.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      className={`theme-card ${draft.theme === preset.id ? 'active' : ''}`}
                      onClick={() => setDraft({ ...draft, theme: preset.id })}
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
              </div>

              <div className="form-field">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <label>
                    {t('customTemplatesLabel', {
                      count: draft.custom_themes.length,
                    })}
                  </label>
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
                    disabled={draft.custom_themes.length >= MAX_CUSTOM_TEMPLATES}
                    title={
                      draft.custom_themes.length >= MAX_CUSTOM_TEMPLATES
                        ? t('customTemplateLimitReached')
                        : t('newCustomTemplateBtn')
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
                  <div className="theme-grid" style={{ marginTop: 4 }}>
                    {draft.custom_themes.map((tpl) => {
                      const preset = customTemplateToPreset(tpl);
                      return (
                        <div
                          key={tpl.id}
                          className={`theme-card custom-theme-card ${
                            draft.theme === tpl.id ? 'active' : ''
                          }`}
                          onClick={() => setDraft({ ...draft, theme: tpl.id })}
                          role="button"
                          tabIndex={0}
                        >
                          <div className="custom-theme-card-top">
                            <strong className="row-label">{tpl.name}</strong>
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
              </div>

              <div className="form-field">
                <label>{t('previewLabel')}</label>
                <div
                  className="terminal-preview-box"
                  style={{
                    background: previewPreset.xterm.background,
                    color: previewPreset.xterm.foreground,
                    borderColor: previewPreset.ui.border,
                    fontFamily: draft.font_family,
                    fontSize: Math.min(18, Math.max(11, draft.font_size || 14)),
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
                          background: previewPreset.xterm.selectionBackground,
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
                    {t('previewPendingNotice', { name: previewPreset.name })}
                  </span>
                )}
              </div>
            </>
          )}

          {activeTab === 'security' && (
            <>
              <div className="master-pw-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={masterPasswordEnabled}
                      onChange={(e) => {
                        setMpStatusMessage(null);
                        setMpError(null);
                        if (e.target.checked) {
                          setMpMode('enable');
                        } else if (masterPasswordEnabled) {
                          setMpMode('disable');
                        } else {
                          closeMpForm();
                        }
                      }}
                    />
                    <strong>{t('masterPwLabel')}</strong>
                  </label>
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <span
                      className={`status-pill ${masterPasswordEnabled ? 'on' : ''}`}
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
                        {mpBusy ? t('processingBtn') : t('disableMasterPwBtn')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="danger-zone-card">
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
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
            <div className="settings-section-card" style={{ gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {t('updateCurrentVersionLabel')}
                  </span>
                  <strong style={{ fontSize: 16 }}>
                    v{updateResult?.current_version ?? (appVersion || '0.5.0')}
                  </strong>
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  disabled={updateChecking || updateInstalling}
                  onClick={() => void handleCheckUpdates()}
                >
                  <RefreshCw size={13} />
                  <span>
                    {updateChecking ? t('updateCheckingBtn') : t('updateCheckBtn')}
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
                      <div style={{ fontWeight: 700, color: 'var(--accent)' }}>
                        {t('updateAvailableTitle', {
                          version: updateResult.latest_version,
                        })}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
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
          )}
        </div>

        <div
          className="modal-footer"
          style={{ justifyContent: 'space-between' }}
        >
          <button
            type="button"
            className="btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => setResetDefaultsConfirmOpen(true)}
          >
            <RotateCcw size={13} />
            <span>{t('resetDefaultsBtn')}</span>
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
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

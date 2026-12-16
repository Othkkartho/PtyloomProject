import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { THEME_PRESETS, presetToCustomTemplate } from '../themes/presets';
import type { CustomThemeTemplate } from '../types';

interface CustomThemeModalProps {
  open: boolean;
  initialTemplate: CustomThemeTemplate | null;
  onClose: () => void;
  onSave: (template: CustomThemeTemplate) => void;
}

const COLOR_FIELDS: Array<{
  key: keyof Pick<
    CustomThemeTemplate,
    | 'bg_base'
    | 'bg_surface'
    | 'bg_elevated'
    | 'border'
    | 'text_primary'
    | 'text_muted'
    | 'accent'
    | 'background'
    | 'foreground'
    | 'cursor'
    | 'selection_background'
    | 'red'
    | 'green'
    | 'yellow'
    | 'blue'
    | 'magenta'
    | 'cyan'
  >;
  group: 'ui' | 'term';
  labelKey:
    | 'colorBgBase'
    | 'colorBgSurface'
    | 'colorBgElevated'
    | 'colorBorder'
    | 'colorTextPrimary'
    | 'colorTextMuted'
    | 'colorAccent'
    | 'colorTermBg'
    | 'colorTermFg'
    | 'colorCursor'
    | 'colorSelection'
    | 'colorRed'
    | 'colorGreen'
    | 'colorYellow'
    | 'colorBlue'
    | 'colorMagenta'
    | 'colorCyan';
}> = [
  { key: 'bg_base', group: 'ui', labelKey: 'colorBgBase' },
  { key: 'bg_surface', group: 'ui', labelKey: 'colorBgSurface' },
  { key: 'bg_elevated', group: 'ui', labelKey: 'colorBgElevated' },
  { key: 'border', group: 'ui', labelKey: 'colorBorder' },
  { key: 'text_primary', group: 'ui', labelKey: 'colorTextPrimary' },
  { key: 'text_muted', group: 'ui', labelKey: 'colorTextMuted' },
  { key: 'accent', group: 'ui', labelKey: 'colorAccent' },
  { key: 'background', group: 'term', labelKey: 'colorTermBg' },
  { key: 'foreground', group: 'term', labelKey: 'colorTermFg' },
  { key: 'cursor', group: 'term', labelKey: 'colorCursor' },
  { key: 'selection_background', group: 'term', labelKey: 'colorSelection' },
  { key: 'red', group: 'term', labelKey: 'colorRed' },
  { key: 'green', group: 'term', labelKey: 'colorGreen' },
  { key: 'yellow', group: 'term', labelKey: 'colorYellow' },
  { key: 'blue', group: 'term', labelKey: 'colorBlue' },
  { key: 'magenta', group: 'term', labelKey: 'colorMagenta' },
  { key: 'cyan', group: 'term', labelKey: 'colorCyan' },
];

export const CustomThemeModal: React.FC<CustomThemeModalProps> = ({
  open,
  initialTemplate,
  onClose,
  onSave,
}) => {
  const { t } = useI18n();
  const [form, setForm] = useState<CustomThemeTemplate>(() =>
    presetToCustomTemplate(
      THEME_PRESETS.find((p) => p.id === 'tokyo-night') ?? THEME_PRESETS[0],
      `custom-${Date.now()}`,
      ''
    )
  );
  const [basePresetId, setBasePresetId] = useState('tokyo-night');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialTemplate) {
      setForm({ ...initialTemplate });
    } else {
      const base =
        THEME_PRESETS.find((p) => p.id === 'tokyo-night') ?? THEME_PRESETS[0];
      setBasePresetId(base.id);
      setForm(presetToCustomTemplate(base, `custom-${Date.now()}`, ''));
    }
  }, [open, initialTemplate]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleApplyBasePreset = (presetId: string) => {
    setBasePresetId(presetId);
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setForm((prev) => ({
      ...presetToCustomTemplate(preset, prev.id, prev.name),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = form.name.trim();
    if (!trimmed) {
      setError(t('errTemplateNameRequired'));
      return;
    }
    onSave({ ...form, name: trimmed });
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 130 }}
      onClick={(e) => e.stopPropagation()}
    >
      <form
        className="modal-card"
        style={{ width: 'min(720px, 100%)' }}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <span>
            {initialTemplate
              ? t('customTemplateModalEdit')
              : t('customTemplateModalNew')}
          </span>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid">
            <div className="form-field">
              <label>{t('customTemplateNameLabel')}</label>
              <input
                type="text"
                placeholder={t('customTemplateNamePlaceholder')}
                value={form.name}
                autoFocus
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value });
                  if (error) setError(null);
                }}
              />
            </div>

            <div className="form-field">
              <label>{t('customTemplateBaseLabel')}</label>
              <select
                value={basePresetId}
                onChange={(e) => handleApplyBasePreset(e.target.value)}
              >
                {THEME_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field full">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={form.is_light}
                  onChange={(e) =>
                    setForm({ ...form, is_light: e.target.checked })
                  }
                />
                <span>{t('customTemplateLightMode')}</span>
              </label>
            </div>
          </div>

          <div
            className="terminal-preview-box"
            style={{
              background: form.background,
              color: form.foreground,
              borderColor: form.border,
            }}
          >
            <div
              className="terminal-preview-header"
              style={{
                background: form.bg_surface,
                borderColor: form.border,
                color: form.text_primary,
              }}
            >
              <span style={{ color: form.accent, fontWeight: 700 }}>SSH</span>
              <span>{form.name.trim() || 'preview@ptyloom'}</span>
            </div>
            <div className="terminal-preview-body">
              <div>
                <span style={{ color: form.green }}>user@ptyloom</span>
                <span>:</span>
                <span style={{ color: form.blue }}>~/app</span>
                <span>$ ls -la</span>
              </div>
              <div>
                <span style={{ color: form.cyan }}>drwxr-xr-x</span>{' '}
                <span style={{ color: form.yellow }}>config.json</span>{' '}
                <span style={{ color: form.red }}>error.log</span>{' '}
                <span
                  style={{
                    background: form.selection_background,
                    padding: '0 3px',
                  }}
                >
                  selected
                </span>{' '}
                <span style={{ color: form.magenta }}>deploy.sh</span>
                <span
                  style={{
                    display: 'inline-block',
                    width: 7,
                    height: 13,
                    background: form.cursor,
                    marginLeft: 4,
                    verticalAlign: 'middle',
                  }}
                />
              </div>
            </div>
          </div>

          <div>
            <div className="settings-section-subtitle">
              {t('customTemplateUiColors')}
            </div>
            <div className="color-picker-grid">
              {COLOR_FIELDS.filter((f) => f.group === 'ui').map((field) => (
                <label key={field.key} className="color-picker-item">
                  <span>{t(field.labelKey)}</span>
                  <div className="color-picker-inputs">
                    <input
                      type="color"
                      value={form[field.key]}
                      onChange={(e) =>
                        setForm({ ...form, [field.key]: e.target.value })
                      }
                    />
                    <input
                      type="text"
                      value={form[field.key]}
                      onChange={(e) =>
                        setForm({ ...form, [field.key]: e.target.value })
                      }
                    />
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div>
            <div className="settings-section-subtitle">
              {t('customTemplateTermColors')}
            </div>
            <div className="color-picker-grid">
              {COLOR_FIELDS.filter((f) => f.group === 'term').map((field) => (
                <label key={field.key} className="color-picker-item">
                  <span>{t(field.labelKey)}</span>
                  <div className="color-picker-inputs">
                    <input
                      type="color"
                      value={form[field.key]}
                      onChange={(e) =>
                        setForm({ ...form, [field.key]: e.target.value })
                      }
                    />
                    <input
                      type="text"
                      value={form[field.key]}
                      onChange={(e) =>
                        setForm({ ...form, [field.key]: e.target.value })
                      }
                    />
                  </div>
                </label>
              ))}
            </div>
          </div>

          {error && <div className="modal-error-banner">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="submit" className="btn-primary">
            {t('save')}
          </button>
        </div>
      </form>
    </div>
  );
};

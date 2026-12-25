import React, { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { HighlightRule } from '../types';

export const HighlightRulesModal: React.FC = () => {
  const { t } = useI18n();
  const {
    highlightModalOpen,
    setHighlightModalOpen,
    settings,
    saveHighlightRules,
  } = useAppStore();

  const [rules, setRules] = useState<HighlightRule[]>([]);

  useEffect(() => {
    if (!highlightModalOpen) return;
    setRules(settings.highlight_rules ? [...settings.highlight_rules] : []);
  }, [highlightModalOpen, settings.highlight_rules]);

  if (!highlightModalOpen) return null;

  const addRule = () => {
    setRules((prev) => [
      ...prev,
      {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        keyword: '',
        is_regex: false,
        case_sensitive: false,
        foreground: '#facc15',
        background: '',
        enabled: true,
      },
    ]);
  };

  const updateRule = (id: string, patch: Partial<HighlightRule>) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    setRules((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSave = async () => {
    await saveHighlightRules(rules.filter((r) => r.keyword.trim().length > 0));
    setHighlightModalOpen(false);
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(640px, 95vw)' }}>
        <div className="modal-header">
          <span>{t('highlightEditTitle')}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setHighlightModalOpen(false)}
            aria-label={t('close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rules.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('highlightNoRules')}
            </div>
          ) : (
            <div className="highlight-rules-list">
              {rules.map((r) => (
                <div key={r.id} className="highlight-rule-row">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => updateRule(r.id, { enabled: e.target.checked })}
                  />
                  <input
                    type="text"
                    value={r.keyword}
                    placeholder={t('highlightKeywordPlaceholder')}
                    onChange={(e) => updateRule(r.id, { keyword: e.target.value })}
                    style={{ flex: 1, minWidth: 120 }}
                  />
                  <label className="highlight-flag">
                    <input
                      type="checkbox"
                      checked={r.is_regex}
                      onChange={(e) => updateRule(r.id, { is_regex: e.target.checked })}
                    />
                    <span>{t('highlightRegex')}</span>
                  </label>
                  <label className="highlight-flag">
                    <input
                      type="checkbox"
                      checked={r.case_sensitive}
                      onChange={(e) =>
                        updateRule(r.id, { case_sensitive: e.target.checked })
                      }
                    />
                    <span>{t('highlightCaseSensitive')}</span>
                  </label>
                  <label className="highlight-flag" title={t('highlightFg')}>
                    <input
                      type="checkbox"
                      checked={Boolean(r.foreground)}
                      onChange={(e) =>
                        updateRule(r.id, {
                          foreground: e.target.checked ? '#facc15' : '',
                        })
                      }
                    />
                    <input
                      type="color"
                      value={r.foreground || '#facc15'}
                      disabled={!r.foreground}
                      title={t('highlightFg')}
                      onChange={(e) => updateRule(r.id, { foreground: e.target.value })}
                      className="color-swatch-input"
                    />
                  </label>
                  <label className="highlight-flag" title={t('highlightBg')}>
                    <input
                      type="checkbox"
                      checked={Boolean(r.background)}
                      onChange={(e) =>
                        updateRule(r.id, {
                          background: e.target.checked ? '#3f3f46' : '',
                        })
                      }
                    />
                    <input
                      type="color"
                      value={r.background || '#3f3f46'}
                      disabled={!r.background}
                      title={t('highlightBg')}
                      onChange={(e) => updateRule(r.id, { background: e.target.value })}
                      className="color-swatch-input"
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn"
                    title={t('delete')}
                    onClick={() => removeRule(r.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn-secondary"
            style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            onClick={addRule}
          >
            <Plus size={14} />
            <span>{t('highlightAddRule')}</span>
          </button>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setHighlightModalOpen(false)}
          >
            {t('cancel')}
          </button>
          <button type="button" className="btn-primary" onClick={() => void handleSave()}>
            {t('saveAndApply')}
          </button>
        </div>
      </div>
    </div>
  );
};

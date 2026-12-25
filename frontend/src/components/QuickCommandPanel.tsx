import React, { useMemo, useState } from 'react';
import { Pencil, Play, Plus, Radio, Search, Terminal, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export const QuickCommandPanel: React.FC = () => {
  const { t } = useI18n();
  const {
    settings,
    openQuickCommandModal,
    deleteQuickCommand,
    runQuickCommand,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('__all__');
  const [targetMode, setTargetMode] = useState<'focused' | 'broadcast'>('focused');

  const commands = settings.quick_commands ?? [];
  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const c of commands) {
      if (c.group?.trim()) set.add(c.group.trim());
    }
    return Array.from(set).sort();
  }, [commands]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return commands.filter((c) => {
      if (groupFilter !== '__all__' && (c.group || 'General') !== groupFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q)
      );
    });
  }, [commands, query, groupFilter]);

  return (
    <div className="quick-cmd-panel">
      <div className="quick-cmd-panel-toolbar">
        <div className="quick-cmd-search">
          <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('quickCmdBarTitle')}
          />
        </div>
        <button
          type="button"
          className="btn-primary"
          style={{ padding: '4px 8px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}
          onClick={() => openQuickCommandModal(null)}
        >
          <Plus size={13} />
          <span>{t('quickCmdAddBtn')}</span>
        </button>
      </div>

      <div className="quick-cmd-panel-filters">
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          style={{ flex: 1, fontSize: 12, padding: '3px 6px' }}
        >
          <option value="__all__">{t('quickCmdAllGroups')}</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`mode-chip ${targetMode === 'broadcast' ? 'active' : ''}`}
          onClick={() =>
            setTargetMode((prev) => (prev === 'focused' ? 'broadcast' : 'focused'))
          }
        >
          {targetMode === 'broadcast' ? <Radio size={11} /> : <Terminal size={11} />}
          <span>
            {targetMode === 'broadcast'
              ? t('quickCmdTargetBroadcast')
              : t('quickCmdTargetFocused')}
          </span>
        </button>
      </div>

      <div className="quick-cmd-list">
        {filtered.length === 0 ? (
          <div className="quick-cmd-empty-box">{t('quickCmdEmpty')}</div>
        ) : (
          filtered.map((cmd) => (
            <div key={cmd.id} className="quick-cmd-card">
              <div className="quick-cmd-card-main">
                <div className="quick-cmd-card-title">
                  <span>{cmd.label}</span>
                  {cmd.group && <span className="proto-tag">{cmd.group}</span>}
                </div>
                <div className="quick-cmd-card-code">{cmd.command}</div>
                {cmd.description && (
                  <div className="quick-cmd-card-desc">{cmd.description}</div>
                )}
              </div>
              <div className="quick-cmd-card-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title={t('sendBtn')}
                  onClick={() => void runQuickCommand(cmd, targetMode)}
                >
                  <Play size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={t('edit')}
                  onClick={() => openQuickCommandModal(cmd)}
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={t('delete')}
                  onClick={() => void deleteQuickCommand(cmd.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

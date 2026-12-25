import React, { useMemo, useState } from 'react';
import { PanelLeftOpen, Plus, Radio, Terminal, Zap } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { formatQuickFolderOptions } from '../utils/quickCommandTree';

export const QuickCommandBar: React.FC = () => {
  const { t } = useI18n();
  const {
    settings,
    runQuickCommand,
    openQuickCommandModal,
    toggleView,
  } = useAppStore();

  const [selectedFolder, setSelectedFolder] = useState<string>('__all__');
  const [targetMode, setTargetMode] = useState<'focused' | 'broadcast'>('focused');

  const commands = settings.quick_commands ?? [];
  const folders = settings.quick_command_folders ?? [];
  const folderOptions = useMemo(() => formatQuickFolderOptions(folders), [folders]);

  if (!settings.show_quick_command_bar) return null;

  const visible =
    selectedFolder === '__all__'
      ? commands
      : selectedFolder === '__root__'
        ? commands.filter((c) => !c.folder_id)
        : commands.filter((c) => c.folder_id === selectedFolder);

  return (
    <div className="quick-cmd-bar" aria-label={t('quickCmdBarTitle')}>
      <div className="quick-cmd-bar-meta">
        <Zap size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <select
          className="quick-cmd-group-select"
          value={selectedFolder}
          onChange={(e) => setSelectedFolder(e.target.value)}
        >
          <option value="__all__">{t('quickCmdAllGroups')}</option>
          <option value="__root__">{t('quickCmdRootFolderOption')}</option>
          {folderOptions.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`mode-chip quick-cmd-target ${targetMode === 'broadcast' ? 'active' : ''}`}
          onClick={() =>
            setTargetMode((prev) => (prev === 'focused' ? 'broadcast' : 'focused'))
          }
          title={
            targetMode === 'broadcast'
              ? t('quickCmdTargetBroadcast')
              : t('quickCmdTargetFocused')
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

      <div className="quick-cmd-chips">
        {visible.length === 0 ? (
          <span className="quick-cmd-empty">{t('quickCmdEmpty')}</span>
        ) : (
          visible.map((cmd) => (
            <button
              key={cmd.id}
              type="button"
              className="quick-cmd-chip"
              title={cmd.description || cmd.command}
              onClick={() => void runQuickCommand(cmd, targetMode)}
            >
              {cmd.label}
            </button>
          ))
        )}
      </div>

      <div className="quick-cmd-bar-actions">
        <button
          type="button"
          className="icon-btn"
          style={{ padding: 4 }}
          title={t('quickCmdAddBtn')}
          onClick={() => openQuickCommandModal(null, selectedFolder.startsWith('__') ? null : selectedFolder)}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          style={{ padding: 4 }}
          title={t('quickCmdManageBtn')}
          onClick={() => toggleView('quick_commands')}
        >
          <PanelLeftOpen size={14} />
        </button>
      </div>
    </div>
  );
};

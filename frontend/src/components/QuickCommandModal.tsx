import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { formatQuickFolderOptions } from '../utils/quickCommandTree';

export const QuickCommandModal: React.FC = () => {
  const { t } = useI18n();
  const {
    settings,
    quickCommandModalOpen,
    editingQuickCommand,
    quickCommandDefaultFolderId,
    closeQuickCommandModal,
    saveQuickCommand,
  } = useAppStore();

  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const [folderId, setFolderId] = useState('');
  const [description, setDescription] = useState('');
  const [sendEnter, setSendEnter] = useState(true);

  const folders = settings.quick_command_folders ?? [];
  const folderOptions = useMemo(() => formatQuickFolderOptions(folders), [folders]);

  useEffect(() => {
    if (!quickCommandModalOpen) return;
    if (editingQuickCommand) {
      setLabel(editingQuickCommand.label);
      setCommand(editingQuickCommand.command);
      setFolderId(editingQuickCommand.folder_id ?? '');
      setDescription(editingQuickCommand.description || '');
      setSendEnter(editingQuickCommand.send_enter);
    } else {
      setLabel('');
      setCommand('');
      setFolderId(quickCommandDefaultFolderId ?? '');
      setDescription('');
      setSendEnter(true);
    }
  }, [quickCommandModalOpen, editingQuickCommand, quickCommandDefaultFolderId]);

  useEffect(() => {
    if (!quickCommandModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeQuickCommandModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickCommandModalOpen, closeQuickCommandModal]);

  if (!quickCommandModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !command) return;
    const selectedFolder = folderId ? folders.find((f) => f.id === folderId) : null;
    await saveQuickCommand({
      id: editingQuickCommand?.id ?? `qc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: label.trim(),
      command,
      group: selectedFolder ? selectedFolder.name : 'General',
      folder_id: selectedFolder ? selectedFolder.id : null,
      sort_order: editingQuickCommand?.sort_order ?? (settings.quick_commands?.length ?? 0),
      description: description.trim(),
      send_enter: sendEnter,
    });
  };

  return (
    <div className="modal-backdrop">
      <form
        className="modal-card"
        style={{ width: 'min(480px, 94vw)' }}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div className="modal-header">
          <span>
            {editingQuickCommand
              ? t('quickCmdModalEditTitle')
              : t('quickCmdModalAddTitle')}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={closeQuickCommandModal}
            aria-label={t('close')}
          >
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="form-field">
            <span>{t('quickCmdLabelField')}</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              autoFocus
              required
            />
          </label>
          <label className="form-field">
            <span>{t('quickCmdCommandField')}</span>
            <textarea
              rows={3}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              style={{ fontFamily: 'monospace', fontSize: 12 }}
              required
            />
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {t('quickCmdCommandHint')}
            </span>
          </label>
          <div style={{ display: 'flex', gap: 10 }}>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('quickCmdFolderField')}</span>
              <select
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
              >
                <option value="">{t('quickCmdRootFolderOption')}</option>
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('quickCmdDescField')}</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={sendEnter}
              onChange={(e) => setSendEnter(e.target.checked)}
            />
            <span>{t('quickCmdSendEnter')}</span>
          </label>
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={closeQuickCommandModal}
          >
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

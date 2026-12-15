import React, { useEffect, useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import type { AppSettings, SessionId, SftpWindowMeta } from '../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { SftpDrawer } from './SftpDrawer';

function applyThemeCssVars(settings: AppSettings): void {
  const preset = getThemePreset(settings.theme, settings.custom_themes);
  const root = document.documentElement.style;
  root.colorScheme = preset.isLight ? 'light' : 'dark';
  root.setProperty('--bg-base', preset.ui.bgBase);
  root.setProperty('--bg-surface', preset.ui.bgSurface);
  root.setProperty('--bg-elevated', preset.ui.bgElevated);
  root.setProperty('--border-color', preset.ui.border);
  root.setProperty('--text-primary', preset.ui.textPrimary);
  root.setProperty('--text-muted', preset.ui.textMuted);
  root.setProperty('--accent', preset.ui.accent);
  root.setProperty('--accent-text', preset.ui.accentText);
  root.setProperty('--broadcast', preset.ui.broadcast);
  root.setProperty('--danger', preset.ui.danger);
  root.setProperty('--scrollbar-track', 'transparent');
  root.setProperty(
    '--scrollbar-thumb',
    preset.isLight ? 'rgba(31, 35, 40, 0.24)' : 'rgba(205, 214, 244, 0.22)'
  );
  root.setProperty(
    '--scrollbar-thumb-hover',
    preset.isLight ? 'rgba(31, 35, 40, 0.42)' : 'rgba(205, 214, 244, 0.38)'
  );
}

interface SftpWindowAppProps {
  sessionId: SessionId;
}

export const SftpWindowApp: React.FC<SftpWindowAppProps> = ({ sessionId }) => {
  const transport = useAppStore((s) => s.transport);
  const settings = useAppStore((s) => s.settings);
  const [meta, setMeta] = useState<SftpWindowMeta | null>(null);
  const [sessionClosed, setSessionClosed] = useState(false);

  useEffect(() => {
    void transport
      .getSettings()
      .then((loaded) => {
        useAppStore.setState({ settings: loaded });
        applyThemeCssVars(loaded);
      })
      .catch(() => applyThemeCssVars(settings));

    void transport
      .getSftpWindowMeta(sessionId)
      .then((m) => setMeta(m))
      .catch(() => {});
  }, [sessionId, transport]);

  useEffect(() => {
    applyThemeCssVars(settings);
  }, [settings]);

  useEffect(() => {
    let cleanupSettings: (() => void) | undefined;
    let cleanupClosed: (() => void) | undefined;

    if (transport.onSettingsUpdated) {
      void transport
        .onSettingsUpdated((nextSettings) => {
          useAppStore.setState({ settings: nextSettings });
          applyThemeCssVars(nextSettings);
        })
        .then((fn) => {
          cleanupSettings = fn;
        });
    }

    if (transport.onSftpSessionClosed) {
      void transport
        .onSftpSessionClosed((closedId) => {
          if (closedId === sessionId) {
            setSessionClosed(true);
          }
        })
        .then((fn) => {
          cleanupClosed = fn;
        });
    }

    return () => {
      cleanupSettings?.();
      cleanupClosed?.();
    };
  }, [sessionId, transport]);

  return (
    <div className="sftp-standalone-shell">
      <SftpDrawer
        standaloneSessionId={sessionId}
        standaloneTitle={meta?.title}
        standaloneInitialCwd={meta?.initial_cwd}
        standaloneSessionClosed={sessionClosed}
      />
      <ConfirmDeleteModal />
    </div>
  );
};

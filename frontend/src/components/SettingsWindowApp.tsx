import React, { useCallback, useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import iconDark from '../assets/icon-dark.png';
import iconLight from '../assets/icon-light.png';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import type { AppSettings } from '../types';
import { sanitizeShortcuts } from '../utils/keybindings';
import { isPrimaryModifier } from '../utils/platform';
import { SettingsView } from './SettingsModal';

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
  let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!iconLink) {
    iconLink = document.createElement('link');
    iconLink.rel = 'icon';
    iconLink.type = 'image/png';
    document.head.appendChild(iconLink);
  }
  iconLink.href = preset.isLight ? iconLight : iconDark;
}

function setWindowTitleSafe(settings: AppSettings): void {
  const title =
    settings.language === 'ko'
      ? 'Ptyloom — 터미널 설정'
      : 'Ptyloom — Terminal Settings';
  document.title = title;
  try {
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  } catch {
    // Non-Tauri browser preview environment
  }
}

export const SettingsWindowApp: React.FC = () => {
  const { transport, settings } = useAppStore();
  const [ready, setReady] = useState(false);

  const closeWindow = useCallback(() => {
    if (transport.closeCurrentWindow) {
      void transport.closeCurrentWindow().catch(() => {
        try {
          void getCurrentWindow()
            .close()
            .catch(() => {
              window.close();
            });
        } catch {
          window.close();
        }
      });
      return;
    }
    try {
      void getCurrentWindow()
        .close()
        .catch(() => {
          window.close();
        });
    } catch {
      window.close();
    }
  }, [transport]);

  useEffect(() => {
    let active = true;
    let cleanupSettings: (() => void) | undefined;

    const bootstrap = async () => {
      try {
        const [loadedSettings, mpStatus, storeManaged] = await Promise.all([
          transport.getSettings(),
          transport.getMasterPasswordStatus(),
          transport.isStoreManagedInstall().catch(() => false),
        ]);
        if (!active) return;
        const sanitizedSettings: AppSettings = {
          ...loadedSettings,
          shortcuts: sanitizeShortcuts(loadedSettings.shortcuts),
        };
        useAppStore.setState({
          settings: sanitizedSettings,
          masterPasswordEnabled: mpStatus.enabled,
          masterKeyMode: mpStatus.mode,
          isStoreManaged: storeManaged,
        });
        applyThemeCssVars(sanitizedSettings);
        setWindowTitleSafe(sanitizedSettings);
      } catch (err) {
        console.error('SettingsWindow bootstrap failed:', err);
      } finally {
        if (active) setReady(true);
      }
    };

    void bootstrap();

    if (transport.onSettingsUpdated) {
      void transport
        .onSettingsUpdated((nextSettings) => {
          const sanitizedNext: AppSettings = {
            ...nextSettings,
            shortcuts: sanitizeShortcuts(nextSettings.shortcuts),
          };
          useAppStore.setState({ settings: sanitizedNext });
          applyThemeCssVars(sanitizedNext);
          setWindowTitleSafe(sanitizedNext);
          void transport
            .getMasterPasswordStatus()
            .then((mpStatus) => {
              useAppStore.setState({
                masterPasswordEnabled: mpStatus.enabled,
                masterKeyMode: mpStatus.mode,
              });
            })
            .catch(() => {});
        })
        .then((fn) => {
          cleanupSettings = fn;
        });
    }

    return () => {
      active = false;
      cleanupSettings?.();
    };
  }, [transport]);

  useEffect(() => {
    applyThemeCssVars(settings);
    setWindowTitleSafe(settings);
  }, [settings]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (useAppStore.getState().keybindCapturing) return;
      if (
        isPrimaryModifier(e) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'w'
      ) {
        e.preventDefault();
        closeWindow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeWindow]);

  return (
    <div className="settings-window-root">
      {ready ? <SettingsView standaloneWindow onClose={closeWindow} /> : null}
    </div>
  );
};

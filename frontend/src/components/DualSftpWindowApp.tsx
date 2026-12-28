import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { getThemePreset } from '../themes/presets';
import type {
  AppSettings,
  DualSftpWindowMeta,
  SftpTabItem,
} from '../types';
import { isPrimaryModifier } from '../utils/platform';
import {
  bookmarkSupportsSavedPassword,
  isAuthenticationError,
  shouldAutoSaveBookmarkPassword,
} from '../utils/authUtils';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { SftpTabView } from './SftpTabView';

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

interface DualSftpWindowAppProps {
  windowId: string;
}

export const DualSftpWindowApp: React.FC<DualSftpWindowAppProps> = ({
  windowId,
}) => {
  const { t } = useI18n();
  const transport = useAppStore((s) => s.transport);
  const settings = useAppStore((s) => s.settings);

  const [meta, setMeta] = useState<DualSftpWindowMeta | null>(null);
  const [tab, setTab] = useState<SftpTabItem | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [connectingPw, setConnectingPw] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const connectEpochRef = useRef(0);
  const authRetryRef = useRef(false);

  const connectWithMeta = useCallback(
    async (nextMeta: DualSftpWindowMeta, passwordOverride?: string) => {
      const epoch = ++connectEpochRef.current;
      setTab({
        kind: 'sftp',
        id: nextMeta.window_id,
        title: `SFTP · ${nextMeta.bookmark_name}`,
        bookmarkId: nextMeta.bookmark_id,
        bookmarkName: nextMeta.bookmark_name,
        hostLabel: nextMeta.host_label,
        sessionId: nextMeta.session_id,
        status: nextMeta.session_id !== null ? 'connected' : 'connecting',
        initialRemotePath: nextMeta.initial_cwd ?? null,
      });

      if (nextMeta.session_id !== null) {
        return;
      }

      try {
        const sid = await transport.createSftpSession(
          nextMeta.bookmark_id,
          passwordOverride ?? null
        );
        if (connectEpochRef.current !== epoch) {
          void transport.close(sid);
          return;
        }
        await transport.setDualSftpWindowSession(windowId, sid);
        setMeta((prev) => (prev ? { ...prev, session_id: sid } : prev));
        setTab((prev) =>
          prev
            ? {
                ...prev,
                sessionId: sid,
                status: 'connected',
                errorMessage: undefined,
              }
            : prev
        );
      } catch (err: unknown) {
        if (connectEpochRef.current !== epoch) return;
        const message = err instanceof Error ? err.message : String(err);
        setTab((prev) =>
          prev
            ? {
                ...prev,
                sessionId: null,
                status: 'error',
                errorMessage: message,
              }
            : prev
        );
        if (isAuthenticationError(message)) {
          try {
            const tree = await transport.listBookmarkTree();
            const bm = tree.bookmarks.find((b) => b.id === nextMeta.bookmark_id);
            if (bm && bookmarkSupportsSavedPassword(bm)) {
              authRetryRef.current = true;
              setPasswordInput('');
              setPasswordError(message);
              setPasswordModalOpen(true);
            }
          } catch (lookupErr) {
            console.warn('Failed to inspect bookmark for auth retry:', lookupErr);
          }
        }
      }
    },
    [transport, windowId]
  );

  useEffect(() => {
    void transport
      .getSettings()
      .then((loaded) => {
        useAppStore.setState({ settings: loaded });
        applyThemeCssVars(loaded);
      })
      .catch(() => applyThemeCssVars(settings));

    void transport
      .getDualSftpWindowMeta(windowId)
      .then((loadedMeta) => {
        if (!loadedMeta) return;
        setMeta(loadedMeta);
        void connectWithMeta(loadedMeta);
      })
      .catch(() => {});
  }, [windowId, transport, connectWithMeta]);

  useEffect(() => {
    applyThemeCssVars(settings);
  }, [settings]);

  useEffect(() => {
    let cleanupSettings: (() => void) | undefined;
    let cleanupMeta: (() => void) | undefined;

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

    if (transport.onDualSftpMetaUpdated) {
      void transport
        .onDualSftpMetaUpdated((nextMeta) => {
          if (nextMeta.window_id !== windowId) return;
          setMeta(nextMeta);
          void connectWithMeta(nextMeta);
        })
        .then((fn) => {
          cleanupMeta = fn;
        });
    }

    return () => {
      cleanupSettings?.();
      cleanupMeta?.();
    };
  }, [windowId, transport, connectWithMeta]);

  // Ctrl+W (Windows) / Cmd+W (macOS) closes this standalone SFTP window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (
        isPrimaryModifier(e) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toUpperCase() === 'W'
      ) {
        e.preventDefault();
        e.stopPropagation();
        void getCurrentWindow().close();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    if (!passwordModalOpen) return;
    const timer = window.setTimeout(() => passwordInputRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        authRetryRef.current = false;
        setPasswordModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [passwordModalOpen]);

  const handleReconnect = useCallback(async () => {
    if (!meta) return;
    if (tab?.sessionId !== null && tab?.sessionId !== undefined) {
      void transport.close(tab.sessionId);
      await transport.setDualSftpWindowSession(windowId, null);
    }
    if (meta.needs_password_prompt) {
      setPasswordInput('');
      setPasswordError(null);
      setPasswordModalOpen(true);
      return;
    }
    await connectWithMeta({ ...meta, session_id: null });
  }, [meta, tab?.sessionId, transport, windowId, connectWithMeta]);

  const handleConfirmReconnectPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meta || connectingPw) return;
    setPasswordError(null);
    setConnectingPw(true);
    try {
      const sid = await transport.createSftpSession(
        meta.bookmark_id,
        passwordInput
      );
      let nextNeedsPrompt = meta.needs_password_prompt;
      const shouldOverwrite = authRetryRef.current;
      if ((meta.needs_password_prompt || shouldOverwrite) && passwordInput.length > 0) {
        try {
          const tree = await transport.listBookmarkTree();
          const bm = tree.bookmarks.find((b) => b.id === meta.bookmark_id);
          if (
            bm &&
            shouldAutoSaveBookmarkPassword(
              bm,
              passwordInput,
              true,
              shouldOverwrite
            )
          ) {
            await transport.upsertBookmark(
              { ...bm, auth_type: 'password' },
              passwordInput
            );
            nextNeedsPrompt = false;
          }
        } catch (saveErr) {
          console.warn('Auto-saving bookmark password from SFTP window failed:', saveErr);
        }
      }
      authRetryRef.current = false;
      await transport.setDualSftpWindowSession(windowId, sid);
      setMeta((prev) =>
        prev
          ? { ...prev, session_id: sid, needs_password_prompt: nextNeedsPrompt }
          : prev
      );
      setTab((prev) =>
        prev
          ? {
              ...prev,
              sessionId: sid,
              status: 'connected',
              errorMessage: undefined,
            }
          : prev
      );
      setPasswordModalOpen(false);
    } catch (err: unknown) {
      setPasswordError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectingPw(false);
    }
  };

  return (
    <div className="sftp-standalone-shell">
      {tab ? (
        <SftpTabView tab={tab} onReconnect={handleReconnect} />
      ) : (
        <div className="empty-state">
          {t('sftpConnectingStatus', { protocol: 'SFTP' })}
        </div>
      )}

      {passwordModalOpen && meta && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!connectingPw) {
              authRetryRef.current = false;
              setPasswordModalOpen(false);
            }
          }}
        >
          <form
            className="ssh-password-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleConfirmReconnectPassword(e)}
          >
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {t('bookmarkPasswordTitle', { name: meta.bookmark_name })}
            </div>
            {authRetryRef.current && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {t('authRetryPromptHint')}
              </div>
            )}
            <input
              ref={passwordInputRef}
              type="password"
              className="ssh-password-input"
              placeholder={t('passwordPromptPlaceholder', {
                target: meta.host_label,
              })}
              value={passwordInput}
              onChange={(e) => {
                setPasswordInput(e.target.value);
                if (passwordError) setPasswordError(null);
              }}
            />
            {passwordError && (
              <div className="modal-error-banner" role="alert">
                {passwordError}
              </div>
            )}
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                type="button"
                className="btn-secondary"
                disabled={connectingPw}
                onClick={() => {
                  authRetryRef.current = false;
                  setPasswordModalOpen(false);
                }}
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={connectingPw}
              >
                {connectingPw ? t('connecting') : t('ok')}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDeleteModal />
    </div>
  );
};

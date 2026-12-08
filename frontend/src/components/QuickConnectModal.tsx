import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, Server, Terminal, X } from 'lucide-react';
import {
  DEFAULT_ENCODING,
  ENCODING_OPTIONS,
  getEncodingLabel,
} from '../constants/encodings';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Bookmark, ProtocolType, SessionConfig, SshAuthType } from '../types';
import { FolderPicker } from './FolderPicker';

type SessionSettingsTab = 'connection' | 'auth' | 'terminal';

export const QuickConnectModal: React.FC = () => {
  const { language, t } = useI18n();
  const {
    transport,
    settings,
    quickConnectOpen,
    editingBookmark,
    quickConnectDefaultFolderId,
    saveFromPaneDraft,
    bookmarkTree,
    closeQuickConnect,
    openSessionTab,
    saveBookmark,
    linkPaneToBookmark,
  } = useAppStore();

  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const [activeSection, setActiveSection] =
    useState<SessionSettingsTab>('connection');
  const [protocol, setProtocol] = useState<ProtocolType>('ssh');
  const [name, setName] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState(22);
  const [username, setUsername] = useState('root');
  const [authType, setAuthType] = useState<SshAuthType>('password');
  const [password, setPassword] = useState('');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [shell, setShell] = useState('');
  const [cwd, setCwd] = useState('');
  const [serialPort, setSerialPort] = useState('');
  const [baudRate, setBaudRate] = useState(115200);
  const [encoding, setEncoding] = useState(DEFAULT_ENCODING);
  const [startupCommand, setStartupCommand] = useState('');
  const [keepaliveInterval, setKeepaliveInterval] = useState('');
  const [serialPorts, setSerialPorts] = useState<string[]>([]);
  const [saveToBookmarks, setSaveToBookmarks] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [pendingForceSave, setPendingForceSave] = useState<{
    bm: Bookmark;
    password?: string;
    reason: string;
  } | null>(null);

  useEffect(() => {
    if (!quickConnectOpen) return;
    setActiveSection('connection');
    setErrorMessage(null);
    setTesting(false);
    setPendingForceSave(null);
    void transport
      .listSerialPorts()
      .then((ports) => {
        setSerialPorts(ports);
        if (ports.length > 0 && !serialPort) setSerialPort(ports[0]);
      })
      .catch(() => setSerialPorts([]));

    const globalKeepalive = settings.keepalive_interval_secs ?? 0;

    if (editingBookmark) {
      setProtocol(editingBookmark.protocol);
      setName(editingBookmark.name);
      setFolderId(editingBookmark.folder_id ?? '');
      setHost(editingBookmark.host ?? '127.0.0.1');
      setPort(
        editingBookmark.port ?? (editingBookmark.protocol === 'telnet' ? 23 : 22)
      );
      setUsername(editingBookmark.username ?? '');
      setAuthType(editingBookmark.auth_type ?? 'password');
      setKeyPath(editingBookmark.key_path ?? '~/.ssh/id_ed25519');
      setShell(editingBookmark.shell ?? '');
      setCwd(editingBookmark.cwd ?? '');
      setSerialPort(editingBookmark.serial_port ?? '');
      setBaudRate(editingBookmark.baud_rate ?? 115200);
      setEncoding(editingBookmark.encoding ?? DEFAULT_ENCODING);
      setStartupCommand(editingBookmark.startup_command ?? '');
      setKeepaliveInterval(
        editingBookmark.keepalive_interval_secs !== null &&
          editingBookmark.keepalive_interval_secs !== undefined
          ? String(editingBookmark.keepalive_interval_secs)
          : ''
      );
      setPassword('');
      setSaveToBookmarks(true);
    } else if (saveFromPaneDraft) {
      setProtocol(saveFromPaneDraft.protocol);
      setName(saveFromPaneDraft.name);
      setFolderId('');
      setHost(saveFromPaneDraft.host ?? '127.0.0.1');
      setPort(
        saveFromPaneDraft.port ??
          (saveFromPaneDraft.protocol === 'telnet' ? 23 : 22)
      );
      setUsername(saveFromPaneDraft.username ?? '');
      setAuthType('password');
      setKeyPath('~/.ssh/id_ed25519');
      setShell(saveFromPaneDraft.shell ?? '');
      setCwd(saveFromPaneDraft.cwd ?? '');
      setSerialPort(saveFromPaneDraft.serial_port ?? '');
      setBaudRate(saveFromPaneDraft.baud_rate ?? 115200);
      setEncoding(saveFromPaneDraft.encoding ?? DEFAULT_ENCODING);
      setStartupCommand(saveFromPaneDraft.startup_command ?? '');
      setKeepaliveInterval(
        saveFromPaneDraft.keepalive_interval_secs !== undefined
          ? String(saveFromPaneDraft.keepalive_interval_secs)
          : String(globalKeepalive)
      );
      setPassword('');
      setSaveToBookmarks(true);
      if (saveFromPaneDraft.protocol === 'ssh') {
        setActiveSection('auth');
        window.setTimeout(() => passwordInputRef.current?.focus(), 30);
      }
    } else {
      setProtocol('ssh');
      setName('');
      setFolderId(quickConnectDefaultFolderId ?? '');
      setHost('127.0.0.1');
      setPort(22);
      setUsername('root');
      setAuthType('password');
      setKeyPath('~/.ssh/id_ed25519');
      setShell('');
      setCwd('');
      setEncoding(DEFAULT_ENCODING);
      setStartupCommand('');
      setKeepaliveInterval(String(globalKeepalive));
      setPassword('');
      setSaveToBookmarks(true);
    }
  }, [
    quickConnectOpen,
    editingBookmark,
    saveFromPaneDraft,
    quickConnectDefaultFolderId,
    settings.keepalive_interval_secs,
    transport,
  ]);

  useEffect(() => {
    if (protocol !== 'ssh' && activeSection === 'auth') {
      setActiveSection('connection');
    }
  }, [protocol, activeSection]);

  useEffect(() => {
    if (!quickConnectOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (pendingForceSave) {
          setPendingForceSave(null);
        } else {
          closeQuickConnect();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickConnectOpen, pendingForceSave, closeQuickConnect]);

  if (!quickConnectOpen) return null;

  const parsedStartupCmd = startupCommand.trim() ? startupCommand.trim() : null;
  const parsedKeepalive: number | null =
    keepaliveInterval.trim() === ''
      ? null
      : Math.max(0, Math.floor(Number(keepaliveInterval) || 0));

  const buildConfig = (): SessionConfig => {
    const size = { cols: 100, rows: 30 };
    if (protocol === 'local_pty') {
      return {
        protocol: 'local_pty',
        shell: shell.trim() || undefined,
        cwd: cwd.trim() || undefined,
        size,
        encoding,
        startup_command: parsedStartupCmd,
        keepalive_interval_secs: parsedKeepalive,
      };
    }
    if (protocol === 'ssh') {
      return {
        protocol: 'ssh',
        host: host.trim() || '127.0.0.1',
        port: Number(port) || 22,
        username: username.trim() || 'root',
        auth:
          authType === 'none'
            ? { auth_type: 'none' }
            : authType === 'password'
              ? { auth_type: 'password', password }
              : {
                  auth_type: 'private_key',
                  key_path: keyPath.trim(),
                  passphrase: password || undefined,
                },
        size,
        encoding,
        startup_command: parsedStartupCmd,
        keepalive_interval_secs: parsedKeepalive,
      };
    }
    if (protocol === 'serial') {
      return {
        protocol: 'serial',
        port_name: serialPort.trim(),
        baud_rate: Number(baudRate) || 115200,
        encoding,
        startup_command: parsedStartupCmd,
        keepalive_interval_secs: parsedKeepalive,
      };
    }
    return {
      protocol: 'telnet',
      host: host.trim(),
      port: Number(port) || 23,
      size,
      encoding,
      startup_command: parsedStartupCmd,
      keepalive_interval_secs: parsedKeepalive,
    };
  };

  const handleSubmit = async (connectNow: boolean) => {
    if (testing) return;
    setErrorMessage(null);

    if ((protocol === 'ssh' || protocol === 'telnet') && !host.trim()) {
      setActiveSection('connection');
      setErrorMessage(t('errEnterHost'));
      return;
    }
    if (protocol === 'serial' && !serialPort.trim()) {
      setActiveSection('connection');
      setErrorMessage(t('errEnterSerialPort'));
      return;
    }

    const cfg = buildConfig();
    const displayName = (
      name.trim() ||
      (cfg.protocol === 'local_pty'
        ? cfg.shell || 'Local Shell'
        : cfg.protocol === 'ssh'
          ? `${cfg.username}@${cfg.host}`
          : cfg.protocol === 'serial'
            ? cfg.port_name
            : `${cfg.host}:${cfg.port}`)
    ).trim();

    const needsDeferredPassword =
      protocol === 'ssh' &&
      authType === 'password' &&
      !password &&
      !editingBookmark?.credential_id;

    let savedBookmarkId: string | null = editingBookmark?.id ?? null;
    let savedBookmarkObj: Bookmark | null = null;

    if (saveToBookmarks) {
      const isDuplicateName = bookmarkTree.bookmarks.some(
        (b) => b.name.trim() === displayName && b.id !== editingBookmark?.id
      );
      if (isDuplicateName) {
        setActiveSection('connection');
        setErrorMessage(t('errDuplicateSessionName', { name: displayName }));
        return;
      }

      const targetFolderId = folderId || null;
      const defaultOrder =
        editingBookmark?.sort_order ??
        bookmarkTree.bookmarks.filter(
          (b) => (b.folder_id ?? null) === targetFolderId
        ).length;
      const bmId = editingBookmark?.id ?? `bm-${Date.now()}`;
      const bm: Bookmark = {
        id: bmId,
        folder_id: targetFolderId,
        name: displayName,
        protocol,
        host:
          cfg.protocol === 'ssh' || cfg.protocol === 'telnet' ? cfg.host : null,
        port:
          cfg.protocol === 'ssh' || cfg.protocol === 'telnet' ? cfg.port : null,
        username: cfg.protocol === 'ssh' ? cfg.username : null,
        shell: cfg.protocol === 'local_pty' ? cfg.shell ?? null : null,
        cwd: cfg.protocol === 'local_pty' ? cfg.cwd ?? null : null,
        serial_port: cfg.protocol === 'serial' ? cfg.port_name : null,
        baud_rate: cfg.protocol === 'serial' ? cfg.baud_rate : null,
        auth_type: protocol === 'ssh' ? authType : null,
        key_path:
          protocol === 'ssh' && authType === 'private_key'
            ? keyPath.trim()
            : null,
        credential_id:
          protocol === 'ssh' && authType === 'none'
            ? null
            : editingBookmark?.credential_id ?? null,
        encoding,
        sort_order: defaultOrder,
        port_forwards: editingBookmark?.port_forwards ?? [],
        notes: editingBookmark?.notes ?? '',
        startup_command: parsedStartupCmd,
        keepalive_interval_secs: parsedKeepalive,
      };

      if (!needsDeferredPassword) {
        setTesting(true);
        try {
          await transport.testSessionConnection(cfg, editingBookmark?.id ?? null);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setTesting(false);
          if (!connectNow) {
            setPendingForceSave({
              bm,
              password: password || undefined,
              reason: msg,
            });
            return;
          }
          setErrorMessage(t('errConnectionFailed', { msg }));
          return;
        }
      }

      try {
        await saveBookmark(
          bm,
          authType === 'none' ? undefined : password || undefined
        );
        savedBookmarkId = bm.id;
        savedBookmarkObj = bm;
        if (saveFromPaneDraft?.sourcePaneId) {
          linkPaneToBookmark(saveFromPaneDraft.sourcePaneId, bm.id);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMessage(msg);
        setTesting(false);
        return;
      }
      setTesting(false);
    }

    if (connectNow) {
      if (needsDeferredPassword && cfg.protocol === 'ssh') {
        closeQuickConnect();
        if (savedBookmarkObj) {
          useAppStore.setState({
            quickSshModal: {
              step: 'password',
              target: {
                host: cfg.host,
                port: cfg.port,
                username: cfg.username,
                bookmark: savedBookmarkObj,
                connectMode: 'terminal',
              },
            },
          });
        } else {
          useAppStore.getState().proceedQuickSshToPassword({
            host: cfg.host,
            port: cfg.port,
            username: cfg.username,
          });
        }
        return;
      }
      openSessionTab(displayName, cfg, savedBookmarkId);
    }
    closeQuickConnect();
  };

  const handleConfirmForceSave = async () => {
    if (!pendingForceSave) return;
    const target = pendingForceSave;
    setPendingForceSave(null);
    setTesting(true);
    try {
      await saveBookmark(target.bm, target.password);
      if (saveFromPaneDraft?.sourcePaneId) {
        linkPaneToBookmark(saveFromPaneDraft.sourcePaneId, target.bm.id);
      }
      setTesting(false);
      closeQuickConnect();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setTesting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        style={{ width: 'min(820px, 95vw)', height: 'min(580px, 88vh)' }}
      >
        <div className="modal-header">
          <span>
            {editingBookmark
              ? t('modalEditBookmark')
              : saveFromPaneDraft
                ? t('modalSaveCurrentSession')
                : t('modalNewConnection')}
          </span>
          <button
            className="icon-btn"
            onClick={closeQuickConnect}
            title={t('closeEscTooltip')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="obsidian-settings-layout">
          <aside className="obsidian-settings-sidebar compact">
            <div className="obsidian-nav-group-label">
              {t('sessionSettingsGroup')}
            </div>
            <div className="obsidian-nav-list">
              <button
                type="button"
                className={`obsidian-nav-item ${
                  activeSection === 'connection' ? 'active' : ''
                }`}
                onClick={() => setActiveSection('connection')}
              >
                <Server size={15} />
                <span>{t('sessionTabConnection')}</span>
              </button>
              {protocol === 'ssh' && (
                <button
                  type="button"
                  className={`obsidian-nav-item ${
                    activeSection === 'auth' ? 'active' : ''
                  }`}
                  onClick={() => setActiveSection('auth')}
                >
                  <KeyRound size={15} />
                  <span>{t('sessionTabAuth')}</span>
                </button>
              )}
              <button
                type="button"
                className={`obsidian-nav-item ${
                  activeSection === 'terminal' ? 'active' : ''
                }`}
                onClick={() => setActiveSection('terminal')}
              >
                <Terminal size={15} />
                <span>{t('sessionTabTerminal')}</span>
              </button>
            </div>
          </aside>

          <div className="obsidian-settings-content">
            {activeSection === 'connection' && (
              <>
                <div className="obsidian-section-heading">
                  {t('sessionSectionBasic')}
                </div>
                <div className="obsidian-settings-group">
                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldProtocol')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionProtocolDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={protocol}
                        onChange={(e) => {
                          const p = e.target.value as ProtocolType;
                          setProtocol(p);
                          setErrorMessage(null);
                          if (p === 'ssh') setPort(22);
                          if (p === 'telnet') setPort(23);
                        }}
                      >
                        <option value="ssh">{t('protoSshSftp')}</option>
                        <option value="local_pty">{t('protoLocalPty')}</option>
                        <option value="serial">{t('protoSerial')}</option>
                        <option value="telnet">{t('protoTelnet')}</option>
                      </select>
                    </div>
                  </div>

                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldSessionName')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionNameDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="text"
                        placeholder={t('sessionNamePlaceholder')}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          setErrorMessage(null);
                        }}
                      />
                    </div>
                  </div>

                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldSaveFolder')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionFolderDesc')}
                      </div>
                    </div>
                    <div
                      className="obsidian-setting-control"
                      style={{ width: 220 }}
                    >
                      <FolderPicker
                        folders={bookmarkTree.folders}
                        value={folderId}
                        onChange={setFolderId}
                      />
                    </div>
                  </div>
                </div>

                <div className="obsidian-section-heading">
                  {t('sessionSectionEndpoint')}
                </div>
                <div className="obsidian-settings-group">
                  {(protocol === 'ssh' || protocol === 'telnet') && (
                    <>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldHost')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionHostDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="text"
                            value={host}
                            onChange={(e) => {
                              setHost(e.target.value);
                              setErrorMessage(null);
                            }}
                          />
                        </div>
                      </div>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldPort')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionPortDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="number"
                            value={port}
                            onChange={(e) => {
                              setPort(Number(e.target.value));
                              setErrorMessage(null);
                            }}
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {protocol === 'local_pty' && (
                    <>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldShellPath')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionShellDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="text"
                            placeholder={t('shellPlaceholder')}
                            value={shell}
                            onChange={(e) => setShell(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldWorkingDir')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionCwdDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="text"
                            placeholder={t('cwdPlaceholder')}
                            value={cwd}
                            onChange={(e) => setCwd(e.target.value)}
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {protocol === 'serial' && (
                    <>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldSerialPort')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionSerialPortDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="text"
                            list="ptyloom-serial-ports"
                            placeholder={t('serialPortPlaceholder')}
                            value={serialPort}
                            onChange={(e) => setSerialPort(e.target.value)}
                          />
                          <datalist id="ptyloom-serial-ports">
                            {serialPorts.map((p) => (
                              <option key={p} value={p} />
                            ))}
                          </datalist>
                        </div>
                      </div>
                      <div className="obsidian-setting-row">
                        <div className="obsidian-setting-info">
                          <div className="obsidian-setting-name">
                            {t('fieldBaudRate')}
                          </div>
                          <div className="obsidian-setting-desc">
                            {t('sessionBaudRateDesc')}
                          </div>
                        </div>
                        <div className="obsidian-setting-control">
                          <input
                            type="number"
                            value={baudRate}
                            onChange={(e) =>
                              setBaudRate(Number(e.target.value))
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}

            {activeSection === 'auth' && protocol === 'ssh' && (
              <div className="obsidian-settings-group">
                <div className="obsidian-setting-row">
                  <div className="obsidian-setting-info">
                    <div className="obsidian-setting-name">
                      {t('fieldUsername')}
                    </div>
                    <div className="obsidian-setting-desc">
                      {t('sessionUsernameDesc')}
                    </div>
                  </div>
                  <div className="obsidian-setting-control">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setErrorMessage(null);
                      }}
                    />
                  </div>
                </div>

                <div className="obsidian-setting-row">
                  <div className="obsidian-setting-info">
                    <div className="obsidian-setting-name">
                      {t('fieldAuthMethod')}
                    </div>
                    <div className="obsidian-setting-desc">
                      {t('sessionAuthMethodDesc')}
                    </div>
                  </div>
                  <div className="obsidian-setting-control">
                    <select
                      value={authType}
                      onChange={(e) =>
                        setAuthType(e.target.value as SshAuthType)
                      }
                    >
                      <option value="none">{t('authNone')}</option>
                      <option value="password">{t('authPassword')}</option>
                      <option value="private_key">
                        {t('authPrivateKey')}
                      </option>
                    </select>
                  </div>
                </div>

                {authType === 'private_key' && (
                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldPrivateKeyPath')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionPrivateKeyPathDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="text"
                        value={keyPath}
                        onChange={(e) => setKeyPath(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {authType !== 'none' && (
                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {authType === 'password'
                          ? saveFromPaneDraft
                            ? t('passwordLabelSaveFromPane')
                            : t('passwordLabelEncrypted')
                          : t('passwordLabelPassphrase')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionPasswordDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        ref={passwordInputRef}
                        type="password"
                        placeholder={
                          editingBookmark?.credential_id
                            ? t('passwordPlaceholderKeep')
                            : saveFromPaneDraft
                              ? t('passwordPlaceholderReenter')
                              : ''
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSubmit(!saveFromPaneDraft);
                          }
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeSection === 'terminal' && (
              <>
                <div className="obsidian-section-heading">
                  {t('sessionSectionAutomation')}
                </div>
                <div className="obsidian-settings-group">
                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldEncoding')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionEncodingDesc')}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <select
                        value={encoding}
                        onChange={(e) => setEncoding(e.target.value)}
                      >
                        {ENCODING_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {getEncodingLabel(opt, language)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="obsidian-setting-row">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldSessionKeepalive')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionKeepaliveGlobalHint', {
                          secs: settings.keepalive_interval_secs ?? 0,
                        })}
                      </div>
                    </div>
                    <div className="obsidian-setting-control">
                      <input
                        type="number"
                        min={0}
                        max={86400}
                        placeholder={t('sessionKeepalivePlaceholder')}
                        value={keepaliveInterval}
                        onChange={(e) => setKeepaliveInterval(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="obsidian-setting-row vertical">
                    <div className="obsidian-setting-info">
                      <div className="obsidian-setting-name">
                        {t('fieldStartupCommand')}
                      </div>
                      <div className="obsidian-setting-desc">
                        {t('sessionStartupCommandDesc')}
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      placeholder={t('startupCommandPlaceholder')}
                      value={startupCommand}
                      onChange={(e) => setStartupCommand(e.target.value)}
                      style={{ resize: 'vertical', width: '100%' }}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {errorMessage && (
          <div style={{ padding: '0 16px 10px' }}>
            <div className="modal-error-banner" role="alert">
              {errorMessage}
            </div>
          </div>
        )}

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              fontSize: 12,
              color: 'var(--text-muted)',
            }}
          >
            <input
              type="checkbox"
              checked={saveToBookmarks}
              onChange={(e) => {
                setSaveToBookmarks(e.target.checked);
                setErrorMessage(null);
              }}
            />
            <span>{t('saveToBookmarksCheckbox')}</span>
          </label>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn-secondary"
              onClick={closeQuickConnect}
              disabled={testing}
            >
              {t('cancel')}
            </button>
            {saveToBookmarks && (
              <button
                className="btn-secondary"
                disabled={testing}
                onClick={() => void handleSubmit(false)}
              >
                {testing ? t('checkingConnectionBtn') : t('saveOnlyBtn')}
              </button>
            )}
            {!saveFromPaneDraft && (
              <button
                className="btn-primary"
                disabled={testing}
                onClick={() => void handleSubmit(true)}
              >
                {testing ? t('checkingConnectionBtn') : t('connectBtn')}
              </button>
            )}
          </div>
        </div>
      </div>

      {pendingForceSave && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ssh-password-card">
            <div style={{ fontWeight: 600, color: 'var(--broadcast)' }}>
              {t('forceSaveTitle')}
            </div>
            <div
              style={{
                fontSize: 12,
                color: 'var(--text-muted)',
                lineHeight: 1.5,
              }}
            >
              {t('forceSaveBody', { name: pendingForceSave.bm.name })}
            </div>
            <div className="modal-error-banner">{pendingForceSave.reason}</div>
            <div
              className="ssh-password-footer"
              style={{ justifyContent: 'flex-end', gap: 8 }}
            >
              <button
                className="btn-secondary"
                onClick={() => setPendingForceSave(null)}
              >
                {t('cancel')}
              </button>
              <button
                className="btn-primary"
                onClick={() => void handleConfirmForceSave()}
              >
                {t('forceSaveConfirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

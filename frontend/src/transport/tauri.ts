import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AppSettings,
  Bookmark,
  BookmarkExportBundle,
  BookmarkImportResult,
  BookmarkTree,
  ChmodRecursiveMode,
  DelayedSendProgressEvent,
  DualSftpWindowMeta,
  FileFilterSpec,
  Folder,
  FtpConnectionConfig,
  HostMenuEvent,
  ImportedRawFile,
  ImportMode,
  LocalFsEntry,
  LocalFsInfo,
  LocalUploadFile,
  MasterKeyMode,
  MasterPasswordStatus,
  ModemAutoDetectEvent,
  ModemProtocol,
  ModemTransferProgressEvent,
  PasteBookmarkItemsRequest,
  PasteBookmarkItemsResult,
  SessionConfig,
  SessionId,
  SessionTrafficStats,
  SftpEntry,
  SftpSessionInfo,
  SftpWindowMeta,
  TerminalSize,
  TransferProgressEvent,
  TreeReorderRequest,
  UpdateCheckResult,
  WorkspaceState,
} from '../types';
import type { AppTransport } from './index';

export class TauriTransport implements AppTransport {
  async createSession(
    config: SessionConfig,
    onData: (chunk: Uint8Array) => void,
    onExit?: () => void
  ): Promise<SessionId> {
    const channel = new Channel<ArrayBuffer | number[]>();
    channel.onmessage = (payload) => {
      const bytes =
        payload instanceof ArrayBuffer
          ? new Uint8Array(payload)
          : new Uint8Array(payload);
      if (bytes.byteLength === 0) {
        onExit?.();
      } else {
        onData(bytes);
      }
    };
    return invoke<SessionId>('create_session', { config, onData: channel });
  }

  async write(sessionId: SessionId, data: Uint8Array): Promise<void> {
    await invoke('write_session', { sessionId, data: Array.from(data) });
  }

  async broadcast(sessionIds: SessionId[], data: Uint8Array): Promise<void> {
    await invoke('broadcast_sessions', {
      sessionIds,
      data: Array.from(data),
    });
  }

  async resize(sessionId: SessionId, size: TerminalSize): Promise<void> {
    await invoke('resize_session', { sessionId, size });
  }

  ack(sessionId: SessionId, bytes: number): void {
    void invoke('ack_session', { sessionId, bytes });
  }

  async close(sessionId: SessionId): Promise<void> {
    await invoke('close_session', { sessionId });
  }

  async setSessionEncoding(sessionId: SessionId, encoding: string): Promise<void> {
    await invoke('set_session_encoding', { sessionId, encoding });
  }

  async testSessionConnection(
    config: SessionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void> {
    await invoke('test_session_connection', {
      config,
      fallbackBookmarkId: fallbackBookmarkId ?? null,
    });
  }

  async resetSavedSessions(): Promise<void> {
    await invoke('reset_saved_sessions');
  }

  async listBookmarkTree(): Promise<BookmarkTree> {
    return invoke<BookmarkTree>('list_bookmark_tree');
  }

  async upsertFolder(folder: Folder): Promise<void> {
    await invoke('upsert_folder', { folder });
  }

  async deleteFolder(id: string): Promise<void> {
    await invoke('delete_folder', { id });
  }

  async upsertBookmark(bookmark: Bookmark, secret?: string): Promise<void> {
    await invoke('upsert_bookmark', {
      req: { bookmark, secret: secret ?? null },
    });
  }

  async deleteBookmark(id: string): Promise<void> {
    await invoke('delete_bookmark', { id });
  }

  async updateBookmarkEncoding(bookmarkId: string, encoding: string): Promise<void> {
    await invoke('update_bookmark_encoding', { bookmarkId, encoding });
  }

  async reorderBookmarkTree(req: TreeReorderRequest): Promise<void> {
    await invoke('reorder_bookmark_tree', { req });
  }

  async pasteBookmarkItems(
    req: PasteBookmarkItemsRequest
  ): Promise<PasteBookmarkItemsResult> {
    return invoke<PasteBookmarkItemsResult>('paste_bookmark_items', { req });
  }

  async openSessionManagerWindow(): Promise<void> {
    await invoke('open_session_manager_window');
  }

  async openSettingsWindow(): Promise<void> {
    await invoke('open_settings_window');
  }

  async connectBookmarksFromWindow(bookmarkIds: string[]): Promise<void> {
    await invoke('connect_bookmarks_from_window', { bookmarkIds });
  }

  async exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle> {
    return invoke<BookmarkExportBundle>('export_bookmarks', { includeSecrets });
  }

  async importBookmarks(
    bundle: BookmarkExportBundle,
    mode: ImportMode,
    vaultPassword?: string | null
  ): Promise<BookmarkImportResult> {
    return invoke<BookmarkImportResult>('import_bookmarks', {
      req: { bundle, mode, vault_password: vaultPassword ?? null },
    });
  }

  async buildConfigFromBookmark(
    bookmarkId: string,
    size: TerminalSize
  ): Promise<SessionConfig> {
    return invoke<SessionConfig>('build_config_from_bookmark', {
      bookmarkId,
      size,
    });
  }

  async getSettings(): Promise<AppSettings> {
    return invoke<AppSettings>('get_settings');
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await invoke('save_settings', { settings });
  }

  async toggleFullscreen(): Promise<boolean> {
    return invoke<boolean>('toggle_fullscreen');
  }

  async isFullscreen(): Promise<boolean> {
    return invoke<boolean>('is_fullscreen');
  }

  async getSessionTraffic(sessionId: SessionId): Promise<SessionTrafficStats> {
    return invoke<SessionTrafficStats>('get_session_traffic', { sessionId });
  }

  async writeSessionDelayed(
    sessionId: SessionId,
    text: string,
    chunkSize: number,
    chunkDelayMs: number,
    lineDelayMs: number,
    transferId: string
  ): Promise<void> {
    await invoke('write_session_delayed', {
      sessionId,
      text,
      chunkSize,
      chunkDelayMs,
      lineDelayMs,
      transferId,
    });
  }

  async cancelDelayedWrite(sessionId: SessionId): Promise<void> {
    await invoke('cancel_delayed_write', { sessionId });
  }

  async modemSendFiles(
    sessionId: SessionId,
    protocol: ModemProtocol,
    localPaths: string[]
  ): Promise<number> {
    return invoke<number>('modem_send_files', {
      sessionId,
      protocol,
      localPaths,
    });
  }

  async modemReceiveFiles(
    sessionId: SessionId,
    protocol: ModemProtocol,
    targetPath: string
  ): Promise<number> {
    return invoke<number>('modem_receive_files', {
      sessionId,
      protocol,
      targetPath,
    });
  }

  async modemCancel(sessionId: SessionId): Promise<void> {
    await invoke('modem_cancel', { sessionId });
  }

  async getSftpLastLocalDir(sessionKey: string): Promise<string | null> {
    return invoke<string | null>('get_sftp_last_local_dir', { sessionKey });
  }

  async setSftpLastLocalDir(
    sessionKey: string,
    path: string | null
  ): Promise<void> {
    await invoke('set_sftp_last_local_dir', { sessionKey, path });
  }

  async getWorkspaceState(): Promise<WorkspaceState> {
    return invoke<WorkspaceState>('get_workspace_state');
  }

  async saveWorkspaceState(workspace: WorkspaceState): Promise<void> {
    await invoke('save_workspace_state', { workspace });
  }

  async getMasterPasswordStatus(): Promise<MasterPasswordStatus> {
    return invoke<MasterPasswordStatus>('get_master_password_status');
  }

  async verifyMasterPassword(password: string): Promise<boolean> {
    return invoke<boolean>('verify_master_password', { password });
  }

  async setMasterKeyMode(
    mode: MasterKeyMode,
    newPassword?: string | null,
    currentPassword?: string | null
  ): Promise<MasterPasswordStatus> {
    return invoke<MasterPasswordStatus>('set_master_key_mode', {
      mode,
      newPassword: newPassword ?? null,
      currentPassword: currentPassword ?? null,
    });
  }

  async setMasterPassword(
    newPassword: string,
    currentPassword?: string | null
  ): Promise<void> {
    await invoke('set_master_password', {
      newPassword,
      currentPassword: currentPassword ?? null,
    });
  }

  async disableMasterPassword(currentPassword: string): Promise<void> {
    await invoke('disable_master_password', { currentPassword });
  }

  async listSystemFonts(): Promise<import('../types').SystemFontInfo[]> {
    return invoke<import('../types').SystemFontInfo[]>('list_system_fonts');
  }

  async confirmAppExit(): Promise<void> {
    await invoke('confirm_app_exit');
  }

  async writeClipboardText(text: string): Promise<void> {
    await invoke('clipboard_write_text', { text });
  }

  async readClipboardText(): Promise<string> {
    return invoke<string>('clipboard_read_text');
  }

  async sftpInit(sessionId: SessionId): Promise<SftpSessionInfo> {
    return invoke<SftpSessionInfo>('sftp_init', { sessionId });
  }

  async sftpListDir(sessionId: SessionId, path: string): Promise<SftpEntry[]> {
    return invoke<SftpEntry[]>('sftp_list_dir', { sessionId, path });
  }

  async sftpDownload(sessionId: SessionId, path: string): Promise<Uint8Array> {
    const bytes = await invoke<number[]>('sftp_download', { sessionId, path });
    return new Uint8Array(bytes);
  }

  async sftpDownloadToPath(
    sessionId: SessionId,
    remotePath: string,
    localPath: string,
    isDir: boolean,
    transferId?: string,
    expectedTotal?: number
  ): Promise<number> {
    return invoke<number>('sftp_download_to_path', {
      sessionId,
      remotePath,
      localPath,
      isDir,
      transferId: transferId ?? null,
      expectedTotal: expectedTotal ?? null,
    });
  }

  async sftpUpload(
    sessionId: SessionId,
    path: string,
    data: Uint8Array
  ): Promise<void> {
    await invoke('sftp_upload', {
      sessionId,
      path,
      data: Array.from(data),
    });
  }

  async sftpMkdir(sessionId: SessionId, path: string): Promise<void> {
    await invoke('sftp_mkdir', { sessionId, path });
  }

  async sftpRemove(
    sessionId: SessionId,
    path: string,
    isDir: boolean
  ): Promise<void> {
    await invoke('sftp_remove', { sessionId, path, isDir });
  }

  async sftpRename(
    sessionId: SessionId,
    fromPath: string,
    toPath: string
  ): Promise<void> {
    await invoke('sftp_rename', { sessionId, fromPath, toPath });
  }

  async sftpChmod(
    sessionId: SessionId,
    path: string,
    mode: number,
    recursiveMode?: ChmodRecursiveMode | null
  ): Promise<void> {
    await invoke('sftp_chmod', {
      sessionId,
      path,
      mode,
      recursiveMode: recursiveMode ?? null,
    });
  }

  async openSftpWindow(
    sessionId: SessionId,
    title: string,
    initialCwd?: string | null
  ): Promise<void> {
    await invoke('open_sftp_window', {
      sessionId,
      title,
      initialCwd: initialCwd ?? null,
    });
  }

  async getSftpWindowMeta(sessionId: SessionId): Promise<SftpWindowMeta | null> {
    return invoke<SftpWindowMeta | null>('get_sftp_window_meta', { sessionId });
  }

  async openDualSftpWindow(params: {
    bookmarkId: string;
    bookmarkName: string;
    hostLabel: string;
    sessionId?: SessionId | null;
    needsPasswordPrompt: boolean;
    initialCwd?: string | null;
  }): Promise<void> {
    await invoke('open_dual_sftp_window', {
      bookmarkId: params.bookmarkId,
      bookmarkName: params.bookmarkName,
      hostLabel: params.hostLabel,
      sessionId: params.sessionId ?? null,
      needsPasswordPrompt: params.needsPasswordPrompt,
      initialCwd: params.initialCwd ?? null,
    });
  }

  async getDualSftpWindowMeta(
    windowId: string
  ): Promise<DualSftpWindowMeta | null> {
    return invoke<DualSftpWindowMeta | null>('get_dual_sftp_window_meta', {
      windowId,
    });
  }

  async setDualSftpWindowSession(
    windowId: string,
    sessionId: SessionId | null
  ): Promise<void> {
    await invoke('set_dual_sftp_window_session', {
      windowId,
      sessionId,
    });
  }

  async pickUploadFiles(): Promise<LocalUploadFile[]> {
    return invoke<LocalUploadFile[]>('pick_upload_files');
  }

  async getLocalPathMeta(path: string): Promise<LocalUploadFile> {
    return invoke<LocalUploadFile>('get_local_path_meta', { path });
  }

  async sftpUploadFromPath(
    sessionId: SessionId,
    localPath: string,
    remotePath: string,
    transferId?: string
  ): Promise<number> {
    return invoke<number>('sftp_upload_from_path', {
      sessionId,
      localPath,
      remotePath,
      transferId: transferId ?? null,
    });
  }

  async sftpUploadChunkBegin(
    sessionId: SessionId,
    remotePath: string
  ): Promise<string> {
    return invoke<string>('sftp_upload_chunk_begin', { sessionId, remotePath });
  }

  async sftpUploadChunkWrite(
    transferId: string,
    chunkB64: string
  ): Promise<void> {
    await invoke('sftp_upload_chunk_write', { transferId, chunkB64 });
  }

  async sftpUploadChunkFinish(transferId: string): Promise<void> {
    await invoke('sftp_upload_chunk_finish', { transferId });
  }

  async sftpUploadChunkAbort(transferId: string): Promise<void> {
    await invoke('sftp_upload_chunk_abort', { transferId });
  }

  async createSftpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId> {
    return invoke<SessionId>('create_sftp_session', {
      bookmarkId,
      passwordOverride: passwordOverride ?? null,
    });
  }

  async createSftpSessionDirect(config: SessionConfig): Promise<SessionId> {
    return invoke<SessionId>('create_sftp_session_direct', { config });
  }

  async createFtpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId> {
    return invoke<SessionId>('create_ftp_session', {
      bookmarkId,
      passwordOverride: passwordOverride ?? null,
    });
  }

  async createFtpSessionDirect(config: FtpConnectionConfig): Promise<SessionId> {
    return invoke<SessionId>('create_ftp_session_direct', { config });
  }

  async testFtpConnection(
    config: FtpConnectionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void> {
    await invoke('test_ftp_connection', {
      config,
      fallbackBookmarkId: fallbackBookmarkId ?? null,
    });
  }

  async localFsInfo(): Promise<LocalFsInfo> {
    return invoke<LocalFsInfo>('local_fs_info');
  }

  async localFsListDir(path: string): Promise<LocalFsEntry[]> {
    return invoke<LocalFsEntry[]>('local_fs_list_dir', { path });
  }

  async localFsMkdir(path: string): Promise<void> {
    await invoke('local_fs_mkdir', { path });
  }

  async localFsRename(fromPath: string, toPath: string): Promise<void> {
    await invoke('local_fs_rename', { fromPath, toPath });
  }

  async localFsRemove(path: string, isDir: boolean): Promise<void> {
    await invoke('local_fs_remove', { path, isDir });
  }

  async saveFileWithDialog(
    defaultFileName: string,
    filters: FileFilterSpec[],
    content: Uint8Array
  ): Promise<string | null> {
    return invoke<string | null>('save_file_with_dialog', {
      defaultFileName,
      filters,
      content: Array.from(content),
    });
  }

  async pickSavePath(
    defaultFileName: string,
    filters: FileFilterSpec[]
  ): Promise<string | null> {
    return invoke<string | null>('pick_save_path', {
      defaultFileName,
      filters,
    });
  }

  async pickFolderPath(): Promise<string | null> {
    return invoke<string | null>('pick_folder_path');
  }

  async pickPrivateKeyFile(): Promise<string | null> {
    return invoke<string | null>('pick_private_key_file');
  }

  async readImportFolderFiles(dirPath: string): Promise<ImportedRawFile[]> {
    return invoke<ImportedRawFile[]>('read_import_folder_files', { dirPath });
  }

  async readPuttyRegistrySessions(): Promise<string> {
    return invoke<string>('read_putty_registry_sessions');
  }

  async getAppVersion(): Promise<string> {
    return invoke<string>('get_app_version');
  }

  async openExternalUrl(url: string): Promise<void> {
    await invoke('open_external_url', { url });
  }

  async isStoreManagedInstall(): Promise<boolean> {
    return invoke<boolean>('is_store_managed_install');
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    return invoke<UpdateCheckResult>('check_for_updates');
  }

  async installAppUpdate(
    downloadUrl: string,
    assetName: string
  ): Promise<void> {
    await invoke('install_app_update', { downloadUrl, assetName });
  }

  async onHostMenuEvent(
    handler: (event: HostMenuEvent) => void
  ): Promise<() => void> {
    const events: HostMenuEvent[] = [
      'open-user-manual',
      'open-about',
      'open-settings',
      'open-session-manager',
      'open-quick-ssh',
      'save-bookmark-from-pane',
      'toggle-left-sidebar',
      'toggle-right-sidebar',
      'toggle-bottom-panel',
      'toggle-view-bookmarks',
      'toggle-view-quick-commands',
      'toggle-view-broadcast',
      'toggle-status-bar',
      'toggle-quick-command-bar',
      'toggle-fullscreen',
      'open-active-sftp',
      'font-size-increase',
      'font-size-decrease',
      'font-size-reset',
      'close-active-session',
      'app-close-requested',
    ];
    const unlisteners = await Promise.all(
      events.map((ev) => listen(ev, () => handler(ev)))
    );
    return () => {
      unlisteners.forEach((u) => u());
    };
  }

  async onSettingsUpdated(
    handler: (settings: AppSettings) => void
  ): Promise<() => void> {
    return listen<AppSettings>('settings-updated', (ev) => handler(ev.payload));
  }

  async onSftpSessionClosed(
    handler: (sessionId: SessionId) => void
  ): Promise<() => void> {
    return listen<SessionId>('sftp-session-closed', (ev) =>
      handler(ev.payload)
    );
  }

  async onDualSftpMetaUpdated(
    handler: (meta: DualSftpWindowMeta) => void
  ): Promise<() => void> {
    return listen<DualSftpWindowMeta>('dual-sftp-meta-updated', (ev) =>
      handler(ev.payload)
    );
  }

  async onTransferProgress(
    handler: (event: TransferProgressEvent) => void
  ): Promise<() => void> {
    return listen<TransferProgressEvent>('sftp-transfer-progress', (ev) =>
      handler(ev.payload)
    );
  }

  async onBookmarksUpdated(handler: () => void): Promise<() => void> {
    return listen('bookmarks-updated', () => handler());
  }

  async onConnectBookmarksRequested(
    handler: (bookmarkIds: string[]) => void
  ): Promise<() => void> {
    return listen<string[]>('connect-bookmarks-requested', (ev) =>
      handler(ev.payload)
    );
  }

  async onModemTransferProgress(
    handler: (event: ModemTransferProgressEvent) => void
  ): Promise<() => void> {
    return listen<ModemTransferProgressEvent>('modem-transfer-progress', (ev) =>
      handler(ev.payload)
    );
  }

  async onModemAutoDetect(
    handler: (event: ModemAutoDetectEvent) => void
  ): Promise<() => void> {
    return listen<ModemAutoDetectEvent>('modem-auto-detect', (ev) =>
      handler(ev.payload)
    );
  }

  async onDelayedSendProgress(
    handler: (event: DelayedSendProgressEvent) => void
  ): Promise<() => void> {
    return listen<DelayedSendProgressEvent>('delayed-send-progress', (ev) =>
      handler(ev.payload)
    );
  }
}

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
  ModemProgressEvent,
  ModemTriggerEvent,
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

const BASE64_CHUNK_BYTES = 0x8000;
const UPLOAD_CHUNK_BYTES = 256 * 1024;

const HOST_MENU_EVENTS: readonly HostMenuEvent[] = [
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

/** Encodes in chunks because `String.fromCharCode` takes a limited number of arguments. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_BYTES));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface QtSignal<Args extends unknown[]> {
  connect(handler: (...args: Args) => void): void;
}

/** The `QtBridgeObject` of this window, as published by QWebChannel. */
export interface PtyloomQtBridge {
  invoke(reqId: string, method: string, paramsJson: string): void;
  writeSession(sessionId: SessionId, dataBase64: string): void;
  broadcastSessions(sessionIds: SessionId[], dataBase64: string): void;
  ackSession(sessionId: SessionId, bytes: number): void;
  invokeResponse: QtSignal<[reqId: string, ok: boolean, resultJson: string]>;
  backendEvent: QtSignal<[eventName: string, payloadJson: string]>;
  sessionStream: QtSignal<[sessionId: SessionId, dataBase64: string]>;
  nativeFileDrop: QtSignal<[pathsJson: string, x: number, y: number]>;
  clipboardShortcut: QtSignal<[action: string]>;
}

declare global {
  interface Window {
    /** Defined by the desktop host before any page script runs. */
    __ptyloomQtReady?: Promise<PtyloomQtBridge>;
  }
}

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

interface SessionStreamHandlers {
  onData: (chunk: Uint8Array) => void;
  onExit?: () => void;
}

type FileDropHandler = (paths: string[], x: number, y: number) => void;
type ClipboardShortcutHandler = (action: 'copy' | 'paste') => void;

function subscribe<T>(handlers: Set<T>, handler: T): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export class QtTransport implements AppTransport {
  private readonly ready: Promise<PtyloomQtBridge>;
  private nextRequestId = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly streams = new Map<SessionId, SessionStreamHandlers>();
  private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();
  private readonly fileDropHandlers = new Set<FileDropHandler>();
  private readonly clipboardHandlers = new Set<ClipboardShortcutHandler>();

  constructor() {
    this.ready = this.connect();
    // Every call reports a missing bridge itself.
    this.ready.catch(() => {});
  }

  private async connect(): Promise<PtyloomQtBridge> {
    const bridgePromise =
      typeof window === 'undefined' ? undefined : window.__ptyloomQtReady;
    if (!bridgePromise) {
      throw new Error('Qt bridge is not available outside the Ptyloom desktop app.');
    }
    const qt = await bridgePromise;
    qt.invokeResponse.connect((reqId, ok, resultJson) => {
      const request = this.pending.get(reqId);
      if (!request) return;
      this.pending.delete(reqId);
      try {
        const result: unknown = JSON.parse(resultJson);
        if (ok) {
          request.resolve(result);
        } else {
          request.reject(new Error(typeof result === 'string' ? result : resultJson));
        }
      } catch (err) {
        request.reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    qt.backendEvent.connect((eventName, payloadJson) => {
      const handlers = this.eventHandlers.get(eventName);
      if (!handlers?.size) return;
      const payload: unknown = JSON.parse(payloadJson);
      [...handlers].forEach((handler) => handler(payload));
    });
    qt.sessionStream.connect((sessionId, dataBase64) => {
      const stream = this.streams.get(sessionId);
      if (!stream) return;
      if (dataBase64 === '') {
        this.streams.delete(sessionId);
        stream.onExit?.();
      } else {
        stream.onData(base64ToBytes(dataBase64));
      }
    });
    qt.nativeFileDrop.connect((pathsJson, x, y) => {
      const paths = JSON.parse(pathsJson) as string[];
      if (paths.length === 0) return;
      [...this.fileDropHandlers].forEach((handler) => handler(paths, x, y));
    });
    qt.clipboardShortcut.connect((action) => {
      if (action !== 'copy' && action !== 'paste') return;
      [...this.clipboardHandlers].forEach((handler) => handler(action));
    });
    return qt;
  }

  /** `onResult` runs synchronously with the response, before any later signal is handled. */
  private async invoke<T>(
    method: string,
    params: Record<string, unknown> = {},
    onResult?: (result: T) => void
  ): Promise<T> {
    const qt = await this.ready;
    return new Promise<T>((resolve, reject) => {
      const reqId = String(this.nextRequestId++);
      this.pending.set(reqId, {
        resolve: (result) => {
          onResult?.(result as T);
          resolve(result as T);
        },
        reject,
      });
      qt.invoke(reqId, method, JSON.stringify(params));
    });
  }

  private async listen<T>(
    eventName: string,
    handler: (payload: T) => void
  ): Promise<() => void> {
    let handlers = this.eventHandlers.get(eventName);
    if (!handlers) {
      handlers = new Set();
      this.eventHandlers.set(eventName, handlers);
    }
    return subscribe(handlers, (payload: unknown) => handler(payload as T));
  }

  async createSession(
    config: SessionConfig,
    onData: (chunk: Uint8Array) => void,
    onExit?: () => void
  ): Promise<SessionId> {
    // The host starts the stream right after this response.
    return this.invoke<SessionId>('create_session', { config }, (sessionId) => {
      this.streams.set(sessionId, { onData, onExit });
    });
  }

  async write(sessionId: SessionId, data: Uint8Array): Promise<void> {
    const qt = await this.ready;
    qt.writeSession(sessionId, bytesToBase64(data));
  }

  async broadcast(sessionIds: SessionId[], data: Uint8Array): Promise<void> {
    const qt = await this.ready;
    qt.broadcastSessions(sessionIds, bytesToBase64(data));
  }

  async resize(sessionId: SessionId, size: TerminalSize): Promise<void> {
    await this.invoke('resize_session', { sessionId, size });
  }

  ack(sessionId: SessionId, bytes: number): void {
    void this.ready.then((qt) => qt.ackSession(sessionId, bytes)).catch(() => {});
  }

  async close(sessionId: SessionId): Promise<void> {
    try {
      await this.invoke('close_session', { sessionId });
    } finally {
      this.streams.delete(sessionId);
    }
  }

  async closeCurrentWindow(): Promise<void> {
    await this.invoke('close_current_window');
  }

  async setSessionEncoding(sessionId: SessionId, encoding: string): Promise<void> {
    await this.invoke('set_session_encoding', { sessionId, encoding });
  }

  async testSessionConnection(
    config: SessionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void> {
    await this.invoke('test_session_connection', {
      config,
      fallbackBookmarkId: fallbackBookmarkId ?? null,
    });
  }

  async resetSavedSessions(): Promise<void> {
    await this.invoke('reset_saved_sessions');
  }

  async listBookmarkTree(): Promise<BookmarkTree> {
    return this.invoke<BookmarkTree>('list_bookmark_tree');
  }

  async upsertFolder(folder: Folder): Promise<void> {
    await this.invoke('upsert_folder', { folder });
  }

  async deleteFolder(id: string): Promise<void> {
    await this.invoke('delete_folder', { id });
  }

  async upsertBookmark(bookmark: Bookmark, secret?: string): Promise<void> {
    await this.invoke('upsert_bookmark', {
      req: { bookmark, secret: secret ?? null },
    });
  }

  async deleteBookmark(id: string): Promise<void> {
    await this.invoke('delete_bookmark', { id });
  }

  async updateBookmarkEncoding(bookmarkId: string, encoding: string): Promise<void> {
    await this.invoke('update_bookmark_encoding', { bookmarkId, encoding });
  }

  async reorderBookmarkTree(req: TreeReorderRequest): Promise<void> {
    await this.invoke('reorder_bookmark_tree', { req });
  }

  async pasteBookmarkItems(
    req: PasteBookmarkItemsRequest
  ): Promise<PasteBookmarkItemsResult> {
    return this.invoke<PasteBookmarkItemsResult>('paste_bookmark_items', { req });
  }

  async openSessionManagerWindow(): Promise<void> {
    await this.invoke('open_session_manager_window');
  }

  async openSettingsWindow(): Promise<void> {
    await this.invoke('open_settings_window');
  }

  async connectBookmarksFromWindow(bookmarkIds: string[]): Promise<void> {
    await this.invoke('connect_bookmarks_from_window', { bookmarkIds });
  }

  async exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle> {
    return this.invoke<BookmarkExportBundle>('export_bookmarks', { includeSecrets });
  }

  async importBookmarks(
    bundle: BookmarkExportBundle,
    mode: ImportMode,
    vaultPassword?: string | null
  ): Promise<BookmarkImportResult> {
    return this.invoke<BookmarkImportResult>('import_bookmarks', {
      req: { bundle, mode, vault_password: vaultPassword ?? null },
    });
  }

  async buildConfigFromBookmark(
    bookmarkId: string,
    size: TerminalSize
  ): Promise<SessionConfig> {
    return this.invoke<SessionConfig>('build_config_from_bookmark', {
      bookmarkId,
      size,
    });
  }

  async getSettings(): Promise<AppSettings> {
    return this.invoke<AppSettings>('get_settings');
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await this.invoke('save_settings', { settings });
  }

  async toggleFullscreen(): Promise<boolean> {
    return this.invoke<boolean>('toggle_fullscreen');
  }

  async isFullscreen(): Promise<boolean> {
    return this.invoke<boolean>('is_fullscreen');
  }

  async getSessionTraffic(sessionId: SessionId): Promise<SessionTrafficStats> {
    return this.invoke<SessionTrafficStats>('get_session_traffic', { sessionId });
  }

  async writeSessionDelayed(
    sessionId: SessionId,
    text: string,
    chunkSize: number,
    chunkDelayMs: number,
    lineDelayMs: number,
    transferId: string
  ): Promise<void> {
    await this.invoke('write_session_delayed', {
      sessionId,
      text,
      chunkSize,
      chunkDelayMs,
      lineDelayMs,
      transferId,
    });
  }

  async cancelDelayedWrite(sessionId: SessionId): Promise<void> {
    await this.invoke('cancel_delayed_write', { sessionId });
  }

  async getSftpLastLocalDir(sessionKey: string): Promise<string | null> {
    return this.invoke<string | null>('get_sftp_last_local_dir', { sessionKey });
  }

  async setSftpLastLocalDir(
    sessionKey: string,
    path: string | null
  ): Promise<void> {
    await this.invoke('set_sftp_last_local_dir', { sessionKey, path });
  }

  async getWorkspaceState(): Promise<WorkspaceState> {
    return this.invoke<WorkspaceState>('get_workspace_state');
  }

  async saveWorkspaceState(workspace: WorkspaceState): Promise<void> {
    await this.invoke('save_workspace_state', { workspace });
  }

  async getMasterPasswordStatus(): Promise<MasterPasswordStatus> {
    return this.invoke<MasterPasswordStatus>('get_master_password_status');
  }

  async verifyMasterPassword(password: string): Promise<boolean> {
    return this.invoke<boolean>('verify_master_password', { password });
  }

  async setMasterKeyMode(
    mode: MasterKeyMode,
    newPassword?: string | null,
    currentPassword?: string | null
  ): Promise<MasterPasswordStatus> {
    return this.invoke<MasterPasswordStatus>('set_master_key_mode', {
      mode,
      newPassword: newPassword ?? null,
      currentPassword: currentPassword ?? null,
    });
  }

  async setMasterPassword(
    newPassword: string,
    currentPassword?: string | null
  ): Promise<void> {
    await this.invoke('set_master_password', {
      newPassword,
      currentPassword: currentPassword ?? null,
    });
  }

  async disableMasterPassword(currentPassword: string): Promise<void> {
    await this.invoke('disable_master_password', { currentPassword });
  }

  async listSystemFonts(): Promise<import('../types').SystemFontInfo[]> {
    return this.invoke<import('../types').SystemFontInfo[]>('list_system_fonts');
  }

  async confirmAppExit(): Promise<void> {
    await this.invoke('confirm_app_exit');
  }

  async writeClipboardText(text: string): Promise<void> {
    await this.invoke('clipboard_write_text', { text });
  }

  async readClipboardText(): Promise<string> {
    return this.invoke<string>('clipboard_read_text');
  }

  async sftpInit(sessionId: SessionId): Promise<SftpSessionInfo> {
    return this.invoke<SftpSessionInfo>('sftp_init', { sessionId });
  }

  async sftpListDir(sessionId: SessionId, path: string): Promise<SftpEntry[]> {
    return this.invoke<SftpEntry[]>('sftp_list_dir', { sessionId, path });
  }

  async sftpDownload(sessionId: SessionId, path: string): Promise<Uint8Array> {
    // The bridge returns the content as an array of byte values, not as Base64.
    const bytes = await this.invoke<number[]>('sftp_download', { sessionId, path });
    return Uint8Array.from(bytes);
  }

  async sftpDownloadToPath(
    sessionId: SessionId,
    remotePath: string,
    localPath: string,
    isDir: boolean,
    transferId?: string,
    expectedTotal?: number
  ): Promise<number> {
    return this.invoke<number>('sftp_download_to_path', {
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
    // `sftp_upload` takes strings as UTF-8 text, so Base64 has to go through the chunk methods.
    const transferId = await this.sftpUploadChunkBegin(sessionId, path);
    try {
      for (let i = 0; i < data.length; i += UPLOAD_CHUNK_BYTES) {
        const chunk = data.subarray(i, i + UPLOAD_CHUNK_BYTES);
        await this.sftpUploadChunkWrite(transferId, bytesToBase64(chunk));
      }
      await this.sftpUploadChunkFinish(transferId);
    } catch (err) {
      await this.sftpUploadChunkAbort(transferId).catch(() => {});
      throw err;
    }
  }

  async sftpMkdir(sessionId: SessionId, path: string): Promise<void> {
    await this.invoke('sftp_mkdir', { sessionId, path });
  }

  async sftpRemove(
    sessionId: SessionId,
    path: string,
    isDir: boolean
  ): Promise<void> {
    await this.invoke('sftp_remove', { sessionId, path, isDir });
  }

  async sftpRename(
    sessionId: SessionId,
    fromPath: string,
    toPath: string
  ): Promise<void> {
    await this.invoke('sftp_rename', { sessionId, fromPath, toPath });
  }

  async sftpChmod(
    sessionId: SessionId,
    path: string,
    mode: number,
    recursiveMode?: ChmodRecursiveMode | null
  ): Promise<void> {
    await this.invoke('sftp_chmod', {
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
    await this.invoke('open_sftp_window', {
      sessionId,
      title,
      initialCwd: initialCwd ?? null,
    });
  }

  async getSftpWindowMeta(sessionId: SessionId): Promise<SftpWindowMeta | null> {
    return this.invoke<SftpWindowMeta | null>('get_sftp_window_meta', { sessionId });
  }

  async openDualSftpWindow(params: {
    bookmarkId: string;
    bookmarkName: string;
    hostLabel: string;
    sessionId?: SessionId | null;
    needsPasswordPrompt: boolean;
    initialCwd?: string | null;
  }): Promise<void> {
    await this.invoke('open_dual_sftp_window', {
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
    return this.invoke<DualSftpWindowMeta | null>('get_dual_sftp_window_meta', {
      windowId,
    });
  }

  async setDualSftpWindowSession(
    windowId: string,
    sessionId: SessionId | null
  ): Promise<void> {
    await this.invoke('set_dual_sftp_window_session', {
      windowId,
      sessionId,
    });
  }

  async pickUploadFiles(): Promise<LocalUploadFile[]> {
    return this.invoke<LocalUploadFile[]>('pick_upload_files');
  }

  async getLocalPathMeta(path: string): Promise<LocalUploadFile> {
    return this.invoke<LocalUploadFile>('get_local_path_meta', { path });
  }

  async sftpUploadFromPath(
    sessionId: SessionId,
    localPath: string,
    remotePath: string,
    transferId?: string
  ): Promise<number> {
    return this.invoke<number>('sftp_upload_from_path', {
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
    return this.invoke<string>('sftp_upload_chunk_begin', { sessionId, remotePath });
  }

  async sftpUploadChunkWrite(
    transferId: string,
    chunkB64: string
  ): Promise<void> {
    await this.invoke('sftp_upload_chunk_write', { transferId, chunkB64 });
  }

  async sftpUploadChunkFinish(transferId: string): Promise<void> {
    await this.invoke('sftp_upload_chunk_finish', { transferId });
  }

  async sftpUploadChunkAbort(transferId: string): Promise<void> {
    await this.invoke('sftp_upload_chunk_abort', { transferId });
  }

  async createSftpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId> {
    return this.invoke<SessionId>('create_sftp_session', {
      bookmarkId,
      passwordOverride: passwordOverride ?? null,
    });
  }

  async createSftpSessionDirect(config: SessionConfig): Promise<SessionId> {
    return this.invoke<SessionId>('create_sftp_session_direct', { config });
  }

  async createFtpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId> {
    return this.invoke<SessionId>('create_ftp_session', {
      bookmarkId,
      passwordOverride: passwordOverride ?? null,
    });
  }

  async createFtpSessionDirect(config: FtpConnectionConfig): Promise<SessionId> {
    return this.invoke<SessionId>('create_ftp_session_direct', { config });
  }

  async testFtpConnection(
    config: FtpConnectionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void> {
    await this.invoke('test_ftp_connection', {
      config,
      fallbackBookmarkId: fallbackBookmarkId ?? null,
    });
  }

  async localFsInfo(): Promise<LocalFsInfo> {
    return this.invoke<LocalFsInfo>('local_fs_info');
  }

  async localFsListDir(path: string): Promise<LocalFsEntry[]> {
    return this.invoke<LocalFsEntry[]>('local_fs_list_dir', { path });
  }

  async localFsMkdir(path: string): Promise<void> {
    await this.invoke('local_fs_mkdir', { path });
  }

  async localFsRename(fromPath: string, toPath: string): Promise<void> {
    await this.invoke('local_fs_rename', { fromPath, toPath });
  }

  async localFsRemove(path: string, isDir: boolean): Promise<void> {
    await this.invoke('local_fs_remove', { path, isDir });
  }

  async saveFileWithDialog(
    defaultFileName: string,
    filters: FileFilterSpec[],
    content: Uint8Array
  ): Promise<string | null> {
    return this.invoke<string | null>('save_file_with_dialog', {
      defaultFileName,
      filters,
      contentBase64: bytesToBase64(content),
    });
  }

  async pickSavePath(
    defaultFileName: string,
    filters: FileFilterSpec[]
  ): Promise<string | null> {
    return this.invoke<string | null>('pick_save_path', {
      defaultFileName,
      filters,
    });
  }

  async pickFolderPath(): Promise<string | null> {
    return this.invoke<string | null>('pick_folder_path');
  }

  async pickPrivateKeyFile(): Promise<string | null> {
    return this.invoke<string | null>('pick_private_key_file');
  }

  async readImportFolderFiles(dirPath: string): Promise<ImportedRawFile[]> {
    return this.invoke<ImportedRawFile[]>('read_import_folder_files', { dirPath });
  }

  async readPuttyRegistrySessions(): Promise<string> {
    return this.invoke<string>('read_putty_registry_sessions');
  }

  async getAppVersion(): Promise<string> {
    return this.invoke<string>('get_app_version');
  }

  async openExternalUrl(url: string): Promise<void> {
    await this.invoke('open_external_url', { url });
  }

  async isStoreManagedInstall(): Promise<boolean> {
    return this.invoke<boolean>('is_store_managed_install');
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    return this.invoke<UpdateCheckResult>('check_for_updates');
  }

  async installAppUpdate(
    downloadUrl: string,
    assetName: string
  ): Promise<void> {
    await this.invoke('install_app_update', { downloadUrl, assetName });
  }

  async checkSessionLrzsz(sessionId: SessionId): Promise<boolean> {
    return this.invoke<boolean>('check_session_lrzsz', { sessionId });
  }

  async modemSendFiles(
    sessionId: SessionId,
    protocol: string,
    localPaths: string[]
  ): Promise<void> {
    await this.invoke('modem_send_files', { sessionId, protocol, localPaths });
  }

  async modemReceiveFiles(
    sessionId: SessionId,
    protocol: string,
    saveDir: string
  ): Promise<void> {
    await this.invoke('modem_receive_files', { sessionId, protocol, saveDir });
  }

  async modemCancel(sessionId: SessionId): Promise<void> {
    await this.invoke('modem_cancel', { sessionId });
  }

  async onHostMenuEvent(
    handler: (event: HostMenuEvent) => void
  ): Promise<() => void> {
    const unlisteners = await Promise.all(
      HOST_MENU_EVENTS.map((event) => this.listen(event, () => handler(event)))
    );
    return () => unlisteners.forEach((unlisten) => unlisten());
  }

  async onSettingsUpdated(
    handler: (settings: AppSettings) => void
  ): Promise<() => void> {
    return this.listen('settings-updated', handler);
  }

  async onSftpSessionClosed(
    handler: (sessionId: SessionId) => void
  ): Promise<() => void> {
    return this.listen('sftp-session-closed', handler);
  }

  async onDualSftpMetaUpdated(
    handler: (meta: DualSftpWindowMeta) => void
  ): Promise<() => void> {
    return this.listen('dual-sftp-meta-updated', handler);
  }

  async onTransferProgress(
    handler: (event: TransferProgressEvent) => void
  ): Promise<() => void> {
    return this.listen('sftp-transfer-progress', handler);
  }

  async onConnectBookmarksRequested(
    handler: (bookmarkIds: string[]) => void
  ): Promise<() => void> {
    return this.listen('connect-bookmarks-requested', handler);
  }

  async onDelayedSendProgress(
    handler: (event: DelayedSendProgressEvent) => void
  ): Promise<() => void> {
    return this.listen('delayed-send-progress', handler);
  }

  async onModemTrigger(
    handler: (event: ModemTriggerEvent) => void
  ): Promise<() => void> {
    return this.listen('modem-trigger', handler);
  }

  async onModemProgress(
    handler: (event: ModemProgressEvent) => void
  ): Promise<() => void> {
    return this.listen('modem-progress', handler);
  }

  async onBookmarksUpdated(handler: () => void): Promise<() => void> {
    return this.listen('bookmarks-updated', () => handler());
  }

  async onNativeFileDrop(handler: FileDropHandler): Promise<() => void> {
    return subscribe(this.fileDropHandlers, handler);
  }

  async onClipboardShortcut(handler: ClipboardShortcutHandler): Promise<() => void> {
    return subscribe(this.clipboardHandlers, handler);
  }
}

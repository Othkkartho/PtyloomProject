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

export interface AppTransport {
  // Terminal Session Lifecycle
  createSession(
    config: SessionConfig,
    onData: (chunk: Uint8Array) => void,
    onExit?: () => void
  ): Promise<SessionId>;
  write(sessionId: SessionId, data: Uint8Array): Promise<void>;
  broadcast(sessionIds: SessionId[], data: Uint8Array): Promise<void>;
  resize(sessionId: SessionId, size: TerminalSize): Promise<void>;
  ack(sessionId: SessionId, bytes: number): void;
  close(sessionId: SessionId): Promise<void>;
  setSessionEncoding(sessionId: SessionId, encoding: string): Promise<void>;
  testSessionConnection(
    config: SessionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void>;
  resetSavedSessions(): Promise<void>;

  // Bookmarks, Folders & Settings
  listBookmarkTree(): Promise<BookmarkTree>;
  upsertFolder(folder: Folder): Promise<void>;
  deleteFolder(id: string): Promise<void>;
  upsertBookmark(bookmark: Bookmark, secret?: string): Promise<void>;
  deleteBookmark(id: string): Promise<void>;
  updateBookmarkEncoding(bookmarkId: string, encoding: string): Promise<void>;
  reorderBookmarkTree(req: TreeReorderRequest): Promise<void>;
  pasteBookmarkItems(
    req: PasteBookmarkItemsRequest
  ): Promise<PasteBookmarkItemsResult>;
  openSessionManagerWindow(): Promise<void>;
  openSettingsWindow(): Promise<void>;
  connectBookmarksFromWindow(bookmarkIds: string[]): Promise<void>;
  exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle>;
  importBookmarks(
    bundle: BookmarkExportBundle,
    mode: ImportMode,
    vaultPassword?: string | null
  ): Promise<BookmarkImportResult>;
  buildConfigFromBookmark(bookmarkId: string, size: TerminalSize): Promise<SessionConfig>;
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  toggleFullscreen(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  getSessionTraffic(sessionId: SessionId): Promise<SessionTrafficStats>;
  writeSessionDelayed(
    sessionId: SessionId,
    text: string,
    chunkSize: number,
    chunkDelayMs: number,
    lineDelayMs: number,
    transferId: string
  ): Promise<void>;
  cancelDelayedWrite(sessionId: SessionId): Promise<void>;
  getSftpLastLocalDir(sessionKey: string): Promise<string | null>;
  setSftpLastLocalDir(sessionKey: string, path: string | null): Promise<void>;
  getWorkspaceState(): Promise<WorkspaceState>;
  saveWorkspaceState(workspace: WorkspaceState): Promise<void>;
  getMasterPasswordStatus(): Promise<MasterPasswordStatus>;
  verifyMasterPassword(password: string): Promise<boolean>;
  setMasterKeyMode(
    mode: MasterKeyMode,
    newPassword?: string | null,
    currentPassword?: string | null
  ): Promise<MasterPasswordStatus>;
  setMasterPassword(newPassword: string, currentPassword?: string | null): Promise<void>;
  disableMasterPassword(currentPassword: string): Promise<void>;

  // Fonts, Exit & SFTP
  listSystemFonts(): Promise<import('../types').SystemFontInfo[]>;
  confirmAppExit(): Promise<void>;
  writeClipboardText(text: string): Promise<void>;
  readClipboardText(): Promise<string>;
  sftpInit(sessionId: SessionId): Promise<SftpSessionInfo>;
  sftpListDir(sessionId: SessionId, path: string): Promise<SftpEntry[]>;
  sftpDownload(sessionId: SessionId, path: string): Promise<Uint8Array>;
  sftpDownloadToPath(
    sessionId: SessionId,
    remotePath: string,
    localPath: string,
    isDir: boolean,
    transferId?: string,
    expectedTotal?: number
  ): Promise<number>;
  sftpUpload(sessionId: SessionId, path: string, data: Uint8Array): Promise<void>;
  sftpMkdir(sessionId: SessionId, path: string): Promise<void>;
  sftpRemove(sessionId: SessionId, path: string, isDir: boolean): Promise<void>;
  sftpRename(sessionId: SessionId, fromPath: string, toPath: string): Promise<void>;
  sftpChmod(
    sessionId: SessionId,
    path: string,
    mode: number,
    recursiveMode?: ChmodRecursiveMode | null
  ): Promise<void>;
  openSftpWindow(
    sessionId: SessionId,
    title: string,
    initialCwd?: string | null
  ): Promise<void>;
  getSftpWindowMeta(sessionId: SessionId): Promise<SftpWindowMeta | null>;
  openDualSftpWindow(params: {
    bookmarkId: string;
    bookmarkName: string;
    hostLabel: string;
    sessionId?: SessionId | null;
    needsPasswordPrompt: boolean;
    initialCwd?: string | null;
  }): Promise<void>;
  getDualSftpWindowMeta(windowId: string): Promise<DualSftpWindowMeta | null>;
  setDualSftpWindowSession(
    windowId: string,
    sessionId: SessionId | null
  ): Promise<void>;
  pickUploadFiles(): Promise<LocalUploadFile[]>;
  getLocalPathMeta(path: string): Promise<LocalUploadFile>;
  sftpUploadFromPath(
    sessionId: SessionId,
    localPath: string,
    remotePath: string,
    transferId?: string
  ): Promise<number>;
  sftpUploadChunkBegin(sessionId: SessionId, remotePath: string): Promise<string>;
  sftpUploadChunkWrite(transferId: string, chunkB64: string): Promise<void>;
  sftpUploadChunkFinish(transferId: string): Promise<void>;
  sftpUploadChunkAbort(transferId: string): Promise<void>;
  createSftpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId>;
  createSftpSessionDirect(config: SessionConfig): Promise<SessionId>;
  createFtpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId>;
  createFtpSessionDirect(config: FtpConnectionConfig): Promise<SessionId>;
  testFtpConnection(
    config: FtpConnectionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void>;
  localFsInfo(): Promise<LocalFsInfo>;
  localFsListDir(path: string): Promise<LocalFsEntry[]>;
  localFsMkdir(path: string): Promise<void>;
  localFsRename(fromPath: string, toPath: string): Promise<void>;
  localFsRemove(path: string, isDir: boolean): Promise<void>;

  // Modem (lrzsz) Transfers
  checkSessionLrzsz(sessionId: SessionId): Promise<boolean>;
  modemSendFiles(
    sessionId: SessionId,
    protocol: string,
    localPaths: string[]
  ): Promise<void>;
  modemReceiveFiles(
    sessionId: SessionId,
    protocol: string,
    saveDir: string
  ): Promise<void>;
  modemCancel(sessionId: SessionId): Promise<void>;

  // Native File Dialogs & In-App Updater
  saveFileWithDialog(
    defaultFileName: string,
    filters: FileFilterSpec[],
    content: Uint8Array
  ): Promise<string | null>;
  pickSavePath(
    defaultFileName: string,
    filters: FileFilterSpec[]
  ): Promise<string | null>;
  pickFolderPath(): Promise<string | null>;
  pickPrivateKeyFile(): Promise<string | null>;
  readImportFolderFiles(dirPath: string): Promise<ImportedRawFile[]>;
  readPuttyRegistrySessions(): Promise<string>;
  getAppVersion(): Promise<string>;
  closeCurrentWindow?(): Promise<void>;
  openExternalUrl?(url: string): Promise<void>;
  isStoreManagedInstall(): Promise<boolean>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  installAppUpdate(downloadUrl: string, assetName: string): Promise<void>;

  // Native desktop menu & window sync integration
  onHostMenuEvent(handler: (event: HostMenuEvent) => void): Promise<() => void>;
  onSettingsUpdated?(handler: (settings: AppSettings) => void): Promise<() => void>;
  onSftpSessionClosed?(handler: (sessionId: SessionId) => void): Promise<() => void>;
  onDualSftpMetaUpdated?(
    handler: (meta: DualSftpWindowMeta) => void
  ): Promise<() => void>;
  onTransferProgress?(
    handler: (event: TransferProgressEvent) => void
  ): Promise<() => void>;
  onBookmarksUpdated?(handler: () => void): Promise<() => void>;
  onConnectBookmarksRequested?(
    handler: (bookmarkIds: string[]) => void
  ): Promise<() => void>;
  onDelayedSendProgress?(
    handler: (event: DelayedSendProgressEvent) => void
  ): Promise<() => void>;
  /** Files dropped from the OS; `x` and `y` are viewport coordinates. */
  onNativeFileDrop?(
    handler: (paths: string[], x: number, y: number) => void
  ): Promise<() => void>;
  onModemTrigger?(
    handler: (event: ModemTriggerEvent) => void
  ): Promise<() => void>;
  onModemProgress?(
    handler: (event: ModemProgressEvent) => void
  ): Promise<() => void>;
  onClipboardShortcut?(
    handler: (action: 'copy' | 'paste') => void
  ): Promise<() => void>;
}

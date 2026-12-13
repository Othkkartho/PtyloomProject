import type {
  AppSettings,
  Bookmark,
  BookmarkExportBundle,
  BookmarkImportResult,
  BookmarkTree,
  DbConnectionConfig,
  DbQueryResult,
  DbSessionInfo,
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
  MasterPasswordStatus,
  SessionConfig,
  SessionId,
  SftpEntry,
  SftpSessionInfo,
  SftpWindowMeta,
  TerminalSize,
  TftpConnectionConfig,
  TftpTransferResult,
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
  exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle>;
  importBookmarks(
    bundle: BookmarkExportBundle,
    mode: ImportMode
  ): Promise<BookmarkImportResult>;
  buildConfigFromBookmark(bookmarkId: string, size: TerminalSize): Promise<SessionConfig>;
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  getWorkspaceState(): Promise<WorkspaceState>;
  saveWorkspaceState(workspace: WorkspaceState): Promise<void>;
  getMasterPasswordStatus(): Promise<MasterPasswordStatus>;
  verifyMasterPassword(password: string): Promise<boolean>;
  setMasterPassword(newPassword: string, currentPassword?: string | null): Promise<void>;
  disableMasterPassword(currentPassword: string): Promise<void>;

  // Serial, Fonts, Exit & SFTP
  listSerialPorts(): Promise<string[]>;
  listSystemFonts(): Promise<string[]>;
  confirmAppExit(): Promise<void>;
  sftpInit(sessionId: SessionId): Promise<SftpSessionInfo>;
  sftpListDir(sessionId: SessionId, path: string): Promise<SftpEntry[]>;
  sftpDownload(sessionId: SessionId, path: string): Promise<Uint8Array>;
  sftpDownloadToPath(
    sessionId: SessionId,
    remotePath: string,
    localPath: string,
    isDir: boolean
  ): Promise<number>;
  sftpUpload(sessionId: SessionId, path: string, data: Uint8Array): Promise<void>;
  sftpMkdir(sessionId: SessionId, path: string): Promise<void>;
  sftpRemove(sessionId: SessionId, path: string, isDir: boolean): Promise<void>;
  sftpRename(sessionId: SessionId, fromPath: string, toPath: string): Promise<void>;
  sftpChmod(sessionId: SessionId, path: string, mode: number): Promise<void>;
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
    remotePath: string
  ): Promise<number>;
  sftpUploadChunkBegin(sessionId: SessionId, remotePath: string): Promise<string>;
  sftpUploadChunkWrite(transferId: string, chunkB64: string): Promise<void>;
  sftpUploadChunkFinish(transferId: string): Promise<void>;
  sftpUploadChunkAbort(transferId: string): Promise<void>;
  createSftpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId>;
  createFtpSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<SessionId>;
  createFtpSessionDirect(config: FtpConnectionConfig): Promise<SessionId>;
  testFtpConnection(
    config: FtpConnectionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<void>;
  createTftpSession(bookmarkId: string): Promise<SessionId>;
  createTftpSessionDirect(config: TftpConnectionConfig): Promise<SessionId>;
  tftpDownload(
    sessionId: SessionId,
    remoteName: string,
    localPath: string
  ): Promise<TftpTransferResult>;
  tftpUpload(
    sessionId: SessionId,
    localPath: string,
    remoteName: string
  ): Promise<TftpTransferResult>;
  createDbSession(
    bookmarkId: string,
    passwordOverride?: string | null
  ): Promise<DbSessionInfo>;
  createDbSessionDirect(config: DbConnectionConfig): Promise<DbSessionInfo>;
  testDbConnection(
    config: DbConnectionConfig,
    fallbackBookmarkId?: string | null
  ): Promise<string>;
  dbExecuteQuery(sessionId: SessionId, sql: string): Promise<DbQueryResult>;
  localFsInfo(): Promise<LocalFsInfo>;
  localFsListDir(path: string): Promise<LocalFsEntry[]>;
  localFsMkdir(path: string): Promise<void>;
  localFsRename(fromPath: string, toPath: string): Promise<void>;
  localFsRemove(path: string, isDir: boolean): Promise<void>;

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
  readImportFolderFiles(dirPath: string): Promise<ImportedRawFile[]>;
  readPuttyRegistrySessions(): Promise<string>;
  getAppVersion(): Promise<string>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  installAppUpdate(downloadUrl: string, assetName: string): Promise<void>;

  // Native desktop menu & window sync integration
  onHostMenuEvent(handler: (event: HostMenuEvent) => void): Promise<() => void>;
  onSettingsUpdated?(handler: (settings: AppSettings) => void): Promise<() => void>;
  onSftpSessionClosed?(handler: (sessionId: SessionId) => void): Promise<() => void>;
  onDualSftpMetaUpdated?(
    handler: (meta: DualSftpWindowMeta) => void
  ): Promise<() => void>;
}

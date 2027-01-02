export type SessionId = number;
export type ProtocolType =
  | 'local_pty'
  | 'ssh'
  | 'telnet'
  | 'ftp';

export interface SystemFontInfo {
  family: string;
  localized_names?: Record<string, string>;
}

export type FtpTlsMode = 'none' | 'explicit' | 'implicit';

export interface FtpConnectionConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  tls_mode: FtpTlsMode;
  passive: boolean;
  ignore_cert: boolean;
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

export type SshAuthType = 'none' | 'password' | 'private_key';

export type SshAuth =
  | { auth_type: 'none' }
  | { auth_type: 'password'; password: string }
  | { auth_type: 'private_key'; key_path: string; passphrase?: string };

export type SessionConfig =
  | {
      protocol: 'local_pty';
      shell?: string;
      cwd?: string;
      size: TerminalSize;
      encoding?: string;
      startup_command?: string | null;
      keepalive_interval_secs?: number | null;
    }
  | {
      protocol: 'ssh';
      host: string;
      port: number;
      username: string;
      auth: SshAuth;
      size: TerminalSize;
      encoding?: string;
      startup_command?: string | null;
      keepalive_interval_secs?: number | null;
    }
  | {
      protocol: 'telnet';
      host: string;
      port: number;
      size: TerminalSize;
      encoding?: string;
      username?: string | null;
      password?: string | null;
      startup_command?: string | null;
      keepalive_interval_secs?: number | null;
    };

export interface Folder {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  updated_at?: number | null;
}

export interface PortForwardRule {
  id: string;
  kind: 'local' | 'remote' | 'dynamic';
  bind_host: string;
  bind_port: number;
  target_host?: string;
  target_port?: number;
}

export interface Bookmark {
  id: string;
  folder_id: string | null;
  name: string;
  protocol: ProtocolType;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  shell?: string | null;
  cwd?: string | null;
  auth_type?: SshAuthType | null;
  key_path?: string | null;
  credential_id?: string | null;
  encoding?: string;
  sort_order?: number;
  port_forwards: PortForwardRule[];
  notes: string;
  startup_command?: string | null;
  keepalive_interval_secs?: number | null;
  ftp_tls_mode?: FtpTlsMode | null;
  ftp_passive?: boolean | null;
  ftp_ignore_cert?: boolean | null;
  updated_at?: number | null;
}

export interface FolderPosition {
  id: string;
  parent_id: string | null;
  sort_order: number;
}

export interface BookmarkPosition {
  id: string;
  folder_id: string | null;
  sort_order: number;
}

export interface TreeReorderRequest {
  folders: FolderPosition[];
  bookmarks: BookmarkPosition[];
}

export type PasteMode = 'copy' | 'cut';

export interface PasteBookmarkItemsRequest {
  mode: PasteMode;
  folder_ids: string[];
  bookmark_ids: string[];
  target_folder_id: string | null;
}

export interface PasteBookmarkItemsResult {
  folders_affected: number;
  bookmarks_affected: number;
}

export type MasterKeyMode = 'default' | 'vault' | 'convenience';

export interface ExportVaultMetadata {
  kdf: string;
  cipher: string;
  iterations: number;
  salt_b64: string;
  verifier_b64: string;
}

export interface EncryptedSecretPayload {
  iv_b64: string;
  ciphertext_b64: string;
  mac_b64: string;
}

export interface ExportedBookmark extends Bookmark {
  secret?: string;
  encrypted_secret?: EncryptedSecretPayload;
}

export interface BookmarkExportBundle {
  version: number;
  exported_at: string;
  folders: Folder[];
  bookmarks: ExportedBookmark[];
  vault?: ExportVaultMetadata;
}

export type ImportMode = 'new_folder' | 'merge' | 'replace';

export interface BookmarkImportResult {
  folders_imported: number;
  bookmarks_imported: number;
}

export interface BookmarkTree {
  folders: Folder[];
  bookmarks: Bookmark[];
}

export type AppLanguage = 'en' | 'ko';

export interface CustomThemeTemplate {
  id: string;
  name: string;
  is_light: boolean;
  bg_base: string;
  bg_surface: string;
  bg_elevated: string;
  border: string;
  text_primary: string;
  text_muted: string;
  accent: string;
  background: string;
  foreground: string;
  cursor: string;
  selection_background: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
}

export interface QuickCommandFolder {
  id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
}

export interface QuickCommand {
  id: string;
  label: string;
  command: string;
  send_enter: boolean;
  group: string;
  description: string;
  folder_id?: string | null;
  sort_order?: number;
}

export interface SessionTrafficStats {
  tx_bytes: number;
  rx_bytes: number;
}

export interface DelayedSendProgressEvent {
  session_id: SessionId;
  transfer_id: string;
  sent_bytes: number;
  total_bytes: number;
  status: string;
}

export type ModemProtocol = 'zmodem' | 'ymodem' | 'xmodem';
/** `send` is local to remote. */
export type ModemDirection = 'send' | 'receive';

export interface ModemTriggerEvent {
  session_id: SessionId;
  protocol: ModemProtocol;
  direction: ModemDirection;
}

export interface ModemProgressEvent {
  session_id: SessionId;
  protocol: ModemProtocol;
  direction: ModemDirection;
  file_name: string;
  transferred: number;
  total: number;
  status: 'running' | 'completed' | 'skipped' | 'cancelled' | 'error';
  error: string | null;
}

export interface TaskProgressState {
  state: 'normal' | 'indeterminate' | 'error' | 'paused' | 'completed';
  percent: number;
  label?: string;
}

export type TaskNotificationVariant = 'success' | 'error' | 'info';

export interface TaskNotificationItem {
  id: string;
  tabId: string;
  paneId: string;
  title: string;
  message: string;
  /** Defaults to 'success'. */
  variant?: TaskNotificationVariant;
  timestamp: number;
}

/** User-defined key binding that sends `sequence` to the terminal. */
export interface CustomKeyMapping {
  id: string;
  shortcut: string;
  sequence: string;
  label: string;
}

export interface AppSettings {
  theme: string;
  font_family: string;
  non_ascii_font_family?: string;
  font_size: number;
  ligatures: boolean;
  cursor_style: 'block' | 'underline' | 'bar';
  cursor_color?: string;
  cursor_blink: boolean;
  line_height?: number;
  terminal_padding?: number;
  scrollback: number;
  confirm_on_close?: boolean;
  master_password_enabled?: boolean;
  master_key_mode?: MasterKeyMode;
  language: AppLanguage;
  copy_on_select: boolean;
  right_click_paste: boolean;
  ctrl_c_v_copy_paste?: boolean;
  search_engine_url?: string;
  task_progress_enabled?: boolean;
  show_status_bar?: boolean;
  show_quick_command_bar?: boolean;
  quick_commands?: QuickCommand[];
  quick_command_folders?: QuickCommandFolder[];
  keepalive_interval_secs: number;
  sftp_default_local_dir: string;
  custom_themes: CustomThemeTemplate[];
  shortcuts: Record<string, string>;
  tutorial_completed?: boolean;
  custom_key_mappings?: CustomKeyMapping[];
}

export interface LayoutState {
  view_zone: Record<DockViewId, DockZone>;
  left_open: boolean;
  left_active_view: DockViewId | null;
  left_width: number;
  right_open: boolean;
  right_active_view: DockViewId | null;
  right_width: number;
  bottom_open: boolean;
  bottom_active_view: DockViewId | null;
  bottom_height: number;
  broadcast_mode: BroadcastMode;
  layout_version?: number;
}

export interface SavedPaneNode {
  id: string;
  title: string;
  protocol: ProtocolType;
  bookmark_id?: string | null;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  auth_type?: SshAuthType | null;
  key_path?: string | null;
  shell?: string | null;
  cwd?: string | null;
  encoding: string;
  startup_command?: string | null;
  keepalive_interval_secs?: number | null;
  ftp_tls_mode?: FtpTlsMode | null;
  ftp_passive?: boolean | null;
  ftp_ignore_cert?: boolean | null;
  updated_at?: number | null;
}

export type SavedSplitNode =
  | ({ type: 'pane' } & SavedPaneNode)
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: SavedSplitNode;
      second: SavedSplitNode;
    };

export interface SavedTabItem {
  id: string;
  title: string;
  root: SavedSplitNode;
}

export interface SavedWorkspaceGroup {
  id: string;
  tabs: SavedPaneNode[];
  active_tab_id: string | null;
}

export type SavedWorkspaceNode =
  | ({ type: 'group' } & SavedWorkspaceGroup)
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: SavedWorkspaceNode;
      second: SavedWorkspaceNode;
    };

export interface WorkspaceState {
  layout: LayoutState;
  tabs: SavedTabItem[];
  active_tab_id: string | null;
  active_pane_id: string | null;
  workspace_tree?: SavedWorkspaceNode | null;
  active_group_id?: string | null;
}

export interface MasterPasswordStatus {
  enabled: boolean;
  configured: boolean;
  unlocked: boolean;
  mode?: MasterKeyMode;
}

export type RemoteOsKind = 'linux' | 'windows' | 'macos' | 'unknown';
export type ChmodRecursiveMode = 'all' | 'files_only' | 'dirs_only';

export interface SftpSessionInfo {
  home_dir: string;
  remote_os: RemoteOsKind;
  last_path?: string | null;
  supports_chmod?: boolean;
  protocol_mode?: 'sftp' | 'scp' | 'ftp' | string;
}

export interface LocalUploadFile {
  path: string;
  name: string;
  size: number;
  is_dir: boolean;
}

export interface LocalFsInfo {
  home_dir: string;
  roots: string[];
  separator: string;
}

export interface LocalFsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink?: boolean;
  size: number;
  modified?: number | null;
  file_type: string;
}

export interface SftpWindowMeta {
  session_id: SessionId;
  title: string;
  initial_cwd?: string | null;
}

export interface DualSftpWindowMeta {
  window_id: string;
  bookmark_id: string;
  bookmark_name: string;
  host_label: string;
  session_id: SessionId | null;
  needs_password_prompt: boolean;
  initial_cwd?: string | null;
}

export interface SftpEntry {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink?: boolean;
  size: number;
  modified?: number | null;
  permissions?: number | null;
  owner?: string | null;
  group?: string | null;
}

export interface TransferProgressEvent {
  transfer_id: string;
  transferred: number;
  total: number;
}

export type SftpSizeUnit = 'B' | 'KB' | 'MB' | 'GB';

export interface SftpTransferItem {
  id: string;
  direction: 'upload' | 'download';
  fileName: string;
  remotePath: string;
  localPath?: string;
  size: number;
  status: 'pending' | 'success' | 'failed' | 'skipped';
  error?: string;
  timestamp: number;
}

export interface FileFilterSpec {
  name: string;
  extensions: string[];
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_url: string;
  release_notes: string;
  asset_name: string | null;
  download_url: string | null;
}

export type SplitDirection = 'horizontal' | 'vertical';
export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';
export type BroadcastMode = 'all' | 'visible' | 'selected';
/** Live keystroke sync between sessions, independent of the broadcast drawer. */
export type InputSyncMode = 'off' | 'current' | 'visible' | 'all';
export type InputSyncScope = Exclude<InputSyncMode, 'off'>;
/** `terminal` shows only the active tab group, `multi` keeps every split group. */
export type FullscreenMode = 'none' | 'terminal' | 'multi';
export type DockZone = 'left' | 'right' | 'bottom';
export type DockViewId =
  | 'bookmarks'
  | 'broadcast'
  | 'quick_commands';

export type DragPayload =
  | { kind: 'pane'; tabId: string; paneId: string }
  | { kind: 'tab'; tabId: string }
  | { kind: 'session-tab'; groupId: string; tabId: string }
  | { kind: 'bookmark'; bookmark: Bookmark; bookmarks?: Bookmark[] }
  | { kind: 'folder'; folder: Folder }
  | { kind: 'dock-view'; viewId: DockViewId };

export type QuickConnectProtocol = 'ssh' | 'sftp' | 'ftp' | 'ftps' | 'ftpes';

export interface QuickSshPromptState {
  host: string;
  port: number;
  username: string;
  quickProtocol?: QuickConnectProtocol;
  ignoreCert?: boolean;
  reconnectPaneId?: string;
  retryTabId?: string;
  authErrorMessage?: string;
  overwriteSavedPassword?: boolean;
  bookmark?: Bookmark;
  initialCwd?: string | null;
  connectMode?: 'terminal' | 'sftp' | 'drop-split';
  dropTarget?: {
    targetTabId: string;
    targetPaneId: string;
    zone: DropZone;
  };
  dropGroupTarget?: {
    targetGroupId: string;
    zone: Exclude<DropZone, 'center'>;
  };
}

export type QuickSshModalState =
  | { step: 'address' }
  | { step: 'password'; target: QuickSshPromptState };

export interface SaveFromPaneDraft {
  sourcePaneId?: string;
  protocol: ProtocolType;
  name: string;
  host?: string;
  port?: number;
  username?: string;
  shell?: string;
  cwd?: string;
  encoding?: string;
  startup_command?: string;
  keepalive_interval_secs?: number;
}

export type PendingCloseState =
  | { kind: 'pane'; tabId: string; paneId: string; title: string }
  | { kind: 'tab'; tabId: string; title: string; paneCount: number }
  | { kind: 'app'; sessionCount: number; tabCount: number };

export type PendingDeleteState =
  | { kind: 'bookmark'; id: string; name: string }
  | { kind: 'folder'; id: string; name: string; childCount: number }
  | { kind: 'quick-cmd-folder'; id: string; name: string; childCount: number }
  | {
      kind: 'sftp';
      sessionId: SessionId;
      path: string;
      name: string;
      isDir: boolean;
      items?: Array<{ path: string; name: string; isDir: boolean }>;
      onDone: () => void;
    }
  | {
      kind: 'local-fs';
      path: string;
      name: string;
      isDir: boolean;
      items?: Array<{ path: string; name: string; isDir: boolean }>;
      onDone: () => void;
    };

export type HostMenuEvent =
  | 'open-user-manual'
  | 'open-about'
  | 'open-settings'
  | 'open-session-manager'
  | 'open-quick-ssh'
  | 'save-bookmark-from-pane'
  | 'toggle-left-sidebar'
  | 'toggle-right-sidebar'
  | 'toggle-bottom-panel'
  | 'toggle-view-bookmarks'
  | 'toggle-view-quick-commands'
  | 'toggle-view-broadcast'
  | 'toggle-status-bar'
  | 'toggle-quick-command-bar'
  | 'toggle-fullscreen'
  | 'open-active-sftp'
  | 'font-size-increase'
  | 'font-size-decrease'
  | 'font-size-reset'
  | 'close-active-session'
  | 'app-close-requested';

export interface PaneNode {
  type: 'pane';
  id: string;
  title: string;
  protocol: ProtocolType;
  config: SessionConfig;
  bookmarkId?: string | null;
  needsReconnectPrompt?: boolean;
  reconnectAttempt?: number;
  sessionId: SessionId | null;
  status: 'connecting' | 'connected' | 'closed' | 'error';
  errorMessage?: string;
  detectedHostname?: string;
  detectedCwd?: string;
  cols?: number;
  rows?: number;
  progressState?: TaskProgressState | null;
  progressMonitorEnabled?: boolean;
}

import type { SplitTreeContainer, SplitTreeNode } from '../utils/splitTree';

export type SplitContainerNode = SplitTreeContainer<PaneNode>;

export type SplitNode = SplitTreeNode<PaneNode>;

export interface TerminalTabItem {
  kind?: 'terminal';
  id: string;
  title: string;
  root: SplitNode;
}

export interface SftpTabItem {
  kind: 'sftp';
  id: string;
  title: string;
  transferProtocol?: 'sftp' | 'ftp' | 'ftps' | 'ftpes';
  bookmarkId: string | null;
  bookmarkName: string;
  hostLabel: string;
  sessionId: SessionId | null;
  status: 'connecting' | 'connected' | 'closed' | 'error';
  errorMessage?: string;
  directFtpConfig?: FtpConnectionConfig | null;
  directSftpConfig?: SessionConfig | null;
  initialRemotePath?: string | null;
}

export interface ImportedRawFile {
  relative_path: string;
  data_base64: string;
}

export type TabItem = TerminalTabItem | SftpTabItem;

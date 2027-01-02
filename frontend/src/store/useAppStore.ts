import { create } from 'zustand';
import { getTransport, type AppTransport } from '../transport/factory';
import {
  applySettingsToAllTerminals,
  disconnectTerminalSession,
  disposeTerminal,
  focusTerminal,
  reconnectTerminalSession,
  resolveTerminalCurrentCwd,
} from '../utils/terminalRegistry';
import { reorderTabsList } from '../utils/tabOrder';
import {
  bookmarkNeedsPasswordPrompt,
  bookmarkSupportsSavedPassword,
  isAuthenticationError,
  shouldAutoSaveBookmarkPassword,
} from '../utils/authUtils';
import {
  canSplitPaneAt,
  collectPanes,
  findPane,
  firstPane,
  insertSplitAtPane,
  removePaneFromTree,
  resolveTabTitle,
  swapPanesInTree,
  updateSplitRatioInTree,
  type PaneNavigationDirection,
} from '../utils/splitTree';
import {
  computeNextFontSize,
  type FontZoomAction,
} from '../utils/fontZoom';
import {
  addTabToGroup,
  canDropOnGroup,
  collectAllTabs,
  collectGroups,
  countTotalTabs,
  findAdjacentGroup,
  findGroup,
  findGroupContainingTab,
  firstGroup,
  mapAllTabs,
  moveTabToGroup,
  removeTabFromWorkspace,
  reorderTabInGroup,
  resolveCycledTabTarget,
  splitGroupWithNewTab,
  splitGroupWithTab,
  updateWorkspaceSplitRatio,
  type WorkspaceDropZone,
  type WorkspaceGroupNode,
  type WorkspaceSplitTree,
} from '../utils/workspaceTree';
import { DEFAULT_SEARCH_ENGINE_URL } from '../utils/searchEngine';
import { decodeQuickCommandPayload } from '../utils/quickCommands';
import {
  collectQuickFolderSubtreeIds,
  isDescendantQuickFolder,
  migrateLegacyQuickCommandGroups,
} from '../utils/quickCommandTree';
import { resolveInputSyncTargets } from '../utils/inputSync';
import { DEFAULT_SHORTCUTS_MAP, sanitizeShortcuts } from '../utils/keybindings';
import { resolveFullscreenMode } from '../utils/platform';
export { canSplitPaneAt, collectPanes };
import type {
  AppSettings,
  Bookmark,
  BookmarkExportBundle,
  BookmarkImportResult,
  BookmarkTree,
  BroadcastMode,
  DelayedSendProgressEvent,
  DockViewId,
  DockZone,
  DragPayload,
  DropZone,
  Folder,
  FtpConnectionConfig,
  FtpTlsMode,
  ImportMode,
  FullscreenMode,
  InputSyncMode,
  InputSyncScope,
  LayoutState,
  MasterKeyMode,
  PaneNode,
  PendingCloseState,
  PendingDeleteState,
  ProtocolType,
  QuickCommand,
  QuickCommandFolder,
  QuickSshModalState,
  QuickSshPromptState,
  SaveFromPaneDraft,
  SavedPaneNode,
  SavedSplitNode,
  SavedTabItem,
  SavedWorkspaceNode,
  SessionConfig,
  SessionId,
  SftpTabItem,
  SplitDirection,
  SplitNode,
  SystemFontInfo,
  TabItem,
  TaskNotificationItem,
  TaskProgressState,
  TerminalTabItem,
  TreeReorderRequest,
  UpdateCheckResult,
  WorkspaceState,
} from '../types';

export function isSftpTab(tab: TabItem): tab is SftpTabItem {
  return tab.kind === 'sftp';
}

export function isTerminalTab(tab: TabItem): tab is TerminalTabItem {
  return tab.kind !== 'sftp';
}

const uid = () => Math.random().toString(36).slice(2, 10);

const ALL_DOCK_VIEWS: DockViewId[] = [
  'bookmarks',
  'quick_commands',
  'broadcast',
];

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'tokyo-night',
  font_family: '"Cascadia Code", monospace',
  non_ascii_font_family: '',
  font_size: 14,
  ligatures: true,
  cursor_style: 'bar',
  cursor_color: '',
  cursor_blink: true,
  line_height: 1.0,
  terminal_padding: 6,
  scrollback: 10000,
  confirm_on_close: true,
  master_password_enabled: false,
  master_key_mode: 'default',
  language: 'en',
  copy_on_select: true,
  right_click_paste: true,
  ctrl_c_v_copy_paste: true,
  search_engine_url: DEFAULT_SEARCH_ENGINE_URL,
  task_progress_enabled: true,
  show_status_bar: true,
  show_quick_command_bar: false,
  quick_commands: [],
  quick_command_folders: [],
  keepalive_interval_secs: 0,
  sftp_default_local_dir: '',
  custom_themes: [],
  shortcuts: { ...DEFAULT_SHORTCUTS_MAP },
  tutorial_completed: false,
  custom_key_mappings: [],
};

export function createLocalPtyConfig(): SessionConfig {
  return {
    protocol: 'local_pty',
    size: { cols: 100, rows: 30 },
    encoding: 'utf-8',
  };
}

function makePane(
  title: string,
  config: SessionConfig,
  bookmarkId: string | null = null,
  opts?: { id?: string; status?: PaneNode['status']; needsReconnectPrompt?: boolean }
): PaneNode {
  return {
    type: 'pane',
    id: opts?.id ?? `pane-${uid()}`,
    title,
    protocol: config.protocol,
    config,
    bookmarkId,
    needsReconnectPrompt: opts?.needsReconnectPrompt ?? false,
    sessionId: null,
    status: opts?.status ?? 'connecting',
  };
}

export function canDropOnPane(
  tabs: TabItem[],
  targetTabId: string,
  targetPaneId: string,
  zone: DropZone,
  payload: DragPayload | null
): { allowed: boolean; reason?: string } {
  if (
    !payload ||
    payload.kind === 'dock-view' ||
    payload.kind === 'folder'
  ) {
    return { allowed: false };
  }
  const targetTab = tabs.find((t) => t.id === targetTabId);
  if (!targetTab || !isTerminalTab(targetTab)) return { allowed: false };

  if (payload.kind === 'pane') {
    if (payload.paneId === targetPaneId) return { allowed: false };
    if (zone === 'center') return { allowed: true };
    if (payload.tabId === targetTabId) {
      const reduced = removePaneFromTree(targetTab.root, payload.paneId);
      if (!reduced) return { allowed: false };
      return { allowed: canSplitPaneAt(reduced, targetPaneId) };
    }
    return { allowed: canSplitPaneAt(targetTab.root, targetPaneId) };
  }

  if (payload.kind === 'tab') {
    if (payload.tabId === targetTabId || zone === 'center') {
      return { allowed: false };
    }
    const sourceTab = tabs.find((t) => t.id === payload.tabId);
    if (!sourceTab || !isTerminalTab(sourceTab)) return { allowed: false };
    return { allowed: canSplitPaneAt(targetTab.root, targetPaneId) };
  }

  if (payload.kind === 'bookmark') {
    const list =
      payload.bookmarks && payload.bookmarks.length > 0
        ? payload.bookmarks
        : [payload.bookmark];
    if (list.length > 1) {
      return { allowed: true };
    }
    if (zone === 'center') return { allowed: false };
    const bmProto = payload.bookmark.protocol as string;
    if (bmProto === 'ftp' || bmProto === 'ftps') {
      return { allowed: false };
    }
    return { allowed: canSplitPaneAt(targetTab.root, targetPaneId) };
  }

  return { allowed: false };
}

function mapPane(
  node: SplitNode,
  paneId: string,
  updater: (p: PaneNode) => PaneNode
): SplitNode {
  if (node.type === 'pane') {
    return node.id === paneId ? updater(node) : node;
  }
  return {
    ...node,
    first: mapPane(node.first, paneId, updater),
    second: mapPane(node.second, paneId, updater),
  };
}

export function getViewsInZone(
  viewZone: Record<DockViewId, DockZone>,
  zone: DockZone
): DockViewId[] {
  return ALL_DOCK_VIEWS.filter((v) => viewZone[v] === zone);
}

function normalizeSettings(
  loaded: Partial<AppSettings>,
  mpEnabled: boolean,
  mode?: MasterKeyMode
): AppSettings {
  const migratedQc = migrateLegacyQuickCommandGroups(
    loaded.quick_command_folders,
    loaded.quick_commands
  );

  return {
    ...DEFAULT_SETTINGS,
    ...loaded,
    language: loaded.language === 'ko' ? 'ko' : 'en',
    non_ascii_font_family:
      typeof loaded.non_ascii_font_family === 'string'
        ? loaded.non_ascii_font_family.trim()
        : '',
    ligatures: loaded.ligatures ?? true,
    cursor_color:
      typeof loaded.cursor_color === 'string' ? loaded.cursor_color.trim() : '',
    line_height: Math.min(2.5, Math.max(1.0, Number(loaded.line_height ?? 1.0) || 1.0)),
    terminal_padding: Math.min(
      40,
      Math.max(0, Math.round(Number(loaded.terminal_padding ?? 6)))
    ),
    confirm_on_close: loaded.confirm_on_close ?? true,
    copy_on_select: true,
    right_click_paste: loaded.right_click_paste ?? true,
    ctrl_c_v_copy_paste: loaded.ctrl_c_v_copy_paste ?? true,
    search_engine_url:
      typeof loaded.search_engine_url === 'string' && loaded.search_engine_url.trim()
        ? loaded.search_engine_url.trim()
        : DEFAULT_SEARCH_ENGINE_URL,
    task_progress_enabled: loaded.task_progress_enabled ?? true,
    show_status_bar: loaded.show_status_bar ?? true,
    show_quick_command_bar: loaded.show_quick_command_bar ?? false,
    quick_commands: migratedQc.commands,
    quick_command_folders: migratedQc.folders,
    keepalive_interval_secs: Math.max(
      0,
      Number(loaded.keepalive_interval_secs ?? 0) || 0
    ),
    sftp_default_local_dir:
      typeof loaded.sftp_default_local_dir === 'string'
        ? loaded.sftp_default_local_dir.trim()
        : '',
    custom_themes: Array.isArray(loaded.custom_themes)
      ? loaded.custom_themes.slice(0, 6)
      : [],
    shortcuts: sanitizeShortcuts(loaded.shortcuts),
    tutorial_completed: loaded.tutorial_completed === true,
    custom_key_mappings: Array.isArray(loaded.custom_key_mappings)
      ? loaded.custom_key_mappings
      : [],
    master_key_mode: mode ?? loaded.master_key_mode ?? (mpEnabled ? 'vault' : 'default'),
    master_password_enabled: mpEnabled,
  };
}

function serializePane(pane: PaneNode): SavedPaneNode {
  const cfg = pane.config;
  const base: SavedPaneNode = {
    id: pane.id,
    title: pane.title,
    protocol: pane.protocol,
    bookmark_id: pane.bookmarkId ?? null,
    encoding: cfg.encoding ?? 'utf-8',
    startup_command: cfg.startup_command ?? null,
    keepalive_interval_secs: cfg.keepalive_interval_secs ?? null,
  };
  if (cfg.protocol === 'ssh') {
    base.host = cfg.host;
    base.port = cfg.port;
    base.username = cfg.username;
    base.auth_type = cfg.auth.auth_type;
    base.key_path = cfg.auth.auth_type === 'private_key' ? cfg.auth.key_path : null;
  } else if (cfg.protocol === 'telnet') {
    base.host = cfg.host;
    base.port = cfg.port;
    base.username = cfg.username ?? null;
  } else {
    base.shell = cfg.shell ?? null;
    base.cwd = cfg.cwd ?? null;
  }
  return base;
}

function serializeSplitNode(node: SplitNode): SavedSplitNode {
  if (node.type === 'pane') {
    return { type: 'pane', ...serializePane(node) };
  }
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first: serializeSplitNode(node.first),
    second: serializeSplitNode(node.second),
  };
}

const getMinSideWidth = (_activeView: DockViewId | null): number => 180;

function clampSideWidth(width: number, activeView: DockViewId | null): number {
  return Math.min(640, Math.max(getMinSideWidth(activeView), width));
}

function normalizeLayoutState(raw?: Partial<LayoutState>): {
  viewZone: Record<DockViewId, DockZone>;
  leftOpen: boolean;
  leftActiveView: DockViewId | null;
  leftWidth: number;
  rightOpen: boolean;
  rightActiveView: DockViewId | null;
  rightWidth: number;
  bottomOpen: boolean;
  bottomActiveView: DockViewId | null;
  bottomHeight: number;
  broadcastMode: BroadcastMode;
} {
  const validZone = (z: unknown, fallback: DockZone): DockZone =>
    z === 'left' || z === 'right' || z === 'bottom' ? z : fallback;

  const viewZone: Record<DockViewId, DockZone> = {
    bookmarks: validZone(raw?.view_zone?.bookmarks, 'left'),
    quick_commands:
      (raw?.layout_version ?? 0) < 2
        ? 'left'
        : validZone(raw?.view_zone?.quick_commands, 'left'),
    broadcast: validZone(raw?.view_zone?.broadcast, 'bottom'),
  };

  const resolveActive = (
    zone: DockZone,
    candidate: unknown
  ): DockViewId | null => {
    const views = getViewsInZone(viewZone, zone);
    if (views.length === 0) return null;
    if (
      typeof candidate === 'string' &&
      views.includes(candidate as DockViewId)
    ) {
      return candidate as DockViewId;
    }
    return views[0];
  };

  const leftActiveView = resolveActive('left', raw?.left_active_view);
  const rightActiveView = resolveActive('right', raw?.right_active_view);
  const bottomActiveView = resolveActive('bottom', raw?.bottom_active_view);

  const broadcastMode: BroadcastMode =
    raw?.broadcast_mode === 'all' ||
    raw?.broadcast_mode === 'visible' ||
    raw?.broadcast_mode === 'selected'
      ? raw.broadcast_mode
      : 'visible';

  return {
    viewZone,
    leftOpen: Boolean(raw?.left_open ?? true) && leftActiveView !== null,
    leftActiveView,
    leftWidth: clampSideWidth(raw?.left_width ?? 260, leftActiveView),
    rightOpen: Boolean(raw?.right_open ?? false) && rightActiveView !== null,
    rightActiveView,
    rightWidth: clampSideWidth(raw?.right_width ?? 260, rightActiveView),
    bottomOpen: Boolean(raw?.bottom_open ?? false) && bottomActiveView !== null,
    bottomActiveView,
    bottomHeight: Math.min(520, Math.max(110, raw?.bottom_height ?? 195)),
    broadcastMode,
  };
}

async function restoreSplitNode(
  saved: SavedSplitNode,
  tree: BookmarkTree,
  transport: AppTransport
): Promise<SplitNode> {
  if (saved.type !== 'pane') {
    const [first, second] = await Promise.all([
      restoreSplitNode(saved.first, tree, transport),
      restoreSplitNode(saved.second, tree, transport),
    ]);
    return {
      type: 'split',
      id: saved.id || `split-${uid()}`,
      direction: saved.direction === 'vertical' ? 'vertical' : 'horizontal',
      ratio: Math.min(0.85, Math.max(0.15, saved.ratio ?? 0.5)),
      first,
      second,
    };
  }

  const paneId = saved.id || `pane-${uid()}`;
  const encoding = saved.encoding || 'utf-8';
  const startup_command = saved.startup_command ?? null;
  const keepalive_interval_secs = saved.keepalive_interval_secs ?? null;
  const size = { cols: 100, rows: 30 };

  if (saved.bookmark_id) {
    const bm = tree.bookmarks.find((b) => b.id === saved.bookmark_id);
    if (bm) {
      try {
        const cfg = await transport.buildConfigFromBookmark(bm.id, size);
        if (bookmarkNeedsPasswordPrompt(bm)) {
          return makePane(bm.name || saved.title, cfg, bm.id, {
            id: paneId,
            status: 'closed',
            needsReconnectPrompt: true,
          });
        }
        return makePane(bm.name || saved.title, cfg, bm.id, { id: paneId });
      } catch {
        // Fall through to metadata restore if bookmark build fails
      }
    }
  }

  if (saved.protocol === 'ssh') {
    const host = saved.host || '127.0.0.1';
    const port = saved.port || 22;
    const username = saved.username || 'root';
    if (saved.auth_type === 'none') {
      return makePane(
        saved.title,
        {
          protocol: 'ssh',
          host,
          port,
          username,
          auth: { auth_type: 'none' },
          size,
          encoding,
          startup_command,
          keepalive_interval_secs,
        },
        null,
        { id: paneId }
      );
    }
    if (saved.auth_type === 'private_key' && saved.key_path) {
      return makePane(
        saved.title,
        {
          protocol: 'ssh',
          host,
          port,
          username,
          auth: { auth_type: 'private_key', key_path: saved.key_path },
          size,
          encoding,
          startup_command,
          keepalive_interval_secs,
        },
        null,
        { id: paneId }
      );
    }
    return makePane(
      saved.title,
      {
        protocol: 'ssh',
        host,
        port,
        username,
        auth: { auth_type: 'password', password: '' },
        size,
        encoding,
        startup_command,
        keepalive_interval_secs,
      },
      null,
      { id: paneId, status: 'closed', needsReconnectPrompt: true }
    );
  }

  if (saved.protocol === 'telnet') {
    return makePane(
      saved.title,
      {
        protocol: 'telnet',
        host: saved.host || '127.0.0.1',
        port: saved.port || 23,
        size,
        encoding,
        username: saved.username ?? null,
        startup_command,
        keepalive_interval_secs,
      },
      null,
      { id: paneId }
    );
  }

  return makePane(
    saved.title || 'Local Shell',
    {
      protocol: 'local_pty',
      shell: saved.shell ?? undefined,
      cwd: saved.cwd ?? undefined,
      size,
      encoding,
      startup_command,
      keepalive_interval_secs,
    },
    null,
    { id: paneId }
  );
}

interface ConnectedPaneEntry {
  tabId: string;
  tabTitle: string;
  pane: PaneNode;
}

interface AppState {
  transport: AppTransport;
  tabs: TabItem[];
  activeTabId: string | null;
  activePaneId: string | null;
  workspaceTree: WorkspaceSplitTree<TabItem> | null;
  activeGroupId: string | null;
  fontZoomBadge: number | null;
  bookmarkTree: BookmarkTree;
  settings: AppSettings;
  appLockState: 'checking' | 'locked' | 'unlocked';
  masterPasswordEnabled: boolean;
  masterKeyMode: MasterKeyMode;
  workspaceHydrated: boolean;
  /** False while `settings` still holds defaults because the saved ones could not be read. */
  settingsLoaded: boolean;

  // System fonts cache
  systemFonts: SystemFontInfo[];
  systemFontsLoading: boolean;

  // VS Code-style Dock & ActivityBar layout state
  viewZone: Record<DockViewId, DockZone>;
  leftOpen: boolean;
  leftActiveView: DockViewId | null;
  leftWidth: number;
  rightOpen: boolean;
  rightActiveView: DockViewId | null;
  rightWidth: number;
  bottomOpen: boolean;
  bottomActiveView: DockViewId | null;
  bottomHeight: number;

  // Broadcast drawer state
  broadcastMode: BroadcastMode;

  /** Never persisted, so the app always starts with sync off. */
  inputSyncMode: InputSyncMode;
  /** Scope restored when sync is toggled back on. */
  lastInputSyncScope: InputSyncScope;

  // Modals, password prompt, close confirmation & search
  settingsOpen: boolean;
  aboutOpen: boolean;
  tutorialOpen: boolean;
  manualOpen: boolean;
  manualSectionId: string;
  quickConnectOpen: boolean;
  editingBookmark: Bookmark | null;
  quickConnectDefaultFolderId: string | null;
  saveFromPaneDraft: SaveFromPaneDraft | null;
  quickSshModal: QuickSshModalState | null;
  pendingClose: PendingCloseState | null;
  pendingDelete: PendingDeleteState | null;
  bookmarkTransferModal: 'export' | 'import' | null;
  searchPaneId: string | null;

  // v0.11.0 UI & transfer states
  fullscreenMode: FullscreenMode;
  /** Always equals `fullscreenMode !== 'none'`. */
  isFullscreen: boolean;
  keybindCapturing: boolean;
  quickCommandModalOpen: boolean;
  editingQuickCommand: QuickCommand | null;
  quickCommandDefaultFolderId: string | null;
  delayedSendProgress: DelayedSendProgressEvent | null;
  taskNotifications: TaskNotificationItem[];

  // Drag state
  draggingItem: DragPayload | null;

  initialize: () => Promise<void>;
  unlockWithMasterPassword: (password: string) => Promise<boolean>;
  setMasterKeyMode: (
    mode: MasterKeyMode,
    newPassword?: string | null,
    currentPassword?: string | null
  ) => Promise<void>;
  setMasterPassword: (
    newPassword: string,
    currentPassword?: string | null
  ) => Promise<void>;
  disableMasterPassword: (currentPassword: string) => Promise<void>;
  loadSystemFonts: () => Promise<void>;
  adjustFontSize: (action: FontZoomAction) => void;
  openSftpForActiveSession: () => Promise<void>;

  openSessionTab: (
    title: string,
    config: SessionConfig,
    bookmarkId?: string | null
  ) => string;
  openLocalTab: () => void;
  setActiveTab: (tabId: string) => void;
  cycleTab: (direction: 1 | -1) => void;
  reorderTab: (
    sourceTabId: string,
    targetTabId: string,
    position: 'before' | 'after'
  ) => void;
  reorderSessionTabInGroup: (
    groupId: string,
    sourceTabId: string,
    targetTabId: string,
    position: 'before' | 'after'
  ) => void;
  setActiveSessionTab: (groupId: string, tabId: string) => void;
  setWorkspaceSplitRatio: (splitId: string, ratio: number) => void;
  dropOnGroup: (
    targetGroupId: string,
    zone: WorkspaceDropZone,
    payload: DragPayload
  ) => Promise<void>;
  openLocalTabInGroup: (groupId: string) => void;
  /** Opens a new session with the same settings right after the given tab. */
  duplicateTab: (groupId: string, tabId: string) => void;
  setActivePane: (paneId: string) => void;
  navigateSplitPane: (direction: PaneNavigationDirection) => boolean;
  closeTab: (tabId: string) => void;
  closePane: (tabId: string, paneId: string) => void;
  requestCloseTab: (tabId: string) => void;
  requestClosePane: (tabId: string, paneId: string) => void;
  requestCloseActiveSession: () => void;
  requestAppExit: () => Promise<void>;
  confirmPendingClose: () => void;
  cancelPendingClose: () => void;
  setSplitRatio: (tabId: string, splitId: string, ratio: number) => void;
  setPaneSession: (
    paneId: string,
    sessionId: SessionId | null,
    status: PaneNode['status'],
    errorMessage?: string
  ) => void;
  setPaneDetectedHostname: (paneId: string, hostname: string) => void;
  setPaneDetectedCwd: (paneId: string, cwd: string) => void;
  setPaneDims: (paneId: string, cols: number, rows: number) => void;
  setPaneProgress: (paneId: string, state: TaskProgressState | null) => void;
  toggleTabProgressMonitor: (tabId: string) => void;
  addTaskNotification: (item: Omit<TaskNotificationItem, 'id' | 'timestamp'>) => void;
  dismissTaskNotification: (id: string) => void;
  setKeybindCapturing: (capturing: boolean) => void;
  toggleFullscreen: (target?: Exclude<FullscreenMode, 'none'>) => Promise<void>;
  toggleStatusBar: () => Promise<void>;
  toggleQuickCommandBar: () => Promise<void>;
  openQuickCommandModal: (
    cmd?: QuickCommand | null,
    defaultFolderId?: string | null
  ) => void;
  closeQuickCommandModal: () => void;
  saveQuickCommand: (cmd: QuickCommand) => Promise<void>;
  deleteQuickCommand: (id: string) => Promise<void>;
  saveQuickCommandFolder: (folder: QuickCommandFolder) => Promise<void>;
  renameQuickCommandFolder: (id: string, name: string) => Promise<void>;
  requestDeleteQuickCommandFolder: (folder: QuickCommandFolder) => void;
  moveQuickCommand: (commandId: string, targetFolderId: string | null) => Promise<void>;
  moveQuickCommandFolder: (folderId: string, targetParentId: string | null) => Promise<void>;
  runQuickCommand: (cmd: QuickCommand, targetMode?: 'focused' | 'broadcast') => Promise<number>;
  disconnectActiveSession: () => void;
  reconnectActiveSession: () => void;
  applyExternalSettings: (settings: AppSettings) => void;
  setDelayedSendProgress: (ev: DelayedSendProgressEvent | null) => void;
  setPaneEncoding: (paneId: string, encoding: string) => Promise<void>;
  linkPaneToBookmark: (paneId: string, bookmarkId: string) => void;
  resetSavedSessions: () => Promise<void>;
  resetTerminalSettings: () => Promise<void>;

  setDraggingItem: (item: DragPayload | null) => void;
  dropOnPane: (
    targetTabId: string,
    targetPaneId: string,
    zone: DropZone,
    payload: DragPayload
  ) => Promise<void>;
  detachPaneToNewTab: (sourceTabId: string, paneId: string) => void;

  // VS Code Dock & Activity Bar actions
  toggleZoneOpen: (zone: DockZone) => void;
  toggleView: (viewId: DockViewId) => void;
  moveViewToZone: (viewId: DockViewId, targetZone: DockZone) => void;
  setZoneSize: (zone: DockZone, size: number) => void;

  // Broadcast controls
  setBroadcastMode: (mode: BroadcastMode) => void;
  getAllConnectedPanes: () => ConnectedPaneEntry[];
  getVisibleConnectedPanes: () => PaneNode[];
  getBroadcastTargetIds: () => SessionId[];
  sendBroadcastInput: (text: string, appendCr?: boolean) => Promise<number>;
  sendBroadcastCtrlC: () => Promise<number>;

  // Interactive input sync
  setInputSyncMode: (mode: InputSyncMode) => void;
  getInputSyncTargetIds: (originSessionId: SessionId) => SessionId[];

  // Modals & SSH Quick Password Prompt
  setSettingsOpen: (open: boolean) => void;
  setAboutOpen: (open: boolean) => void;
  setTutorialOpen: (open: boolean) => void;
  openManual: (sectionId?: string) => void;
  setManualOpen: (open: boolean) => void;
  setManualSection: (sectionId: string) => void;
  openQuickConnect: (
    bookmark?: Bookmark | null,
    defaultFolderId?: string | null
  ) => void;
  openSaveBookmarkFromPane: (pane: PaneNode) => void;
  closeQuickConnect: () => void;
  openQuickSshModal: () => void;
  openReconnectSshPrompt: (paneId: string, target: QuickSshPromptState) => void;
  proceedQuickSshToPassword: (target: QuickSshPromptState) => void;
  closeQuickSshModal: () => void;
  submitSshPassword: (
    password: string,
    startupCommand?: string
  ) => Promise<void>;
  toggleSearchPane: (paneId: string | null) => void;

  // Storage & Delete Confirmation / Import-Export
  refreshBookmarks: () => Promise<void>;
  saveFolder: (folder: Folder) => Promise<void>;
  removeFolder: (id: string) => Promise<void>;
  saveBookmark: (bookmark: Bookmark, secret?: string) => Promise<void>;
  removeBookmark: (id: string) => Promise<void>;
  reorderBookmarkTree: (req: TreeReorderRequest) => Promise<void>;
  requestDeleteBookmark: (bm: Bookmark) => void;
  requestDeleteFolder: (folder: Folder) => void;
  requestDeleteSftpEntry: (params: {
    sessionId: SessionId;
    path: string;
    name: string;
    isDir: boolean;
    items?: Array<{ path: string; name: string; isDir: boolean }>;
    onDone: () => void;
  }) => void;
  requestDeleteLocalEntry: (params: {
    path: string;
    name: string;
    isDir: boolean;
    items?: Array<{ path: string; name: string; isDir: boolean }>;
    onDone: () => void;
  }) => void;
  confirmPendingDelete: () => Promise<void>;
  cancelPendingDelete: () => void;
  openBookmarkTransfer: (tab: 'export' | 'import') => void;
  closeBookmarkTransfer: () => void;
  exportBookmarksBundle: (includeSecrets: boolean) => Promise<BookmarkExportBundle>;
  importBookmarksBundle: (
    bundle: BookmarkExportBundle,
    mode: ImportMode,
    vaultPassword?: string | null
  ) => Promise<BookmarkImportResult>;
  connectBookmark: (bookmark: Bookmark) => Promise<void>;
  connectBookmarks: (bookmarks: Bookmark[]) => Promise<void>;
  connectBookmarkSftp: (
    bookmark: Bookmark,
    initialCwd?: string | null
  ) => Promise<void>;
  openFtpTab: (bookmark: Bookmark, passwordOverride?: string | null) => Promise<void>;
  openFtpDirectTab: (config: FtpConnectionConfig, title?: string) => Promise<void>;
  openSftpDirectTab: (
    config: SessionConfig,
    title?: string,
    initialCwd?: string | null
  ) => Promise<void>;
  reconnectSftpTab: (tabId: string) => Promise<void>;
  updateSettings: (settings: AppSettings) => Promise<void>;
  getActivePane: () => PaneNode | null;

  // Startup auto-update notification & confirmation modal
  isStoreManaged: boolean;
  availableUpdate: UpdateCheckResult | null;
  updateNotificationDismissed: boolean;
  updateConfirmOpen: boolean;
  updateInstalling: boolean;
  updateInstallError: string | null;
  checkForUpdatesInBackground: () => Promise<void>;
  setAvailableUpdate: (res: UpdateCheckResult | null) => void;
  dismissUpdateNotification: () => void;
  openUpdateConfirm: () => void;
  closeUpdateConfirm: () => void;
  confirmAndInstallUpdate: () => Promise<void>;
}

const pendingBookmarkPasswordSaves = new Map<
  string,
  { bookmarkId: string; password: string; overwriteExisting?: boolean }
>();

let workspaceSaveTimer: number | undefined;
let fontZoomSaveTimer: number | undefined;
let fontZoomBadgeTimer: number | undefined;

function serializeWorkspaceNode(
  node: WorkspaceSplitTree<TabItem>
): SavedWorkspaceNode | null {
  if (node.type === 'group') {
    const savedTabs: SavedPaneNode[] = [];
    for (const t of node.tabs) {
      if (isTerminalTab(t)) {
        savedTabs.push(serializePane(firstPane(t.root)));
      }
    }
    if (savedTabs.length === 0) return null;
    const activeTabId = savedTabs.some((st) => st.id === node.activeTabId)
      ? node.activeTabId
      : savedTabs[0].id;
    return {
      type: 'group',
      id: node.id,
      tabs: savedTabs,
      active_tab_id: activeTabId,
    };
  }
  const first = serializeWorkspaceNode(node.first);
  const second = serializeWorkspaceNode(node.second);
  if (!first) return second;
  if (!second) return first;
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first,
    second,
  };
}

function buildWorkspaceSnapshot(state: AppState): WorkspaceState {
  const terminalTabs = state.tabs.filter(isTerminalTab);
  const activeTerminalTab = terminalTabs.find(
    (t) => t.id === state.activeTabId
  );
  const fallbackTab = activeTerminalTab ?? terminalTabs[0] ?? null;
  const activePaneId =
    fallbackTab &&
    state.activePaneId &&
    findPane(fallbackTab.root, state.activePaneId)
      ? state.activePaneId
      : fallbackTab
        ? firstPane(fallbackTab.root).id
        : null;

  return {
    layout: {
      view_zone: { ...state.viewZone },
      left_open: state.leftOpen,
      left_active_view: state.leftActiveView,
      left_width: Math.round(state.leftWidth),
      right_open: state.rightOpen,
      right_active_view: state.rightActiveView,
      right_width: Math.round(state.rightWidth),
      bottom_open: state.bottomOpen,
      bottom_active_view: state.bottomActiveView,
      bottom_height: Math.round(state.bottomHeight),
      broadcast_mode: state.broadcastMode,
      layout_version: 2,
    },
    tabs: terminalTabs.map((t): SavedTabItem => ({
      id: t.id,
      title: t.title,
      root: serializeSplitNode(t.root),
    })),
    active_tab_id: fallbackTab?.id ?? null,
    active_pane_id: activePaneId,
    workspace_tree: state.workspaceTree
      ? serializeWorkspaceNode(state.workspaceTree)
      : null,
    active_group_id: state.activeGroupId,
  };
}

async function restoreWorkspaceTree(
  saved: SavedWorkspaceNode,
  tree: BookmarkTree,
  transport: AppTransport
): Promise<WorkspaceSplitTree<TabItem> | null> {
  if (saved.type === 'group') {
    const restored: TabItem[] = [];
    for (const sp of saved.tabs) {
      const pane = (await restoreSplitNode(
        { type: 'pane', ...sp },
        tree,
        transport
      )) as PaneNode;
      restored.push({
        id: pane.id,
        title: pane.title,
        root: pane,
      });
    }
    if (restored.length === 0) return null;
    const activeTabId = restored.some((t) => t.id === saved.active_tab_id)
      ? saved.active_tab_id
      : restored[0].id;
    return {
      type: 'group',
      id: saved.id || `grp-${uid()}`,
      tabs: restored,
      activeTabId,
    };
  }
  const [first, second] = await Promise.all([
    restoreWorkspaceTree(saved.first, tree, transport),
    restoreWorkspaceTree(saved.second, tree, transport),
  ]);
  if (!first) return second;
  if (!second) return first;
  return {
    type: 'split',
    id: saved.id || `wsplit-${uid()}`,
    direction: saved.direction === 'vertical' ? 'vertical' : 'horizontal',
    ratio: Math.min(0.85, Math.max(0.15, saved.ratio ?? 0.5)),
    first,
    second,
  };
}

function makeSingleTabFromPane(pane: PaneNode): TerminalTabItem {
  return {
    id: pane.id,
    title: pane.title,
    root: pane,
  };
}

async function hydrateUnlockedWorkspace(
  transport: AppTransport
): Promise<{
  bookmarkTree: BookmarkTree;
  tabs: TabItem[];
  activeTabId: string | null;
  activePaneId: string | null;
  workspaceTree: WorkspaceSplitTree<TabItem>;
  activeGroupId: string;
  layout: ReturnType<typeof normalizeLayoutState>;
}> {
  const [tree, ws] = await Promise.all([
    transport.listBookmarkTree(),
    transport.getWorkspaceState().catch(() => null),
  ]);

  const layout = normalizeLayoutState(ws?.layout);
  let workspaceTree: WorkspaceSplitTree<TabItem> | null = null;

  if (ws?.workspace_tree) {
    try {
      workspaceTree = await restoreWorkspaceTree(
        ws.workspace_tree,
        tree,
        transport
      );
    } catch (err) {
      console.warn('Failed to restore workspace_tree:', err);
    }
  }

  // Migrate legacy tabs (flattening each pane into a single unified session tab)
  if (!workspaceTree && ws && Array.isArray(ws.tabs) && ws.tabs.length > 0) {
    const migrated: TabItem[] = [];
    for (const savedTab of ws.tabs) {
      try {
        const root = await restoreSplitNode(savedTab.root, tree, transport);
        for (const p of collectPanes(root)) {
          migrated.push(makeSingleTabFromPane(p));
        }
      } catch (err) {
        console.warn('Skipped invalid saved tab:', err);
      }
    }
    if (migrated.length > 0) {
      const preferredId =
        migrated.find((t) => t.id === ws.active_pane_id)?.id ??
        migrated[0].id;
      workspaceTree = {
        type: 'group',
        id: `grp-${uid()}`,
        tabs: migrated,
        activeTabId: preferredId,
      };
    }
  }

  if (!workspaceTree) {
    const fallbackPane = makePane('Local Shell', createLocalPtyConfig());
    const fallbackTab = makeSingleTabFromPane(fallbackPane);
    workspaceTree = {
      type: 'group',
      id: `grp-${uid()}`,
      tabs: [fallbackTab],
      activeTabId: fallbackTab.id,
    };
  }

  const allTabs = collectAllTabs(workspaceTree);
  const activeGroup =
    (ws?.active_group_id && findGroup(workspaceTree, ws.active_group_id)) ||
    firstGroup(workspaceTree);
  const activeTab =
    activeGroup.tabs.find((t) => t.id === activeGroup.activeTabId) ??
    activeGroup.tabs[0] ??
    allTabs[0];
  const activePane =
    activeTab && isTerminalTab(activeTab) ? firstPane(activeTab.root) : null;

  return {
    bookmarkTree: tree,
    tabs: allTabs,
    activeTabId: activeTab?.id ?? null,
    activePaneId: activePane?.id ?? null,
    workspaceTree,
    activeGroupId: activeGroup.id,
    layout,
  };
}

export const useAppStore = create<AppState>((rawSet, get) => {
  const syncTabsIntoTree = (
    prevTree: WorkspaceSplitTree<TabItem> | null,
    prevActiveGroupId: string | null,
    nextTabs: TabItem[],
    nextActiveTabId?: string | null
  ): {
    workspaceTree: WorkspaceSplitTree<TabItem> | null;
    activeGroupId: string | null;
  } => {
    const byId = new Map(nextTabs.map((t) => [t.id, t]));
    let tree = prevTree;

    // 1. Update existing tabs in-place & remove deleted tabs
    if (tree) {
      const syncNode = (
        node: WorkspaceSplitTree<TabItem>
      ): WorkspaceSplitTree<TabItem> | null => {
        if (node.type === 'group') {
          const updatedTabs: TabItem[] = [];
          for (const existing of node.tabs) {
            const match = byId.get(existing.id);
            if (match) updatedTabs.push(match);
          }
          if (updatedTabs.length === 0) return null;
          const activeTabId = updatedTabs.some((t) => t.id === node.activeTabId)
            ? node.activeTabId
            : updatedTabs[updatedTabs.length - 1].id;
          return { ...node, tabs: updatedTabs, activeTabId };
        }
        const first = syncNode(node.first);
        const second = syncNode(node.second);
        if (!first) return second;
        if (!second) return first;
        return { ...node, first, second };
      };
      tree = syncNode(tree);
    }

    // 2. Append any newly added tabs into active group (or create root group)
    const existingIds = new Set(collectAllTabs(tree).map((t) => t.id));
    const addedTabs = nextTabs.filter((t) => !existingIds.has(t.id));
    let activeGroupId = prevActiveGroupId;

    for (const added of addedTabs) {
      if (!tree) {
        const newGrpId = `grp-${uid()}`;
        tree = {
          type: 'group',
          id: newGrpId,
          tabs: [added],
          activeTabId: added.id,
        };
        activeGroupId = newGrpId;
      } else {
        const targetGrpId =
          activeGroupId && findGroup(tree, activeGroupId)
            ? activeGroupId
            : firstGroup(tree).id;
        tree = addTabToGroup(tree, targetGrpId, added, true);
        activeGroupId = targetGrpId;
      }
    }

    // 3. Ensure activeGroupId points to an existing group and activate nextActiveTabId if specified
    if (tree) {
      if (nextActiveTabId) {
        const owning = findGroupContainingTab(tree, nextActiveTabId);
        if (owning) {
          activeGroupId = owning.id;
          tree = mapAllTabs(tree, (t) => t);
          const activateInGroup = (
            node: WorkspaceSplitTree<TabItem>
          ): WorkspaceSplitTree<TabItem> => {
            if (node.type === 'group') {
              return node.id === owning.id
                ? { ...node, activeTabId: nextActiveTabId }
                : node;
            }
            return {
              ...node,
              first: activateInGroup(node.first),
              second: activateInGroup(node.second),
            };
          };
          tree = activateInGroup(tree);
        }
      } else if (!activeGroupId || !findGroup(tree, activeGroupId)) {
        activeGroupId = firstGroup(tree).id;
      }
    } else {
      activeGroupId = null;
    }

    return { workspaceTree: tree, activeGroupId };
  };

  const set: typeof rawSet = (partial, replace) => {
    if (replace) {
      rawSet(partial as AppState, true);
      return;
    }
    rawSet((prev) => {
      const nextPatch =
        typeof partial === 'function' ? partial(prev) : partial;
      if (
        nextPatch &&
        typeof nextPatch === 'object' &&
        'tabs' in nextPatch &&
        !('workspaceTree' in nextPatch) &&
        Array.isArray(nextPatch.tabs)
      ) {
        const synced = syncTabsIntoTree(
          prev.workspaceTree,
          prev.activeGroupId,
          nextPatch.tabs,
          'activeTabId' in nextPatch ? nextPatch.activeTabId : undefined
        );
        return {
          ...nextPatch,
          workspaceTree: synced.workspaceTree,
          activeGroupId: synced.activeGroupId,
        };
      }
      return nextPatch;
    });
  };

  const commitTree = (
    tree: WorkspaceSplitTree<TabItem> | null,
    preferredGroupId?: string | null,
    preferredTabId?: string | null
  ) => {
    if (!tree) {
      set({
        workspaceTree: null,
        activeGroupId: null,
        tabs: [],
        activeTabId: null,
        activePaneId: null,
      });
      return;
    }
    const allTabs = collectAllTabs(tree);
    let grp: WorkspaceGroupNode<TabItem> | null = null;
    if (preferredTabId) {
      grp = findGroupContainingTab(tree, preferredTabId);
    }
    if (!grp && preferredGroupId) {
      grp = findGroup(tree, preferredGroupId);
    }
    if (!grp) {
      grp = firstGroup(tree);
    }
    const activeTab =
      (preferredTabId && grp.tabs.find((t) => t.id === preferredTabId)) ||
      grp.tabs.find((t) => t.id === grp.activeTabId) ||
      grp.tabs[0];
    const ensureActive = (
      node: WorkspaceSplitTree<TabItem>
    ): WorkspaceSplitTree<TabItem> => {
      if (node.type === 'group') {
        return node.id === grp!.id
          ? { ...node, activeTabId: activeTab?.id ?? null }
          : node;
      }
      return {
        ...node,
        first: ensureActive(node.first),
        second: ensureActive(node.second),
      };
    };
    const finalTree = activeTab ? ensureActive(tree) : tree;
    set({
      workspaceTree: finalTree,
      activeGroupId: grp.id,
      tabs: allTabs,
      activeTabId: activeTab?.id ?? null,
      activePaneId:
        activeTab && isTerminalTab(activeTab)
          ? firstPane(activeTab.root).id
          : null,
    });
  };

  const scheduleSaveWorkspaceState = () => {
    const s = get();
    if (!s.workspaceHydrated || s.appLockState !== 'unlocked') return;
    window.clearTimeout(workspaceSaveTimer);
    workspaceSaveTimer = window.setTimeout(() => {
      const latest = get();
      if (!latest.workspaceHydrated || latest.appLockState !== 'unlocked') return;
      void latest.transport
        .saveWorkspaceState(buildWorkspaceSnapshot(latest))
        .catch((err) => console.warn('Workspace state save failed:', err));
    }, 250);
  };

  const flushWorkspaceState = async () => {
    window.clearTimeout(workspaceSaveTimer);
    const s = get();
    if (!s.workspaceHydrated || s.appLockState !== 'unlocked') return;
    try {
      await s.transport.saveWorkspaceState(buildWorkspaceSnapshot(s));
    } catch (err) {
      console.warn('Workspace flush failed:', err);
    }
  };

  return {
    transport: getTransport(),
    tabs: [],
    activeTabId: null,
    activePaneId: null,
    workspaceTree: null,
    activeGroupId: null,
    fontZoomBadge: null,
    bookmarkTree: { folders: [], bookmarks: [] },
    settings: DEFAULT_SETTINGS,
    appLockState: 'checking',
    masterPasswordEnabled: false,
    masterKeyMode: 'default',
    workspaceHydrated: false,
    settingsLoaded: false,

    systemFonts: [],
    systemFontsLoading: false,

    viewZone: {
      bookmarks: 'left',
      quick_commands: 'left',
      broadcast: 'bottom',
    },
    leftOpen: true,
    leftActiveView: 'bookmarks',
    leftWidth: 260,
    rightOpen: false,
    rightActiveView: null,
    rightWidth: 260,
    bottomOpen: false,
    bottomActiveView: 'broadcast',
    bottomHeight: 195,

    broadcastMode: 'visible',
    inputSyncMode: 'off',
    lastInputSyncScope: 'visible',

    settingsOpen: false,
    aboutOpen: false,
    tutorialOpen: false,
    manualOpen: false,
    manualSectionId: 'getting-started',
    quickConnectOpen: false,
    editingBookmark: null,
    quickConnectDefaultFolderId: null,
    saveFromPaneDraft: null,
    quickSshModal: null,
    pendingClose: null,
    pendingDelete: null,
    bookmarkTransferModal: null,
    searchPaneId: null,
    fullscreenMode: 'none',
    isFullscreen: false,
    keybindCapturing: false,
    quickCommandModalOpen: false,
    editingQuickCommand: null,
    quickCommandDefaultFolderId: null,
    delayedSendProgress: null,
    taskNotifications: [],
    draggingItem: null,

    isStoreManaged: false,
    availableUpdate: null,
    updateNotificationDismissed: false,
    updateConfirmOpen: false,
    updateInstalling: false,
    updateInstallError: null,

    initialize: async () => {
      const { transport } = get();
      try {
        const [mpStatus, loadedSettings, storeManaged] = await Promise.all([
          transport.getMasterPasswordStatus(),
          transport.getSettings(),
          transport.isStoreManagedInstall().catch(() => false),
        ]);
        const mode: MasterKeyMode =
          mpStatus.mode ??
          loadedSettings.master_key_mode ??
          (mpStatus.enabled ? 'vault' : 'default');
        const normalized = normalizeSettings(
          loadedSettings,
          mpStatus.enabled && mpStatus.configured,
          mode
        );
        applySettingsToAllTerminals(normalized);

        if (mpStatus.enabled && mpStatus.configured && !mpStatus.unlocked) {
          set({
            isStoreManaged: storeManaged,
            settings: normalized,
            appLockState: 'locked',
            masterPasswordEnabled: true,
            masterKeyMode: mode,
          });
          return;
        }

        const hydrated = await hydrateUnlockedWorkspace(transport);
        set({
          isStoreManaged: storeManaged,
          bookmarkTree: hydrated.bookmarkTree,
          tabs: hydrated.tabs,
          activeTabId: hydrated.activeTabId,
          activePaneId: hydrated.activePaneId,
          workspaceTree: hydrated.workspaceTree,
          activeGroupId: hydrated.activeGroupId,
          ...hydrated.layout,
          settings: normalized,
          appLockState: 'unlocked',
          masterPasswordEnabled: mpStatus.enabled && mpStatus.configured,
          masterKeyMode: mode,
          workspaceHydrated: true,
          settingsLoaded: true,
        });
        if (!storeManaged) {
          void get().checkForUpdatesInBackground();
        }
      } catch (err) {
        console.warn('Initial load deferred:', err);
        const fallbackPane = makePane('Local Shell', createLocalPtyConfig());
        const fallbackTab: TabItem = {
          id: `tab-${uid()}`,
          title: 'Local Shell',
          root: fallbackPane,
        };
        set({
          tabs: [fallbackTab],
          activeTabId: fallbackTab.id,
          activePaneId: fallbackPane.id,
          appLockState: 'unlocked',
          workspaceHydrated: true,
        });
      }
    },

    unlockWithMasterPassword: async (password) => {
      const { transport } = get();
      const ok = await transport.verifyMasterPassword(password);
      if (!ok) return false;
      const [loadedSettings, hydrated] = await Promise.all([
        transport.getSettings(),
        hydrateUnlockedWorkspace(transport),
      ]);
      const normalized = normalizeSettings(loadedSettings, true, 'vault');
      set({
        bookmarkTree: hydrated.bookmarkTree,
        tabs: hydrated.tabs,
        activeTabId: hydrated.activeTabId,
        activePaneId: hydrated.activePaneId,
        workspaceTree: hydrated.workspaceTree,
        activeGroupId: hydrated.activeGroupId,
        ...hydrated.layout,
        settings: normalized,
        appLockState: 'unlocked',
        masterPasswordEnabled: true,
        masterKeyMode: 'vault',
        workspaceHydrated: true,
        settingsLoaded: true,
      });
      applySettingsToAllTerminals(normalized);
      void get().checkForUpdatesInBackground();
      return true;
    },

    setMasterKeyMode: async (mode, newPassword, currentPassword) => {
      const status = await get().transport.setMasterKeyMode(
        mode,
        newPassword ?? null,
        currentPassword ?? null
      );
      const nextMode: MasterKeyMode = status.mode ?? mode;
      const enabled = nextMode === 'vault';
      set((s) => ({
        masterKeyMode: nextMode,
        masterPasswordEnabled: enabled,
        settings: {
          ...s.settings,
          master_key_mode: nextMode,
          master_password_enabled: enabled,
        },
      }));
    },

    setMasterPassword: async (newPassword, currentPassword) => {
      await get().setMasterKeyMode(
        'vault',
        newPassword,
        currentPassword ?? null
      );
    },

    disableMasterPassword: async (currentPassword) => {
      await get().setMasterKeyMode('default', null, currentPassword);
    },

    adjustFontSize: (action) => {
      const cur = get().settings.font_size ?? 14;
      const nextSize = computeNextFontSize(cur, action);
      const nextSettings = { ...get().settings, font_size: nextSize };
      set({ settings: nextSettings, fontZoomBadge: nextSize });
      applySettingsToAllTerminals(nextSettings);
      window.clearTimeout(fontZoomBadgeTimer);
      fontZoomBadgeTimer = window.setTimeout(() => {
        set({ fontZoomBadge: null });
      }, 1200);
      window.clearTimeout(fontZoomSaveTimer);
      fontZoomSaveTimer = window.setTimeout(() => {
        void get()
          .transport.saveSettings(get().settings)
          .catch((err) => console.warn('Font size save failed:', err));
      }, 300);
    },

    openSftpForActiveSession: async () => {
      const s = get();
      const pane = s.getActivePane();
      if (!pane || pane.config.protocol !== 'ssh') return;
      const initialCwd = resolveTerminalCurrentCwd(pane.id, pane.detectedCwd);
      if (pane.bookmarkId) {
        const bm = s.bookmarkTree.bookmarks.find(
          (b) => b.id === pane.bookmarkId
        );
        if (bm && bm.protocol === 'ssh') {
          await s.connectBookmarkSftp(bm, initialCwd);
          return;
        }
      }
      await s.openSftpDirectTab(pane.config, pane.title, initialCwd);
    },

    loadSystemFonts: async () => {
      if (get().systemFonts.length > 0 || get().systemFontsLoading) return;
      set({ systemFontsLoading: true });
      try {
        const fonts = await get().transport.listSystemFonts();
        set({ systemFonts: fonts, systemFontsLoading: false });
      } catch {
        set({
          systemFonts: [
            { family: 'Cascadia Code' },
            { family: 'Consolas' },
            { family: 'Courier New' },
            { family: 'DejaVu Sans Mono' },
            { family: 'Fira Code' },
            { family: 'JetBrains Mono' },
            { family: 'Menlo' },
            { family: 'Monaco' },
            { family: 'monospace' },
          ],
          systemFontsLoading: false,
        });
      }
    },

    openSessionTab: (title, config, bookmarkId = null) => {
      const pane = makePane(title, config, bookmarkId);
      const tab: TabItem = {
        id: `tab-${uid()}`,
        title,
        root: pane,
      };
      set((s) => ({
        tabs: [...s.tabs, tab],
        activeTabId: tab.id,
        activePaneId: pane.id,
      }));
      scheduleSaveWorkspaceState();
      return pane.id;
    },

    openLocalTab: () => {
      get().openSessionTab('Local Shell', createLocalPtyConfig());
    },

    setActiveTab: (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab) return;
      if (!isTerminalTab(tab)) {
        set({ activeTabId: tabId, activePaneId: null });
        return;
      }
      const currentPane = get().activePaneId;
      const existsInTab = currentPane ? findPane(tab.root, currentPane) : null;
      set({
        activeTabId: tabId,
        activePaneId: existsInTab ? existsInTab.id : firstPane(tab.root).id,
      });
      scheduleSaveWorkspaceState();
    },

    cycleTab: (direction) => {
      const { workspaceTree, tabs, activeTabId } = get();
      const target = resolveCycledTabTarget(workspaceTree, activeTabId, direction);
      if (target && workspaceTree) {
        commitTree(workspaceTree, target.groupId, target.tab.id);
        scheduleSaveWorkspaceState();
        if (isTerminalTab(target.tab)) {
          const targetPaneId = firstPane(target.tab.root).id;
          focusTerminal(targetPaneId);
          requestAnimationFrame(() => {
            if (get().activePaneId === targetPaneId) {
              focusTerminal(targetPaneId);
            }
          });
          window.setTimeout(() => {
            if (get().activePaneId === targetPaneId) {
              focusTerminal(targetPaneId);
            }
          }, 0);
        }
        return;
      }
      if (tabs.length <= 1) return;
      const curIdx = tabs.findIndex((t) => t.id === activeTabId);
      const startIdx = curIdx === -1 ? 0 : curIdx;
      const nextIdx = (startIdx + direction + tabs.length) % tabs.length;
      const nextTab = tabs[nextIdx];
      if (!nextTab) return;
      if (!isTerminalTab(nextTab)) {
        set({ activeTabId: nextTab.id, activePaneId: null });
        return;
      }
      const targetPane = firstPane(nextTab.root);
      set({
        activeTabId: nextTab.id,
        activePaneId: targetPane.id,
      });
      scheduleSaveWorkspaceState();
      focusTerminal(targetPane.id);
      requestAnimationFrame(() => {
        if (get().activePaneId === targetPane.id) {
          focusTerminal(targetPane.id);
        }
      });
      window.setTimeout(() => {
        if (get().activePaneId === targetPane.id) {
          focusTerminal(targetPane.id);
        }
      }, 0);
    },

    reorderTab: (sourceTabId, targetTabId, position) => {
      const current = get().tabs;
      const nextTabs = reorderTabsList(current, sourceTabId, targetTabId, position);
      if (nextTabs === current) return;
      set({ tabs: nextTabs });
      scheduleSaveWorkspaceState();
    },

    setActivePane: (paneId) => {
      set({ activePaneId: paneId });
      scheduleSaveWorkspaceState();
    },

    openLocalTabInGroup: (groupId) => {
      const pane = makePane('Local Shell', createLocalPtyConfig());
      const tab: TabItem = {
        id: pane.id,
        title: 'Local Shell',
        root: pane,
      };
      const tree = get().workspaceTree;
      if (!tree) {
        commitTree(
          { type: 'group', id: groupId, tabs: [tab], activeTabId: tab.id },
          groupId,
          tab.id
        );
      } else {
        commitTree(addTabToGroup(tree, groupId, tab, true), groupId, tab.id);
      }
      scheduleSaveWorkspaceState();
    },

    duplicateTab: (groupId, tabId) => {
      const tree = get().workspaceTree;
      const source = findGroup(tree, groupId)?.tabs.find((t) => t.id === tabId);
      if (!tree || !source) return;

      let copy: TabItem;
      if (isTerminalTab(source)) {
        const pane = firstPane(source.root);
        const needsReconnectPrompt = Boolean(pane.needsReconnectPrompt);
        const newPane = makePane(
          pane.title,
          structuredClone(pane.config),
          pane.bookmarkId ?? null,
          {
            needsReconnectPrompt,
            status: needsReconnectPrompt ? 'closed' : 'connecting',
          }
        );
        newPane.progressMonitorEnabled = pane.progressMonitorEnabled;
        copy = { ...makeSingleTabFromPane(newPane), title: source.title };
      } else {
        copy = {
          ...source,
          id: `tab-${uid()}`,
          sessionId: null,
          status: 'connecting' as const,
          errorMessage: undefined,
        };
      }

      const withCopy = addTabToGroup(tree, groupId, copy, true);
      commitTree(
        reorderTabInGroup(withCopy, groupId, copy.id, tabId, 'after'),
        groupId,
        copy.id
      );
      scheduleSaveWorkspaceState();
      if (isSftpTab(copy)) void get().reconnectSftpTab(copy.id);
    },

    setActiveSessionTab: (groupId, tabId) => {
      const tree = get().workspaceTree;
      if (!tree) return;
      const grp = findGroup(tree, groupId);
      if (!grp || !grp.tabs.some((t) => t.id === tabId)) return;
      commitTree(tree, groupId, tabId);
      const tab = grp.tabs.find((t) => t.id === tabId);
      if (tab && isTerminalTab(tab)) {
        const targetPaneId = firstPane(tab.root).id;
        focusTerminal(targetPaneId);
        requestAnimationFrame(() => {
          if (get().activePaneId === targetPaneId) {
            focusTerminal(targetPaneId);
          }
        });
      }
      scheduleSaveWorkspaceState();
    },

    reorderSessionTabInGroup: (groupId, sourceTabId, targetTabId, position) => {
      const tree = get().workspaceTree;
      if (!tree) return;
      const next = reorderTabInGroup(
        tree,
        groupId,
        sourceTabId,
        targetTabId,
        position
      );
      if (next !== tree) {
        commitTree(next, groupId, sourceTabId);
        scheduleSaveWorkspaceState();
      }
    },

    setWorkspaceSplitRatio: (splitId, ratio) => {
      const tree = get().workspaceTree;
      if (!tree) return;
      commitTree(
        updateWorkspaceSplitRatio(tree, splitId, ratio),
        get().activeGroupId,
        get().activeTabId
      );
      scheduleSaveWorkspaceState();
    },

    dropOnGroup: async (targetGroupId, zone, payload) => {
      const { workspaceTree, transport } = get();
      if (!workspaceTree) return;

      if (payload.kind === 'session-tab') {
        const check = canDropOnGroup(workspaceTree, targetGroupId, zone, payload);
        if (!check.allowed) return;
        if (zone === 'center') {
          const next = moveTabToGroup(
            workspaceTree,
            payload.tabId,
            targetGroupId
          );
          commitTree(next, targetGroupId, payload.tabId);
          scheduleSaveWorkspaceState();
          return;
        }
        const next = splitGroupWithTab(
          workspaceTree,
          payload.tabId,
          targetGroupId,
          zone,
          () => `wsplit-${uid()}`,
          () => `grp-${uid()}`
        );
        commitTree(next, undefined, payload.tabId);
        scheduleSaveWorkspaceState();
        return;
      }

      if (payload.kind === 'bookmark') {
        const list =
          payload.bookmarks && payload.bookmarks.length > 0
            ? payload.bookmarks
            : [payload.bookmark];
        if (list.length > 1) {
          await get().connectBookmarks(list);
          return;
        }
        const bm = list[0];
        if ((bm.protocol as string) === 'ftp' || (bm.protocol as string) === 'ftps') {
          await get().connectBookmark(bm);
          return;
        }
        if (bookmarkNeedsPasswordPrompt(bm)) {
          if (zone !== 'center') {
            const isTelnet = bm.protocol === 'telnet';
            set({
              quickSshModal: {
                step: 'password',
                target: {
                  host: bm.host?.trim() || '127.0.0.1',
                  port: bm.port || (isTelnet ? 23 : 22),
                  username: bm.username?.trim() || (isTelnet ? '' : 'root'),
                  bookmark: bm,
                  connectMode: 'drop-split',
                  dropGroupTarget: { targetGroupId, zone },
                },
              },
            });
            return;
          }
          await get().connectBookmark(bm);
          return;
        }
        try {
          const cfg = await transport.buildConfigFromBookmark(bm.id, {
            cols: 100,
            rows: 30,
          });
          const pane = makePane(bm.name, cfg, bm.id);
          const newTab: TabItem = makeSingleTabFromPane(pane);
          const latestTree = get().workspaceTree;
          if (!latestTree) {
            commitTree(
              {
                type: 'group',
                id: `grp-${uid()}`,
                tabs: [newTab],
                activeTabId: newTab.id,
              },
              undefined,
              newTab.id
            );
          } else if (zone === 'center') {
            commitTree(
              addTabToGroup(latestTree, targetGroupId, newTab, true),
              targetGroupId,
              newTab.id
            );
          } else {
            const splitRes = splitGroupWithNewTab(
              latestTree,
              newTab,
              targetGroupId,
              zone,
              () => `wsplit-${uid()}`,
              () => `grp-${uid()}`
            );
            commitTree(splitRes.tree, splitRes.groupId, newTab.id);
          }
          scheduleSaveWorkspaceState();
        } catch (err) {
          console.error('Failed to drop bookmark on group:', err);
        }
      }
    },

    navigateSplitPane: (direction) => {
      const { workspaceTree, activeGroupId } = get();
      if (!workspaceTree || !activeGroupId) return false;
      const nextGroupId = findAdjacentGroup(
        workspaceTree,
        activeGroupId,
        direction
      );
      if (!nextGroupId || nextGroupId === activeGroupId) return false;
      const nextGrp = findGroup(workspaceTree, nextGroupId);
      if (!nextGrp) return false;
      const nextTab =
        nextGrp.tabs.find((t) => t.id === nextGrp.activeTabId) ??
        nextGrp.tabs[0];
      if (!nextTab) return false;
      commitTree(workspaceTree, nextGroupId, nextTab.id);
      if (isTerminalTab(nextTab)) {
        const targetPaneId = firstPane(nextTab.root).id;
        focusTerminal(targetPaneId);
        requestAnimationFrame(() => {
          if (get().activePaneId === targetPaneId) {
            focusTerminal(targetPaneId);
          }
        });
      }
      scheduleSaveWorkspaceState();
      return true;
    },

    closeTab: (tabId) => {
      const { tabs, activeTabId } = get();
      const target = tabs.find((t) => t.id === tabId);
      if (target && isTerminalTab(target)) {
        collectPanes(target.root).forEach((p) => {
          pendingBookmarkPasswordSaves.delete(p.id);
          disposeTerminal(p.id);
        });
      } else if (target && isSftpTab(target) && target.sessionId !== null) {
        void get().transport.close(target.sessionId);
      }

      const remaining = tabs.filter((t) => t.id !== tabId);
      if (remaining.length === 0) {
        set({
          tabs: [],
          activeTabId: null,
          activePaneId: null,
        });
        scheduleSaveWorkspaceState();
        return;
      }
      const nextActiveTab =
        activeTabId === tabId
          ? remaining[remaining.length - 1]
          : remaining.find((t) => t.id === activeTabId) ?? remaining[0];
      set({
        tabs: remaining,
        activeTabId: nextActiveTab.id,
        activePaneId: isTerminalTab(nextActiveTab)
          ? firstPane(nextActiveTab.root).id
          : null,
      });
      scheduleSaveWorkspaceState();
    },

    closePane: (tabId, paneId) => {
      pendingBookmarkPasswordSaves.delete(paneId);
      const { tabs } = get();
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || !isTerminalTab(tab)) return;
      const targetPane = findPane(tab.root, paneId);
      if (targetPane) {
        disposeTerminal(targetPane.id);
      }

      const nextRoot = removePaneFromTree(tab.root, paneId);
      if (!nextRoot) {
        const remaining = tabs.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          set({ tabs: [], activeTabId: null, activePaneId: null });
          scheduleSaveWorkspaceState();
          return;
        }
        const nextActiveTab =
          get().activeTabId === tabId
            ? remaining[remaining.length - 1]
            : remaining.find((t) => t.id === get().activeTabId) ?? remaining[0];
        set({
          tabs: remaining,
          activeTabId: nextActiveTab.id,
          activePaneId: isTerminalTab(nextActiveTab)
            ? firstPane(nextActiveTab.root).id
            : null,
        });
        scheduleSaveWorkspaceState();
        return;
      }

      const nextActive = firstPane(nextRoot).id;
      set({
        tabs: tabs.map((t) =>
          t.id === tabId && isTerminalTab(t)
            ? { ...t, title: resolveTabTitle(t.title, nextRoot), root: nextRoot }
            : t
        ),
        activePaneId: nextActive,
      });
      scheduleSaveWorkspaceState();
    },

    requestCloseTab: (tabId) => {
      const { tabs, settings } = get();
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab) return;
      if (!isTerminalTab(tab)) {
        get().closeTab(tabId);
        return;
      }
      const panes = collectPanes(tab.root);
      const hasActive = panes.some(
        (p) => p.status === 'connected' || p.status === 'connecting'
      );
      if (settings.confirm_on_close && hasActive) {
        set({
          pendingClose: {
            kind: 'tab',
            tabId,
            title: tab.title,
            paneCount: panes.length,
          },
        });
        return;
      }
      get().closeTab(tabId);
    },

    requestClosePane: (tabId, paneId) => {
      const { tabs, settings } = get();
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || !isTerminalTab(tab)) return;
      const pane = findPane(tab.root, paneId);
      if (!pane) return;
      const isActive =
        pane.status === 'connected' || pane.status === 'connecting';
      if (settings.confirm_on_close && isActive) {
        set({
          pendingClose: {
            kind: 'pane',
            tabId,
            paneId,
            title: pane.title,
          },
        });
        return;
      }
      get().closePane(tabId, paneId);
    },

    requestCloseActiveSession: () => {
      const s = get();
      if (
        s.pendingClose ||
        s.pendingDelete ||
        s.aboutOpen ||
        s.manualOpen ||
        s.quickConnectOpen ||
        s.quickSshModal ||
        s.bookmarkTransferModal
      ) {
        return;
      }
      const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
      if (!activeTab) return;
      if (isTerminalTab(activeTab)) {
        const pane = s.getActivePane();
        if (pane) {
          s.requestClosePane(activeTab.id, pane.id);
        }
      } else {
        s.requestCloseTab(activeTab.id);
      }
    },

    requestAppExit: async () => {
      await flushWorkspaceState();
      const { tabs, appLockState, transport } = get();
      const activeCount = tabs.reduce((acc, tab) => {
        if (!isTerminalTab(tab)) return acc;
        const panes = collectPanes(tab.root);
        return (
          acc +
          panes.filter(
            (p) => p.status === 'connected' || p.status === 'connecting'
          ).length
        );
      }, 0);

      if (appLockState === 'unlocked' && activeCount > 0) {
        set({
          pendingClose: {
            kind: 'app',
            sessionCount: activeCount,
            tabCount: tabs.length,
          },
        });
        return;
      }
      await transport.confirmAppExit();
    },

    confirmPendingClose: () => {
      const pending = get().pendingClose;
      if (!pending) return;
      set({ pendingClose: null });
      if (pending.kind === 'app') {
        void flushWorkspaceState().finally(() => {
          void get().transport.confirmAppExit();
        });
        return;
      }
      if (pending.kind === 'tab') {
        get().closeTab(pending.tabId);
      } else {
        get().closePane(pending.tabId, pending.paneId);
      }
    },

    cancelPendingClose: () => set({ pendingClose: null }),

    setSplitRatio: (tabId, splitId, ratio) => {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && isTerminalTab(t)
            ? { ...t, root: updateSplitRatioInTree(t.root, splitId, ratio) }
            : t
        ),
      }));
      scheduleSaveWorkspaceState();
    },

    setPaneSession: (paneId, sessionId, status, errorMessage) => {
      const pendingSave = pendingBookmarkPasswordSaves.get(paneId);
      if (status === 'connected' && pendingSave) {
        pendingBookmarkPasswordSaves.delete(paneId);
        const latestBm = get().bookmarkTree.bookmarks.find(
          (b) => b.id === pendingSave.bookmarkId
        );
        if (
          latestBm &&
          shouldAutoSaveBookmarkPassword(
            latestBm,
            pendingSave.password,
            true,
            Boolean(pendingSave.overwriteExisting)
          )
        ) {
          void get().saveBookmark(
            { ...latestBm, auth_type: 'password' },
            pendingSave.password
          );
        }
      } else if (status === 'error' || status === 'closed') {
        pendingBookmarkPasswordSaves.delete(paneId);
      }

      let authRetryPrompt: QuickSshPromptState | null = null;
      if (status === 'error' && isAuthenticationError(errorMessage)) {
        for (const tab of get().tabs) {
          if (!isTerminalTab(tab)) continue;
          const pane = findPane(tab.root, paneId);
          if (!pane) continue;
          if (
            pane.config.protocol === 'ssh' &&
            pane.config.auth.auth_type === 'password'
          ) {
            const bm = pane.bookmarkId
              ? get().bookmarkTree.bookmarks.find((b) => b.id === pane.bookmarkId)
              : undefined;
            if (!bm || bookmarkSupportsSavedPassword(bm)) {
              authRetryPrompt = {
                host: pane.config.host,
                port: pane.config.port,
                username: pane.config.username,
                quickProtocol: 'ssh',
                reconnectPaneId: pane.id,
                bookmark: bm,
                authErrorMessage: errorMessage,
                overwriteSavedPassword: Boolean(bm),
              };
            }
          }
          break;
        }
      }

      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => ({
                  ...p,
                  sessionId,
                  status,
                  errorMessage,
                })),
              }
            : t
        ),
        ...(authRetryPrompt
          ? { quickSshModal: { step: 'password' as const, target: authRetryPrompt } }
          : {}),
      }));
    },

    setPaneDetectedHostname: (paneId, hostname) => {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => ({
                  ...p,
                  detectedHostname: hostname,
                })),
              }
            : t
        ),
      }));
    },

    setPaneDetectedCwd: (paneId, cwd) => {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => ({
                  ...p,
                  detectedCwd: cwd,
                })),
              }
            : t
        ),
      }));
    },

    setPaneDims: (paneId, cols, rows) => {
      set((s) => {
        const update = (t: TabItem) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) =>
                  p.cols === cols && p.rows === rows ? p : { ...p, cols, rows }
                ),
              }
            : t;
        return {
          tabs: s.tabs.map(update),
          workspaceTree: s.workspaceTree ? mapAllTabs(s.workspaceTree, update) : null,
        };
      });
    },

    setPaneProgress: (paneId, progressState) => {
      set((s) => {
        const update = (t: TabItem) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => ({ ...p, progressState })),
              }
            : t;
        return {
          tabs: s.tabs.map(update),
          workspaceTree: s.workspaceTree ? mapAllTabs(s.workspaceTree, update) : null,
        };
      });
    },

    toggleTabProgressMonitor: (tabId) => {
      set((s) => {
        const defaultEnabled = s.settings.task_progress_enabled !== false;
        const update = (t: TabItem) => {
          if (t.id !== tabId || !isTerminalTab(t)) return t;
          const pane = firstPane(t.root);
          const current = pane.progressMonitorEnabled ?? defaultEnabled;
          const next = !current;
          return {
            ...t,
            root: mapPane(t.root, pane.id, (p) => ({
              ...p,
              progressMonitorEnabled: next,
              progressState: next ? p.progressState : null,
            })),
          };
        };
        return {
          tabs: s.tabs.map(update),
          workspaceTree: s.workspaceTree ? mapAllTabs(s.workspaceTree, update) : null,
        };
      });
    },

    addTaskNotification: (item) => {
      const id = `notif-${uid()}`;
      set((s) => ({
        taskNotifications: [
          ...s.taskNotifications.slice(-4),
          { ...item, id, timestamp: Date.now() },
        ],
      }));
    },

    dismissTaskNotification: (id) => {
      set((s) => ({
        taskNotifications: s.taskNotifications.filter((n) => n.id !== id),
      }));
    },

    setKeybindCapturing: (capturing) => set({ keybindCapturing: capturing }),

    toggleFullscreen: async (target = 'terminal') => {
      const next = resolveFullscreenMode(get().fullscreenMode, target);
      set({ fullscreenMode: next, isFullscreen: next !== 'none' });
      // Hiding the toolbars drops keyboard focus if it was inside them.
      const pane = get().getActivePane();
      if (pane) requestAnimationFrame(() => focusTerminal(pane.id));
      try {
        const { transport } = get();
        const osFullscreen = await transport.isFullscreen();
        // Read the mode again: another toggle may have happened meanwhile.
        if (osFullscreen !== get().isFullscreen) await transport.toggleFullscreen();
      } catch (err) {
        console.warn('Fullscreen toggle failed:', err);
      }
    },

    toggleStatusBar: async () => {
      const current = get().settings;
      await get().updateSettings({
        ...current,
        show_status_bar: !current.show_status_bar,
      });
    },

    toggleQuickCommandBar: async () => {
      const current = get().settings;
      await get().updateSettings({
        ...current,
        show_quick_command_bar: !current.show_quick_command_bar,
      });
    },

    openQuickCommandModal: (cmd = null, defaultFolderId = null) =>
      set({
        quickCommandModalOpen: true,
        editingQuickCommand: cmd,
        quickCommandDefaultFolderId: cmd ? cmd.folder_id ?? null : defaultFolderId,
      }),

    closeQuickCommandModal: () =>
      set({
        quickCommandModalOpen: false,
        editingQuickCommand: null,
        quickCommandDefaultFolderId: null,
      }),

    saveQuickCommand: async (cmd) => {
      const current = get().settings;
      const list = current.quick_commands ?? [];
      const exists = list.some((c) => c.id === cmd.id);
      const next = exists
        ? list.map((c) => (c.id === cmd.id ? cmd : c))
        : [...list, cmd];
      await get().updateSettings({ ...current, quick_commands: next });
      set({
        quickCommandModalOpen: false,
        editingQuickCommand: null,
        quickCommandDefaultFolderId: null,
      });
    },

    deleteQuickCommand: async (id) => {
      const current = get().settings;
      const next = (current.quick_commands ?? []).filter((c) => c.id !== id);
      await get().updateSettings({ ...current, quick_commands: next });
    },

    saveQuickCommandFolder: async (folder) => {
      const current = get().settings;
      const folders = current.quick_command_folders ?? [];
      const exists = folders.some((f) => f.id === folder.id);
      const nextFolders = exists
        ? folders.map((f) => (f.id === folder.id ? folder : f))
        : [...folders, folder];
      await get().updateSettings({
        ...current,
        quick_command_folders: nextFolders,
      });
    },

    renameQuickCommandFolder: async (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const current = get().settings;
      const nextFolders = (current.quick_command_folders ?? []).map((f) =>
        f.id === id ? { ...f, name: trimmed } : f
      );
      const nextCommands = (current.quick_commands ?? []).map((c) =>
        c.folder_id === id ? { ...c, group: trimmed } : c
      );
      await get().updateSettings({
        ...current,
        quick_command_folders: nextFolders,
        quick_commands: nextCommands,
      });
    },

    requestDeleteQuickCommandFolder: (folder) => {
      const current = get().settings;
      const folders = current.quick_command_folders ?? [];
      const commands = current.quick_commands ?? [];
      const subtreeIds = collectQuickFolderSubtreeIds(folders, folder.id);
      const childFolderCount = Math.max(0, subtreeIds.size - 1);
      const childCmdCount = commands.filter(
        (c) => c.folder_id && subtreeIds.has(c.folder_id)
      ).length;
      set({
        pendingDelete: {
          kind: 'quick-cmd-folder',
          id: folder.id,
          name: folder.name,
          childCount: childFolderCount + childCmdCount,
        },
      });
    },

    moveQuickCommand: async (commandId, targetFolderId) => {
      const current = get().settings;
      const folders = current.quick_command_folders ?? [];
      const targetFolder = targetFolderId
        ? folders.find((f) => f.id === targetFolderId)
        : null;
      const nextCommands = (current.quick_commands ?? []).map((c) =>
        c.id === commandId
          ? {
              ...c,
              folder_id: targetFolder ? targetFolder.id : null,
              group: targetFolder ? targetFolder.name : 'General',
            }
          : c
      );
      await get().updateSettings({ ...current, quick_commands: nextCommands });
    },

    moveQuickCommandFolder: async (folderId, targetParentId) => {
      const current = get().settings;
      const folders = current.quick_command_folders ?? [];
      if (isDescendantQuickFolder(folders, folderId, targetParentId)) return;
      const nextFolders = folders.map((f) =>
        f.id === folderId ? { ...f, parent_id: targetParentId ?? null } : f
      );
      await get().updateSettings({
        ...current,
        quick_command_folders: nextFolders,
      });
    },

    runQuickCommand: async (cmd, targetMode = 'focused') => {
      const payload = decodeQuickCommandPayload(cmd.command, cmd.send_enter);
      const encoded = new TextEncoder().encode(payload);
      if (targetMode === 'broadcast') {
        const ids = get().getBroadcastTargetIds();
        if (ids.length === 0) return 0;
        await get().transport.broadcast(ids, encoded);
        return ids.length;
      }
      const pane = get().getActivePane();
      if (!pane || pane.sessionId === null) return 0;
      await get().transport.write(pane.sessionId, encoded);
      focusTerminal(pane.id);
      return 1;
    },

    disconnectActiveSession: () => {
      const { tabs, activeTabId, getActivePane, transport } = get();
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab) return;
      if (isSftpTab(tab)) {
        if (tab.sessionId !== null) {
          void transport.close(tab.sessionId).catch(() => {});
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tab.id && isSftpTab(t)
              ? { ...t, sessionId: null, status: 'closed' as const }
              : t
          ),
        }));
        return;
      }
      const pane = getActivePane();
      if (pane) {
        disconnectTerminalSession(pane.id);
      }
    },

    reconnectActiveSession: () => {
      const { tabs, activeTabId, getActivePane, reconnectSftpTab } = get();
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab) return;
      if (isSftpTab(tab)) {
        void reconnectSftpTab(tab.id);
        return;
      }
      const pane = getActivePane();
      if (pane) {
        reconnectTerminalSession(pane.id);
      }
    },

    applyExternalSettings: (settings) => {
      set({ settings });
      applySettingsToAllTerminals(settings);
      void get()
        .transport.getMasterPasswordStatus()
        .then((status) => {
          set({
            masterPasswordEnabled: status.enabled,
            masterKeyMode: status.mode,
          });
        })
        .catch(() => {});
    },

    setDelayedSendProgress: (ev) => set({ delayedSendProgress: ev }),

    setPaneEncoding: async (paneId, encoding) => {
      let targetSessionId: SessionId | null = null;
      let linkedBookmarkId: string | null = null;
      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => {
                  if (p.sessionId !== null) targetSessionId = p.sessionId;
                  if (p.bookmarkId) linkedBookmarkId = p.bookmarkId;
                  return {
                    ...p,
                    config: { ...p.config, encoding },
                  };
                }),
              }
            : t
        ),
      }));
      if (targetSessionId !== null) {
        await get().transport.setSessionEncoding(targetSessionId, encoding);
      }
      if (linkedBookmarkId) {
        const bmId = linkedBookmarkId;
        set((s) => ({
          bookmarkTree: {
            ...s.bookmarkTree,
            bookmarks: s.bookmarkTree.bookmarks.map((b) =>
              b.id === bmId ? { ...b, encoding } : b
            ),
          },
        }));
        await get().transport.updateBookmarkEncoding(bmId, encoding);
      }
      scheduleSaveWorkspaceState();
    },

    linkPaneToBookmark: (paneId, bookmarkId) => {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPane(t.root, paneId, (p) => ({
                  ...p,
                  bookmarkId,
                })),
              }
            : t
        ),
      }));
      scheduleSaveWorkspaceState();
    },

    resetSavedSessions: async () => {
      await get().transport.resetSavedSessions();
      set((s) => ({
        tabs: s.tabs.map((t) =>
          isTerminalTab(t)
            ? {
                ...t,
                root: mapPaneAll(t.root, (p) => ({ ...p, bookmarkId: null })),
              }
            : t
        ),
      }));
      await get().refreshBookmarks();
      scheduleSaveWorkspaceState();
    },

    resetTerminalSettings: async () => {
      const next: AppSettings = {
        ...DEFAULT_SETTINGS,
        master_password_enabled: get().masterPasswordEnabled,
        custom_themes: get().settings.custom_themes,
        custom_key_mappings: get().settings.custom_key_mappings,
        tutorial_completed: get().settings.tutorial_completed,
      };
      await get().updateSettings(next);
    },

    setDraggingItem: (item) => set({ draggingItem: item }),

    dropOnPane: async (targetTabId, targetPaneId, zone, payload) => {
      const { tabs, transport } = get();
      const check = canDropOnPane(tabs, targetTabId, targetPaneId, zone, payload);
      if (!check.allowed) return;

      const targetTab = tabs.find((t) => t.id === targetTabId);
      if (!targetTab || !isTerminalTab(targetTab)) return;

      const direction: SplitDirection =
        zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
      const placeFirst = zone === 'left' || zone === 'top';

      if (payload.kind === 'pane') {
        const sourceTab = tabs.find((t) => t.id === payload.tabId);
        if (!sourceTab || !isTerminalTab(sourceTab)) return;
        const sourcePane = findPane(sourceTab.root, payload.paneId);
        if (!sourcePane) return;

        if (payload.tabId === targetTabId) {
          if (zone === 'center') {
            const nextRoot = swapPanesInTree(
              targetTab.root,
              payload.paneId,
              targetPaneId
            );
            set({
              tabs: tabs.map((t) =>
                t.id === targetTabId && isTerminalTab(t)
                  ? {
                      ...t,
                      title: resolveTabTitle(t.title, nextRoot),
                      root: nextRoot,
                    }
                  : t
              ),
              activePaneId: payload.paneId,
            });
            scheduleSaveWorkspaceState();
            return;
          }
          const reduced = removePaneFromTree(targetTab.root, payload.paneId);
          if (!reduced) return;
          const nextRoot = insertSplitAtPane(
            reduced,
            targetPaneId,
            direction,
            sourcePane,
            placeFirst,
            () => `split-${uid()}`
          );
          set({
            tabs: tabs.map((t) =>
              t.id === targetTabId && isTerminalTab(t)
                ? {
                    ...t,
                    title: resolveTabTitle(t.title, nextRoot),
                    root: nextRoot,
                  }
                : t
            ),
            activePaneId: sourcePane.id,
          });
          scheduleSaveWorkspaceState();
          return;
        }

        if (zone === 'center') {
          const targetPane = findPane(targetTab.root, targetPaneId);
          if (!targetPane) return;
          const nextSourceRoot = mapPane(
            sourceTab.root,
            sourcePane.id,
            () => targetPane
          );
          const nextTargetRoot = mapPane(
            targetTab.root,
            targetPaneId,
            () => sourcePane
          );
          set({
            tabs: tabs.map((t) => {
              if (t.id === sourceTab.id && isTerminalTab(t))
                return {
                  ...t,
                  title: resolveTabTitle(t.title, nextSourceRoot),
                  root: nextSourceRoot,
                };
              if (t.id === targetTab.id && isTerminalTab(t))
                return {
                  ...t,
                  title: resolveTabTitle(t.title, nextTargetRoot),
                  root: nextTargetRoot,
                };
              return t;
            }),
            activeTabId: targetTabId,
            activePaneId: sourcePane.id,
          });
          scheduleSaveWorkspaceState();
          return;
        }

        const reducedSource = removePaneFromTree(sourceTab.root, payload.paneId);
        const nextTargetRoot = insertSplitAtPane(
          targetTab.root,
          targetPaneId,
          direction,
          sourcePane,
          placeFirst,
          () => `split-${uid()}`
        );
        const nextTabs = tabs
          .map((t): TabItem | null => {
            if (t.id === targetTabId && isTerminalTab(t))
              return {
                ...t,
                title: resolveTabTitle(t.title, nextTargetRoot),
                root: nextTargetRoot,
              };
            if (t.id === payload.tabId && isTerminalTab(t)) {
              return reducedSource
                ? {
                    ...t,
                    title: resolveTabTitle(t.title, reducedSource),
                    root: reducedSource,
                  }
                : null;
            }
            return t;
          })
          .filter((t): t is TabItem => t !== null);

        set({
          tabs: nextTabs,
          activeTabId: targetTabId,
          activePaneId: sourcePane.id,
        });
        scheduleSaveWorkspaceState();
        return;
      }

      if (payload.kind === 'tab') {
        const sourceTab = tabs.find((t) => t.id === payload.tabId);
        if (!sourceTab || !isTerminalTab(sourceTab)) return;
        const nextTargetRoot = insertSplitAtPane(
          targetTab.root,
          targetPaneId,
          direction,
          sourceTab.root,
          placeFirst,
          () => `split-${uid()}`
        );
        const nextTabs = tabs
          .filter((t) => t.id !== payload.tabId)
          .map((t) =>
            t.id === targetTabId && isTerminalTab(t)
              ? {
                  ...t,
                  title: resolveTabTitle(t.title, nextTargetRoot),
                  root: nextTargetRoot,
                }
              : t
          );
        set({
          tabs: nextTabs,
          activeTabId: targetTabId,
          activePaneId: firstPane(sourceTab.root).id,
        });
        scheduleSaveWorkspaceState();
        return;
      }

      if (payload.kind === 'bookmark') {
        const list =
          payload.bookmarks && payload.bookmarks.length > 0
            ? payload.bookmarks
            : [payload.bookmark];
        if (list.length > 1) {
          await get().connectBookmarks(list);
          return;
        }
        if (bookmarkNeedsPasswordPrompt(payload.bookmark)) {
          set({
            quickSshModal: {
              step: 'password',
              target: {
                host: payload.bookmark.host || '127.0.0.1',
                port: payload.bookmark.port || 22,
                username: payload.bookmark.username || 'root',
                bookmark: payload.bookmark,
                connectMode: 'drop-split',
                dropTarget: { targetTabId, targetPaneId, zone },
              },
            },
          });
          return;
        }
        try {
          const cfg = await transport.buildConfigFromBookmark(
            payload.bookmark.id,
            { cols: 100, rows: 30 }
          );
          const newPane = makePane(
            payload.bookmark.name,
            cfg,
            payload.bookmark.id
          );
          const currentTabs = get().tabs;
          const latestTarget = currentTabs.find((t) => t.id === targetTabId);
          if (!latestTarget || !isTerminalTab(latestTarget)) return;
          if (!canSplitPaneAt(latestTarget.root, targetPaneId))
            return;
          const nextRoot = insertSplitAtPane(
            latestTarget.root,
            targetPaneId,
            direction,
            newPane,
            placeFirst,
            () => `split-${uid()}`
          );
          set({
            tabs: currentTabs.map((t) =>
              t.id === targetTabId && isTerminalTab(t)
                ? {
                    ...t,
                    title: resolveTabTitle(t.title, nextRoot),
                    root: nextRoot,
                  }
                : t
            ),
            activeTabId: targetTabId,
            activePaneId: newPane.id,
          });
          scheduleSaveWorkspaceState();
        } catch (err) {
          console.error('Failed to drop bookmark:', err);
        }
      }
    },

    detachPaneToNewTab: (sourceTabId, paneId) => {
      const { tabs } = get();
      const sourceTab = tabs.find((t) => t.id === sourceTabId);
      if (!sourceTab || !isTerminalTab(sourceTab) || sourceTab.root.type === 'pane')
        return;
      const pane = findPane(sourceTab.root, paneId);
      if (!pane) return;
      const reduced = removePaneFromTree(sourceTab.root, paneId);
      if (!reduced) return;

      const newTab: TabItem = {
        id: `tab-${uid()}`,
        title: pane.title,
        root: pane,
      };

      set({
        tabs: [
          ...tabs.map((t) =>
            t.id === sourceTabId && isTerminalTab(t)
              ? {
                  ...t,
                  title: resolveTabTitle(t.title, reduced),
                  root: reduced,
                }
              : t
          ),
          newTab,
        ],
        activeTabId: newTab.id,
        activePaneId: pane.id,
      });
      scheduleSaveWorkspaceState();
    },

    toggleZoneOpen: (zone) => {
      const s = get();
      const views = getViewsInZone(s.viewZone, zone);
      if (zone === 'left') {
        if (s.leftOpen) set({ leftOpen: false });
        else if (views.length > 0) {
          const nextView =
            s.leftActiveView && views.includes(s.leftActiveView)
              ? s.leftActiveView
              : views[0];
          set({
            leftOpen: true,
            leftActiveView: nextView,
            leftWidth: clampSideWidth(s.leftWidth, nextView),
          });
        }
      } else if (zone === 'right') {
        if (s.rightOpen) set({ rightOpen: false });
        else if (views.length > 0) {
          const nextView =
            s.rightActiveView && views.includes(s.rightActiveView)
              ? s.rightActiveView
              : views[0];
          set({
            rightOpen: true,
            rightActiveView: nextView,
            rightWidth: clampSideWidth(s.rightWidth, nextView),
          });
        }
      } else {
        if (s.bottomOpen) set({ bottomOpen: false });
        else if (views.length > 0) {
          set({
            bottomOpen: true,
            bottomActiveView:
              s.bottomActiveView && views.includes(s.bottomActiveView)
                ? s.bottomActiveView
                : views[0],
          });
        }
      }
      scheduleSaveWorkspaceState();
    },

    toggleView: (viewId) => {
      const s = get();
      const zone = s.viewZone[viewId];
      if (zone === 'left') {
        if (s.leftOpen && s.leftActiveView === viewId) {
          set({ leftOpen: false });
        } else {
          set({
            leftOpen: true,
            leftActiveView: viewId,
            leftWidth: clampSideWidth(s.leftWidth, viewId),
          });
        }
      } else if (zone === 'right') {
        if (s.rightOpen && s.rightActiveView === viewId) {
          set({ rightOpen: false });
        } else {
          set({
            rightOpen: true,
            rightActiveView: viewId,
            rightWidth: clampSideWidth(s.rightWidth, viewId),
          });
        }
      } else {
        if (s.bottomOpen && s.bottomActiveView === viewId) {
          set({ bottomOpen: false });
        } else {
          set({ bottomOpen: true, bottomActiveView: viewId });
        }
      }
      scheduleSaveWorkspaceState();
    },

    moveViewToZone: (viewId, targetZone) => {
      const s = get();
      const sourceZone = s.viewZone[viewId];
      if (sourceZone === targetZone) {
        if (targetZone === 'left')
          set({
            leftOpen: true,
            leftActiveView: viewId,
            leftWidth: clampSideWidth(s.leftWidth, viewId),
          });
        if (targetZone === 'right')
          set({
            rightOpen: true,
            rightActiveView: viewId,
            rightWidth: clampSideWidth(s.rightWidth, viewId),
          });
        if (targetZone === 'bottom')
          set({ bottomOpen: true, bottomActiveView: viewId });
        scheduleSaveWorkspaceState();
        return;
      }

      const nextViewZone = { ...s.viewZone, [viewId]: targetZone };
      const nextState: Partial<AppState> = { viewZone: nextViewZone };

      const remainingInSource = getViewsInZone(nextViewZone, sourceZone);
      if (sourceZone === 'left') {
        nextState.leftActiveView = remainingInSource[0] ?? null;
        if (remainingInSource.length === 0) nextState.leftOpen = false;
      } else if (sourceZone === 'right') {
        nextState.rightActiveView = remainingInSource[0] ?? null;
        if (remainingInSource.length === 0) nextState.rightOpen = false;
      } else {
        nextState.bottomActiveView = remainingInSource[0] ?? null;
        if (remainingInSource.length === 0) nextState.bottomOpen = false;
      }

      if (targetZone === 'left') {
        nextState.leftOpen = true;
        nextState.leftActiveView = viewId;
        nextState.leftWidth = clampSideWidth(s.leftWidth, viewId);
      } else if (targetZone === 'right') {
        nextState.rightOpen = true;
        nextState.rightActiveView = viewId;
        nextState.rightWidth = clampSideWidth(s.rightWidth, viewId);
      } else {
        nextState.bottomOpen = true;
        nextState.bottomActiveView = viewId;
      }

      set(nextState);
      scheduleSaveWorkspaceState();
    },

    setZoneSize: (zone, size) => {
      const s = get();
      if (zone === 'left') {
        set({ leftWidth: clampSideWidth(size, s.leftActiveView) });
      } else if (zone === 'right') {
        set({ rightWidth: clampSideWidth(size, s.rightActiveView) });
      } else {
        set({ bottomHeight: Math.min(520, Math.max(110, size)) });
      }
      scheduleSaveWorkspaceState();
    },

    setBroadcastMode: (mode) => {
      set({ broadcastMode: mode });
      scheduleSaveWorkspaceState();
    },

    getAllConnectedPanes: () => {
      const { tabs } = get();
      const result: ConnectedPaneEntry[] = [];
      for (const tab of tabs) {
        if (!isTerminalTab(tab)) continue;
        for (const pane of collectPanes(tab.root)) {
          if (pane.sessionId !== null) {
            result.push({ tabId: tab.id, tabTitle: tab.title, pane });
          }
        }
      }
      return result;
    },

    getVisibleConnectedPanes: () => {
      const { workspaceTree } = get();
      if (!workspaceTree) return [];
      const panes: PaneNode[] = [];
      for (const grp of collectGroups(workspaceTree)) {
        const activeTab =
          grp.tabs.find((t) => t.id === grp.activeTabId) ?? grp.tabs[0];
        if (activeTab && isTerminalTab(activeTab)) {
          const p = firstPane(activeTab.root);
          if (p.sessionId !== null) panes.push(p);
        }
      }
      return panes;
    },

    getBroadcastTargetIds: () => {
      const { broadcastMode } = get();
      if (broadcastMode === 'all') {
        return get()
          .getAllConnectedPanes()
          .map((e) => e.pane.sessionId!)
          .filter((id, i, arr) => arr.indexOf(id) === i);
      }
      if (broadcastMode === 'visible') {
        return get()
          .getVisibleConnectedPanes()
          .map((p) => p.sessionId!)
          .filter((id, i, arr) => arr.indexOf(id) === i);
      }
      const activePane = get().getActivePane();
      return activePane?.sessionId !== null &&
        activePane?.sessionId !== undefined
        ? [activePane.sessionId]
        : [];
    },

    sendBroadcastInput: async (text, appendCr = true) => {
      const targets = get().getBroadcastTargetIds();
      if (targets.length === 0) return 0;
      const payloadText = appendCr ? `${text}\r` : text;
      const bytes = new TextEncoder().encode(payloadText);
      await get().transport.broadcast(targets, bytes);
      return targets.length;
    },

    sendBroadcastCtrlC: async () => {
      const targets = get().getBroadcastTargetIds();
      if (targets.length === 0) return 0;
      await get().transport.broadcast(targets, new Uint8Array([0x03]));
      return targets.length;
    },

    setInputSyncMode: (mode) =>
      set(
        mode === 'off'
          ? { inputSyncMode: mode }
          : { inputSyncMode: mode, lastInputSyncScope: mode }
      ),

    getInputSyncTargetIds: (originSessionId) => {
      const { inputSyncMode, getVisibleConnectedPanes, getAllConnectedPanes } = get();
      if (inputSyncMode === 'off') return [];
      return resolveInputSyncTargets(
        inputSyncMode,
        originSessionId,
        getVisibleConnectedPanes().map((p) => p.sessionId!),
        getAllConnectedPanes().map((e) => e.pane.sessionId!)
      );
    },

    setSettingsOpen: (open) => {
      if (open) {
        void get().transport.openSettingsWindow();
      }
    },
    setAboutOpen: (open) => set({ aboutOpen: open }),
    setTutorialOpen: (open) => set({ tutorialOpen: open }),
    openManual: (sectionId) =>
      set((s) => ({
        manualOpen: true,
        manualSectionId: sectionId ?? s.manualSectionId,
      })),
    setManualOpen: (open) => set({ manualOpen: open }),
    setManualSection: (sectionId) => set({ manualSectionId: sectionId }),

    openQuickConnect: (bookmark = null, defaultFolderId = null) =>
      set({
        quickConnectOpen: true,
        editingBookmark: bookmark,
        quickConnectDefaultFolderId: defaultFolderId,
        saveFromPaneDraft: null,
      }),

    openSaveBookmarkFromPane: (pane) => {
      let draft: SaveFromPaneDraft;
      const encoding = pane.config.encoding ?? 'utf-8';
      const startup_command = pane.config.startup_command ?? undefined;
      const keepalive_interval_secs =
        pane.config.keepalive_interval_secs ?? undefined;
      if (pane.config.protocol === 'ssh') {
        const hostname = pane.detectedHostname?.trim();
        draft = {
          sourcePaneId: pane.id,
          protocol: 'ssh',
          name: hostname || pane.config.host,
          host: pane.config.host,
          port: pane.config.port,
          username: pane.config.username,
          encoding,
          startup_command,
          keepalive_interval_secs,
        };
      } else if (pane.config.protocol === 'telnet') {
        draft = {
          sourcePaneId: pane.id,
          protocol: 'telnet',
          name: pane.detectedHostname?.trim() || pane.config.host,
          host: pane.config.host,
          port: pane.config.port,
          username: pane.config.username ?? undefined,
          encoding,
          startup_command,
          keepalive_interval_secs,
        };
      } else {
        draft = {
          sourcePaneId: pane.id,
          protocol: 'local_pty',
          name: pane.title,
          shell: pane.config.shell,
          cwd: pane.config.cwd,
          encoding,
          startup_command,
          keepalive_interval_secs,
        };
      }
      set({
        quickConnectOpen: true,
        editingBookmark: null,
        quickConnectDefaultFolderId: null,
        saveFromPaneDraft: draft,
      });
    },

    closeQuickConnect: () =>
      set({
        quickConnectOpen: false,
        editingBookmark: null,
        quickConnectDefaultFolderId: null,
        saveFromPaneDraft: null,
      }),

    openQuickSshModal: () => set({ quickSshModal: { step: 'address' } }),
    openReconnectSshPrompt: (paneId, target) =>
      set({
        quickSshModal: {
          step: 'password',
          target: { ...target, reconnectPaneId: paneId },
        },
      }),
    proceedQuickSshToPassword: (target) =>
      set({ quickSshModal: { step: 'password', target } }),
    closeQuickSshModal: () => set({ quickSshModal: null }),

    submitSshPassword: async (password, startupCommand) => {
      const modal = get().quickSshModal;
      if (!modal || modal.step !== 'password') return;
      const prompt = modal.target;
      const cleanCmd = startupCommand?.trim() || null;
      const overwriteExisting = Boolean(prompt.overwriteSavedPassword);

      // Case 1: Retry an existing SSH terminal pane in-place (bookmark or ad-hoc)
      if (prompt.reconnectPaneId) {
        const targetPaneId = prompt.reconnectPaneId;
        set({ quickSshModal: null });
        disposeTerminal(targetPaneId);
        if (
          prompt.bookmark &&
          shouldAutoSaveBookmarkPassword(
            prompt.bookmark,
            password,
            true,
            overwriteExisting
          )
        ) {
          pendingBookmarkPasswordSaves.set(targetPaneId, {
            bookmarkId: prompt.bookmark.id,
            password,
            overwriteExisting,
          });
        }
        set((s) => ({
          tabs: s.tabs.map((t) =>
            isTerminalTab(t)
              ? {
                  ...t,
                  root: mapPane(t.root, targetPaneId, (p) => ({
                    ...p,
                    sessionId: null,
                    status: 'connecting',
                    needsReconnectPrompt: false,
                    errorMessage: undefined,
                    reconnectAttempt: (p.reconnectAttempt ?? 0) + 1,
                    config: {
                      protocol: 'ssh',
                      host: prompt.host,
                      port: prompt.port,
                      username: prompt.username,
                      auth: { auth_type: 'password', password },
                      size: { cols: 100, rows: 30 },
                      encoding: p.config.encoding ?? 'utf-8',
                      startup_command: cleanCmd ?? p.config.startup_command ?? null,
                      keepalive_interval_secs: p.config.keepalive_interval_secs ?? null,
                    },
                  })),
                }
              : t
          ),
        }));
        return;
      }

      // Case 2: Retry an existing FTP/SFTP transfer tab in-place
      if (prompt.retryTabId) {
        const retryTabId = prompt.retryTabId;
        const existingTab = get().tabs.find(
          (t): t is SftpTabItem => t.id === retryTabId && isSftpTab(t)
        );
        if (existingTab) {
          set((s) => ({
            tabs: s.tabs.map((t): TabItem =>
              t.id === retryTabId && isSftpTab(t)
                ? {
                    ...t,
                    sessionId: null,
                    status: 'connecting' as const,
                    errorMessage: undefined,
                  }
                : t
            ),
          }));

          try {
            const protocol =
              existingTab.transferProtocol ?? prompt.quickProtocol ?? 'sftp';
            let sid: SessionId;
            let nextDirectFtpConfig = existingTab.directFtpConfig;
            let nextDirectSftpConfig = existingTab.directSftpConfig;

            if (
              protocol === 'ftp' ||
              protocol === 'ftps' ||
              protocol === 'ftpes'
            ) {
              if (prompt.bookmark) {
                sid = await get().transport.createFtpSession(
                  prompt.bookmark.id,
                  password
                );
              } else if (existingTab.directFtpConfig) {
                nextDirectFtpConfig = {
                  ...existingTab.directFtpConfig,
                  password,
                };
                sid = await get().transport.createFtpSessionDirect(
                  nextDirectFtpConfig
                );
              } else {
                throw new Error('Missing FTP connection configuration');
              }
            } else {
              if (prompt.bookmark) {
                sid = await get().transport.createSftpSession(
                  prompt.bookmark.id,
                  password
                );
              } else if (existingTab.directSftpConfig?.protocol === 'ssh') {
                nextDirectSftpConfig = {
                  ...existingTab.directSftpConfig,
                  auth: { auth_type: 'password', password },
                };
                sid = await get().transport.createSftpSessionDirect(
                  nextDirectSftpConfig
                );
              } else {
                throw new Error('Missing SFTP configuration');
              }
            }

            if (!get().tabs.some((t) => t.id === retryTabId)) {
              void get().transport.close(sid);
              set({ quickSshModal: null });
              return;
            }

            set((s) => ({
              tabs: s.tabs.map((t): TabItem =>
                t.id === retryTabId && isSftpTab(t)
                  ? {
                      ...t,
                      sessionId: sid,
                      status: 'connected' as const,
                      errorMessage: undefined,
                      ...(nextDirectFtpConfig
                        ? { directFtpConfig: nextDirectFtpConfig }
                        : {}),
                      ...(nextDirectSftpConfig
                        ? { directSftpConfig: nextDirectSftpConfig }
                        : {}),
                    }
                  : t
              ),
              quickSshModal: null,
            }));

            if (
              prompt.bookmark &&
              shouldAutoSaveBookmarkPassword(
                prompt.bookmark,
                password,
                true,
                overwriteExisting
              )
            ) {
              try {
                await get().saveBookmark(
                  { ...prompt.bookmark, auth_type: 'password' },
                  password
                );
              } catch (saveErr) {
                console.warn('Auto-save bookmark password failed:', saveErr);
              }
            }
            return;
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            set((s) => ({
              tabs: s.tabs.map((t): TabItem =>
                t.id === retryTabId && isSftpTab(t)
                  ? {
                      ...t,
                      sessionId: null,
                      status: 'error' as const,
                      errorMessage: msg,
                    }
                  : t
              ),
            }));
            throw err;
          }
        }
      }

      // Case 3: Initial bookmark connect with deferred or updated password
      if (prompt.bookmark) {
        const bm = prompt.bookmark;
        const bmProto = bm.protocol as string;
        if (bmProto === 'ftp' || bmProto === 'ftps') {
          set({ quickSshModal: null });
          await get().openFtpTab(bm, password);
          return;
        }
        if (prompt.connectMode === 'sftp') {
          const host = bm.host?.trim() || '127.0.0.1';
          const port = bm.port || 22;
          const user = bm.username?.trim();
          const hostLabel = user ? `${user}@${host}:${port}` : `${host}:${port}`;
          const sid = await get().transport.createSftpSession(bm.id, password);
          let savedSecret = false;
          if (
            shouldAutoSaveBookmarkPassword(
              bm,
              password,
              true,
              overwriteExisting
            )
          ) {
            try {
              await get().saveBookmark(
                { ...bm, auth_type: 'password' },
                password
              );
              savedSecret = true;
            } catch (err) {
              console.warn('Auto-save bookmark password failed:', err);
            }
          }
          await get().transport.openDualSftpWindow({
            bookmarkId: bm.id,
            bookmarkName: bm.name,
            hostLabel,
            sessionId: sid,
            needsPasswordPrompt: !savedSecret,
            initialCwd: prompt.initialCwd ?? null,
          });
          set({ quickSshModal: null });
          return;
        }

        set({ quickSshModal: null });
        const baseCfg = await get().transport.buildConfigFromBookmark(bm.id, {
          cols: 100,
          rows: 30,
        });
        const cfg: SessionConfig =
          baseCfg.protocol === 'ssh'
            ? { ...baseCfg, auth: { auth_type: 'password', password } }
            : baseCfg.protocol === 'telnet'
              ? { ...baseCfg, password }
              : baseCfg;

        if (prompt.connectMode === 'drop-split' && prompt.dropGroupTarget) {
          const { targetGroupId, zone } = prompt.dropGroupTarget;
          const newPane = makePane(bm.name, cfg, bm.id);
          const newTab: TabItem = makeSingleTabFromPane(newPane);
          const latestTree = get().workspaceTree;
          if (latestTree && findGroup(latestTree, targetGroupId)) {
            const splitRes = splitGroupWithNewTab(
              latestTree,
              newTab,
              targetGroupId,
              zone,
              () => `wsplit-${uid()}`,
              () => `grp-${uid()}`
            );
            commitTree(splitRes.tree, splitRes.groupId, newTab.id);
            if (
              shouldAutoSaveBookmarkPassword(
                bm,
                password,
                true,
                overwriteExisting
              )
            ) {
              pendingBookmarkPasswordSaves.set(newPane.id, {
                bookmarkId: bm.id,
                password,
                overwriteExisting,
              });
            }
            scheduleSaveWorkspaceState();
            return;
          }
        }

        if (prompt.connectMode === 'drop-split' && prompt.dropTarget) {
          const { targetTabId, targetPaneId, zone } = prompt.dropTarget;
          const direction: SplitDirection =
            zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
          const placeFirst = zone === 'left' || zone === 'top';
          const newPane = makePane(bm.name, cfg, bm.id);
          const currentTabs = get().tabs;
          const targetTab = currentTabs.find((t) => t.id === targetTabId);
          if (
            targetTab &&
            isTerminalTab(targetTab) &&
            canSplitPaneAt(targetTab.root, targetPaneId)
          ) {
            const nextRoot = insertSplitAtPane(
              targetTab.root,
              targetPaneId,
              direction,
              newPane,
              placeFirst,
              () => `split-${uid()}`
            );
            set({
              tabs: currentTabs.map((t) =>
                t.id === targetTabId && isTerminalTab(t)
                  ? {
                      ...t,
                      title: resolveTabTitle(t.title, nextRoot),
                      root: nextRoot,
                    }
                  : t
              ),
              activeTabId: targetTabId,
              activePaneId: newPane.id,
            });
            if (
              shouldAutoSaveBookmarkPassword(
                bm,
                password,
                true,
                overwriteExisting
              )
            ) {
              pendingBookmarkPasswordSaves.set(newPane.id, {
                bookmarkId: bm.id,
                password,
                overwriteExisting,
              });
            }
            scheduleSaveWorkspaceState();
            return;
          }
        }

        const createdPaneId = get().openSessionTab(bm.name, cfg, bm.id);
        if (
          shouldAutoSaveBookmarkPassword(bm, password, true, overwriteExisting)
        ) {
          pendingBookmarkPasswordSaves.set(createdPaneId, {
            bookmarkId: bm.id,
            password,
            overwriteExisting,
          });
        }
        return;
      }

      set({ quickSshModal: null });

      const quickProto = prompt.quickProtocol ?? 'ssh';
      if (quickProto === 'ftp' || quickProto === 'ftps' || quickProto === 'ftpes') {
        const tlsMode =
          quickProto === 'ftps'
            ? 'implicit'
            : quickProto === 'ftpes'
              ? 'explicit'
              : 'none';
        const label = `${prompt.username}@${prompt.host}:${prompt.port}`;
        await get().openFtpDirectTab(
          {
            host: prompt.host,
            port: prompt.port,
            username: prompt.username,
            password,
            tls_mode: tlsMode,
            passive: true,
            ignore_cert: prompt.ignoreCert ?? false,
          },
          label
        );
        return;
      }

      if (quickProto === 'sftp') {
        const label =
          prompt.port === 22
            ? `${prompt.username}@${prompt.host}`
            : `${prompt.username}@${prompt.host}:${prompt.port}`;
        await get().openSftpDirectTab(
          {
            protocol: 'ssh',
            host: prompt.host,
            port: prompt.port,
            username: prompt.username,
            auth: { auth_type: 'password', password },
            size: { cols: 80, rows: 24 },
            encoding: 'utf-8',
          },
          label
        );
        return;
      }

      const label =
        prompt.port === 22
          ? `${prompt.username}@${prompt.host}`
          : `${prompt.username}@${prompt.host}:${prompt.port}`;

      get().openSessionTab(label, {
        protocol: 'ssh',
        host: prompt.host,
        port: prompt.port,
        username: prompt.username,
        auth: { auth_type: 'password', password },
        size: { cols: 100, rows: 30 },
        encoding: 'utf-8',
        startup_command: cleanCmd,
      });
    },

    toggleSearchPane: (paneId) =>
      set((s) => ({
        searchPaneId: s.searchPaneId === paneId ? null : paneId,
      })),

    refreshBookmarks: async () => {
      const tree = await get().transport.listBookmarkTree();
      set({ bookmarkTree: tree });
    },

    saveFolder: async (folder) => {
      await get().transport.upsertFolder(folder);
      await get().refreshBookmarks();
    },

    removeFolder: async (id) => {
      await get().transport.deleteFolder(id);
      await get().refreshBookmarks();
    },

    saveBookmark: async (bookmark, secret) => {
      await get().transport.upsertBookmark(bookmark, secret);
      await get().refreshBookmarks();
    },

    removeBookmark: async (id) => {
      await get().transport.deleteBookmark(id);
      await get().refreshBookmarks();
    },

    reorderBookmarkTree: async (req) => {
      await get().transport.reorderBookmarkTree(req);
      await get().refreshBookmarks();
    },

    requestDeleteBookmark: (bm) =>
      set({
        pendingDelete: { kind: 'bookmark', id: bm.id, name: bm.name },
      }),

    requestDeleteFolder: (folder) => {
      const tree = get().bookmarkTree;
      const folderIds = new Set<string>([folder.id]);
      const queue: string[] = [folder.id];
      while (queue.length > 0) {
        const currentId = queue.shift()!;
        for (const f of tree.folders) {
          if (f.parent_id === currentId && !folderIds.has(f.id)) {
            folderIds.add(f.id);
            queue.push(f.id);
          }
        }
      }
      const descendantFolderCount = Math.max(0, folderIds.size - 1);
      const descendantBookmarkCount = tree.bookmarks.filter(
        (b) => b.folder_id !== null && folderIds.has(b.folder_id)
      ).length;
      const childCount = descendantFolderCount + descendantBookmarkCount;
      set({
        pendingDelete: {
          kind: 'folder',
          id: folder.id,
          name: folder.name,
          childCount,
        },
      });
    },

    requestDeleteSftpEntry: (params) =>
      set({
        pendingDelete: {
          kind: 'sftp',
          ...params,
        },
      }),

    requestDeleteLocalEntry: (params) =>
      set({
        pendingDelete: {
          kind: 'local-fs',
          ...params,
        },
      }),

    confirmPendingDelete: async () => {
      const pending = get().pendingDelete;
      if (!pending) return;
      set({ pendingDelete: null });
      if (pending.kind === 'bookmark') {
        await get().removeBookmark(pending.id);
      } else if (pending.kind === 'folder') {
        await get().removeFolder(pending.id);
      } else if (pending.kind === 'quick-cmd-folder') {
        const current = get().settings;
        const folders = current.quick_command_folders ?? [];
        const subtreeIds = collectQuickFolderSubtreeIds(folders, pending.id);
        const nextFolders = folders.filter((f) => !subtreeIds.has(f.id));
        const nextCommands = (current.quick_commands ?? []).filter(
          (c) => !c.folder_id || !subtreeIds.has(c.folder_id)
        );
        await get().updateSettings({
          ...current,
          quick_command_folders: nextFolders,
          quick_commands: nextCommands,
        });
      } else if (pending.kind === 'local-fs') {
        const items = pending.items ?? [
          { path: pending.path, name: pending.name, isDir: pending.isDir },
        ];
        for (const item of items) {
          await get().transport.localFsRemove(item.path, item.isDir);
        }
        pending.onDone();
      } else {
        const items = pending.items ?? [
          { path: pending.path, name: pending.name, isDir: pending.isDir },
        ];
        for (const item of items) {
          await get().transport.sftpRemove(
            pending.sessionId,
            item.path,
            item.isDir
          );
        }
        pending.onDone();
      }
    },

    cancelPendingDelete: () => set({ pendingDelete: null }),

    openBookmarkTransfer: (tab) => set({ bookmarkTransferModal: tab }),
    closeBookmarkTransfer: () => set({ bookmarkTransferModal: null }),

    exportBookmarksBundle: (includeSecrets) =>
      get().transport.exportBookmarks(includeSecrets),

    importBookmarksBundle: async (bundle, mode, vaultPassword) => {
      const res = await get().transport.importBookmarks(
        bundle,
        mode,
        vaultPassword ?? null
      );
      await get().refreshBookmarks();
      return res;
    },

    openFtpTab: async (bookmark, passwordOverride) => {
      const protocol = getFtpTransferProtocol(
        bookmark.ftp_tls_mode,
        bookmark.protocol
      );
      const defaultPort = protocol === 'ftps' ? 990 : 21;
      const host = bookmark.host?.trim() || '127.0.0.1';
      const port = bookmark.port || defaultPort;
      const user = bookmark.username?.trim();
      const hostLabel = user ? `${user}@${host}:${port}` : `${host}:${port}`;
      const tabId = `tab-${uid()}`;
      const newTab: SftpTabItem = {
        kind: 'sftp',
        id: tabId,
        title: bookmark.name,
        transferProtocol: protocol,
        bookmarkId: bookmark.id,
        bookmarkName: bookmark.name,
        hostLabel,
        sessionId: null,
        status: 'connecting',
      };
      set((s) => ({
        tabs: [...s.tabs, newTab],
        activeTabId: tabId,
        activePaneId: null,
      }));
      try {
        const sid = await get().transport.createFtpSession(
          bookmark.id,
          passwordOverride ?? null
        );
        if (!get().tabs.some((t) => t.id === tabId)) {
          void get().transport.close(sid);
          return;
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? {
                  ...t,
                  sessionId: sid,
                  status: 'connected' as const,
                  errorMessage: undefined,
                }
              : t
          ),
        }));
        if (
          passwordOverride &&
          shouldAutoSaveBookmarkPassword(bookmark, passwordOverride, true, true)
        ) {
          try {
            await get().saveBookmark(
              { ...bookmark, auth_type: 'password' },
              passwordOverride
            );
          } catch (err) {
            console.warn('Auto-save FTP bookmark password failed:', err);
          }
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        const shouldRetryAuth =
          isAuthenticationError(message) && bookmarkSupportsSavedPassword(bookmark);
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? { ...t, sessionId: null, status: 'error' as const, errorMessage: message }
              : t
          ),
          ...(shouldRetryAuth
            ? {
                quickSshModal: {
                  step: 'password' as const,
                  target: {
                    host,
                    port,
                    username: user || 'anonymous',
                    quickProtocol: protocol,
                    bookmark,
                    retryTabId: tabId,
                    authErrorMessage: message,
                    overwriteSavedPassword: true,
                  },
                },
              }
            : {}),
        }));
      }
    },

    openFtpDirectTab: async (config, title) => {
      const protocol = getFtpTransferProtocol(config.tls_mode);
      const user = config.username?.trim();
      const hostLabel = user
        ? `${user}@${config.host}:${config.port}`
        : `${config.host}:${config.port}`;
      const tabTitle = title?.trim() || `${protocol.toUpperCase()} ${config.host}`;
      const tabId = `tab-${uid()}`;
      const newTab: SftpTabItem = {
        kind: 'sftp',
        id: tabId,
        title: tabTitle,
        transferProtocol: protocol,
        bookmarkId: null,
        bookmarkName: tabTitle,
        hostLabel,
        sessionId: null,
        status: 'connecting',
        directFtpConfig: config,
      };
      set((s) => ({
        tabs: [...s.tabs, newTab],
        activeTabId: tabId,
        activePaneId: null,
      }));
      try {
        const sid = await get().transport.createFtpSessionDirect(config);
        if (!get().tabs.some((t) => t.id === tabId)) {
          void get().transport.close(sid);
          return;
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? {
                  ...t,
                  sessionId: sid,
                  status: 'connected' as const,
                  errorMessage: undefined,
                }
              : t
          ),
        }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        const shouldRetryAuth = isAuthenticationError(message);
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? { ...t, sessionId: null, status: 'error' as const, errorMessage: message }
              : t
          ),
          ...(shouldRetryAuth
            ? {
                quickSshModal: {
                  step: 'password' as const,
                  target: {
                    host: config.host,
                    port: config.port,
                    username: config.username,
                    quickProtocol: protocol,
                    ignoreCert: config.ignore_cert,
                    retryTabId: tabId,
                    authErrorMessage: message,
                  },
                },
              }
            : {}),
        }));
      }
    },

    openSftpDirectTab: async (config, title, initialCwd = null) => {
      if (config.protocol !== 'ssh') return;
      const user = config.username?.trim();
      const hostLabel = user
        ? `${user}@${config.host}:${config.port}`
        : `${config.host}:${config.port}`;
      const tabTitle = title?.trim() || `SFTP ${config.host}`;
      const tabId = `tab-${uid()}`;
      const newTab: SftpTabItem = {
        kind: 'sftp',
        id: tabId,
        title: tabTitle,
        transferProtocol: 'sftp',
        bookmarkId: null,
        bookmarkName: tabTitle,
        hostLabel,
        sessionId: null,
        status: 'connecting',
        directSftpConfig: config,
        initialRemotePath: initialCwd,
      };
      set((s) => ({
        tabs: [...s.tabs, newTab],
        activeTabId: tabId,
        activePaneId: null,
      }));
      try {
        const sid = await get().transport.createSftpSessionDirect(config);
        if (!get().tabs.some((t) => t.id === tabId)) {
          void get().transport.close(sid);
          return;
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? {
                  ...t,
                  sessionId: sid,
                  status: 'connected' as const,
                  errorMessage: undefined,
                }
              : t
          ),
        }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        const shouldRetryAuth =
          isAuthenticationError(message) && config.auth.auth_type === 'password';
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? { ...t, sessionId: null, status: 'error' as const, errorMessage: message }
              : t
          ),
          ...(shouldRetryAuth
            ? {
                quickSshModal: {
                  step: 'password' as const,
                  target: {
                    host: config.host,
                    port: config.port,
                    username: config.username,
                    quickProtocol: 'sftp',
                    retryTabId: tabId,
                    authErrorMessage: message,
                  },
                },
              }
            : {}),
        }));
      }
    },

    connectBookmark: async (bookmark) => {
      const bmProto = bookmark.protocol as string;
      if (bmProto === 'ftp' || bmProto === 'ftps') {
        if (bookmarkNeedsPasswordPrompt(bookmark)) {
          const transferProto = getFtpTransferProtocol(
            bookmark.ftp_tls_mode,
            bmProto
          );
          set({
            quickSshModal: {
              step: 'password',
              target: {
                host: bookmark.host?.trim() || '127.0.0.1',
                port: bookmark.port || (transferProto === 'ftps' ? 990 : 21),
                username: bookmark.username?.trim() || 'anonymous',
                bookmark,
              },
            },
          });
          return;
        }
        await get().openFtpTab(bookmark);
        return;
      }

      if (bookmarkNeedsPasswordPrompt(bookmark)) {
        const isTelnet = bookmark.protocol === 'telnet';
        set({
          quickSshModal: {
            step: 'password',
            target: {
              host: bookmark.host?.trim() || '127.0.0.1',
              port: bookmark.port || (isTelnet ? 23 : 22),
              username: bookmark.username?.trim() || (isTelnet ? '' : 'root'),
              bookmark,
              connectMode: 'terminal',
            },
          },
        });
        return;
      }
      const cfg = await get().transport.buildConfigFromBookmark(bookmark.id, {
        cols: 100,
        rows: 30,
      });
      get().openSessionTab(bookmark.name, cfg, bookmark.id);
    },

    connectBookmarks: async (bookmarks) => {
      if (bookmarks.length === 0) return;
      if (bookmarks.length === 1) {
        await get().connectBookmark(bookmarks[0]);
        return;
      }
      let firstNeedingPassword: Bookmark | null = null;
      for (const bm of bookmarks) {
        if (bookmarkNeedsPasswordPrompt(bm)) {
          if (!firstNeedingPassword) firstNeedingPassword = bm;
          continue;
        }
        await get().connectBookmark(bm);
      }
      if (firstNeedingPassword) {
        await get().connectBookmark(firstNeedingPassword);
      }
    },

    connectBookmarkSftp: async (bookmark, initialCwd = null) => {
      if (bookmark.protocol !== 'ssh') return;
      if (bookmarkNeedsPasswordPrompt(bookmark)) {
        set({
          quickSshModal: {
            step: 'password',
            target: {
              host: bookmark.host?.trim() || '127.0.0.1',
              port: bookmark.port || 22,
              username: bookmark.username?.trim() || 'root',
              bookmark,
              initialCwd,
              connectMode: 'sftp',
            },
          },
        });
        return;
      }
      const host = bookmark.host?.trim() || '127.0.0.1';
      const port = bookmark.port || 22;
      const user = bookmark.username?.trim();
      const hostLabel = user ? `${user}@${host}:${port}` : `${host}:${port}`;

      await get().transport.openDualSftpWindow({
        bookmarkId: bookmark.id,
        bookmarkName: bookmark.name,
        hostLabel,
        sessionId: null,
        needsPasswordPrompt: false,
        initialCwd,
      });
    },

    reconnectSftpTab: async (tabId) => {
      const target = get().tabs.find(
        (t): t is SftpTabItem => t.id === tabId && isSftpTab(t)
      );
      if (!target) return;

      if (target.sessionId !== null) {
        void get().transport.close(target.sessionId);
      }

      set((s) => ({
        tabs: s.tabs.map((t): TabItem =>
          t.id === tabId && isSftpTab(t)
            ? {
                ...t,
                sessionId: null,
                status: 'connecting' as const,
                errorMessage: undefined,
              }
            : t
        ),
      }));

      try {
        const protocol = target.transferProtocol ?? 'sftp';
        let sid: SessionId;
        if (protocol === 'ftp' || protocol === 'ftps' || protocol === 'ftpes') {
          if (target.bookmarkId) {
            sid = await get().transport.createFtpSession(target.bookmarkId);
          } else if (target.directFtpConfig) {
            sid = await get().transport.createFtpSessionDirect(
              target.directFtpConfig
            );
          } else {
            throw new Error('Missing FTP connection configuration');
          }
        } else {
          if (target.bookmarkId) {
            sid = await get().transport.createSftpSession(target.bookmarkId);
          } else if (target.directSftpConfig) {
            sid = await get().transport.createSftpSessionDirect(
              target.directSftpConfig
            );
          } else {
            throw new Error('Missing SFTP configuration');
          }
        }
        const stillExists = get().tabs.some((t) => t.id === tabId);
        if (!stillExists) {
          void get().transport.close(sid);
          return;
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? {
                  ...t,
                  sessionId: sid,
                  status: 'connected' as const,
                  errorMessage: undefined,
                }
              : t
          ),
        }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        let authRetryPrompt: QuickSshPromptState | null = null;
        if (isAuthenticationError(message)) {
          const protocol = target.transferProtocol ?? 'sftp';
          if (target.bookmarkId) {
            const bm = get().bookmarkTree.bookmarks.find(
              (b) => b.id === target.bookmarkId
            );
            if (bm && bookmarkSupportsSavedPassword(bm)) {
              const fallbackPort =
                protocol === 'ftps' ? 990 : protocol === 'sftp' ? 22 : 21;
              authRetryPrompt = {
                host: bm.host?.trim() || '127.0.0.1',
                port: bm.port || fallbackPort,
                username:
                  bm.username?.trim() ||
                  (protocol === 'sftp' ? 'root' : 'anonymous'),
                quickProtocol: protocol,
                bookmark: bm,
                retryTabId: tabId,
                authErrorMessage: message,
                overwriteSavedPassword: true,
              };
            }
          } else if (target.directFtpConfig) {
            authRetryPrompt = {
              host: target.directFtpConfig.host,
              port: target.directFtpConfig.port,
              username: target.directFtpConfig.username,
              quickProtocol: protocol,
              ignoreCert: target.directFtpConfig.ignore_cert,
              retryTabId: tabId,
              authErrorMessage: message,
            };
          } else if (
            target.directSftpConfig?.protocol === 'ssh' &&
            target.directSftpConfig.auth.auth_type === 'password'
          ) {
            authRetryPrompt = {
              host: target.directSftpConfig.host,
              port: target.directSftpConfig.port,
              username: target.directSftpConfig.username,
              quickProtocol: 'sftp',
              retryTabId: tabId,
              authErrorMessage: message,
            };
          }
        }
        set((s) => ({
          tabs: s.tabs.map((t): TabItem =>
            t.id === tabId && isSftpTab(t)
              ? {
                  ...t,
                  sessionId: null,
                  status: 'error' as const,
                  errorMessage: message,
                }
              : t
          ),
          ...(authRetryPrompt
            ? { quickSshModal: { step: 'password' as const, target: authRetryPrompt } }
            : {}),
        }));
      }
    },

    updateSettings: async (settings) => {
      set({ settings });
      applySettingsToAllTerminals(settings);
      try {
        await get().transport.saveSettings(settings);
      } catch (err) {
        console.warn('Settings save failed:', err);
      }
    },

    getActivePane: () => {
      const { tabs, activeTabId, activePaneId } = get();
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || !isTerminalTab(tab)) return null;
      if (activePaneId) {
        const found = findPane(tab.root, activePaneId);
        if (found) return found;
      }
      return firstPane(tab.root);
    },

    checkForUpdatesInBackground: async () => {
      if (get().isStoreManaged) return;
      try {
        const res = await get().transport.checkForUpdates();
        if (res.has_update && res.download_url && res.asset_name) {
          set({ availableUpdate: res, updateNotificationDismissed: false });
        } else {
          set({ availableUpdate: null });
        }
      } catch {
        // Ignore network/offline update check failures at startup
      }
    },

    setAvailableUpdate: (res) => {
      if (get().isStoreManaged) return;
      if (res && res.has_update && res.download_url && res.asset_name) {
        set({ availableUpdate: res, updateNotificationDismissed: false });
      } else {
        set({ availableUpdate: res });
      }
    },

    dismissUpdateNotification: () =>
      set({ updateNotificationDismissed: true }),

    openUpdateConfirm: () => {
      if (get().isStoreManaged) return;
      set({ updateConfirmOpen: true, updateInstallError: null });
    },

    closeUpdateConfirm: () => {
      if (get().updateInstalling) return;
      set({ updateConfirmOpen: false, updateInstallError: null });
    },

    confirmAndInstallUpdate: async () => {
      if (get().isStoreManaged) return;
      const upd = get().availableUpdate;
      if (
        !upd?.has_update ||
        !upd.download_url ||
        !upd.asset_name ||
        get().updateInstalling
      ) {
        return;
      }
      set({ updateInstalling: true, updateInstallError: null });
      try {
        await get().transport.installAppUpdate(
          upd.download_url,
          upd.asset_name
        );
      } catch (err: unknown) {
        set({
          updateInstalling: false,
          updateInstallError: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
});

function mapPaneAll(
  node: SplitNode,
  updater: (p: PaneNode) => PaneNode
): SplitNode {
  if (node.type === 'pane') return updater(node);
  return {
    ...node,
    first: mapPaneAll(node.first, updater),
    second: mapPaneAll(node.second, updater),
  };
}

export function getFtpTransferProtocol(
  tlsMode?: FtpTlsMode | null,
  legacyProtocol?: string
): 'ftp' | 'ftps' | 'ftpes' {
  if (tlsMode === 'implicit') return 'ftps';
  if (tlsMode === 'explicit') return 'ftpes';
  if (tlsMode === 'none') return 'ftp';
  return legacyProtocol === 'ftps' ? 'ftpes' : 'ftp';
}

export function getProtocolBadge(protocol: ProtocolType | string): string {
  switch (protocol) {
    case 'local_pty':
      return 'PTY';
    case 'ssh':
      return 'SSH';
    case 'telnet':
      return 'TELNET';
    case 'ftp':
      return 'FTP';
    case 'ftps':
      return 'FTPS';
    case 'ftpes':
      return 'FTPES';
    default:
      return protocol.toUpperCase();
  }
}

export function getBookmarkBadge(bookmark: Bookmark): string {
  const rawProto = bookmark.protocol as string;
  if (rawProto === 'ftp' || rawProto === 'ftps') {
    return getFtpTransferProtocol(bookmark.ftp_tls_mode, rawProto).toUpperCase();
  }
  return getProtocolBadge(bookmark.protocol);
}

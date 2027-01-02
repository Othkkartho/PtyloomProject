import type { AppTransport } from './index';
import type {
  AppSettings,
  Bookmark,
  BookmarkExportBundle,
  BookmarkImportResult,
  BookmarkTree,
  DualSftpWindowMeta,
  FileFilterSpec,
  Folder,
  FtpConnectionConfig,
  HostMenuEvent,
  ImportMode,
  ImportedRawFile,
  LocalFsEntry,
  LocalFsInfo,
  LocalUploadFile,
  MasterKeyMode,
  MasterPasswordStatus,
  PasteBookmarkItemsRequest,
  PasteBookmarkItemsResult,
  SessionConfig,
  SessionId,
  SftpEntry,
  SftpSessionInfo,
  SftpWindowMeta,
  TerminalSize,
  TreeReorderRequest,
  UpdateCheckResult,
  WorkspaceState,
} from '../types';

const DEMO_FOLDERS: Folder[] = [
  { id: 'f-prod', parent_id: null, name: 'Production', sort_order: 0 },
  { id: 'f-korea', parent_id: 'f-prod', name: 'Seoul Region', sort_order: 0 },
  { id: 'f-k8s', parent_id: 'f-korea', name: 'Edge Cluster', sort_order: 0 },
  { id: 'f-stage', parent_id: null, name: 'Staging & QA', sort_order: 1 },
];

const DEMO_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-local',
    folder_id: null,
    name: 'Local PowerShell',
    protocol: 'local_pty',
    shell: 'powershell.exe',
    cwd: 'D:\\workspace\\PtyloomProject',
    encoding: 'utf-8',
    sort_order: 0,
    port_forwards: [],
    notes: '',
  },
  {
    id: 'bm-api-1',
    folder_id: 'f-k8s',
    name: 'prod-api-01',
    protocol: 'ssh',
    host: '10.24.8.15',
    port: 22,
    username: 'ubuntu',
    auth_type: 'private_key',
    key_path: '~/.ssh/prod_ed25519',
    credential_id: null,
    encoding: 'utf-8',
    sort_order: 0,
    port_forwards: [
      {
        id: 'pf-1',
        kind: 'local',
        bind_host: '127.0.0.1',
        bind_port: 8443,
        target_host: '10.24.8.15',
        target_port: 443,
      },
    ],
    notes: 'Primary gateway API node',
  },
  {
    id: 'bm-db-1',
    folder_id: 'f-korea',
    name: 'db-replica-02',
    protocol: 'ssh',
    host: '10.24.12.40',
    port: 22,
    username: 'postgres',
    auth_type: 'password',
    credential_id: 'cred-db',
    encoding: 'utf-8',
    sort_order: 1,
    port_forwards: [],
    notes: '',
  },
  {
    id: 'bm-stage-web',
    folder_id: 'f-stage',
    name: 'staging-nginx',
    protocol: 'ssh',
    host: '192.168.50.21',
    port: 2222,
    username: 'deploy',
    auth_type: 'password',
    credential_id: null,
    encoding: 'utf-8',
    sort_order: 0,
    port_forwards: [],
    notes: '',
  },
];

const DEMO_LOCAL_ENTRIES: LocalFsEntry[] = [
  { name: 'certs', path: 'C:\\Users\\dev\\deploy\\certs', is_dir: true, size: 0, modified: 1765260000, file_type: 'Folder' },
  { name: 'nginx.conf', path: 'C:\\Users\\dev\\deploy\\nginx.conf', is_dir: false, size: 4280, modified: 1765340000, file_type: 'CONF File' },
  { name: 'docker-compose.yml', path: 'C:\\Users\\dev\\deploy\\docker-compose.yml', is_dir: false, size: 1940, modified: 1765310000, file_type: 'YML File' },
  { name: 'ptyloom-bundle.tar.gz', path: 'C:\\Users\\dev\\deploy\\ptyloom-bundle.tar.gz', is_dir: false, size: 8421504, modified: 1765345000, file_type: 'GZ File' },
  { name: 'release-notes.md', path: 'C:\\Users\\dev\\deploy\\release-notes.md', is_dir: false, size: 2150, modified: 1765335000, file_type: 'MD File' },
];

const INITIAL_REMOTE_ENTRIES: SftpEntry[] = [
  { name: 'backups', path: '/var/www/app/backups', is_dir: true, size: 4096, modified: 1765200000, permissions: 0o40755, owner: 'ubuntu', group: 'www-data' },
  { name: 'logs', path: '/var/www/app/logs', is_dir: true, size: 4096, modified: 1765330000, permissions: 0o40755, owner: 'ubuntu', group: 'www-data' },
  { name: 'nginx.conf', path: '/var/www/app/nginx.conf', is_dir: false, size: 3890, modified: 1765250000, permissions: 0o100644, owner: 'ubuntu', group: 'www-data' },
  { name: '.env', path: '/var/www/app/.env', is_dir: false, size: 612, modified: 1765190000, permissions: 0o100600, owner: 'ubuntu', group: 'ubuntu' },
  { name: 'ptyloom-server.service', path: '/var/www/app/ptyloom-server.service', is_dir: false, size: 924, modified: 1765280000, permissions: 0o100644, owner: 'root', group: 'root' },
  { name: 'deploy.sh', path: '/var/www/app/deploy.sh', is_dir: false, size: 1480, modified: 1765300000, permissions: 0o100755, owner: 'ubuntu', group: 'ubuntu' },
];

function buildTerminalBanner(config: SessionConfig): string {
  if (config.protocol === 'local_pty') {
    return [
      '\x1b[36mPS D:\\workspace\\PtyloomProject>\x1b[0m cargo test --workspace',
      '\x1b[90m   Compiling ptyloom-core v0.8.3\x1b[0m',
      '\x1b[32mtest result: ok.\x1b[0m 52 passed; 0 failed; 0 ignored; finished in 2.14s',
      '',
      '\x1b[36mPS D:\\workspace\\PtyloomProject>\x1b[0m git status -sb',
      '## feat/v0.8.3-auto-update-nav-sftp-conflict-docs...origin/feat/v0.8.3',
      '\x1b[32mnothing to commit, working tree clean\x1b[0m',
      '\x1b[36mPS D:\\workspace\\PtyloomProject>\x1b[0m ',
    ].join('\r\n');
  }
  if (config.protocol === 'ssh' && config.username === 'postgres') {
    return [
      `\x1b[90mConnected to ${config.username}@${config.host}:${config.port} (AES-256-GCM)\x1b[0m`,
      '\x1b[32mpostgres@db-replica-02\x1b[0m:\x1b[34m~$\x1b[0m tail -n 4 /var/log/postgresql/pg.log',
      '2026-12-10 19:50:11 KST LOG:  checkpoint starting: time',
      '2026-12-10 19:50:14 KST LOG:  streaming replication active (lag: 0.4ms)',
      '2026-12-10 19:50:19 KST LOG:  checkpoint complete: wrote 128 buffers',
      '\x1b[32mpostgres@db-replica-02\x1b[0m:\x1b[34m~$\x1b[0m ',
    ].join('\r\n');
  }
  return [
    '\x1b[90mWelcome to Ubuntu 24.04.1 LTS (GNU/Linux 6.8.0-49-generic x86_64)\x1b[0m',
    '\x1b[32mubuntu@prod-api-01\x1b[0m:\x1b[34m/var/www/app$\x1b[0m systemctl status ptyloom-api --no-pager',
    '\x1b[32m●\x1b[0m ptyloom-api.service - Production API Gateway',
    '     Active: \x1b[32mactive (running)\x1b[0m since Thu 2026-12-10 10:15:02 UTC',
    '     Memory: 142.8M (max: 2.0G) | Tasks: 18',
    '\x1b[32mubuntu@prod-api-01\x1b[0m:\x1b[34m/var/www/app$\x1b[0m ',
  ].join('\r\n');
}

export class DemoPreviewTransport implements AppTransport {
  private nextSessionId = 10;
  private sessions = new Map<SessionId, (chunk: Uint8Array) => void>();
  private encoder = new TextEncoder();
  private remoteEntries = new Map<string, SftpEntry>(
    INITIAL_REMOTE_ENTRIES.map((e) => [e.name, e])
  );
  private folders: Folder[] = [...DEMO_FOLDERS];
  private bookmarks: Bookmark[] = [...DEMO_BOOKMARKS];
  private masterKeyMode: MasterKeyMode = 'default';
  private vaultPassword: string | null = null;
  private settings: AppSettings = {
    theme: 'tokyo-night',
    font_family: "'Cascadia Code', 'JetBrains Mono', monospace",
    font_size: 14,
    ligatures: true,
    cursor_style: 'bar',
    cursor_blink: true,
    scrollback: 5000,
    confirm_on_close: true,
    master_password_enabled: false,
    master_key_mode: 'default',
    language: 'ko',
    copy_on_select: true,
    right_click_paste: true,
    quick_command_folders: [
      { id: 'qcf-server', parent_id: null, name: 'Server', sort_order: 0 },
      { id: 'qcf-docker', parent_id: 'qcf-server', name: 'Docker', sort_order: 0 },
      { id: 'qcf-k8s', parent_id: null, name: 'Kubernetes', sort_order: 1 },
    ],
    quick_commands: [
      {
        id: 'qc-disk',
        label: 'Check Disk',
        command: 'df -h',
        send_enter: true,
        group: 'Server',
        folder_id: 'qcf-server',
        sort_order: 0,
        description: 'Show filesystem disk space usage',
      },
      {
        id: 'qc-docker-ps',
        label: 'Docker PS',
        command: 'docker ps --format "table {{.Names}}\\t{{.Status}}"',
        send_enter: true,
        group: 'Docker',
        folder_id: 'qcf-docker',
        sort_order: 0,
        description: 'List running containers',
      },
      {
        id: 'qc-k8s-pods',
        label: 'Get Pods',
        command: 'kubectl get pods -A',
        send_enter: true,
        group: 'Kubernetes',
        folder_id: 'qcf-k8s',
        sort_order: 0,
        description: 'List pods across all namespaces',
      },
    ],
    keepalive_interval_secs: 30,
    sftp_default_local_dir: '',
    custom_themes: [],
    shortcuts: {},
  };
  private sftpLastLocalDirs = new Map<string, string>();
  private clipboardText = '';

  async createSession(
    config: SessionConfig,
    onData: (chunk: Uint8Array) => void
  ): Promise<SessionId> {
    const id = this.nextSessionId++;
    this.sessions.set(id, onData);
    const text = buildTerminalBanner(config);
    window.setTimeout(() => {
      onData(this.encoder.encode(text));
    }, 30);
    return id;
  }

  async write(sessionId: SessionId, data: Uint8Array): Promise<void> {
    const cb = this.sessions.get(sessionId);
    if (cb) cb(data);
  }

  async broadcast(sessionIds: SessionId[], data: Uint8Array): Promise<void> {
    for (const id of sessionIds) {
      const cb = this.sessions.get(id);
      if (cb) cb(data);
    }
  }

  async resize(): Promise<void> {}
  ack(): void {}
  async close(sessionId: SessionId): Promise<void> {
    this.sessions.delete(sessionId);
  }
  async setSessionEncoding(): Promise<void> {}
  async testSessionConnection(): Promise<void> {}
  async resetSavedSessions(): Promise<void> {}

  async listBookmarkTree(): Promise<BookmarkTree> {
    return { folders: [...this.folders], bookmarks: [...this.bookmarks] };
  }
  async upsertFolder(folder: Folder): Promise<void> {
    const idx = this.folders.findIndex((f) => f.id === folder.id);
    if (idx >= 0) this.folders[idx] = { ...folder };
    else this.folders.push({ ...folder });
  }
  async deleteFolder(id: string): Promise<void> {
    const removeIds = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of this.folders) {
        if (f.parent_id && removeIds.has(f.parent_id) && !removeIds.has(f.id)) {
          removeIds.add(f.id);
          changed = true;
        }
      }
    }
    this.folders = this.folders.filter((f) => !removeIds.has(f.id));
    this.bookmarks = this.bookmarks.filter(
      (b) => !b.folder_id || !removeIds.has(b.folder_id)
    );
  }
  async upsertBookmark(bm: Bookmark): Promise<void> {
    const idx = this.bookmarks.findIndex((b) => b.id === bm.id);
    if (idx >= 0) this.bookmarks[idx] = { ...bm };
    else this.bookmarks.push({ ...bm });
  }
  async deleteBookmark(id: string): Promise<void> {
    this.bookmarks = this.bookmarks.filter((b) => b.id !== id);
  }
  async updateBookmarkEncoding(): Promise<void> {}
  async reorderBookmarkTree(): Promise<void> {}
  async pasteBookmarkItems(
    req: PasteBookmarkItemsRequest
  ): Promise<PasteBookmarkItemsResult> {
    return {
      folders_affected: req.folder_ids.length,
      bookmarks_affected: req.bookmark_ids.length,
    };
  }
  async openSessionManagerWindow(): Promise<void> {
    window.open(
      `${window.location.pathname}?mode=sessions`,
      'ptyloom-session-manager',
      'width=980,height=640'
    );
  }
  async openSettingsWindow(): Promise<void> {
    const qs = window.location.search.includes('preview=demo')
      ? '?mode=settings&preview=demo'
      : '?mode=settings';
    window.open(
      `${window.location.pathname}${qs}`,
      'ptyloom-settings',
      'width=940,height=680'
    );
  }
  async connectBookmarksFromWindow(): Promise<void> {}
  async exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle> {
    if (includeSecrets && this.masterKeyMode === 'vault') {
      return {
        version: 2,
        exported_at: new Date().toISOString(),
        folders: [...this.folders],
        bookmarks: this.bookmarks.map((b) => ({
          ...b,
          encrypted_secret: { iv_b64: 'ZGVtbw==', ciphertext_b64: 'ZGVtbw==', mac_b64: 'ZGVtbw==' },
        })),
        vault: {
          kdf: 'pbkdf2-sha512',
          cipher: 'aes-256-cbc',
          iterations: 200000,
          salt_b64: 'ZGVtbw==',
          verifier_b64: 'ZGVtbw==',
        },
      };
    }
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      folders: [...this.folders],
      bookmarks: [...this.bookmarks],
    };
  }
  async importBookmarks(): Promise<BookmarkImportResult> {
    return { folders_imported: 2, bookmarks_imported: 5 };
  }
  async buildConfigFromBookmark(
    bookmarkId: string,
    size: TerminalSize
  ): Promise<SessionConfig> {
    const bm = DEMO_BOOKMARKS.find((b) => b.id === bookmarkId) ?? DEMO_BOOKMARKS[0];
    if (bm.protocol === 'ssh') {
      return {
        protocol: 'ssh',
        host: bm.host ?? '10.24.8.15',
        port: bm.port ?? 22,
        username: bm.username ?? 'ubuntu',
        auth: { auth_type: 'none' },
        size,
        encoding: bm.encoding ?? 'utf-8',
      };
    }
    return {
      protocol: 'local_pty',
      shell: bm.shell ?? 'powershell.exe',
      cwd: bm.cwd ?? undefined,
      size,
      encoding: bm.encoding ?? 'utf-8',
    };
  }

  async getSettings(): Promise<AppSettings> {
    return this.settings;
  }
  async saveSettings(settings: AppSettings): Promise<void> {
    const nextDefault = (settings.sftp_default_local_dir ?? '').trim();
    this.settings = { ...settings, sftp_default_local_dir: nextDefault };
  }
  async toggleFullscreen(): Promise<boolean> {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return false;
    }
    await document.documentElement.requestFullscreen?.().catch(() => {});
    return Boolean(document.fullscreenElement);
  }
  async isFullscreen(): Promise<boolean> {
    return Boolean(document.fullscreenElement);
  }
  private demoTrafficTx = 1280;
  private demoTrafficRx = 8420;
  async getSessionTraffic(): Promise<{ tx_bytes: number; rx_bytes: number }> {
    this.demoTrafficTx += Math.floor(Math.random() * 140) + 12;
    this.demoTrafficRx += Math.floor(Math.random() * 980) + 64;
    return { tx_bytes: this.demoTrafficTx, rx_bytes: this.demoTrafficRx };
  }
  async writeSessionDelayed(): Promise<void> {}
  async cancelDelayedWrite(): Promise<void> {}
  async getSftpLastLocalDir(sessionKey: string): Promise<string | null> {
    const key = sessionKey.trim();
    if (!key) return null;
    return this.sftpLastLocalDirs.get(key) ?? null;
  }
  async setSftpLastLocalDir(
    sessionKey: string,
    path: string | null
  ): Promise<void> {
    const key = sessionKey.trim();
    if (!key) return;
    const trimmed = path?.trim() ?? '';
    if (trimmed) {
      this.sftpLastLocalDirs.set(key, trimmed);
    } else {
      this.sftpLastLocalDirs.delete(key);
    }
  }

  async getWorkspaceState(): Promise<WorkspaceState> {
    return {
      layout: {
        view_zone: {
          bookmarks: 'left',
          quick_commands: 'left',
          broadcast: 'bottom',
        },
        left_open: true,
        left_active_view: 'bookmarks',
        left_width: 265,
        right_open: false,
        right_active_view: null,
        right_width: 260,
        bottom_open: false,
        bottom_active_view: 'broadcast',
        bottom_height: 150,
        broadcast_mode: 'visible',
        layout_version: 2,
      },
      tabs: [
        {
          id: 'tab-demo-1',
          title: 'prod-api-01',
          root: {
            type: 'split',
            id: 'split-root',
            direction: 'horizontal',
            ratio: 0.48,
            first: {
              type: 'pane',
              id: 'pane-local',
              title: 'Local PowerShell',
              protocol: 'local_pty',
              bookmark_id: 'bm-local',
              encoding: 'utf-8',
            },
            second: {
              type: 'split',
              id: 'split-right',
              direction: 'vertical',
              ratio: 0.55,
              first: {
                type: 'pane',
                id: 'pane-api',
                title: 'prod-api-01',
                protocol: 'ssh',
                bookmark_id: 'bm-api-1',
                host: '10.24.8.15',
                port: 22,
                username: 'ubuntu',
                auth_type: 'private_key',
                key_path: '~/.ssh/prod_ed25519',
                encoding: 'utf-8',
              },
              second: {
                type: 'pane',
                id: 'pane-db',
                title: 'db-replica-02',
                protocol: 'ssh',
                bookmark_id: 'bm-db-1',
                host: '10.24.12.40',
                port: 22,
                username: 'postgres',
                auth_type: 'password',
                encoding: 'utf-8',
              },
            },
          },
        },
        {
          id: 'tab-demo-2',
          title: 'staging-nginx',
          root: {
            type: 'pane',
            id: 'pane-stage',
            title: 'staging-nginx',
            protocol: 'ssh',
            bookmark_id: 'bm-stage-web',
            host: '192.168.50.21',
            port: 2222,
            username: 'deploy',
            auth_type: 'none',
            encoding: 'utf-8',
          },
        },
      ],
      active_tab_id: 'tab-demo-1',
      active_pane_id: 'pane-api',
    };
  }
  async saveWorkspaceState(): Promise<void> {}
  async getMasterPasswordStatus(): Promise<MasterPasswordStatus> {
    return {
      enabled: this.masterKeyMode === 'vault',
      configured: this.masterKeyMode === 'vault' && Boolean(this.vaultPassword),
      unlocked: true,
      mode: this.masterKeyMode,
    };
  }
  async verifyMasterPassword(password: string): Promise<boolean> {
    return !this.vaultPassword || password === this.vaultPassword;
  }
  async setMasterKeyMode(
    mode: MasterKeyMode,
    newPassword?: string | null,
    currentPassword?: string | null
  ): Promise<MasterPasswordStatus> {
    if (this.masterKeyMode === 'vault' && this.vaultPassword && currentPassword !== this.vaultPassword) {
      throw new Error('현재 마스터 패스워드가 일치하지 않습니다.');
    }
    this.masterKeyMode = mode;
    this.vaultPassword = mode === 'vault' ? newPassword ?? this.vaultPassword : null;
    this.settings = {
      ...this.settings,
      master_key_mode: mode,
      master_password_enabled: mode === 'vault',
    };
    return this.getMasterPasswordStatus();
  }
  async setMasterPassword(newPassword: string, currentPassword?: string | null): Promise<void> {
    await this.setMasterKeyMode('vault', newPassword, currentPassword);
  }
  async disableMasterPassword(currentPassword: string): Promise<void> {
    await this.setMasterKeyMode('default', null, currentPassword);
  }
  async listSystemFonts(): Promise<import('../types').SystemFontInfo[]> {
    return [
      { family: 'Cascadia Code' },
      { family: 'Consolas' },
      { family: 'D2Coding' },
      { family: 'Fira Code' },
      { family: 'JetBrains Mono' },
      { family: 'JetBrainsMono Nerd Font' },
      { family: 'Malgun Gothic', localized_names: { ko: '맑은 고딕', en: 'Malgun Gothic' } },
      { family: 'Menlo' },
      { family: 'Monaco' },
      { family: 'monospace' },
    ];
  }
  async confirmAppExit(): Promise<void> {}
  async writeClipboardText(text: string): Promise<void> {
    this.clipboardText = text;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
    } catch {
      // Ignore in demo preview mode
    }
  }
  async readClipboardText(): Promise<string> {
    try {
      if (navigator.clipboard?.readText) {
        return await navigator.clipboard.readText();
      }
    } catch {
      // Fallback to in-memory clipboard
    }
    return this.clipboardText;
  }

  async sftpInit(): Promise<SftpSessionInfo> {
    return {
      home_dir: '/var/www/app',
      remote_os: 'linux',
      last_path: '/var/www/app',
      supports_chmod: true,
    };
  }
  async sftpListDir(): Promise<SftpEntry[]> {
    return Array.from(this.remoteEntries.values());
  }
  async sftpDownload(): Promise<Uint8Array> {
    return new Uint8Array();
  }
  async sftpDownloadToPath(): Promise<number> {
    return 4096;
  }
  async sftpUpload(): Promise<void> {}
  async sftpMkdir(): Promise<void> {}
  async sftpRemove(_sid: SessionId, path: string): Promise<void> {
    const name = path.split('/').pop() ?? '';
    this.remoteEntries.delete(name);
  }
  async sftpRename(): Promise<void> {}
  async sftpChmod(): Promise<void> {}
  async openSftpWindow(): Promise<void> {}
  async getSftpWindowMeta(): Promise<SftpWindowMeta | null> {
    return null;
  }
  async openDualSftpWindow(): Promise<void> {}
  async getDualSftpWindowMeta(windowId: string): Promise<DualSftpWindowMeta | null> {
    return {
      window_id: windowId,
      bookmark_id: 'bm-api-1',
      bookmark_name: 'prod-api-01',
      host_label: 'ubuntu@10.24.8.15:22',
      session_id: 1,
      needs_password_prompt: false,
    };
  }
  async setDualSftpWindowSession(): Promise<void> {}
  async pickUploadFiles(): Promise<LocalUploadFile[]> {
    return [];
  }
  async getLocalPathMeta(path: string): Promise<LocalUploadFile> {
    const name = path.split(/[/\\]/).pop() ?? 'file';
    return { path, name, size: 1024, is_dir: false };
  }
  async sftpUploadFromPath(_sid: SessionId, _localPath: string, remotePath: string): Promise<number> {
    const name = remotePath.split('/').pop() ?? 'uploaded';
    this.remoteEntries.set(name, {
      name,
      path: remotePath,
      is_dir: false,
      size: 4280,
      modified: Math.floor(Date.now() / 1000),
      permissions: 0o100644,
      owner: 'ubuntu',
      group: 'www-data',
    });
    return 4280;
  }
  async sftpUploadChunkBegin(): Promise<string> {
    return 'tx-demo';
  }
  async sftpUploadChunkWrite(): Promise<void> {}
  async sftpUploadChunkFinish(): Promise<void> {}
  async sftpUploadChunkAbort(): Promise<void> {}
  async createSftpSession(): Promise<SessionId> {
    return 1;
  }
  async createSftpSessionDirect(): Promise<SessionId> {
    return 1;
  }
  async createFtpSession(): Promise<SessionId> {
    return 2;
  }
  async createFtpSessionDirect(): Promise<SessionId> {
    return 2;
  }
  async testFtpConnection(): Promise<void> {}
  async localFsInfo(): Promise<LocalFsInfo> {
    return {
      home_dir: 'C:\\Users\\dev\\deploy',
      roots: ['C:\\', 'D:\\'],
      separator: '\\',
    };
  }
  async localFsListDir(): Promise<LocalFsEntry[]> {
    return DEMO_LOCAL_ENTRIES;
  }
  async localFsMkdir(): Promise<void> {}
  async localFsRename(): Promise<void> {}
  async localFsRemove(): Promise<void> {}
  async saveFileWithDialog(): Promise<string | null> {
    return 'C:\\Users\\dev\\ptyloom-backup.json';
  }
  async pickSavePath(): Promise<string | null> {
    return null;
  }
  async pickFolderPath(): Promise<string | null> {
    return null;
  }
  async pickPrivateKeyFile(): Promise<string | null> {
    return '/Users/dev/.ssh/id_ed25519';
  }
  async readImportFolderFiles(): Promise<ImportedRawFile[]> {
    return [];
  }
  async readPuttyRegistrySessions(): Promise<string> {
    return '';
  }
  async getAppVersion(): Promise<string> {
    return '0.12.1';
  }
  async openExternalUrl(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  async isStoreManagedInstall(): Promise<boolean> {
    return false;
  }
  async checkForUpdates(): Promise<UpdateCheckResult> {
    return {
      current_version: '0.8.3',
      latest_version: '0.8.4',
      has_update: true,
      release_url: 'https://github.com/Othkkartho/PtyloomProject/releases/tag/v0.8.4',
      release_notes:
        'v0.8.4 Release Highlights:\n- Faster SFTP queue synchronization\n- Additional Xshell/PuTTY cipher presets',
      asset_name: 'Ptyloom-0.8.4-windows-x86_64.zip',
      download_url:
        'https://github.com/Othkkartho/PtyloomProject/releases/download/v0.8.4/Ptyloom-0.8.4-windows-x86_64.zip',
    };
  }
  async installAppUpdate(): Promise<void> {}
  async checkSessionLrzsz(): Promise<boolean> {
    return false;
  }
  async modemSendFiles(): Promise<void> {}
  async modemReceiveFiles(): Promise<void> {}
  async modemCancel(): Promise<void> {}
  async onHostMenuEvent(): Promise<() => void> {
    return () => {};
  }
  async onNativeFileDrop(): Promise<() => void> {
    return () => {};
  }
  async onModemTrigger(): Promise<() => void> {
    return () => {};
  }
  async onModemProgress(): Promise<() => void> {
    return () => {};
  }
  async onClipboardShortcut(): Promise<() => void> {
    return () => {};
  }
}

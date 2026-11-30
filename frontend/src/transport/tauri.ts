import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AppSettings,
  Bookmark,
  BookmarkExportBundle,
  BookmarkImportResult,
  BookmarkTree,
  Folder,
  HostMenuEvent,
  ImportMode,
  MasterPasswordStatus,
  SessionConfig,
  SessionId,
  SftpEntry,
  TerminalSize,
  TreeReorderRequest,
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

  async exportBookmarks(includeSecrets: boolean): Promise<BookmarkExportBundle> {
    return invoke<BookmarkExportBundle>('export_bookmarks', { includeSecrets });
  }

  async importBookmarks(
    bundle: BookmarkExportBundle,
    mode: ImportMode
  ): Promise<BookmarkImportResult> {
    return invoke<BookmarkImportResult>('import_bookmarks', {
      req: { bundle, mode },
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

  async listSerialPorts(): Promise<string[]> {
    return invoke<string[]>('list_serial_ports');
  }

  async listSystemFonts(): Promise<string[]> {
    return invoke<string[]>('list_system_fonts');
  }

  async confirmAppExit(): Promise<void> {
    await invoke('confirm_app_exit');
  }

  async sftpListDir(sessionId: SessionId, path: string): Promise<SftpEntry[]> {
    return invoke<SftpEntry[]>('sftp_list_dir', { sessionId, path });
  }

  async sftpDownload(sessionId: SessionId, path: string): Promise<Uint8Array> {
    const bytes = await invoke<number[]>('sftp_download', { sessionId, path });
    return new Uint8Array(bytes);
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

  async onHostMenuEvent(
    handler: (event: HostMenuEvent) => void
  ): Promise<() => void> {
    const events: HostMenuEvent[] = [
      'open-user-manual',
      'open-settings',
      'open-quick-ssh',
      'save-bookmark-from-pane',
      'toggle-left-sidebar',
      'toggle-right-sidebar',
      'toggle-bottom-panel',
      'toggle-view-bookmarks',
      'toggle-view-broadcast',
      'toggle-view-sftp',
      'app-close-requested',
    ];
    const unlisteners = await Promise.all(
      events.map((ev) => listen(ev, () => handler(ev)))
    );
    return () => {
      unlisteners.forEach((u) => u());
    };
  }
}

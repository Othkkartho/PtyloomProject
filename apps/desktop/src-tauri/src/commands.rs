use base64::{engine::general_purpose::STANDARD as B64, Engine};
use bytes::Bytes;
use dashmap::DashMap;
use ptyloom_core::updater::{
    check_for_updates as core_check_for_updates, download_and_stage_update,
    is_store_managed_install as core_is_store_managed_install, resolve_install_dir,
    spawn_detached_update_applier, UpdateCheckResult,
};
use ptyloom_core::local_fs::{
    get_local_fs_info, list_local_dir, local_mkdir, local_remove, local_rename,
};
use ptyloom_core::modem::{ModemDirection, ModemProtocol};
use ptyloom_core::SessionManager;
use ptyloom_protocol::{
    AppSettings, BookmarkExportBundle, BookmarkImportRequest, BookmarkImportResult, BookmarkTree,
    BookmarkUpsertRequest, DelayedSendProgressEvent, Folder, FtpConnectionConfig, LocalFsEntry,
    LocalFsInfo, MasterKeyMode, MasterPasswordStatus, ModemAutoDetectEvent,
    ModemTransferProgressEvent, PasteBookmarkItemsRequest, PasteBookmarkItemsResult,
    SessionConfig, SessionId, SessionTrafficStats, SftpEntry, SftpSessionInfo, SshAuth,
    TerminalSize, TransferProgressEvent, TreeReorderRequest, WorkspaceState,
};
use ptyloom_storage::StorageRepository;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Emitter, Manager, State};

#[derive(Debug, Clone, Deserialize)]
pub struct FileFilterSpec {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalUploadFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SftpWindowMeta {
    pub session_id: SessionId,
    pub title: String,
    pub initial_cwd: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DualSftpWindowMeta {
    pub window_id: String,
    pub bookmark_id: String,
    pub bookmark_name: String,
    pub host_label: String,
    pub session_id: Option<SessionId>,
    pub needs_password_prompt: bool,
    pub initial_cwd: Option<String>,
}

pub struct AppState {
    pub sessions: Arc<SessionManager>,
    pub storage: Arc<StorageRepository>,
    pub unlocked: AtomicBool,
    pub allow_close: AtomicBool,
    pub frontend_ready: AtomicBool,
    pub cached_fonts: tokio::sync::OnceCell<Vec<ptyloom_core::SystemFontInfo>>,
    pub sftp_windows: DashMap<SessionId, SftpWindowMeta>,
    pub dual_sftp_windows: DashMap<String, DualSftpWindowMeta>,
}

fn ensure_unlocked(state: &AppState) -> Result<(), String> {
    if state.unlocked.load(Ordering::Acquire) {
        Ok(())
    } else {
        Err("마스터 패스워드 잠금 해제가 필요합니다.".into())
    }
}

#[tauri::command]
pub async fn create_session(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    config: SessionConfig,
    on_data: Channel<InvokeResponseBody>,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    let app_for_modem = app.clone();
    let sid_cell: Arc<std::sync::Mutex<Option<SessionId>>> = Arc::new(std::sync::Mutex::new(None));
    let sid_cell_cb = Arc::clone(&sid_cell);
    let sid = state
        .sessions
        .create_session_with_modem_detect(
            config,
            move |chunk: Bytes| on_data.send(InvokeResponseBody::Raw(chunk.to_vec())).is_ok(),
            move |direction: ModemDirection| {
                if let Some(session_id) = *sid_cell_cb.lock().unwrap_or_else(|e| e.into_inner()) {
                    let _ = app_for_modem.emit(
                        "modem-auto-detect",
                        ModemAutoDetectEvent {
                            session_id,
                            protocol: "zmodem".into(),
                            direction: direction.as_str().into(),
                        },
                    );
                }
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    *sid_cell.lock().unwrap_or_else(|e| e.into_inner()) = Some(sid);
    Ok(sid)
}

#[tauri::command]
pub async fn write_session(
    state: State<'_, AppState>,
    session_id: SessionId,
    data: Vec<u8>,
) -> Result<(), String> {
    state
        .sessions
        .write(session_id, Bytes::from(data))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn broadcast_sessions(
    state: State<'_, AppState>,
    session_ids: Vec<SessionId>,
    data: Vec<u8>,
) -> Result<(), String> {
    state
        .sessions
        .broadcast(&session_ids, Bytes::from(data))
        .await;
    Ok(())
}

#[tauri::command]
pub async fn resize_session(
    state: State<'_, AppState>,
    session_id: SessionId,
    size: TerminalSize,
) -> Result<(), String> {
    state
        .sessions
        .resize(session_id, size)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ack_session(state: State<'_, AppState>, session_id: SessionId, bytes: usize) {
    state.sessions.ack(session_id, bytes);
}

#[tauri::command]
pub async fn close_session(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
) -> Result<(), String> {
    let res = state
        .sessions
        .close(session_id)
        .await
        .map_err(|e| e.to_string());
    state.sftp_windows.remove(&session_id);
    let _ = app.emit("sftp-session-closed", session_id);
    res
}

#[tauri::command]
pub fn set_session_encoding(
    state: State<'_, AppState>,
    session_id: SessionId,
    encoding: String,
) -> Result<(), String> {
    state
        .sessions
        .set_encoding(session_id, &encoding)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_session_connection(
    state: State<'_, AppState>,
    mut config: SessionConfig,
    fallback_bookmark_id: Option<String>,
) -> Result<(), String> {
    if let (SessionConfig::Ssh { auth, .. }, Some(bm_id)) = (&mut config, fallback_bookmark_id) {
        if let SshAuth::Password { password } = auth {
            if password.is_empty() {
                if let Ok(Some(saved)) = state.storage.load_bookmark_secret(&bm_id) {
                    *password = saved;
                }
            }
        }
    }
    SessionManager::test_connection(config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_saved_sessions(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .reset_saved_sessions()
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn list_bookmark_tree(state: State<'_, AppState>) -> Result<BookmarkTree, String> {
    ensure_unlocked(&state)?;
    state.storage.list_tree().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    folder: Folder,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .upsert_folder(&folder)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn delete_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .delete_folder(&id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn upsert_bookmark(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: BookmarkUpsertRequest,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .upsert_bookmark(&req.bookmark, req.secret.as_deref())
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn delete_bookmark(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .delete_bookmark(&id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn update_bookmark_encoding(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    bookmark_id: String,
    encoding: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .update_bookmark_encoding(&bookmark_id, &encoding)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn reorder_bookmark_tree(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: TreeReorderRequest,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .reorder_tree(&req)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(())
}

#[tauri::command]
pub fn paste_bookmark_items(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: PasteBookmarkItemsRequest,
) -> Result<PasteBookmarkItemsResult, String> {
    ensure_unlocked(&state)?;
    let res = state
        .storage
        .paste_items(&req)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(res)
}

#[tauri::command]
pub async fn open_session_manager_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    let label = "session-manager";
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let is_ko = state
        .storage
        .get_settings()
        .map(|s| s.language == "ko")
        .unwrap_or(false);
    let title = if is_ko {
        "Ptyloom — 세션 관리"
    } else {
        "Ptyloom — Session Manager"
    };
    let url = PathBuf::from("index.html?mode=sessions");
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(url))
        .title(title)
        .inner_size(980.0, 640.0)
        .min_inner_size(700.0, 440.0)
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn open_settings_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    let label = "settings";
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let is_ko = state
        .storage
        .get_settings()
        .map(|s| s.language == "ko")
        .unwrap_or(false);
    let title = if is_ko {
        "Ptyloom — 터미널 설정"
    } else {
        "Ptyloom — Terminal Settings"
    };
    let url = PathBuf::from("index.html?mode=settings");
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(url))
        .title(title)
        .inner_size(940.0, 680.0)
        .min_inner_size(720.0, 500.0)
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn connect_bookmarks_from_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    bookmark_ids: Vec<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        let _ = main_win.emit("connect-bookmarks-requested", bookmark_ids);
    }
    Ok(())
}

#[tauri::command]
pub fn export_bookmarks(
    state: State<'_, AppState>,
    include_secrets: bool,
) -> Result<BookmarkExportBundle, String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .export_bookmarks(include_secrets)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_bookmarks(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: BookmarkImportRequest,
) -> Result<BookmarkImportResult, String> {
    ensure_unlocked(&state)?;
    let res = state
        .storage
        .import_bookmarks(&req)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("bookmarks-updated", ());
    Ok(res)
}

#[tauri::command]
pub fn build_config_from_bookmark(
    state: State<'_, AppState>,
    bookmark_id: String,
    size: TerminalSize,
) -> Result<SessionConfig, String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .build_session_config(&bookmark_id, size)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.frontend_ready.store(true, Ordering::Release);
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .save_settings(&settings)
        .map_err(|e| e.to_string())?;
    state
        .sessions
        .set_global_keepalive(settings.keepalive_interval_secs);
    #[cfg(target_os = "macos")]
    if let Ok(menu) = crate::build_app_menu(&app, &settings.language, &settings) {
        let _ = app.set_menu(menu);
    }
    let _ = app.emit("settings-updated", &settings);
    Ok(())
}

#[tauri::command]
pub fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    let current = window.is_fullscreen().unwrap_or(false);
    let next = !current;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    Ok(next)
}

#[tauri::command]
pub fn is_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_session_traffic(state: State<'_, AppState>, session_id: SessionId) -> SessionTrafficStats {
    state.sessions.get_session_traffic(session_id)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn write_session_delayed(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    text: String,
    chunk_size: usize,
    chunk_delay_ms: u64,
    line_delay_ms: u64,
    transfer_id: String,
) -> Result<(), String> {
    let app_handle = app.clone();
    state
        .sessions
        .write_delayed(
            session_id,
            &text,
            chunk_size.max(1),
            chunk_delay_ms,
            line_delay_ms,
            transfer_id,
            move |ev: DelayedSendProgressEvent| {
                let _ = app_handle.emit("delayed-send-progress", &ev);
            },
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cancel_delayed_write(state: State<'_, AppState>, session_id: SessionId) {
    state.sessions.cancel_delayed_write(session_id);
}

#[tauri::command]
pub async fn modem_send_files(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    protocol: ModemProtocol,
    local_paths: Vec<String>,
) -> Result<u64, String> {
    let paths: Vec<PathBuf> = local_paths.into_iter().map(PathBuf::from).collect();
    let app_handle = app.clone();
    let proto_label = protocol.as_str().to_string();
    let res = state
        .sessions
        .modem_send_files(session_id, protocol, paths, move |p| {
            let _ = app_handle.emit(
                "modem-transfer-progress",
                ModemTransferProgressEvent {
                    session_id,
                    protocol: p.protocol.as_str().into(),
                    direction: p.direction,
                    file_name: p.file_name,
                    transferred: p.transferred,
                    total: p.total,
                    status: p.status,
                    error: p.error,
                },
            );
        })
        .await;
    if let Err(ref err) = res {
        let _ = app.emit(
            "modem-transfer-progress",
            ModemTransferProgressEvent {
                session_id,
                protocol: proto_label,
                direction: "send".into(),
                file_name: String::new(),
                transferred: 0,
                total: 0,
                status: "error".into(),
                error: Some(err.to_string()),
            },
        );
    }
    res.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn modem_receive_files(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    protocol: ModemProtocol,
    target_path: String,
) -> Result<u64, String> {
    let app_handle = app.clone();
    let proto_label = protocol.as_str().to_string();
    let res = state
        .sessions
        .modem_receive_files(session_id, protocol, PathBuf::from(target_path), move |p| {
            let _ = app_handle.emit(
                "modem-transfer-progress",
                ModemTransferProgressEvent {
                    session_id,
                    protocol: p.protocol.as_str().into(),
                    direction: p.direction,
                    file_name: p.file_name,
                    transferred: p.transferred,
                    total: p.total,
                    status: p.status,
                    error: p.error,
                },
            );
        })
        .await;
    if let Err(ref err) = res {
        let _ = app.emit(
            "modem-transfer-progress",
            ModemTransferProgressEvent {
                session_id,
                protocol: proto_label,
                direction: "receive".into(),
                file_name: String::new(),
                transferred: 0,
                total: 0,
                status: "error".into(),
                error: Some(err.to_string()),
            },
        );
    }
    res.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn modem_cancel(state: State<'_, AppState>, session_id: SessionId) {
    state.sessions.modem_cancel(session_id);
}

#[tauri::command]
pub fn get_sftp_last_local_dir(
    state: State<'_, AppState>,
    session_key: String,
) -> Result<Option<String>, String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .get_sftp_last_local_dir(&session_key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_sftp_last_local_dir(
    state: State<'_, AppState>,
    session_key: String,
    path: Option<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .set_sftp_last_local_dir(&session_key, path.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_workspace_state(state: State<'_, AppState>) -> Result<WorkspaceState, String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .get_workspace_state()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_workspace_state(
    state: State<'_, AppState>,
    workspace: WorkspaceState,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .save_workspace_state(&workspace)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_master_password_status(
    state: State<'_, AppState>,
) -> Result<MasterPasswordStatus, String> {
    state.frontend_ready.store(true, Ordering::Release);
    let mut status = state
        .storage
        .get_master_password_status()
        .map_err(|e| e.to_string())?;
    status.unlocked = state.unlocked.load(Ordering::Acquire);
    Ok(status)
}

#[tauri::command]
pub fn verify_master_password(state: State<'_, AppState>, password: String) -> Result<bool, String> {
    let ok = state
        .storage
        .unlock_with_master_password(&password)
        .map_err(|e| e.to_string())?;
    if ok {
        state.unlocked.store(true, Ordering::Release);
    }
    Ok(ok)
}

#[tauri::command]
pub fn set_master_key_mode(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    mode: MasterKeyMode,
    new_password: Option<String>,
    current_password: Option<String>,
) -> Result<MasterPasswordStatus, String> {
    ensure_unlocked(&state)?;
    let status = state
        .storage
        .set_master_key_mode(mode, new_password.as_deref(), current_password.as_deref())
        .map_err(|e| e.to_string())?;
    if let Ok(settings) = state.storage.get_settings() {
        let _ = app.emit("settings-updated", &settings);
    }
    Ok(status)
}

#[tauri::command]
pub fn set_master_password(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    new_password: String,
    current_password: Option<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .set_master_password(&new_password, current_password.as_deref())
        .map_err(|e| e.to_string())?;
    if let Ok(settings) = state.storage.get_settings() {
        let _ = app.emit("settings-updated", &settings);
    }
    Ok(())
}

#[tauri::command]
pub fn disable_master_password(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    current_password: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .disable_master_password(&current_password)
        .map_err(|e| e.to_string())?;
    if let Ok(settings) = state.storage.get_settings() {
        let _ = app.emit("settings-updated", &settings);
    }
    Ok(())
}

#[tauri::command]
pub async fn list_system_fonts(
    state: State<'_, AppState>,
) -> Result<Vec<ptyloom_core::SystemFontInfo>, String> {
    let fonts = state
        .cached_fonts
        .get_or_try_init(|| async {
            tokio::task::spawn_blocking(ptyloom_core::list_system_fonts)
                .await
                .map_err(|e| e.to_string())
        })
        .await?;
    Ok(fonts.clone())
}

#[tauri::command]
pub fn confirm_app_exit(app: tauri::AppHandle, state: State<'_, AppState>) {
    state.allow_close.store(true, Ordering::Release);
    for (_, win) in app.webview_windows() {
        let _ = win.destroy();
    }
    app.exit(0);
}

#[tauri::command]
pub async fn clipboard_write_text(text: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::clipboard::write_text(&text))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clipboard_read_text() -> Result<String, String> {
    tokio::task::spawn_blocking(crate::clipboard::read_text)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sftp_list_dir(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> Result<Vec<SftpEntry>, String> {
    state
        .sessions
        .sftp_list_dir(session_id, &path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_download(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> Result<Vec<u8>, String> {
    state
        .sessions
        .sftp_read_file(session_id, &path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
    data: Vec<u8>,
) -> Result<(), String> {
    state
        .sessions
        .sftp_write_file(session_id, &path, &data)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> Result<(), String> {
    state
        .sessions
        .sftp_mkdir(session_id, &path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_remove(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state
        .sessions
        .sftp_remove(session_id, &path, is_dir)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_init(
    state: State<'_, AppState>,
    session_id: SessionId,
) -> Result<SftpSessionInfo, String> {
    state
        .sessions
        .sftp_init(session_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    session_id: SessionId,
    from_path: String,
    to_path: String,
) -> Result<(), String> {
    state
        .sessions
        .sftp_rename(session_id, &from_path, &to_path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_chmod(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
    mode: u32,
    recursive_mode: Option<ptyloom_protocol::ChmodRecursiveMode>,
) -> Result<(), String> {
    state
        .sessions
        .sftp_chmod(session_id, &path, mode, recursive_mode)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_download_to_path(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    remote_path: String,
    local_path: String,
    is_dir: bool,
    transfer_id: Option<String>,
    expected_total: Option<u64>,
) -> Result<u64, String> {
    let on_progress = transfer_id.map(|tid| {
        let app_handle = app.clone();
        Arc::new(move |transferred: u64, total: u64| {
            let _ = app_handle.emit(
                "sftp-transfer-progress",
                TransferProgressEvent {
                    transfer_id: tid.clone(),
                    transferred,
                    total,
                },
            );
        }) as ptyloom_core::backends::sftp::TransferProgressCallback
    });
    state
        .sessions
        .sftp_download_to_path_with_progress(
            session_id,
            &remote_path,
            &PathBuf::from(local_path),
            is_dir,
            expected_total.unwrap_or(0),
            on_progress,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_file_with_dialog(
    default_file_name: String,
    filters: Vec<FileFilterSpec>,
    content: Vec<u8>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_file_name(&default_file_name);
    for filter in &filters {
        let exts: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        if !exts.is_empty() {
            dialog = dialog.add_filter(&filter.name, &exts);
        }
    }
    let Some(handle) = dialog.save_file().await else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    tokio::fs::write(&path, &content)
        .await
        .map_err(|e| format!("파일 저장 실패: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_save_path(
    default_file_name: String,
    filters: Vec<FileFilterSpec>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_file_name(&default_file_name);
    for filter in &filters {
        let exts: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        if !exts.is_empty() {
            dialog = dialog.add_filter(&filter.name, &exts);
        }
    }
    Ok(dialog
        .save_file()
        .await
        .map(|h| h.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_folder_path() -> Result<Option<String>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .pick_folder()
        .await
        .map(|h| h.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_private_key_file() -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new();
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
    if let Some(home_dir) = home {
        let ssh_dir = PathBuf::from(home_dir).join(".ssh");
        if ssh_dir.is_dir() {
            dialog = dialog.set_directory(&ssh_dir);
        }
    }
    Ok(dialog
        .pick_file()
        .await
        .map(|h| h.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http:// and https:// URLs are allowed.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd.exe")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        Ok(())
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn is_store_managed_install() -> bool {
    core_is_store_managed_install()
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    if core_is_store_managed_install() {
        let ver = env!("CARGO_PKG_VERSION").to_string();
        return Ok(UpdateCheckResult {
            current_version: ver.clone(),
            latest_version: ver,
            has_update: false,
            release_url: String::new(),
            release_notes: String::new(),
            asset_name: None,
            download_url: None,
        });
    }
    tokio::task::spawn_blocking(|| core_check_for_updates(env!("CARGO_PKG_VERSION")))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_app_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    asset_name: String,
) -> Result<(), String> {
    if core_is_store_managed_install() {
        return Err("In-app updates are managed by Microsoft Store.".into());
    }
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("실행 파일 경로를 확인할 수 없습니다: {e}"))?;
        let install_dir = resolve_install_dir(&current_exe)
            .ok_or_else(|| "설치 디렉토리를 확인할 수 없습니다.".to_string())?;
        let staged = download_and_stage_update(&download_url, &asset_name)?;
        if let Err(err) =
            spawn_detached_update_applier(&staged, &install_dir, &current_exe, std::process::id())
        {
            let _ = std::fs::remove_dir_all(&staged.temp_root);
            return Err(err);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    state.allow_close.store(true, Ordering::Release);
    state.sessions.close_all().await;

    let app_handle = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        for (_, win) in app_handle.webview_windows() {
            let _ = win.destroy();
        }
        app_handle.exit(0);
    });

    Ok(())
}

#[tauri::command]
pub async fn open_sftp_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    title: String,
    initial_cwd: Option<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    let meta = SftpWindowMeta {
        session_id,
        title: title.clone(),
        initial_cwd,
    };
    state.sftp_windows.insert(session_id, meta);

    let label = format!("sftp-{session_id}");
    let window_title = format!("SFTP — {title}");
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_title(&window_title);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }

    let url = PathBuf::from(format!("index.html?mode=sftp&sessionId={session_id}"));
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(url))
        .title(&window_title)
        .inner_size(900.0, 600.0)
        .min_inner_size(520.0, 380.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_sftp_window_meta(
    state: State<'_, AppState>,
    session_id: SessionId,
) -> Option<SftpWindowMeta> {
    state.sftp_windows.get(&session_id).map(|m| m.clone())
}

#[tauri::command]
pub async fn open_dual_sftp_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    bookmark_id: String,
    bookmark_name: String,
    host_label: String,
    session_id: Option<SessionId>,
    needs_password_prompt: bool,
    initial_cwd: Option<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    let safe_id: String = bookmark_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let label = format!("sftp-dual-{safe_id}");
    let window_title = format!("SFTP — {bookmark_name}");

    let meta = DualSftpWindowMeta {
        window_id: label.clone(),
        bookmark_id,
        bookmark_name,
        host_label,
        session_id,
        needs_password_prompt,
        initial_cwd: initial_cwd.and_then(|c| {
            let trimmed = c.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }),
    };

    let prev_session_to_close = if let Some(prev) = state.dual_sftp_windows.get(&label) {
        match (prev.session_id, session_id) {
            (Some(old_sid), Some(new_sid)) if old_sid != new_sid => Some(old_sid),
            _ => None,
        }
    } else {
        None
    };

    state.dual_sftp_windows.insert(label.clone(), meta.clone());

    if let Some(old_sid) = prev_session_to_close {
        let _ = state.sessions.close(old_sid).await;
    }

    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_title(&window_title);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("dual-sftp-meta-updated", &meta);
        return Ok(());
    }

    let url = PathBuf::from(format!("index.html?mode=sftp-dual&windowId={label}"));
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(url))
        .title(&window_title)
        .inner_size(1160.0, 760.0)
        .min_inner_size(760.0, 520.0)
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_dual_sftp_window_meta(
    state: State<'_, AppState>,
    window_id: String,
) -> Option<DualSftpWindowMeta> {
    state.dual_sftp_windows.get(&window_id).map(|m| m.clone())
}

#[tauri::command]
pub fn set_dual_sftp_window_session(
    state: State<'_, AppState>,
    window_id: String,
    session_id: Option<SessionId>,
) -> Result<(), String> {
    if let Some(mut entry) = state.dual_sftp_windows.get_mut(&window_id) {
        entry.session_id = session_id;
    }
    Ok(())
}

#[tauri::command]
pub async fn pick_upload_files() -> Result<Vec<LocalUploadFile>, String> {
    let Some(handles) = rfd::AsyncFileDialog::new().pick_files().await else {
        return Ok(Vec::new());
    };
    let mut files = Vec::with_capacity(handles.len());
    for handle in handles {
        let path = handle.path().to_path_buf();
        let meta = tokio::fs::metadata(&path).await.ok();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_string();
        files.push(LocalUploadFile {
            path: path.to_string_lossy().into_owned(),
            name,
            size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
            is_dir: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
        });
    }
    Ok(files)
}

#[tauri::command]
pub async fn get_local_path_meta(path: String) -> Result<LocalUploadFile, String> {
    let pb = PathBuf::from(&path);
    let meta = tokio::fs::metadata(&pb)
        .await
        .map_err(|e| format!("파일 정보를 읽을 수 없습니다: {e}"))?;
    let name = pb
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_string();
    Ok(LocalUploadFile {
        path,
        name,
        size: if meta.is_dir() { 0 } else { meta.len() },
        is_dir: meta.is_dir(),
    })
}

#[tauri::command]
pub async fn sftp_upload_from_path(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: SessionId,
    local_path: String,
    remote_path: String,
    transfer_id: Option<String>,
) -> Result<u64, String> {
    let on_progress = transfer_id.map(|tid| {
        let app_handle = app.clone();
        Arc::new(move |transferred: u64, total: u64| {
            let _ = app_handle.emit(
                "sftp-transfer-progress",
                TransferProgressEvent {
                    transfer_id: tid.clone(),
                    transferred,
                    total,
                },
            );
        }) as ptyloom_core::backends::sftp::TransferProgressCallback
    });
    state
        .sessions
        .sftp_upload_from_path_with_progress(
            session_id,
            &PathBuf::from(local_path),
            &remote_path,
            on_progress,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_upload_chunk_begin(
    state: State<'_, AppState>,
    session_id: SessionId,
    remote_path: String,
) -> Result<String, String> {
    state
        .sessions
        .sftp_upload_chunk_begin(session_id, &remote_path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_upload_chunk_write(
    state: State<'_, AppState>,
    transfer_id: String,
    chunk_b64: String,
) -> Result<(), String> {
    let bytes = B64
        .decode(chunk_b64.as_bytes())
        .map_err(|e| format!("Invalid base64 chunk: {e}"))?;
    state
        .sessions
        .sftp_upload_chunk_write(&transfer_id, &bytes)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_upload_chunk_finish(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    transfer_id: String,
) -> Result<(), String> {
    let tid = transfer_id.clone();
    let app_handle = app.clone();
    let on_progress = Arc::new(move |transferred: u64, total: u64| {
        let _ = app_handle.emit(
            "sftp-transfer-progress",
            TransferProgressEvent {
                transfer_id: tid.clone(),
                transferred,
                total,
            },
        );
    }) as ptyloom_core::backends::sftp::TransferProgressCallback;
    state
        .sessions
        .sftp_upload_chunk_finish_with_progress(&transfer_id, Some(on_progress))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sftp_upload_chunk_abort(state: State<'_, AppState>, transfer_id: String) {
    state.sessions.sftp_upload_chunk_abort(&transfer_id);
}

#[tauri::command]
pub async fn create_sftp_session(
    state: State<'_, AppState>,
    bookmark_id: String,
    password_override: Option<String>,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    let mut cfg = state
        .storage
        .build_session_config(&bookmark_id, TerminalSize { cols: 80, rows: 24 })
        .map_err(|e| e.to_string())?;
    if let (
        Some(pw),
        SessionConfig::Ssh {
            auth: SshAuth::Password { password },
            ..
        },
    ) = (password_override, &mut cfg)
    {
        *password = pw;
    }
    state
        .sessions
        .create_sftp_session(cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_sftp_session_direct(
    state: State<'_, AppState>,
    config: SessionConfig,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    state
        .sessions
        .create_sftp_session(config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_ftp_session(
    state: State<'_, AppState>,
    bookmark_id: String,
    password_override: Option<String>,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    let cfg = state
        .storage
        .build_ftp_config(&bookmark_id, password_override)
        .map_err(|e| e.to_string())?;
    state
        .sessions
        .create_ftp_session(cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_ftp_session_direct(
    state: State<'_, AppState>,
    config: FtpConnectionConfig,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    state
        .sessions
        .create_ftp_session(config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_ftp_connection(
    state: State<'_, AppState>,
    mut config: FtpConnectionConfig,
    fallback_bookmark_id: Option<String>,
) -> Result<(), String> {
    if config.password.is_empty() {
        if let Some(bm_id) = fallback_bookmark_id {
            if let Ok(Some(saved)) = state.storage.load_bookmark_secret(&bm_id) {
                config.password = saved;
            }
        }
    }
    SessionManager::test_ftp_connection(config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn local_fs_info() -> LocalFsInfo {
    get_local_fs_info()
}

#[tauri::command]
pub async fn local_fs_list_dir(path: String) -> Result<Vec<LocalFsEntry>, String> {
    tokio::task::spawn_blocking(move || list_local_dir(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn local_fs_mkdir(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || local_mkdir(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn local_fs_rename(from_path: String, to_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || local_rename(&from_path, &to_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn local_fs_remove(path: String, is_dir: bool) -> Result<(), String> {
    tokio::task::spawn_blocking(move || local_remove(&path, is_dir))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportedRawFile {
    pub relative_path: String,
    pub data_base64: String,
}

const MAX_IMPORT_FILES: usize = 2000;
const MAX_IMPORT_FILE_BYTES: u64 = 20 * 1024 * 1024;

fn is_ignored_import_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(lower.as_str(), ".ds_store" | "desktop.ini" | "thumbs.db")
}

fn collect_import_folder_files(dir_path: &str) -> Result<Vec<ImportedRawFile>, String> {
    let root = PathBuf::from(dir_path);
    if !root.is_dir() {
        return Err(format!("Selected path is not a directory: {dir_path}"));
    }

    let mut collected = Vec::new();
    let mut stack = vec![(root, String::new())];

    while let Some((current_dir, prefix)) = stack.pop() {
        let entries = std::fs::read_dir(&current_dir).map_err(|e| e.to_string())?;
        for entry_res in entries {
            if collected.len() >= MAX_IMPORT_FILES {
                break;
            }
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => continue,
            };
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            let name = entry.file_name().to_string_lossy().to_string();
            if is_ignored_import_filename(&name) {
                continue;
            }
            let rel_path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };

            if file_type.is_dir() {
                stack.push((entry.path(), rel_path));
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.len() > MAX_IMPORT_FILE_BYTES {
                continue;
            }
            if let Ok(bytes) = std::fs::read(entry.path()) {
                collected.push(ImportedRawFile {
                    relative_path: rel_path,
                    data_base64: B64.encode(&bytes),
                });
            }
        }
    }

    collected.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    Ok(collected)
}

#[tauri::command]
pub async fn read_import_folder_files(dir_path: String) -> Result<Vec<ImportedRawFile>, String> {
    tokio::task::spawn_blocking(move || collect_import_folder_files(&dir_path))
        .await
        .map_err(|e| e.to_string())?
}

fn decode_reg_bytes(bytes: &[u8]) -> Result<String, String> {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let body = &bytes[2..];
        let mut units = Vec::with_capacity(body.len() / 2);
        for chunk in body.chunks_exact(2) {
            units.push(u16::from_le_bytes([chunk[0], chunk[1]]));
        }
        return Ok(String::from_utf16_lossy(&units));
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let body = &bytes[2..];
        let mut units = Vec::with_capacity(body.len() / 2);
        for chunk in body.chunks_exact(2) {
            units.push(u16::from_be_bytes([chunk[0], chunk[1]]));
        }
        return Ok(String::from_utf16_lossy(&units));
    }
    let trimmed = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    Ok(String::from_utf8_lossy(trimmed).into_owned())
}

#[tauri::command]
pub async fn read_putty_registry_sessions() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(|| {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;

            let unique = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let tmp_path = std::env::temp_dir()
                .join(format!("ptyloom-putty-export-{}-{unique}.reg", std::process::id()));

            let output = std::process::Command::new("reg.exe")
                .args([
                    "export",
                    r"HKCU\Software\SimonTatham\PuTTY\Sessions",
                    tmp_path.to_string_lossy().as_ref(),
                    "/y",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed to invoke reg.exe: {e}"))?;

            let read_result = if output.status.success() {
                std::fs::read(&tmp_path)
                    .map_err(|e| format!("Failed to read exported registry file: {e}"))
                    .and_then(|bytes| decode_reg_bytes(&bytes))
            } else {
                Err(
                    "No PuTTY sessions found in Windows Registry (HKCU\\Software\\SimonTatham\\PuTTY\\Sessions)."
                        .to_string(),
                )
            };

            let _ = std::fs::remove_file(&tmp_path);
            read_result
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("PuTTY Windows Registry import is only supported on Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_reg_bytes_handles_utf16_le_and_utf8() {
        let mut utf16_le = vec![0xFFu8, 0xFE];
        for unit in "Windows Registry Editor\r\n".encode_utf16() {
            utf16_le.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_reg_bytes(&utf16_le).unwrap(), "Windows Registry Editor\r\n");

        let utf8_bom = b"\xEF\xBB\xBFWindows Registry Editor\n";
        assert_eq!(decode_reg_bytes(utf8_bom).unwrap(), "Windows Registry Editor\n");
    }

    #[test]
    fn collect_import_folder_files_walks_nested_xsh_directories() {
        let root = std::env::temp_dir().join(format!(
            "ptyloom-import-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(root.join("Prod/Korea")).unwrap();
        std::fs::write(root.join("Prod/Korea/web01.xsh"), b"[SSH]\nHost=10.0.0.1\n").unwrap();
        std::fs::write(root.join("desktop.ini"), b"ignored").unwrap();

        let files = collect_import_folder_files(root.to_string_lossy().as_ref()).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].relative_path, "Prod/Korea/web01.xsh");

        let _ = std::fs::remove_dir_all(&root);
    }
}

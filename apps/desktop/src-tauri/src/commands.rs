use base64::{engine::general_purpose::STANDARD as B64, Engine};
use bytes::Bytes;
use dashmap::DashMap;
use ptyloom_core::updater::{
    check_for_updates as core_check_for_updates, download_and_stage_update, resolve_install_dir,
    spawn_detached_update_applier, UpdateCheckResult,
};
use ptyloom_core::local_fs::{
    get_local_fs_info, list_local_dir, local_mkdir, local_remove, local_rename,
};
use ptyloom_core::SessionManager;
use ptyloom_protocol::{
    AppSettings, BookmarkExportBundle, BookmarkImportRequest, BookmarkImportResult, BookmarkTree,
    BookmarkUpsertRequest, Folder, LocalFsEntry, LocalFsInfo, MasterPasswordStatus, SessionConfig,
    SessionId, SftpEntry, SftpSessionInfo, SshAuth, TerminalSize, TreeReorderRequest,
    WorkspaceState,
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
}

pub struct AppState {
    pub sessions: Arc<SessionManager>,
    pub storage: Arc<StorageRepository>,
    pub unlocked: AtomicBool,
    pub allow_close: AtomicBool,
    pub frontend_ready: AtomicBool,
    pub cached_fonts: tokio::sync::OnceCell<Vec<String>>,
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
    state: State<'_, AppState>,
    config: SessionConfig,
    on_data: Channel<InvokeResponseBody>,
) -> Result<SessionId, String> {
    ensure_unlocked(&state)?;
    state
        .sessions
        .create_session(config, move |chunk: Bytes| {
            on_data.send(InvokeResponseBody::Raw(chunk.to_vec())).is_ok()
        })
        .await
        .map_err(|e| e.to_string())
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
        match auth {
            SshAuth::Password { password } if password.is_empty() => {
                if let Ok(Some(saved)) = state.storage.load_bookmark_secret(&bm_id) {
                    *password = saved;
                }
            }
            SshAuth::PrivateKey { passphrase, .. } if passphrase.is_none() => {
                if let Ok(Some(saved)) = state.storage.load_bookmark_secret(&bm_id) {
                    *passphrase = Some(saved);
                }
            }
            _ => {}
        }
    }
    SessionManager::test_connection(config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_saved_sessions(state: State<'_, AppState>) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .reset_saved_sessions()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_bookmark_tree(state: State<'_, AppState>) -> Result<BookmarkTree, String> {
    ensure_unlocked(&state)?;
    state.storage.list_tree().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_folder(state: State<'_, AppState>, folder: Folder) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .upsert_folder(&folder)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_folder(state: State<'_, AppState>, id: String) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state.storage.delete_folder(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_bookmark(
    state: State<'_, AppState>,
    req: BookmarkUpsertRequest,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .upsert_bookmark(&req.bookmark, req.secret.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_bookmark(state: State<'_, AppState>, id: String) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .delete_bookmark(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_bookmark_encoding(
    state: State<'_, AppState>,
    bookmark_id: String,
    encoding: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .update_bookmark_encoding(&bookmark_id, &encoding)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_bookmark_tree(
    state: State<'_, AppState>,
    req: TreeReorderRequest,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state.storage.reorder_tree(&req).map_err(|e| e.to_string())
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
    state: State<'_, AppState>,
    req: BookmarkImportRequest,
) -> Result<BookmarkImportResult, String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .import_bookmarks(&req)
        .map_err(|e| e.to_string())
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
    if let Ok(menu) = crate::build_app_menu(&app, &settings.language) {
        let _ = app.set_menu(menu);
    }
    let _ = app.emit("settings-updated", &settings);
    Ok(())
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
        .verify_master_password(&password)
        .map_err(|e| e.to_string())?;
    if ok {
        state.unlocked.store(true, Ordering::Release);
    }
    Ok(ok)
}

#[tauri::command]
pub fn set_master_password(
    state: State<'_, AppState>,
    new_password: String,
    current_password: Option<String>,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .set_master_password(&new_password, current_password.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn disable_master_password(
    state: State<'_, AppState>,
    current_password: String,
) -> Result<(), String> {
    ensure_unlocked(&state)?;
    state
        .storage
        .disable_master_password(&current_password)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_serial_ports(state: State<'_, AppState>) -> Vec<String> {
    state.sessions.list_serial_ports()
}

#[tauri::command]
pub async fn list_system_fonts(state: State<'_, AppState>) -> Result<Vec<String>, String> {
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
) -> Result<(), String> {
    state
        .sessions
        .sftp_chmod(session_id, &path, mode)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sftp_download_to_path(
    state: State<'_, AppState>,
    session_id: SessionId,
    remote_path: String,
    local_path: String,
    is_dir: bool,
) -> Result<u64, String> {
    state
        .sessions
        .sftp_download_to_path(session_id, &remote_path, &PathBuf::from(local_path), is_dir)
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
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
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
    state: State<'_, AppState>,
    session_id: SessionId,
    local_path: String,
    remote_path: String,
) -> Result<u64, String> {
    state
        .sessions
        .sftp_upload_from_path(session_id, &PathBuf::from(local_path), &remote_path)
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
    state: State<'_, AppState>,
    transfer_id: String,
) -> Result<(), String> {
    state
        .sessions
        .sftp_upload_chunk_finish(&transfer_id)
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

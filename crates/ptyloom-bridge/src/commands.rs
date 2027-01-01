//! JSON command dispatch for the desktop host.

use crate::HostCallbacks;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use bytes::Bytes;
use dashmap::DashMap;
use ptyloom_core::backends::sftp::TransferProgressCallback;
use ptyloom_core::local_fs::{
    get_local_fs_info, list_local_dir, local_mkdir, local_remove, local_rename,
};
use ptyloom_core::modem::ModemProtocol;
use ptyloom_core::updater::{
    self, download_and_stage_update, is_store_managed_install, resolve_install_dir,
    spawn_detached_update_applier, UpdateCheckResult,
};
use ptyloom_core::{SessionError, SessionManager, SystemFontInfo};
use ptyloom_protocol::{
    AppSettings, BookmarkImportRequest, BookmarkUpsertRequest, ChmodRecursiveMode, Folder,
    FtpConnectionConfig, MasterKeyMode, PasteBookmarkItemsRequest, SessionConfig, SessionId,
    SshAuth, TerminalSize, TransferProgressEvent, TreeReorderRequest, WorkspaceState,
};
use ptyloom_storage::StorageRepository;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fmt::Display;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::runtime::Handle;
use tokio::sync::{mpsc, OnceCell};

type CommandResult = Result<Value, String>;

#[derive(Debug, Clone, Serialize)]
struct LocalUploadFile {
    path: String,
    name: String,
    size: u64,
    is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
struct SftpWindowMeta {
    session_id: SessionId,
    title: String,
    initial_cwd: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct DualSftpWindowMeta {
    window_id: String,
    bookmark_id: String,
    bookmark_name: String,
    host_label: String,
    session_id: Option<SessionId>,
    needs_password_prompt: bool,
    initial_cwd: Option<String>,
}

/// File or terminal content: an array of byte values, or a string taken as UTF-8.
#[derive(Deserialize)]
#[serde(untagged)]
enum Content {
    Bytes(Vec<u8>),
    Text(String),
}

impl Content {
    fn into_bytes(self) -> Vec<u8> {
        match self {
            Content::Bytes(bytes) => bytes,
            Content::Text(text) => text.into_bytes(),
        }
    }
}

/// Holds back session output until the host has been told the session id.
struct StreamGate {
    host: Arc<HostCallbacks>,
    state: Mutex<GateState>,
}

enum GateState {
    Waiting(Vec<Bytes>),
    Open(SessionId),
}

impl StreamGate {
    fn new(host: Arc<HostCallbacks>) -> Arc<Self> {
        Arc::new(Self {
            host,
            state: Mutex::new(GateState::Waiting(Vec::new())),
        })
    }

    /// Delivers a chunk; an empty one marks the end of the stream.
    fn push(&self, chunk: Bytes) -> bool {
        match &mut *self.state.lock().unwrap_or_else(|e| e.into_inner()) {
            // Flow control bounds how much can pile up here.
            GateState::Waiting(pending) => {
                pending.push(chunk);
                true
            }
            GateState::Open(id) => self.host.stream(*id, &chunk),
        }
    }

    fn open(&self, id: SessionId) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let GateState::Waiting(pending) = std::mem::replace(&mut *state, GateState::Open(id)) {
            for chunk in pending {
                self.host.stream(id, &chunk);
            }
        }
    }
}

pub(crate) struct AppState {
    pub(crate) sessions: Arc<SessionManager>,
    pub(crate) host: Arc<HostCallbacks>,
    storage: StorageRepository,
    unlocked: AtomicBool,
    cached_fonts: OnceCell<Vec<SystemFontInfo>>,
    sftp_windows: DashMap<SessionId, SftpWindowMeta>,
    dual_sftp_windows: DashMap<String, DualSftpWindowMeta>,
    pending_streams: DashMap<SessionId, Arc<StreamGate>>,
    input_queues: Arc<DashMap<SessionId, mpsc::UnboundedSender<Bytes>>>,
}

impl AppState {
    pub(crate) fn open(app_data_dir: &Path, host: Arc<HostCallbacks>) -> Result<Self, String> {
        let storage =
            StorageRepository::open(&app_data_dir.join("ptyloom.db")).map_err(|e| e.to_string())?;
        let status = storage
            .get_master_password_status()
            .map_err(|e| e.to_string())?;
        let settings = storage.get_settings().unwrap_or_default();
        let sessions = SessionManager::new();
        sessions.set_global_keepalive(settings.keepalive_interval_secs);
        Ok(Self {
            sessions,
            host,
            storage,
            unlocked: AtomicBool::new(!(status.enabled && status.configured)),
            cached_fonts: OnceCell::new(),
            sftp_windows: DashMap::new(),
            dual_sftp_windows: DashMap::new(),
            pending_streams: DashMap::new(),
            input_queues: Arc::new(DashMap::new()),
        })
    }

    /// Starts delivering output of a session whose id the host now knows.
    pub(crate) fn open_stream(&self, id: SessionId) {
        if let Some((_, gate)) = self.pending_streams.remove(&id) {
            gate.open(id);
        }
    }

    /// Queues terminal input so that rapid keystrokes stay in order without blocking the host.
    pub(crate) fn queue_input(&self, runtime: &Handle, id: SessionId, data: Bytes) {
        let queue = self.input_queues.entry(id).or_insert_with(|| {
            let (tx, mut rx) = mpsc::unbounded_channel::<Bytes>();
            let sessions = Arc::clone(&self.sessions);
            let queues = Arc::clone(&self.input_queues);
            runtime.spawn(async move {
                while let Some(data) = rx.recv().await {
                    if let Err(SessionError::NotFound(_)) = sessions.write(id, data).await {
                        queues.remove(&id);
                        break;
                    }
                }
            });
            tx
        });
        let _ = queue.send(data);
    }

    async fn close_session(&self, id: SessionId) -> Result<(), SessionError> {
        self.input_queues.remove(&id);
        self.sessions.close(id).await
    }

    fn ensure_unlocked(&self) -> Result<(), String> {
        if self.unlocked.load(Ordering::Acquire) {
            Ok(())
        } else {
            Err("마스터 패스워드 잠금 해제가 필요합니다.".into())
        }
    }

    fn emit_bookmarks_updated(&self) {
        self.host.emit("bookmarks-updated", &());
    }

    fn emit_stored_settings(&self) {
        if let Ok(settings) = self.storage.get_settings() {
            self.host.emit("settings-updated", &settings);
        }
    }

    fn transfer_progress(&self, transfer_id: String) -> TransferProgressCallback {
        let host = Arc::clone(&self.host);
        Arc::new(move |transferred, total| {
            host.emit(
                "sftp-transfer-progress",
                &TransferProgressEvent {
                    transfer_id: transfer_id.clone(),
                    transferred,
                    total,
                },
            );
        })
    }
}

fn camel_to_snake(key: &str) -> String {
    let mut out = String::with_capacity(key.len() + 4);
    for ch in key.chars() {
        if ch.is_ascii_uppercase() {
            out.push('_');
        }
        out.push(ch.to_ascii_lowercase());
    }
    out
}

/// Accepts camelCase and snake_case names for the parameters themselves. Nested objects are
/// left alone because they may be keyed by user data.
fn parse_params<T: DeserializeOwned>(params: Value) -> Result<T, String> {
    let object = match params {
        Value::Null => Map::new(),
        Value::Object(map) => map
            .into_iter()
            .map(|(key, value)| (camel_to_snake(&key), value))
            .collect(),
        _ => return Err("Invalid parameters: expected a JSON object".into()),
    };
    serde_json::from_value(Value::Object(object)).map_err(|e| format!("Invalid parameters: {e}"))
}

fn reply<T: Serialize, E: Display>(result: Result<T, E>) -> CommandResult {
    let value = result.map_err(|e| e.to_string())?;
    serde_json::to_value(value).map_err(|e| e.to_string())
}

fn ok<T: Serialize>(value: T) -> CommandResult {
    reply(Ok::<_, String>(value))
}

async fn blocking<T, E, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    E: Display + Send + 'static,
    F: FnOnce() -> Result<T, E> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Binds the listed parameters as local variables. `Option` parameters may be omitted.
macro_rules! params {
    ($source:expr, $($name:ident: $ty:ty),+ $(,)?) => {
        #[derive(Deserialize)]
        struct Params {
            $($name: $ty),+
        }
        let Params { $($name),+ } = parse_params($source)?;
    };
}

/// Runs the synchronous methods, which the bridge executes one at a time in call order.
/// Returns the parameters as `Err` if `method` is not one of them.
pub(crate) fn dispatch_ordered(
    state: &AppState,
    method: &str,
    params: Value,
) -> Result<CommandResult, Value> {
    let handler: fn(&AppState, Value) -> CommandResult = match method {
        // Sessions
        "ack_session" => |s, p| {
            params!(p, session_id: SessionId, bytes: usize);
            s.sessions.ack(session_id, bytes);
            ok(())
        },
        "set_session_encoding" => |s, p| {
            params!(p, session_id: SessionId, encoding: String);
            reply(s.sessions.set_encoding(session_id, &encoding))
        },
        "get_session_traffic" => |s, p| {
            params!(p, session_id: SessionId);
            ok(s.sessions.get_session_traffic(session_id))
        },
        "cancel_delayed_write" => |s, p| {
            params!(p, session_id: SessionId);
            s.sessions.cancel_delayed_write(session_id);
            ok(())
        },

        // Bookmarks
        "reset_saved_sessions" => |s, _| {
            update_bookmarks(s, |storage| storage.reset_saved_sessions())
        },
        "list_bookmark_tree" => |s, _| {
            s.ensure_unlocked()?;
            reply(s.storage.list_tree())
        },
        "upsert_folder" => |s, p| {
            params!(p, folder: Folder);
            update_bookmarks(s, |storage| storage.upsert_folder(&folder))
        },
        "delete_folder" => |s, p| {
            params!(p, id: String);
            update_bookmarks(s, |storage| storage.delete_folder(&id))
        },
        "upsert_bookmark" => |s, p| {
            params!(p, req: BookmarkUpsertRequest);
            update_bookmarks(s, |storage| {
                storage.upsert_bookmark(&req.bookmark, req.secret.as_deref())
            })
        },
        "delete_bookmark" => |s, p| {
            params!(p, id: String);
            update_bookmarks(s, |storage| storage.delete_bookmark(&id))
        },
        "update_bookmark_encoding" => |s, p| {
            params!(p, bookmark_id: String, encoding: String);
            update_bookmarks(s, |storage| {
                storage.update_bookmark_encoding(&bookmark_id, &encoding)
            })
        },
        "reorder_bookmark_tree" => |s, p| {
            params!(p, req: TreeReorderRequest);
            update_bookmarks(s, |storage| storage.reorder_tree(&req))
        },
        "paste_bookmark_items" => |s, p| {
            params!(p, req: PasteBookmarkItemsRequest);
            update_bookmarks(s, |storage| storage.paste_items(&req))
        },
        "export_bookmarks" => |s, p| {
            params!(p, include_secrets: bool);
            s.ensure_unlocked()?;
            reply(s.storage.export_bookmarks(include_secrets))
        },
        "import_bookmarks" => |s, p| {
            params!(p, req: BookmarkImportRequest);
            update_bookmarks(s, |storage| storage.import_bookmarks(&req))
        },
        "build_config_from_bookmark" => |s, p| {
            params!(p, bookmark_id: String, size: TerminalSize);
            s.ensure_unlocked()?;
            reply(s.storage.build_session_config(&bookmark_id, size))
        },

        // Settings and workspace
        "get_settings" => |s, _| reply(s.storage.get_settings()),
        "save_settings" => |s, p| {
            params!(p, settings: AppSettings);
            s.ensure_unlocked()?;
            s.storage
                .save_settings(&settings)
                .map_err(|e| e.to_string())?;
            s.sessions
                .set_global_keepalive(settings.keepalive_interval_secs);
            s.host.emit("settings-updated", &settings);
            ok(())
        },
        "get_sftp_last_local_dir" => |s, p| {
            params!(p, session_key: String);
            s.ensure_unlocked()?;
            reply(s.storage.get_sftp_last_local_dir(&session_key))
        },
        "set_sftp_last_local_dir" => |s, p| {
            params!(p, session_key: String, path: Option<String>);
            s.ensure_unlocked()?;
            reply(s.storage.set_sftp_last_local_dir(&session_key, path.as_deref()))
        },
        "get_workspace_state" => |s, _| {
            s.ensure_unlocked()?;
            reply(s.storage.get_workspace_state())
        },
        "save_workspace_state" => |s, p| {
            params!(p, workspace: WorkspaceState);
            s.ensure_unlocked()?;
            reply(s.storage.save_workspace_state(&workspace))
        },

        // Vault
        "get_master_password_status" => |s, _| {
            let mut status = s
                .storage
                .get_master_password_status()
                .map_err(|e| e.to_string())?;
            status.unlocked = s.unlocked.load(Ordering::Acquire);
            ok(status)
        },
        "verify_master_password" => |s, p| {
            params!(p, password: String);
            let valid = s
                .storage
                .unlock_with_master_password(&password)
                .map_err(|e| e.to_string())?;
            if valid {
                s.unlocked.store(true, Ordering::Release);
            }
            ok(valid)
        },
        "set_master_key_mode" => |s, p| {
            params!(
                p,
                mode: MasterKeyMode,
                new_password: Option<String>,
                current_password: Option<String>,
            );
            s.ensure_unlocked()?;
            let status = s
                .storage
                .set_master_key_mode(mode, new_password.as_deref(), current_password.as_deref())
                .map_err(|e| e.to_string())?;
            s.emit_stored_settings();
            ok(status)
        },
        "set_master_password" => |s, p| {
            params!(p, new_password: String, current_password: Option<String>);
            s.ensure_unlocked()?;
            s.storage
                .set_master_password(&new_password, current_password.as_deref())
                .map_err(|e| e.to_string())?;
            s.emit_stored_settings();
            ok(())
        },
        "disable_master_password" => |s, p| {
            params!(p, current_password: String);
            s.ensure_unlocked()?;
            s.storage
                .disable_master_password(&current_password)
                .map_err(|e| e.to_string())?;
            s.emit_stored_settings();
            ok(())
        },

        // App metadata
        "get_app_version" => |_, _| ok(env!("CARGO_PKG_VERSION")),
        "is_store_managed_install" => |_, _| ok(is_store_managed_install()),
        "local_fs_info" => |_, _| ok(get_local_fs_info()),

        // SFTP window metadata
        "register_sftp_window_meta" => |s, p| {
            params!(p, session_id: SessionId, title: String, initial_cwd: Option<String>);
            s.ensure_unlocked()?;
            let meta = SftpWindowMeta {
                session_id,
                title,
                initial_cwd,
            };
            s.sftp_windows.insert(session_id, meta.clone());
            ok(meta)
        },
        "get_sftp_window_meta" => |s, p| {
            params!(p, session_id: SessionId);
            ok(s.sftp_windows.get(&session_id).map(|m| m.clone()))
        },
        "get_dual_sftp_window_meta" => |s, p| {
            params!(p, window_id: String);
            ok(s.dual_sftp_windows.get(&window_id).map(|m| m.clone()))
        },
        "set_dual_sftp_window_session" => |s, p| {
            params!(p, window_id: String, session_id: Option<SessionId>);
            if let Some(mut meta) = s.dual_sftp_windows.get_mut(&window_id) {
                meta.session_id = session_id;
            }
            ok(())
        },
        "sftp_upload_chunk_abort" => |s, p| {
            params!(p, transfer_id: String);
            s.sessions.sftp_upload_chunk_abort(&transfer_id);
            ok(())
        },
        _ => return Err(params),
    };
    Ok(handler(state, params))
}

/// Applies a bookmark change and notifies the host if it succeeds.
fn update_bookmarks<T: Serialize, E: Display>(
    state: &AppState,
    change: impl FnOnce(&StorageRepository) -> Result<T, E>,
) -> CommandResult {
    state.ensure_unlocked()?;
    let result = reply(change(&state.storage))?;
    state.emit_bookmarks_updated();
    Ok(result)
}

/// Runs the methods that wait for the network, files or other slow work.
pub(crate) async fn dispatch_async(
    state: Arc<AppState>,
    method: String,
    params: Value,
) -> CommandResult {
    let s = &*state;
    let p = params;
    match method.as_str() {
        // Sessions
        "create_session" => create_session(s, p).await,
        "write_session" => {
            params!(p, session_id: SessionId, data: Content);
            reply(s.sessions.write(session_id, data.into_bytes().into()).await)
        }
        "broadcast_sessions" => {
            params!(p, session_ids: Vec<SessionId>, data: Content);
            s.sessions
                .broadcast(&session_ids, data.into_bytes().into())
                .await;
            ok(())
        }
        "resize_session" => {
            params!(p, session_id: SessionId, size: TerminalSize);
            reply(s.sessions.resize(session_id, size).await)
        }
        "close_session" => {
            params!(p, session_id: SessionId);
            let result = s.close_session(session_id).await;
            s.sftp_windows.remove(&session_id);
            s.host.emit("sftp-session-closed", &session_id);
            reply(result)
        }
        "test_session_connection" => test_session_connection(s, p).await,
        "write_session_delayed" => write_session_delayed(s, p).await,

        // Modem transfers
        "check_session_lrzsz" => {
            params!(p, session_id: SessionId);
            reply(s.sessions.check_session_lrzsz(session_id).await)
        }
        "modem_send_files" => {
            params!(p, session_id: SessionId, protocol: ModemProtocol, local_paths: Vec<PathBuf>);
            let host = Arc::clone(&s.host);
            let transfer = s.sessions.modem_send_files(
                session_id,
                protocol,
                local_paths,
                move |ev| host.emit("modem-progress", &ev),
            );
            reply(transfer.await)
        }
        "modem_receive_files" => {
            params!(p, session_id: SessionId, protocol: ModemProtocol, save_dir: PathBuf);
            let host = Arc::clone(&s.host);
            let transfer = s.sessions.modem_receive_files(
                session_id,
                protocol,
                save_dir,
                move |ev| host.emit("modem-progress", &ev),
            );
            reply(transfer.await)
        }
        "modem_cancel" => {
            params!(p, session_id: SessionId);
            reply(s.sessions.modem_cancel(session_id).await)
        }

        // Fonts and updates
        "list_system_fonts" => {
            let fonts = s
                .cached_fonts
                .get_or_try_init(|| blocking(|| Ok::<_, String>(ptyloom_core::list_system_fonts())))
                .await;
            reply(fonts)
        }
        "check_for_updates" => check_for_updates().await,
        "install_app_update" => install_app_update(s, p).await,

        // Remote files
        "create_sftp_session" => {
            params!(p, bookmark_id: String, password_override: Option<String>);
            s.ensure_unlocked()?;
            let mut config = s
                .storage
                .build_session_config(&bookmark_id, TerminalSize { cols: 80, rows: 24 })
                .map_err(|e| e.to_string())?;
            if let (
                Some(new_password),
                SessionConfig::Ssh {
                    auth: SshAuth::Password { password },
                    ..
                },
            ) = (password_override, &mut config)
            {
                *password = new_password;
            }
            reply(s.sessions.create_sftp_session(config).await)
        }
        "create_sftp_session_direct" => {
            params!(p, config: SessionConfig);
            s.ensure_unlocked()?;
            reply(s.sessions.create_sftp_session(config).await)
        }
        "create_ftp_session" => {
            params!(p, bookmark_id: String, password_override: Option<String>);
            s.ensure_unlocked()?;
            let config = s
                .storage
                .build_ftp_config(&bookmark_id, password_override)
                .map_err(|e| e.to_string())?;
            reply(s.sessions.create_ftp_session(config).await)
        }
        "create_ftp_session_direct" => {
            params!(p, config: FtpConnectionConfig);
            s.ensure_unlocked()?;
            reply(s.sessions.create_ftp_session(config).await)
        }
        "test_ftp_connection" => test_ftp_connection(s, p).await,
        "register_dual_sftp_window_meta" => register_dual_sftp_window_meta(s, p).await,
        "remove_dual_sftp_window_meta" => {
            params!(p, window_id: String);
            let removed = s.dual_sftp_windows.remove(&window_id);
            if let Some(session_id) = removed.and_then(|(_, meta)| meta.session_id) {
                let _ = s.close_session(session_id).await;
            }
            ok(())
        }
        "sftp_init" => {
            params!(p, session_id: SessionId);
            reply(s.sessions.sftp_init(session_id).await)
        }
        "sftp_list_dir" => {
            params!(p, session_id: SessionId, path: String);
            reply(s.sessions.sftp_list_dir(session_id, &path).await)
        }
        "sftp_download" => {
            params!(p, session_id: SessionId, path: String);
            reply(s.sessions.sftp_read_file(session_id, &path).await)
        }
        "sftp_download_to_path" => {
            params!(
                p,
                session_id: SessionId,
                remote_path: String,
                local_path: PathBuf,
                is_dir: bool,
                transfer_id: Option<String>,
                expected_total: Option<u64>,
            );
            let download = s.sessions.sftp_download_to_path_with_progress(
                session_id,
                &remote_path,
                &local_path,
                is_dir,
                expected_total.unwrap_or(0),
                transfer_id.map(|id| s.transfer_progress(id)),
            );
            reply(download.await)
        }
        "sftp_upload" => {
            params!(p, session_id: SessionId, path: String, data: Content);
            let data = data.into_bytes();
            reply(s.sessions.sftp_write_file(session_id, &path, &data).await)
        }
        "sftp_upload_from_path" => {
            params!(
                p,
                session_id: SessionId,
                local_path: PathBuf,
                remote_path: String,
                transfer_id: Option<String>,
            );
            let upload = s.sessions.sftp_upload_from_path_with_progress(
                session_id,
                &local_path,
                &remote_path,
                transfer_id.map(|id| s.transfer_progress(id)),
            );
            reply(upload.await)
        }
        "sftp_upload_chunk_begin" => {
            params!(p, session_id: SessionId, remote_path: String);
            reply(
                s.sessions
                    .sftp_upload_chunk_begin(session_id, &remote_path)
                    .await,
            )
        }
        "sftp_upload_chunk_write" => {
            params!(p, transfer_id: String, chunk_b64: String);
            let chunk = B64
                .decode(chunk_b64.as_bytes())
                .map_err(|e| format!("Invalid base64 chunk: {e}"))?;
            reply(s.sessions.sftp_upload_chunk_write(&transfer_id, &chunk).await)
        }
        "sftp_upload_chunk_finish" => {
            params!(p, transfer_id: String);
            let progress = s.transfer_progress(transfer_id.clone());
            let finish = s
                .sessions
                .sftp_upload_chunk_finish_with_progress(&transfer_id, Some(progress));
            reply(finish.await)
        }
        "sftp_mkdir" => {
            params!(p, session_id: SessionId, path: String);
            reply(s.sessions.sftp_mkdir(session_id, &path).await)
        }
        "sftp_remove" => {
            params!(p, session_id: SessionId, path: String, is_dir: bool);
            reply(s.sessions.sftp_remove(session_id, &path, is_dir).await)
        }
        "sftp_rename" => {
            params!(p, session_id: SessionId, from_path: String, to_path: String);
            reply(
                s.sessions
                    .sftp_rename(session_id, &from_path, &to_path)
                    .await,
            )
        }
        "sftp_chmod" => {
            params!(
                p,
                session_id: SessionId,
                path: String,
                mode: u32,
                recursive_mode: Option<ChmodRecursiveMode>,
            );
            reply(
                s.sessions
                    .sftp_chmod(session_id, &path, mode, recursive_mode)
                    .await,
            )
        }

        // Local files and import
        "local_fs_list_dir" => {
            params!(p, path: String);
            reply(blocking(move || list_local_dir(&path)).await)
        }
        "local_fs_mkdir" => {
            params!(p, path: String);
            reply(blocking(move || local_mkdir(&path)).await)
        }
        "local_fs_rename" => {
            params!(p, from_path: String, to_path: String);
            reply(blocking(move || local_rename(&from_path, &to_path)).await)
        }
        "local_fs_remove" => {
            params!(p, path: String, is_dir: bool);
            reply(blocking(move || local_remove(&path, is_dir)).await)
        }
        "get_local_path_meta" => {
            params!(p, path: String);
            reply(get_local_path_meta(path).await)
        }
        "write_local_file" => {
            params!(p, path: String, content: Content);
            tokio::fs::write(&path, content.into_bytes())
                .await
                .map_err(|e| format!("파일 저장 실패: {e}"))?;
            ok(path)
        }
        "read_import_folder_files" => {
            params!(p, dir_path: String);
            reply(blocking(move || collect_import_folder_files(&dir_path)).await)
        }
        "read_putty_registry_sessions" => reply(blocking(read_putty_registry_sessions).await),
        _ => Err(format!("Unknown method: {method}")),
    }
}

async fn create_session(s: &AppState, p: Value) -> CommandResult {
    params!(p, config: SessionConfig);
    s.ensure_unlocked()?;
    let gate = StreamGate::new(Arc::clone(&s.host));
    let output = Arc::clone(&gate);
    let host = Arc::clone(&s.host);
    let id = s
        .sessions
        .create_session_with_modem(
            config,
            move |chunk| output.push(chunk),
            move |ev| host.emit("modem-trigger", &ev),
        )
        .await
        .map_err(|e| e.to_string())?;
    s.pending_streams.insert(id, gate);
    ok(id)
}

async fn test_session_connection(s: &AppState, p: Value) -> CommandResult {
    params!(p, config: SessionConfig, fallback_bookmark_id: Option<String>);
    let mut config = config;
    if let (
        SessionConfig::Ssh {
            auth: SshAuth::Password { password },
            ..
        },
        Some(bookmark_id),
    ) = (&mut config, fallback_bookmark_id)
    {
        if password.is_empty() {
            if let Ok(Some(saved)) = s.storage.load_bookmark_secret(&bookmark_id) {
                *password = saved;
            }
        }
    }
    reply(SessionManager::test_connection(config).await)
}

async fn test_ftp_connection(s: &AppState, p: Value) -> CommandResult {
    params!(p, config: FtpConnectionConfig, fallback_bookmark_id: Option<String>);
    let mut config = config;
    if let (true, Some(bookmark_id)) = (config.password.is_empty(), fallback_bookmark_id) {
        if let Ok(Some(saved)) = s.storage.load_bookmark_secret(&bookmark_id) {
            config.password = saved;
        }
    }
    reply(SessionManager::test_ftp_connection(config).await)
}

async fn write_session_delayed(s: &AppState, p: Value) -> CommandResult {
    params!(
        p,
        session_id: SessionId,
        text: String,
        chunk_size: usize,
        chunk_delay_ms: u64,
        line_delay_ms: u64,
        transfer_id: String,
    );
    let host = Arc::clone(&s.host);
    let write = s.sessions.write_delayed(
        session_id,
        &text,
        chunk_size.max(1),
        chunk_delay_ms,
        line_delay_ms,
        transfer_id,
        move |ev| host.emit("delayed-send-progress", &ev),
    );
    reply(write.await)
}

/// Stores the metadata of a dual-pane SFTP window and returns it with the generated `window_id`.
async fn register_dual_sftp_window_meta(s: &AppState, p: Value) -> CommandResult {
    params!(
        p,
        bookmark_id: String,
        bookmark_name: String,
        host_label: String,
        session_id: Option<SessionId>,
        needs_password_prompt: bool,
        initial_cwd: Option<String>,
    );
    s.ensure_unlocked()?;
    let safe_id = bookmark_id.replace(
        |c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'),
        "_",
    );
    let meta = DualSftpWindowMeta {
        window_id: format!("sftp-dual-{safe_id}"),
        bookmark_id,
        bookmark_name,
        host_label,
        session_id,
        needs_password_prompt,
        initial_cwd: initial_cwd
            .map(|cwd| cwd.trim().to_string())
            .filter(|cwd| !cwd.is_empty()),
    };
    let previous = s
        .dual_sftp_windows
        .insert(meta.window_id.clone(), meta.clone());
    if let Some(previous) = previous {
        if let (Some(old), Some(new)) = (previous.session_id, session_id) {
            if old != new {
                let _ = s.close_session(old).await;
            }
        }
        s.host.emit("dual-sftp-meta-updated", &meta);
    }
    ok(meta)
}

async fn check_for_updates() -> CommandResult {
    const VERSION: &str = env!("CARGO_PKG_VERSION");
    if is_store_managed_install() {
        return ok(UpdateCheckResult {
            current_version: VERSION.into(),
            latest_version: VERSION.into(),
            has_update: false,
            release_url: String::new(),
            release_notes: String::new(),
            asset_name: None,
            download_url: None,
        });
    }
    reply(blocking(|| updater::check_for_updates(VERSION)).await)
}

async fn install_app_update(s: &AppState, p: Value) -> CommandResult {
    params!(p, download_url: String, asset_name: String);
    if is_store_managed_install() {
        return Err("In-app updates are managed by Microsoft Store.".into());
    }
    blocking(move || -> Result<(), String> {
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("실행 파일 경로를 확인할 수 없습니다: {e}"))?;
        let install_dir = resolve_install_dir(&current_exe)
            .ok_or_else(|| "설치 디렉토리를 확인할 수 없습니다.".to_string())?;
        let staged = download_and_stage_update(&download_url, &asset_name)?;
        spawn_detached_update_applier(&staged, &install_dir, &current_exe, std::process::id())
            .inspect_err(|_| {
                let _ = std::fs::remove_dir_all(&staged.temp_root);
            })
    })
    .await?;
    s.sessions.close_all().await;
    // The detached updater waits for this process to exit.
    s.host.emit("app-update-exit-requested", &());
    ok(())
}

async fn get_local_path_meta(path: String) -> Result<LocalUploadFile, String> {
    let meta = tokio::fs::metadata(&path)
        .await
        .map_err(|e| format!("파일 정보를 읽을 수 없습니다: {e}"))?;
    let name = Path::new(&path)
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

#[derive(Debug, Clone, Serialize)]
struct ImportedRawFile {
    relative_path: String,
    data_base64: String,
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

#[cfg(target_os = "windows")]
fn read_putty_registry_sessions() -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = std::env::temp_dir().join(format!(
        "ptyloom-putty-export-{}-{unique}.reg",
        std::process::id()
    ));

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

    let result = if output.status.success() {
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
    result
}

#[cfg(not(target_os = "windows"))]
fn read_putty_registry_sessions() -> Result<String, String> {
    Err("PuTTY Windows Registry import is only supported on Windows.".to_string())
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// Temporary app data directory, set to a key mode that leaves the OS keyring alone.
    pub(crate) struct TempDataDir(PathBuf);

    impl TempDataDir {
        pub(crate) fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "ptyloom-bridge-test-{}-{nanos}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(
                dir.join("ptyloom.config.json"),
                r#"{"master_key_mode":"convenience"}"#,
            )
            .unwrap();
            Self(dir)
        }

        pub(crate) fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDataDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::TempDataDir;
    use super::*;
    use serde_json::json;
    use std::ffi::{c_char, c_void, CStr};

    type Log = Mutex<Vec<String>>;

    unsafe extern "C" fn log_event(name: *const c_char, _: *const c_char, log: *mut c_void) {
        let name = CStr::from_ptr(name).to_str().unwrap().to_string();
        (*(log as *const Log)).lock().unwrap().push(name);
    }

    unsafe extern "C" fn log_stream(id: u32, data: *const u8, len: usize, log: *mut c_void) {
        let text = std::str::from_utf8(std::slice::from_raw_parts(data, len)).unwrap();
        let entry = format!("{id}:{text}");
        (*(log as *const Log)).lock().unwrap().push(entry);
    }

    fn logging_host() -> (Arc<HostCallbacks>, &'static Log) {
        let log: &'static Log = Box::leak(Box::default());
        let user_data = log as *const Log as *mut c_void;
        let host = HostCallbacks::new(Some(log_event), Some(log_stream), user_data);
        (Arc::new(host), log)
    }

    fn open_state() -> (Arc<AppState>, &'static Log, TempDataDir) {
        let dir = TempDataDir::new();
        let (host, log) = logging_host();
        (Arc::new(AppState::open(dir.path(), host).unwrap()), log, dir)
    }

    async fn call(state: &Arc<AppState>, method: &str, params: Value) -> CommandResult {
        match dispatch_ordered(state, method, params) {
            Ok(result) => result,
            Err(params) => dispatch_async(Arc::clone(state), method.into(), params).await,
        }
    }

    #[test]
    fn params_accept_camel_and_snake_case_but_keep_nested_keys() {
        #[derive(Debug, Deserialize, PartialEq)]
        struct P {
            session_id: u32,
            chunk_b64: Option<String>,
            nested: Value,
        }
        let camel = json!({"sessionId": 1, "chunkB64": "x", "nested": {"userKey": 1}});
        let snake = json!({"session_id": 1, "chunk_b64": "x", "nested": {"userKey": 1}});
        let parsed: P = parse_params(camel).unwrap();
        assert_eq!(parsed.nested, json!({"userKey": 1}));
        assert_eq!(parsed, parse_params(snake).unwrap());
        assert!(parse_params::<P>(json!([1])).is_err());
    }

    #[test]
    fn stream_gate_holds_output_until_opened_and_forwards_eof() {
        let (host, log) = logging_host();
        let gate = StreamGate::new(host);
        assert!(gate.push(Bytes::from_static(b"a")));
        assert!(log.lock().unwrap().is_empty());
        gate.open(7);
        assert!(gate.push(Bytes::from_static(b"b")));
        assert!(gate.push(Bytes::new()));
        assert_eq!(*log.lock().unwrap(), ["7:a", "7:b", "7:"]);
    }

    #[tokio::test]
    async fn dispatch_smoke() {
        let (state, _, _dir) = open_state();
        let version = call(&state, "get_app_version", Value::Null).await.unwrap();
        assert_eq!(version, json!(env!("CARGO_PKG_VERSION")));
        let info = call(&state, "local_fs_info", json!({})).await.unwrap();
        assert!(info["home_dir"].is_string());

        let err = call(&state, "unknown_method", json!({})).await.unwrap_err();
        assert!(err.contains("unknown_method"));
        let err = call(&state, "close_session", json!({})).await.unwrap_err();
        assert!(err.contains("session_id"), "{err}");

        for method in ["modem_cancel", "check_session_lrzsz"] {
            let missing = json!({"sessionId": 404});
            assert!(call(&state, method, missing).await.is_err(), "{method}");
        }
    }

    #[tokio::test]
    async fn settings_roundtrip_emits_update() {
        let (state, log, _dir) = open_state();
        let mut settings = call(&state, "get_settings", Value::Null).await.unwrap();
        settings["language"] = json!("ko");
        settings["keepalive_interval_secs"] = json!(45);
        call(&state, "save_settings", json!({"settings": settings}))
            .await
            .unwrap();
        let saved = call(&state, "get_settings", Value::Null).await.unwrap();
        assert_eq!(saved, settings);
        assert_eq!(*log.lock().unwrap(), ["settings-updated"]);
    }

    #[tokio::test]
    async fn locked_vault_rejects_bookmark_access() {
        let (state, log, _dir) = open_state();
        state.unlocked.store(false, Ordering::Release);
        for method in ["list_bookmark_tree", "reset_saved_sessions"] {
            assert!(call(&state, method, Value::Null).await.is_err());
        }
        assert!(log.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn dual_sftp_window_meta_lifecycle() {
        let (state, log, _dir) = open_state();
        let params = json!({
            "bookmarkId": "a/b", "bookmarkName": "web", "hostLabel": "h",
            "sessionId": null, "needsPasswordPrompt": true, "initialCwd": "  ",
        });
        let meta = call(&state, "register_dual_sftp_window_meta", params.clone())
            .await
            .unwrap();
        assert_eq!(meta["window_id"], "sftp-dual-a_b");
        assert_eq!(meta["initial_cwd"], Value::Null);
        assert!(log.lock().unwrap().is_empty());

        call(&state, "register_dual_sftp_window_meta", params)
            .await
            .unwrap();
        assert_eq!(*log.lock().unwrap(), ["dual-sftp-meta-updated"]);

        let window = json!({"windowId": "sftp-dual-a_b"});
        let set = json!({"windowId": "sftp-dual-a_b", "sessionId": 5});
        call(&state, "set_dual_sftp_window_session", set).await.unwrap();
        let meta = call(&state, "get_dual_sftp_window_meta", window.clone());
        assert_eq!(meta.await.unwrap()["session_id"], 5);

        call(&state, "remove_dual_sftp_window_meta", window.clone())
            .await
            .unwrap();
        let meta = call(&state, "get_dual_sftp_window_meta", window).await;
        assert_eq!(meta.unwrap(), Value::Null);
    }

    #[tokio::test]
    async fn write_local_file_accepts_bytes_and_text() {
        let (state, _, dir) = open_state();
        let path = dir.path().join("out.txt");
        for content in [json!([104, 105]), json!("hi")] {
            let params = json!({"path": path, "content": content});
            call(&state, "write_local_file", params).await.unwrap();
            assert_eq!(std::fs::read(&path).unwrap(), b"hi");
            std::fs::remove_file(&path).unwrap();
        }
    }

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

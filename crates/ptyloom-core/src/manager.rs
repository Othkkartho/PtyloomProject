use crate::backend::{SessionBackend, SessionError};
use crate::backends::{
    database::DatabaseClient,
    ftp::FtpClient,
    pty::PtyBackend,
    serial::{list_serial_ports, SerialBackend},
    sftp::{stream_download_to_local, stream_upload_from_path, ActiveChunkedUpload, SftpClient},
    ssh::SshBackend,
    telnet::TelnetBackend,
    tftp::TftpClient,
};
use crate::encoding::{encode_input, resolve_encoding, StreamDecoder};
use crate::filename_norm::normalize_remote_path_nfc;
use crate::stream::{run_output_pump, FlowController};
use bytes::Bytes;
use dashmap::DashMap;
use encoding_rs::Encoding;
use ptyloom_protocol::{
    DbConnectionConfig, DbQueryResult, DbSessionInfo, FtpConnectionConfig, SessionConfig,
    SessionId, SessionInfo, SftpEntry, SftpSessionInfo, TerminalSize, TftpConnectionConfig,
    TftpTransferResult,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use tokio::sync::{mpsc, Mutex as AsyncMutex, Notify};
use tokio::task::AbortHandle;
use uuid::Uuid;

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn spawn_startup_command_task(
    backend: Arc<dyn SessionBackend>,
    encoding: Arc<RwLock<&'static Encoding>>,
    last_activity_ms: Arc<AtomicU64>,
    first_output_notify: Arc<Notify>,
    startup_command: String,
) -> AbortHandle {
    let lines: Vec<String> = startup_command
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    let handle = tokio::spawn(async move {
        if lines.is_empty() {
            return;
        }
        let _ = tokio::time::timeout(
            Duration::from_millis(1500),
            first_output_notify.notified(),
        )
        .await;
        tokio::time::sleep(Duration::from_millis(250)).await;
        for (idx, line) in lines.iter().enumerate() {
            let enc = *encoding.read().unwrap_or_else(|e| e.into_inner());
            let payload = encode_input(enc, Bytes::from(format!("{line}\r")));
            if backend.write(payload).await.is_err() {
                break;
            }
            last_activity_ms.store(now_epoch_ms(), Ordering::Release);
            if idx + 1 < lines.len() {
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    });
    handle.abort_handle()
}

fn spawn_keepalive_task(
    backend: Arc<dyn SessionBackend>,
    encoding: Arc<RwLock<&'static Encoding>>,
    last_activity_ms: Arc<AtomicU64>,
    interval_secs: u32,
) -> AbortHandle {
    let threshold_ms = (interval_secs as u64).saturating_mul(1000);
    let tick_ms = (threshold_ms / 2).clamp(200, 1000);
    let handle = tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(tick_ms));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        // Consume initial immediate tick
        ticker.tick().await;
        loop {
            ticker.tick().await;
            let elapsed = now_epoch_ms().saturating_sub(last_activity_ms.load(Ordering::Acquire));
            if elapsed >= threshold_ms {
                let enc = *encoding.read().unwrap_or_else(|e| e.into_inner());
                let payload = encode_input(enc, Bytes::from_static(b"\r"));
                match backend.write(payload).await {
                    Ok(()) => {
                        last_activity_ms.store(now_epoch_ms(), Ordering::Release);
                    }
                    Err(SessionError::Closed) | Err(_) => break,
                }
            }
        }
    });
    handle.abort_handle()
}

struct SessionEntry {
    info: SessionInfo,
    backend: Arc<dyn SessionBackend>,
    flow: Arc<FlowController>,
    encoding: Arc<RwLock<&'static Encoding>>,
    last_activity_ms: Arc<AtomicU64>,
    uses_global_keepalive: bool,
    keepalive_task: StdMutex<Option<AbortHandle>>,
    bg_tasks: Vec<AbortHandle>,
}

enum ChunkedUploadState {
    Sftp(ActiveChunkedUpload),
    Ftp {
        session_id: SessionId,
        remote_path: String,
        temp_path: PathBuf,
        file: tokio::fs::File,
    },
}

impl ChunkedUploadState {
    fn session_id(&self) -> SessionId {
        match self {
            ChunkedUploadState::Sftp(u) => u.session_id,
            ChunkedUploadState::Ftp { session_id, .. } => *session_id,
        }
    }

    async fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), SessionError> {
        match self {
            ChunkedUploadState::Sftp(u) => u.write_chunk(bytes).await,
            ChunkedUploadState::Ftp { file, .. } => file.write_all(bytes).await.map_err(Into::into),
        }
    }

    fn cleanup_temp(&self) {
        if let ChunkedUploadState::Ftp { temp_path, .. } = self {
            let _ = std::fs::remove_file(temp_path);
        }
    }
}

pub struct SessionManager {
    next_id: AtomicU32,
    global_keepalive_secs: AtomicU32,
    sessions: DashMap<SessionId, SessionEntry>,
    ftp_sessions: DashMap<SessionId, Arc<FtpClient>>,
    tftp_sessions: DashMap<SessionId, Arc<TftpClient>>,
    db_sessions: DashMap<SessionId, Arc<DatabaseClient>>,
    active_uploads: DashMap<String, Arc<AsyncMutex<Option<ChunkedUploadState>>>>,
}

impl SessionManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            next_id: AtomicU32::new(1),
            global_keepalive_secs: AtomicU32::new(0),
            sessions: DashMap::new(),
            ftp_sessions: DashMap::new(),
            tftp_sessions: DashMap::new(),
            db_sessions: DashMap::new(),
            active_uploads: DashMap::new(),
        })
    }

    pub fn resolve_effective_keepalive(session_override: Option<u32>, global_default: u32) -> u32 {
        session_override.unwrap_or(global_default)
    }

    pub fn set_global_keepalive(&self, interval_secs: u32) {
        self.global_keepalive_secs
            .store(interval_secs, Ordering::Release);
        for entry in self.sessions.iter() {
            if !entry.uses_global_keepalive {
                continue;
            }
            let mut guard = entry
                .keepalive_task
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if let Some(handle) = guard.take() {
                handle.abort();
            }
            if interval_secs > 0 {
                *guard = Some(spawn_keepalive_task(
                    Arc::clone(&entry.backend),
                    Arc::clone(&entry.encoding),
                    Arc::clone(&entry.last_activity_ms),
                    interval_secs,
                ));
            }
        }
    }

    pub async fn create_session<F>(
        &self,
        config: SessionConfig,
        on_output: F,
    ) -> Result<SessionId, SessionError>
    where
        F: FnMut(Bytes) -> bool + Send + 'static,
    {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (raw_tx, raw_rx) = mpsc::channel::<Bytes>(128);
        let flow = FlowController::new();
        let initial_enc = resolve_encoding(config.encoding());
        let enc_state = Arc::new(RwLock::new(initial_enc));
        let startup_command = config.startup_command().map(str::to_string);
        let session_override = config.keepalive_interval_secs();
        let uses_global_keepalive = session_override.is_none();
        let effective_keepalive = Self::resolve_effective_keepalive(
            session_override,
            self.global_keepalive_secs.load(Ordering::Acquire),
        );

        let (protocol, label, backend): (String, String, Arc<dyn SessionBackend>) = match config {
            SessionConfig::LocalPty { shell, cwd, size, .. } => {
                let lbl = shell
                    .clone()
                    .unwrap_or_else(|| if cfg!(windows) { "PowerShell" } else { "Local Shell" }.into());
                let b = PtyBackend::spawn(shell, cwd, size, raw_tx)?;
                ("local_pty".into(), lbl, Arc::new(b))
            }
            SessionConfig::Ssh {
                host,
                port,
                username,
                auth,
                size,
                ..
            } => {
                let lbl = format!("{username}@{host}:{port}");
                let b = SshBackend::connect(host, port, username, auth, size, raw_tx).await?;
                ("ssh".into(), lbl, Arc::new(b))
            }
            SessionConfig::Serial(cfg) => {
                let lbl = format!("{} ({})", cfg.port_name, cfg.baud_rate);
                let b = SerialBackend::open(cfg, raw_tx)?;
                ("serial".into(), lbl, Arc::new(b))
            }
            SessionConfig::Telnet(cfg) => {
                let lbl = format!("{}:{}", cfg.host, cfg.port);
                let b = TelnetBackend::connect(cfg, raw_tx).await?;
                ("telnet".into(), lbl, Arc::new(b))
            }
        };

        let last_activity_ms = Arc::new(AtomicU64::new(now_epoch_ms()));
        let activity_reader = Arc::clone(&last_activity_ms);
        let first_output_notify = Arc::new(Notify::new());
        let first_output_seen = Arc::new(AtomicBool::new(false));

        let mut bg_tasks = Vec::new();
        if let Some(cmd) = startup_command {
            if !cmd.trim().is_empty() {
                bg_tasks.push(spawn_startup_command_task(
                    Arc::clone(&backend),
                    Arc::clone(&enc_state),
                    Arc::clone(&last_activity_ms),
                    Arc::clone(&first_output_notify),
                    cmd,
                ));
            }
        }
        let keepalive_handle = if effective_keepalive > 0 {
            Some(spawn_keepalive_task(
                Arc::clone(&backend),
                Arc::clone(&enc_state),
                Arc::clone(&last_activity_ms),
                effective_keepalive,
            ))
        } else {
            None
        };

        self.sessions.insert(
            id,
            SessionEntry {
                info: SessionInfo {
                    id,
                    protocol,
                    label,
                },
                backend,
                flow: Arc::clone(&flow),
                encoding: Arc::clone(&enc_state),
                last_activity_ms,
                uses_global_keepalive,
                keepalive_task: StdMutex::new(keepalive_handle),
                bg_tasks,
            },
        );

        let mut decoder = StreamDecoder::new(initial_enc);
        let enc_reader = Arc::clone(&enc_state);
        tokio::spawn(async move {
            let on_output_cell = Arc::new(StdMutex::new(on_output));
            let on_output_pump = Arc::clone(&on_output_cell);
            run_output_pump(raw_rx, flow, move |chunk| {
                let target_enc = *enc_reader.read().unwrap_or_else(|e| e.into_inner());
                decoder.set_encoding(target_enc);
                let decoded = decoder.decode_chunk(chunk);
                if decoded.is_empty() {
                    return Some(0);
                }
                activity_reader.store(now_epoch_ms(), Ordering::Release);
                if !first_output_seen.swap(true, Ordering::AcqRel) {
                    first_output_notify.notify_waiters();
                }
                let sent_len = decoded.len();
                let mut cb = on_output_pump.lock().unwrap_or_else(|e| e.into_inner());
                if (*cb)(decoded) {
                    Some(sent_len)
                } else {
                    None
                }
            })
            .await;
            let mut cb = on_output_cell.lock().unwrap_or_else(|e| e.into_inner());
            let _ = (*cb)(Bytes::new());
        });
        Ok(id)
    }

    pub async fn create_sftp_session(&self, config: SessionConfig) -> Result<SessionId, SessionError> {
        let (host, port, username, auth) = match config {
            SessionConfig::Ssh {
                host,
                port,
                username,
                auth,
                ..
            } => (host, port, username, auth),
            _ => {
                return Err(SessionError::Sftp(
                    "SFTP sessions are only supported for SSH connections.".into(),
                ))
            }
        };

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let label = format!("SFTP {username}@{host}:{port}");
        let backend = SshBackend::connect_sftp_only(host, port, username, auth).await?;

        self.sessions.insert(
            id,
            SessionEntry {
                info: SessionInfo {
                    id,
                    protocol: "sftp".into(),
                    label,
                },
                backend: Arc::new(backend),
                flow: FlowController::new(),
                encoding: Arc::new(RwLock::new(encoding_rs::UTF_8)),
                last_activity_ms: Arc::new(AtomicU64::new(now_epoch_ms())),
                uses_global_keepalive: false,
                keepalive_task: StdMutex::new(None),
                bg_tasks: Vec::new(),
            },
        );
        Ok(id)
    }

    pub fn set_encoding(&self, id: SessionId, label: &str) -> Result<(), SessionError> {
        let entry = self.sessions.get(&id).ok_or(SessionError::NotFound(id))?;
        let enc = resolve_encoding(label);
        let mut guard = entry.encoding.write().unwrap_or_else(|e| e.into_inner());
        *guard = enc;
        Ok(())
    }

    /// Verifies that a session configuration can actually connect before saving or opening.
    pub async fn test_connection(config: SessionConfig) -> Result<(), SessionError> {
        tokio::time::timeout(Duration::from_secs(8), async move {
            match config {
                SessionConfig::Ssh {
                    host,
                    port,
                    username,
                    auth,
                    ..
                } => {
                    if host.trim().is_empty() {
                        return Err(SessionError::Ssh("호스트 주소를 입력해 주세요.".into()));
                    }
                    SshBackend::test_connect(host, port, username, auth).await
                }
                SessionConfig::Telnet(cfg) => {
                    if cfg.host.trim().is_empty() {
                        return Err(SessionError::Telnet("호스트 주소를 입력해 주세요.".into()));
                    }
                    tokio::net::TcpStream::connect((cfg.host.as_str(), cfg.port))
                        .await
                        .map(|_| ())
                        .map_err(|e| SessionError::Telnet(e.to_string()))
                }
                SessionConfig::Serial(cfg) => {
                    if cfg.port_name.trim().is_empty() {
                        return Err(SessionError::Serial("시리얼 포트를 입력해 주세요.".into()));
                    }
                    use tokio_serial::SerialPortBuilderExt;
                    let _stream = tokio_serial::new(&cfg.port_name, cfg.baud_rate)
                        .open_native_async()
                        .map_err(|e| SessionError::Serial(e.to_string()))?;
                    Ok(())
                }
                SessionConfig::LocalPty { shell, cwd, size, .. } => {
                    if let Some(ref dir) = cwd {
                        if !dir.trim().is_empty() && !std::path::Path::new(dir.trim()).is_dir() {
                            return Err(SessionError::Pty(format!(
                                "시작 디렉토리가 존재하지 않습니다: {dir}"
                            )));
                        }
                    }
                    let (tx, _rx) = mpsc::channel(4);
                    let backend = PtyBackend::spawn(shell, cwd, size, tx)?;
                    let _ = backend.close().await;
                    Ok(())
                }
            }
        })
        .await
        .map_err(|_| SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            "연결 확인 시간이 초과되었습니다 (8초).",
        )))?
    }

    pub fn list_sessions(&self) -> Vec<SessionInfo> {
        self.sessions.iter().map(|e| e.info.clone()).collect()
    }

    pub fn list_serial_ports(&self) -> Vec<String> {
        list_serial_ports()
    }

    pub async fn write(&self, id: SessionId, data: Bytes) -> Result<(), SessionError> {
        let (backend, enc, last_activity) = self
            .sessions
            .get(&id)
            .map(|e| {
                let enc = *e.encoding.read().unwrap_or_else(|err| err.into_inner());
                (
                    Arc::clone(&e.backend),
                    enc,
                    Arc::clone(&e.last_activity_ms),
                )
            })
            .ok_or(SessionError::NotFound(id))?;
        last_activity.store(now_epoch_ms(), Ordering::Release);
        let wire = encode_input(enc, data);
        backend.write(wire).await
    }

    /// Zero-copy broadcast fan-out using `Bytes::clone`
    pub async fn broadcast(&self, ids: &[SessionId], data: Bytes) {
        let now = now_epoch_ms();
        for &id in ids {
            if let Some(entry) = self.sessions.get(&id) {
                entry.last_activity_ms.store(now, Ordering::Release);
                let backend = Arc::clone(&entry.backend);
                let enc = *entry.encoding.read().unwrap_or_else(|err| err.into_inner());
                let payload = encode_input(enc, data.clone());
                tokio::spawn(async move {
                    let _ = backend.write(payload).await;
                });
            }
        }
    }

    pub async fn resize(&self, id: SessionId, size: TerminalSize) -> Result<(), SessionError> {
        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        backend.resize(size).await
    }

    pub fn ack(&self, id: SessionId, bytes: usize) {
        if let Some(entry) = self.sessions.get(&id) {
            entry.flow.ack(bytes);
        }
    }

    pub async fn close(&self, id: SessionId) -> Result<(), SessionError> {
        let mut stale_upload_keys = Vec::new();
        for item in self.active_uploads.iter() {
            if let Ok(guard) = item.value().try_lock() {
                if guard.as_ref().is_some_and(|u| u.session_id() == id) {
                    stale_upload_keys.push(item.key().clone());
                }
            }
        }
        for key in stale_upload_keys {
            if let Some((_, holder)) = self.active_uploads.remove(&key) {
                if let Ok(mut guard) = holder.try_lock() {
                    if let Some(upload) = guard.take() {
                        upload.cleanup_temp();
                    }
                }
            }
        }

        if let Some((_, ftp)) = self.ftp_sessions.remove(&id) {
            let _ = ftp.close().await;
        }
        self.tftp_sessions.remove(&id);
        if let Some((_, db)) = self.db_sessions.remove(&id) {
            db.close().await;
        }

        if let Some((_, entry)) = self.sessions.remove(&id) {
            if let Some(handle) = entry
                .keepalive_task
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take()
            {
                handle.abort();
            }
            for handle in &entry.bg_tasks {
                handle.abort();
            }
            entry.backend.close().await?;
        }
        Ok(())
    }

    pub async fn close_all(&self) {
        let mut ids: Vec<SessionId> = self.sessions.iter().map(|e| *e.key()).collect();
        ids.extend(self.ftp_sessions.iter().map(|e| *e.key()));
        ids.extend(self.tftp_sessions.iter().map(|e| *e.key()));
        ids.extend(self.db_sessions.iter().map(|e| *e.key()));
        for id in ids {
            let _ = self.close(id).await;
        }
    }

    pub async fn create_ftp_session(
        &self,
        config: FtpConnectionConfig,
    ) -> Result<SessionId, SessionError> {
        let client = FtpClient::connect(&config).await?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.ftp_sessions.insert(id, Arc::new(client));
        Ok(id)
    }

    pub async fn test_ftp_connection(config: FtpConnectionConfig) -> Result<(), SessionError> {
        tokio::time::timeout(Duration::from_secs(10), FtpClient::test_connection(&config))
            .await
            .map_err(|_| SessionError::Ftp("FTP connection check timed out (10s)".into()))?
    }

    pub async fn create_tftp_session(
        &self,
        config: TftpConnectionConfig,
    ) -> Result<SessionId, SessionError> {
        let client = TftpClient::connect(&config).await?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.tftp_sessions.insert(id, Arc::new(client));
        Ok(id)
    }

    pub async fn tftp_download(
        &self,
        id: SessionId,
        remote_name: &str,
        local_path: &Path,
    ) -> Result<TftpTransferResult, SessionError> {
        let client = self
            .tftp_sessions
            .get(&id)
            .map(|e| Arc::clone(e.value()))
            .ok_or(SessionError::NotFound(id))?;
        client.download_file(remote_name, local_path).await
    }

    pub async fn tftp_upload(
        &self,
        id: SessionId,
        local_path: &Path,
        remote_name: &str,
    ) -> Result<TftpTransferResult, SessionError> {
        let client = self
            .tftp_sessions
            .get(&id)
            .map(|e| Arc::clone(e.value()))
            .ok_or(SessionError::NotFound(id))?;
        client.upload_file(local_path, remote_name).await
    }

    pub async fn create_db_session(
        &self,
        config: DbConnectionConfig,
    ) -> Result<DbSessionInfo, SessionError> {
        let client = DatabaseClient::connect(&config).await?;
        let info = DbSessionInfo {
            session_id: 0,
            engine: client.engine(),
            label: client.label().to_string(),
            database: client.database().to_string(),
            server_version: client.server_version().map(str::to_string),
        };
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.db_sessions.insert(id, Arc::new(client));
        Ok(DbSessionInfo {
            session_id: id,
            ..info
        })
    }

    pub async fn test_db_connection(
        config: DbConnectionConfig,
    ) -> Result<Option<String>, SessionError> {
        tokio::time::timeout(
            Duration::from_secs(10),
            DatabaseClient::test_connection(&config),
        )
        .await
        .map_err(|_| SessionError::Database("Database connection check timed out (10s)".into()))?
    }

    pub async fn db_execute_query(
        &self,
        id: SessionId,
        sql: &str,
    ) -> Result<DbQueryResult, SessionError> {
        let client = self
            .db_sessions
            .get(&id)
            .map(|e| Arc::clone(e.value()))
            .ok_or(SessionError::NotFound(id))?;
        client.execute_query(sql).await
    }

    fn get_ftp(&self, id: SessionId) -> Option<Arc<FtpClient>> {
        self.ftp_sessions.get(&id).map(|e| Arc::clone(e.value()))
    }

    async fn get_sftp(&self, id: SessionId) -> Result<Arc<SftpClient>, SessionError> {
        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        backend.sftp().await
    }

    pub async fn sftp_init(&self, id: SessionId) -> Result<SftpSessionInfo, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return Ok(ftp.session_info());
        }
        Ok(self.get_sftp(id).await?.session_info())
    }

    pub async fn sftp_list_dir(&self, id: SessionId, path: &str) -> Result<Vec<SftpEntry>, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.list_dir(path).await;
        }
        self.get_sftp(id).await?.list_dir(path).await
    }

    pub async fn sftp_read_file(&self, id: SessionId, path: &str) -> Result<Vec<u8>, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.read_file(path).await;
        }
        self.get_sftp(id).await?.read_file(path).await
    }

    pub async fn sftp_write_file(
        &self,
        id: SessionId,
        path: &str,
        data: &[u8],
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.write_file(path, data).await;
        }
        self.get_sftp(id).await?.write_file(path, data).await
    }

    pub async fn sftp_mkdir(&self, id: SessionId, path: &str) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.mkdir(path).await;
        }
        self.get_sftp(id).await?.mkdir(path).await
    }

    pub async fn sftp_remove(
        &self,
        id: SessionId,
        path: &str,
        is_dir: bool,
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.remove_recursive(path, is_dir).await;
        }
        self.get_sftp(id).await?.remove_recursive(path, is_dir).await
    }

    pub async fn sftp_rename(
        &self,
        id: SessionId,
        from: &str,
        to: &str,
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.rename(from, to).await;
        }
        self.get_sftp(id).await?.rename(from, to).await
    }

    pub async fn sftp_chmod(
        &self,
        id: SessionId,
        path: &str,
        mode: u32,
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.chmod(path, mode).await;
        }
        self.get_sftp(id).await?.chmod(path, mode).await
    }

    pub async fn sftp_download_to_path(
        &self,
        id: SessionId,
        remote_path: &str,
        local_path: &Path,
        is_dir: bool,
    ) -> Result<u64, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.download_to_local(remote_path, local_path, is_dir).await;
        }
        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        if let Ok(transfer_session) = backend.open_sftp_transfer_session().await {
            return stream_download_to_local(&transfer_session, remote_path, local_path, is_dir)
                .await;
        }
        backend
            .sftp()
            .await?
            .download_to_local(remote_path, local_path, is_dir)
            .await
    }

    pub async fn sftp_upload_from_path(
        &self,
        id: SessionId,
        local_path: &Path,
        remote_path: &str,
    ) -> Result<u64, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.upload_from_local(local_path, remote_path).await;
        }
        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        if let Ok(transfer_session) = backend.open_sftp_transfer_session().await {
            return stream_upload_from_path(&transfer_session, local_path, remote_path).await;
        }
        backend
            .sftp()
            .await?
            .upload_from_local(local_path, remote_path)
            .await
    }

    pub async fn sftp_upload_chunk_begin(
        &self,
        id: SessionId,
        remote_path: &str,
    ) -> Result<String, SessionError> {
        if self.ftp_sessions.contains_key(&id) {
            let transfer_id = Uuid::new_v4().to_string();
            let temp_path = std::env::temp_dir().join(format!("ptyloom-ftp-up-{transfer_id}.tmp"));
            let file = tokio::fs::File::create(&temp_path).await?;
            let state = ChunkedUploadState::Ftp {
                session_id: id,
                remote_path: normalize_remote_path_nfc(remote_path),
                temp_path,
                file,
            };
            self.active_uploads
                .insert(transfer_id.clone(), Arc::new(AsyncMutex::new(Some(state))));
            return Ok(transfer_id);
        }

        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        let upload = match backend.open_sftp_transfer_session().await {
            Ok(transfer_session) => {
                ActiveChunkedUpload::open_with_session(id, transfer_session, remote_path).await?
            }
            Err(_) => {
                let sftp = backend.sftp().await?;
                ActiveChunkedUpload::open_borrowed(id, sftp.session(), remote_path).await?
            }
        };
        let transfer_id = Uuid::new_v4().to_string();
        self.active_uploads.insert(
            transfer_id.clone(),
            Arc::new(AsyncMutex::new(Some(ChunkedUploadState::Sftp(upload)))),
        );
        Ok(transfer_id)
    }

    pub async fn sftp_upload_chunk_write(
        &self,
        transfer_id: &str,
        data: &[u8],
    ) -> Result<(), SessionError> {
        let holder = self
            .active_uploads
            .get(transfer_id)
            .map(|entry| Arc::clone(entry.value()))
            .ok_or_else(|| SessionError::Sftp("Upload transfer not found".into()))?;
        let mut guard = holder.lock().await;
        let upload = guard
            .as_mut()
            .ok_or_else(|| SessionError::Sftp("Upload transfer already completed".into()))?;
        upload.write_chunk(data).await
    }

    pub async fn sftp_upload_chunk_finish(&self, transfer_id: &str) -> Result<(), SessionError> {
        let (_, holder) = self
            .active_uploads
            .remove(transfer_id)
            .ok_or_else(|| SessionError::Sftp("Upload transfer not found".into()))?;
        let mut guard = holder.lock().await;
        if let Some(upload) = guard.take() {
            match upload {
                ChunkedUploadState::Sftp(sftp_upload) => sftp_upload.finish().await?,
                ChunkedUploadState::Ftp {
                    session_id,
                    remote_path,
                    temp_path,
                    mut file,
                } => {
                    file.flush().await?;
                    drop(file);
                    let res = match self.get_ftp(session_id) {
                        Some(ftp) => ftp.upload_from_local(&temp_path, &remote_path).await.map(|_| ()),
                        None => Err(SessionError::NotFound(session_id)),
                    };
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    res?;
                }
            }
        }
        Ok(())
    }

    pub fn sftp_upload_chunk_abort(&self, transfer_id: &str) {
        if let Some((_, holder)) = self.active_uploads.remove(transfer_id) {
            if let Ok(mut guard) = holder.try_lock() {
                if let Some(upload) = guard.take() {
                    upload.cleanup_temp();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;
    use tokio::sync::Mutex;

    struct MockBackend {
        writes: Mutex<Vec<Bytes>>,
        closed: AtomicBool,
    }

    impl MockBackend {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                writes: Mutex::new(Vec::new()),
                closed: AtomicBool::new(false),
            })
        }

        async fn take_writes(&self) -> Vec<Bytes> {
            let mut g = self.writes.lock().await;
            std::mem::take(&mut *g)
        }
    }

    #[async_trait]
    impl SessionBackend for MockBackend {
        async fn write(&self, data: Bytes) -> Result<(), SessionError> {
            if self.closed.load(Ordering::Acquire) {
                return Err(SessionError::Closed);
            }
            self.writes.lock().await.push(data);
            Ok(())
        }

        async fn resize(&self, _size: TerminalSize) -> Result<(), SessionError> {
            Ok(())
        }

        async fn close(&self) -> Result<(), SessionError> {
            self.closed.store(true, Ordering::Release);
            Ok(())
        }
    }

    #[tokio::test]
    async fn startup_command_sends_lines_with_cr_after_first_output() {
        let backend = MockBackend::new();
        let enc = Arc::new(RwLock::new(encoding_rs::UTF_8));
        let last_activity = Arc::new(AtomicU64::new(now_epoch_ms()));
        let notify = Arc::new(Notify::new());

        let _handle = spawn_startup_command_task(
            Arc::clone(&backend) as Arc<dyn SessionBackend>,
            enc,
            last_activity,
            Arc::clone(&notify),
            "su - testuser\nwhoami\n".into(),
        );

        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(backend.take_writes().await.is_empty());

        notify.notify_waiters();
        tokio::time::sleep(Duration::from_millis(650)).await;

        let writes = backend.take_writes().await;
        let combined: Vec<String> = writes
            .into_iter()
            .map(|b| String::from_utf8_lossy(&b).to_string())
            .collect();
        assert_eq!(combined, vec!["su - testuser\r", "whoami\r"]);
    }

    #[tokio::test]
    async fn keepalive_sends_enter_after_idle_and_cancels_on_close() {
        let backend = MockBackend::new();
        let enc = Arc::new(RwLock::new(encoding_rs::UTF_8));
        let last_activity = Arc::new(AtomicU64::new(now_epoch_ms().saturating_sub(1500)));

        let handle = spawn_keepalive_task(
            Arc::clone(&backend) as Arc<dyn SessionBackend>,
            enc,
            last_activity,
            1,
        );

        tokio::time::sleep(Duration::from_millis(700)).await;
        let writes = backend.take_writes().await;
        assert!(
            !writes.is_empty(),
            "Expected keepalive CR write after idle threshold"
        );
        assert_eq!(writes[0].as_ref(), b"\r");

        handle.abort();
        tokio::time::sleep(Duration::from_millis(200)).await;
        let _ = backend.take_writes().await;
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(backend.take_writes().await.is_empty());
    }

    #[test]
    fn resolve_effective_keepalive_prioritizes_session_over_global() {
        assert_eq!(SessionManager::resolve_effective_keepalive(Some(30), 10), 30);
        assert_eq!(SessionManager::resolve_effective_keepalive(Some(0), 10), 0);
        assert_eq!(SessionManager::resolve_effective_keepalive(None, 10), 10);
        assert_eq!(SessionManager::resolve_effective_keepalive(None, 0), 0);
    }

    #[tokio::test]
    async fn global_keepalive_update_affects_only_inheriting_sessions() {
        let manager = SessionManager::new();
        let inheriting_backend = MockBackend::new();
        let override_backend = MockBackend::new();

        let make_entry = |id: SessionId, backend: Arc<MockBackend>, uses_global: bool| {
            SessionEntry {
                info: SessionInfo {
                    id,
                    protocol: "ssh".into(),
                    label: format!("s-{id}"),
                },
                backend: backend as Arc<dyn SessionBackend>,
                flow: FlowController::new(),
                encoding: Arc::new(RwLock::new(encoding_rs::UTF_8)),
                last_activity_ms: Arc::new(AtomicU64::new(now_epoch_ms().saturating_sub(2000))),
                uses_global_keepalive: uses_global,
                keepalive_task: StdMutex::new(None),
                bg_tasks: Vec::new(),
            }
        };

        manager
            .sessions
            .insert(1, make_entry(1, Arc::clone(&inheriting_backend), true));
        manager
            .sessions
            .insert(2, make_entry(2, Arc::clone(&override_backend), false));

        manager.set_global_keepalive(1);
        tokio::time::sleep(Duration::from_millis(750)).await;

        assert!(
            !inheriting_backend.take_writes().await.is_empty(),
            "Inheriting session must receive keepalive after global setting update"
        );
        assert!(
            override_backend.take_writes().await.is_empty(),
            "Session with explicit override must not be overwritten by global keepalive"
        );

        manager.close_all().await;
    }

    #[tokio::test]
    async fn output_pump_exits_cleanly_when_sender_drops_allowing_eof_notification() {
        let (tx, rx) = mpsc::channel(4);
        let flow = FlowController::new();
        let seen = Arc::new(StdMutex::new(Vec::<Bytes>::new()));
        let seen_pump = Arc::clone(&seen);

        let handle = tokio::spawn(async move {
            run_output_pump(rx, flow, move |chunk| {
                let len = chunk.len();
                seen_pump.lock().unwrap().push(chunk);
                Some(len)
            })
            .await;
            seen.lock().unwrap().push(Bytes::new());
            seen.lock().unwrap().clone()
        });

        tx.send(Bytes::from_static(b"hello")).await.unwrap();
        drop(tx);

        let chunks = handle.await.unwrap();
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0], Bytes::from_static(b"hello"));
        assert!(chunks[1].is_empty());
    }

    #[tokio::test]
    async fn create_sftp_session_rejects_non_ssh_configs() {
        let manager = SessionManager::new();
        let err = manager
            .create_sftp_session(SessionConfig::LocalPty {
                shell: None,
                cwd: None,
                size: TerminalSize { cols: 80, rows: 24 },
                encoding: "utf-8".into(),
                startup_command: None,
                keepalive_interval_secs: None,
            })
            .await
            .unwrap_err();
        assert!(matches!(err, SessionError::Sftp(_)));
    }
}

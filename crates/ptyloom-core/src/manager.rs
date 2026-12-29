use crate::backend::{RemoteFileClient, SessionBackend, SessionError};
use crate::backends::{
    ftp::FtpClient,
    pty::PtyBackend,
    scp::ScpClient,
    sftp::{
        stream_download_to_local_with_progress, stream_upload_from_path_with_progress,
        ActiveChunkedUpload, TransferProgressCallback,
    },
    ssh::SshBackend,
    telnet::TelnetBackend,
};
use crate::encoding::{encode_input, resolve_encoding, StreamDecoder};
use crate::filename_norm::normalize_remote_path_nfc;
use crate::modem::{detect_zmodem_signature, xmodem, ymodem, zmodem, ModemChannel, ModemDirection, ModemProgress, ModemProtocol};
use crate::net::strip_ipv6_brackets;
use crate::stream::{run_output_pump, FlowController};
use bytes::Bytes;
use dashmap::DashMap;
use encoding_rs::Encoding;
use ptyloom_protocol::{
    DelayedSendProgressEvent, FtpConnectionConfig, SessionConfig, SessionId, SessionInfo,
    SessionTrafficStats, SftpEntry, SftpSessionInfo, TerminalSize,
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
    modem_intercept_tx: Arc<RwLock<Option<mpsc::Sender<Bytes>>>>,
    modem_cancel: Arc<AtomicBool>,
}

struct ModemInterceptGuard {
    slot: Arc<RwLock<Option<mpsc::Sender<Bytes>>>>,
}

impl Drop for ModemInterceptGuard {
    fn drop(&mut self) {
        let mut guard = self.slot.write().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }
}

enum ChunkedUploadState {
    Sftp(ActiveChunkedUpload),
    Ftp {
        session_id: SessionId,
        remote_path: String,
        temp_path: PathBuf,
        file: tokio::fs::File,
    },
    Scp {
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
            ChunkedUploadState::Ftp { session_id, .. }
            | ChunkedUploadState::Scp { session_id, .. } => *session_id,
        }
    }

    async fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), SessionError> {
        match self {
            ChunkedUploadState::Sftp(u) => u.write_chunk(bytes).await,
            ChunkedUploadState::Ftp { file, .. } | ChunkedUploadState::Scp { file, .. } => {
                file.write_all(bytes).await.map_err(Into::into)
            }
        }
    }

    fn cleanup_temp(&self) {
        match self {
            ChunkedUploadState::Ftp { temp_path, .. }
            | ChunkedUploadState::Scp { temp_path, .. } => {
                let _ = std::fs::remove_file(temp_path);
            }
            ChunkedUploadState::Sftp(_) => {}
        }
    }
}

/// Splits UTF-8 text into chunks respecting character boundaries and line breaks (`\r` / `\n`).
pub fn split_utf8_delayed_chunks(input: &str, max_chunk_bytes: usize) -> Vec<(String, bool)> {
    let limit = max_chunk_bytes.max(1);
    let mut chunks = Vec::new();
    let mut current = String::new();
    for ch in input.chars() {
        let ch_len = ch.len_utf8();
        if !current.is_empty() && current.len() + ch_len > limit {
            chunks.push((std::mem::take(&mut current), false));
        }
        current.push(ch);
        if ch == '\n' || ch == '\r' {
            chunks.push((std::mem::take(&mut current), true));
        }
    }
    if !current.is_empty() {
        chunks.push((current, false));
    }
    chunks
}

pub struct SessionManager {
    next_id: AtomicU32,
    global_keepalive_secs: AtomicU32,
    sessions: DashMap<SessionId, SessionEntry>,
    ftp_sessions: DashMap<SessionId, Arc<FtpClient>>,
    traffic_counters: DashMap<SessionId, (Arc<AtomicU64>, Arc<AtomicU64>)>,
    delayed_send_cancels: DashMap<SessionId, Arc<AtomicBool>>,
    active_uploads: DashMap<String, Arc<AsyncMutex<Option<ChunkedUploadState>>>>,
}

impl SessionManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            next_id: AtomicU32::new(1),
            global_keepalive_secs: AtomicU32::new(0),
            sessions: DashMap::new(),
            ftp_sessions: DashMap::new(),
            traffic_counters: DashMap::new(),
            delayed_send_cancels: DashMap::new(),
            active_uploads: DashMap::new(),
        })
    }

    fn ensure_traffic_pair(&self, id: SessionId) -> (Arc<AtomicU64>, Arc<AtomicU64>) {
        if let Some(existing) = self.traffic_counters.get(&id) {
            return (Arc::clone(&existing.0), Arc::clone(&existing.1));
        }
        let pair = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
        self.traffic_counters
            .insert(id, (Arc::clone(&pair.0), Arc::clone(&pair.1)));
        pair
    }

    pub fn add_tx_bytes(&self, id: SessionId, bytes: u64) {
        if bytes == 0 {
            return;
        }
        let (tx, _) = self.ensure_traffic_pair(id);
        tx.fetch_add(bytes, Ordering::Relaxed);
    }

    pub fn add_rx_bytes(&self, id: SessionId, bytes: u64) {
        if bytes == 0 {
            return;
        }
        let (_, rx) = self.ensure_traffic_pair(id);
        rx.fetch_add(bytes, Ordering::Relaxed);
    }

    pub fn get_session_traffic(&self, id: SessionId) -> SessionTrafficStats {
        match self.traffic_counters.get(&id) {
            Some(pair) => SessionTrafficStats {
                tx_bytes: pair.0.load(Ordering::Relaxed),
                rx_bytes: pair.1.load(Ordering::Relaxed),
            },
            None => SessionTrafficStats::default(),
        }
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
        self.create_session_with_modem_detect(config, on_output, |_| {})
            .await
    }

    pub async fn create_session_with_modem_detect<F, M>(
        &self,
        config: SessionConfig,
        on_output: F,
        mut on_modem_detect: M,
    ) -> Result<SessionId, SessionError>
    where
        F: FnMut(Bytes) -> bool + Send + 'static,
        M: FnMut(ModemDirection) + Send + 'static,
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
        let modem_intercept_tx: Arc<RwLock<Option<mpsc::Sender<Bytes>>>> =
            Arc::new(RwLock::new(None));
        let modem_cancel = Arc::new(AtomicBool::new(false));
        let (_tx_counter, rx_counter) = self.ensure_traffic_pair(id);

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

        let modem_intercept_reader = Arc::clone(&modem_intercept_tx);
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
                modem_intercept_tx,
                modem_cancel,
            },
        );

        let mut decoder = StreamDecoder::new(initial_enc);
        let enc_reader = Arc::clone(&enc_state);
        let mut last_modem_detect_ms: u64 = 0;
        tokio::spawn(async move {
            let on_output_cell = Arc::new(StdMutex::new(on_output));
            let on_output_pump = Arc::clone(&on_output_cell);
            run_output_pump(raw_rx, flow, move |chunk| {
                rx_counter.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                activity_reader.store(now_epoch_ms(), Ordering::Release);
                if let Some(intercept_tx) = modem_intercept_reader
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
                {
                    let len = chunk.len();
                    let _ = intercept_tx.try_send(chunk);
                    return Some(len);
                }
                if let Some(direction) = detect_zmodem_signature(&chunk) {
                    let now = now_epoch_ms();
                    if now.saturating_sub(last_modem_detect_ms) >= 3000 {
                        last_modem_detect_ms = now;
                        on_modem_detect(direction);
                    }
                }
                let target_enc = *enc_reader.read().unwrap_or_else(|e| e.into_inner());
                decoder.set_encoding(target_enc);
                let decoded = decoder.decode_chunk(chunk);
                if decoded.is_empty() {
                    return Some(0);
                }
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
                modem_intercept_tx: Arc::new(RwLock::new(None)),
                modem_cancel: Arc::new(AtomicBool::new(false)),
            },
        );
        self.ensure_traffic_pair(id);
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
                    let bare = strip_ipv6_brackets(&cfg.host);
                    tokio::net::TcpStream::connect((bare, cfg.port))
                        .await
                        .map(|_| ())
                        .map_err(|e| SessionError::Telnet(e.to_string()))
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
        self.add_tx_bytes(id, wire.len() as u64);
        backend.write(wire).await
    }

    pub async fn write_delayed<F>(
        &self,
        id: SessionId,
        text: &str,
        chunk_size: usize,
        chunk_delay_ms: u64,
        line_delay_ms: u64,
        transfer_id: String,
        mut on_progress: F,
    ) -> Result<(), SessionError>
    where
        F: FnMut(DelayedSendProgressEvent) + Send,
    {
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

        let cancel = Arc::new(AtomicBool::new(false));
        if let Some(prev) = self.delayed_send_cancels.insert(id, Arc::clone(&cancel)) {
            prev.store(true, Ordering::Release);
        }

        let chunks = split_utf8_delayed_chunks(text, chunk_size);
        let total_bytes = text.len() as u64;
        let mut sent_bytes: u64 = 0;

        on_progress(DelayedSendProgressEvent {
            session_id: id,
            transfer_id: transfer_id.clone(),
            sent_bytes: 0,
            total_bytes,
            status: "running".into(),
        });

        let mut cancelled = false;
        for (idx, (chunk, ends_with_newline)) in chunks.iter().enumerate() {
            if cancel.load(Ordering::Acquire) {
                cancelled = true;
                break;
            }
            let wire = encode_input(enc, Bytes::copy_from_slice(chunk.as_bytes()));
            let wire_len = wire.len() as u64;
            backend.write(wire).await?;
            self.add_tx_bytes(id, wire_len);
            last_activity.store(now_epoch_ms(), Ordering::Release);
            sent_bytes += chunk.len() as u64;
            on_progress(DelayedSendProgressEvent {
                session_id: id,
                transfer_id: transfer_id.clone(),
                sent_bytes,
                total_bytes,
                status: "running".into(),
            });
            if idx + 1 < chunks.len() {
                let delay_ms = if *ends_with_newline {
                    line_delay_ms
                } else {
                    chunk_delay_ms
                };
                if delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                }
            }
        }

        self.delayed_send_cancels.remove(&id);
        on_progress(DelayedSendProgressEvent {
            session_id: id,
            transfer_id,
            sent_bytes,
            total_bytes,
            status: if cancelled { "cancelled" } else { "completed" }.into(),
        });
        Ok(())
    }

    pub fn cancel_delayed_write(&self, id: SessionId) {
        if let Some(flag) = self.delayed_send_cancels.get(&id) {
            flag.store(true, Ordering::Release);
        }
    }

    pub fn modem_cancel(&self, id: SessionId) {
        if let Some(entry) = self.sessions.get(&id) {
            entry.modem_cancel.store(true, Ordering::Release);
        }
    }

    pub async fn modem_send_files<F>(
        &self,
        id: SessionId,
        protocol: ModemProtocol,
        local_paths: Vec<PathBuf>,
        mut on_progress: F,
    ) -> Result<u64, SessionError>
    where
        F: FnMut(ModemProgress) + Send,
    {
        if local_paths.is_empty() {
            return Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "No files selected for transfer",
            )));
        }
        let (backend, intercept_slot, cancel_flag, tx_counter, rx_counter) = {
            let entry = self.sessions.get(&id).ok_or(SessionError::NotFound(id))?;
            let (tx, rx) = self.ensure_traffic_pair(id);
            (
                Arc::clone(&entry.backend),
                Arc::clone(&entry.modem_intercept_tx),
                Arc::clone(&entry.modem_cancel),
                tx,
                rx,
            )
        };
        let _ = rx_counter;
        cancel_flag.store(false, Ordering::Release);
        let (rx_tx, rx_rx) = mpsc::channel::<Bytes>(256);
        {
            let mut slot = intercept_slot.write().unwrap_or_else(|e| e.into_inner());
            *slot = Some(rx_tx);
        }
        let _guard = ModemInterceptGuard {
            slot: intercept_slot,
        };
        let mut ch = ModemChannel::new(rx_rx, cancel_flag, move |bytes| {
            let b = Arc::clone(&backend);
            let tx_c = Arc::clone(&tx_counter);
            Box::pin(async move {
                let len = bytes.len() as u64;
                b.write(bytes).await?;
                tx_c.fetch_add(len, Ordering::Relaxed);
                Ok(())
            })
        });

        match protocol {
            ModemProtocol::Xmodem => xmodem::send_file(&mut ch, &local_paths[0], &mut on_progress).await,
            ModemProtocol::Ymodem => ymodem::send_files(&mut ch, &local_paths, &mut on_progress).await,
            ModemProtocol::Zmodem => zmodem::send_files(&mut ch, &local_paths, &mut on_progress).await,
        }
    }

    pub async fn modem_receive_files<F>(
        &self,
        id: SessionId,
        protocol: ModemProtocol,
        target_path: PathBuf,
        mut on_progress: F,
    ) -> Result<u64, SessionError>
    where
        F: FnMut(ModemProgress) + Send,
    {
        let (backend, intercept_slot, cancel_flag, tx_counter) = {
            let entry = self.sessions.get(&id).ok_or(SessionError::NotFound(id))?;
            let (tx, _) = self.ensure_traffic_pair(id);
            (
                Arc::clone(&entry.backend),
                Arc::clone(&entry.modem_intercept_tx),
                Arc::clone(&entry.modem_cancel),
                tx,
            )
        };
        cancel_flag.store(false, Ordering::Release);
        let (rx_tx, rx_rx) = mpsc::channel::<Bytes>(256);
        {
            let mut slot = intercept_slot.write().unwrap_or_else(|e| e.into_inner());
            *slot = Some(rx_tx);
        }
        let _guard = ModemInterceptGuard {
            slot: intercept_slot,
        };
        let mut ch = ModemChannel::new(rx_rx, cancel_flag, move |bytes| {
            let b = Arc::clone(&backend);
            let tx_c = Arc::clone(&tx_counter);
            Box::pin(async move {
                let len = bytes.len() as u64;
                b.write(bytes).await?;
                tx_c.fetch_add(len, Ordering::Relaxed);
                Ok(())
            })
        });

        match protocol {
            ModemProtocol::Xmodem => xmodem::receive_file(&mut ch, &target_path, &mut on_progress).await,
            ModemProtocol::Ymodem => {
                let files = ymodem::receive_files(&mut ch, &target_path, &mut on_progress).await?;
                let mut total = 0u64;
                for f in files {
                    total += tokio::fs::metadata(f).await.map(|m| m.len()).unwrap_or(0);
                }
                Ok(total)
            }
            ModemProtocol::Zmodem => {
                let files = zmodem::receive_files(&mut ch, &target_path, &mut on_progress).await?;
                let mut total = 0u64;
                for f in files {
                    total += tokio::fs::metadata(f).await.map(|m| m.len()).unwrap_or(0);
                }
                Ok(total)
            }
        }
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
                self.add_tx_bytes(id, payload.len() as u64);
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

        if let Some(flag) = self.delayed_send_cancels.remove(&id) {
            flag.1.store(true, Ordering::Release);
        }
        self.traffic_counters.remove(&id);
        if let Some((_, ftp)) = self.ftp_sessions.remove(&id) {
            let _ = ftp.close().await;
        }

        if let Some((_, entry)) = self.sessions.remove(&id) {
            entry.modem_cancel.store(true, Ordering::Release);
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

    fn get_ftp(&self, id: SessionId) -> Option<Arc<FtpClient>> {
        self.ftp_sessions.get(&id).map(|e| Arc::clone(e.value()))
    }

    async fn get_remote_file_client(&self, id: SessionId) -> Result<RemoteFileClient, SessionError> {
        let backend = self
            .sessions
            .get(&id)
            .map(|e| Arc::clone(&e.backend))
            .ok_or(SessionError::NotFound(id))?;
        backend.remote_file_client().await
    }

    pub async fn sftp_init(&self, id: SessionId) -> Result<SftpSessionInfo, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return Ok(ftp.session_info());
        }
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => Ok(sftp.session_info()),
            RemoteFileClient::Scp(scp) => Ok(scp.session_info()),
        }
    }

    pub async fn sftp_list_dir(&self, id: SessionId, path: &str) -> Result<Vec<SftpEntry>, SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.list_dir(path).await;
        }
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => sftp.list_dir(path).await,
            RemoteFileClient::Scp(scp) => scp.list_dir(path).await,
        }
    }

    pub async fn sftp_read_file(&self, id: SessionId, path: &str) -> Result<Vec<u8>, SessionError> {
        let bytes = if let Some(ftp) = self.get_ftp(id) {
            ftp.read_file(path).await?
        } else {
            match self.get_remote_file_client(id).await? {
                RemoteFileClient::Sftp(sftp) => sftp.read_file(path).await?,
                RemoteFileClient::Scp(scp) => scp.read_file(path).await?,
            }
        };
        self.add_rx_bytes(id, bytes.len() as u64);
        Ok(bytes)
    }

    pub async fn sftp_write_file(
        &self,
        id: SessionId,
        path: &str,
        data: &[u8],
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            ftp.write_file(path, data).await?;
        } else {
            match self.get_remote_file_client(id).await? {
                RemoteFileClient::Sftp(sftp) => sftp.write_file(path, data).await?,
                RemoteFileClient::Scp(scp) => scp.write_file(path, data).await?,
            }
        }
        self.add_tx_bytes(id, data.len() as u64);
        Ok(())
    }

    pub async fn sftp_mkdir(&self, id: SessionId, path: &str) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.mkdir(path).await;
        }
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => sftp.mkdir(path).await,
            RemoteFileClient::Scp(scp) => scp.mkdir(path).await,
        }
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
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => sftp.remove_recursive(path, is_dir).await,
            RemoteFileClient::Scp(scp) => scp.remove_recursive(path, is_dir).await,
        }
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
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => sftp.rename(from, to).await,
            RemoteFileClient::Scp(scp) => scp.rename(from, to).await,
        }
    }

    pub async fn sftp_chmod(
        &self,
        id: SessionId,
        path: &str,
        mode: u32,
        recursive_mode: Option<ptyloom_protocol::ChmodRecursiveMode>,
    ) -> Result<(), SessionError> {
        if let Some(ftp) = self.get_ftp(id) {
            return ftp.chmod(path, mode, recursive_mode).await;
        }
        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Sftp(sftp) => sftp.chmod(path, mode, recursive_mode).await,
            RemoteFileClient::Scp(scp) => scp.chmod(path, mode, recursive_mode).await,
        }
    }

    pub async fn sftp_download_to_path(
        &self,
        id: SessionId,
        remote_path: &str,
        local_path: &Path,
        is_dir: bool,
    ) -> Result<u64, SessionError> {
        self.sftp_download_to_path_with_progress(id, remote_path, local_path, is_dir, 0, None)
            .await
    }

    pub async fn sftp_download_to_path_with_progress(
        &self,
        id: SessionId,
        remote_path: &str,
        local_path: &Path,
        is_dir: bool,
        expected_total: u64,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<u64, SessionError> {
        let downloaded = if let Some(ftp) = self.get_ftp(id) {
            ftp.download_to_local_with_progress(
                remote_path,
                local_path,
                is_dir,
                expected_total,
                on_progress,
            )
            .await?
        } else {
            match self.get_remote_file_client(id).await? {
                RemoteFileClient::Scp(scp) => {
                    scp.download_to_local_with_progress(
                        remote_path,
                        local_path,
                        is_dir,
                        expected_total,
                        on_progress,
                    )
                    .await?
                }
                RemoteFileClient::Sftp(sftp) => {
                    let backend = self
                        .sessions
                        .get(&id)
                        .map(|e| Arc::clone(&e.backend))
                        .ok_or(SessionError::NotFound(id))?;
                    if let Ok(transfer_session) = backend.open_sftp_transfer_session().await {
                        stream_download_to_local_with_progress(
                            &transfer_session,
                            remote_path,
                            local_path,
                            is_dir,
                            expected_total,
                            on_progress,
                        )
                        .await?
                    } else {
                        sftp.download_to_local_with_progress(
                            remote_path,
                            local_path,
                            is_dir,
                            expected_total,
                            on_progress,
                        )
                        .await?
                    }
                }
            }
        };
        self.add_rx_bytes(id, downloaded);
        Ok(downloaded)
    }

    pub async fn sftp_upload_from_path(
        &self,
        id: SessionId,
        local_path: &Path,
        remote_path: &str,
    ) -> Result<u64, SessionError> {
        self.sftp_upload_from_path_with_progress(id, local_path, remote_path, None)
            .await
    }

    pub async fn sftp_upload_from_path_with_progress(
        &self,
        id: SessionId,
        local_path: &Path,
        remote_path: &str,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<u64, SessionError> {
        let uploaded = if let Some(ftp) = self.get_ftp(id) {
            ftp.upload_from_local_with_progress(local_path, remote_path, on_progress)
                .await?
        } else {
            match self.get_remote_file_client(id).await? {
                RemoteFileClient::Scp(scp) => {
                    scp.upload_from_local_with_progress(local_path, remote_path, on_progress)
                        .await?
                }
                RemoteFileClient::Sftp(sftp) => {
                    let backend = self
                        .sessions
                        .get(&id)
                        .map(|e| Arc::clone(&e.backend))
                        .ok_or(SessionError::NotFound(id))?;
                    if let Ok(transfer_session) = backend.open_sftp_transfer_session().await {
                        stream_upload_from_path_with_progress(
                            &transfer_session,
                            local_path,
                            remote_path,
                            on_progress,
                        )
                        .await?
                    } else {
                        sftp.upload_from_local_with_progress(local_path, remote_path, on_progress)
                            .await?
                    }
                }
            }
        };
        self.add_tx_bytes(id, uploaded);
        Ok(uploaded)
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

        match self.get_remote_file_client(id).await? {
            RemoteFileClient::Scp(_) => {
                let transfer_id = Uuid::new_v4().to_string();
                let temp_path =
                    std::env::temp_dir().join(format!("ptyloom-scp-up-{transfer_id}.tmp"));
                let file = tokio::fs::File::create(&temp_path).await?;
                let state = ChunkedUploadState::Scp {
                    session_id: id,
                    remote_path: normalize_remote_path_nfc(remote_path),
                    temp_path,
                    file,
                };
                self.active_uploads
                    .insert(transfer_id.clone(), Arc::new(AsyncMutex::new(Some(state))));
                Ok(transfer_id)
            }
            RemoteFileClient::Sftp(sftp) => {
                let backend = self
                    .sessions
                    .get(&id)
                    .map(|e| Arc::clone(&e.backend))
                    .ok_or(SessionError::NotFound(id))?;
                let upload = match backend.open_sftp_transfer_session().await {
                    Ok(transfer_session) => {
                        ActiveChunkedUpload::open_with_session(id, transfer_session, remote_path)
                            .await?
                    }
                    Err(_) => {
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
        }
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
        let sid = upload.session_id();
        upload.write_chunk(data).await?;
        self.add_tx_bytes(sid, data.len() as u64);
        Ok(())
    }

    pub async fn sftp_upload_chunk_finish(&self, transfer_id: &str) -> Result<(), SessionError> {
        self.sftp_upload_chunk_finish_with_progress(transfer_id, None)
            .await
    }

    pub async fn sftp_upload_chunk_finish_with_progress(
        &self,
        transfer_id: &str,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<(), SessionError> {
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
                        Some(ftp) => ftp
                            .upload_from_local_with_progress(&temp_path, &remote_path, on_progress)
                            .await
                            .map(|_| ()),
                        None => Err(SessionError::NotFound(session_id)),
                    };
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    res?;
                }
                ChunkedUploadState::Scp {
                    session_id,
                    remote_path,
                    temp_path,
                    mut file,
                } => {
                    file.flush().await?;
                    drop(file);
                    let scp: Arc<ScpClient> = match self.get_remote_file_client(session_id).await {
                        Ok(RemoteFileClient::Scp(client)) => client,
                        Ok(RemoteFileClient::Sftp(_)) => {
                            let _ = tokio::fs::remove_file(&temp_path).await;
                            return Err(SessionError::Sftp("Unexpected SFTP client for SCP upload".into()));
                        }
                        Err(e) => {
                            let _ = tokio::fs::remove_file(&temp_path).await;
                            return Err(e);
                        }
                    };
                    let res = scp
                        .upload_from_local_with_progress(&temp_path, &remote_path, on_progress)
                        .await
                        .map(|_| ());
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
                modem_intercept_tx: Arc::new(RwLock::new(None)),
                modem_cancel: Arc::new(AtomicBool::new(false)),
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

    #[test]
    fn split_utf8_delayed_chunks_preserves_multibyte_chars_and_newlines() {
        let input = "가나다라마바\nhello\rworld";
        let chunks = split_utf8_delayed_chunks(input, 5);
        let joined: String = chunks.iter().map(|(s, _)| s.as_str()).collect();
        assert_eq!(joined, input);
        assert!(chunks.iter().any(|(s, nl)| s.ends_with('\n') && *nl));
        assert!(chunks.iter().any(|(s, nl)| s.ends_with('\r') && *nl));
        for (s, _) in &chunks {
            assert!(s.len() <= 5 || s.chars().count() == 1);
        }
    }

    #[tokio::test]
    async fn delayed_write_tracks_traffic_and_supports_cancellation() {
        let manager = SessionManager::new();
        let backend = MockBackend::new();
        manager.sessions.insert(
            7,
            SessionEntry {
                info: SessionInfo {
                    id: 7,
                    protocol: "ssh".into(),
                    label: "delayed-test".into(),
                },
                backend: Arc::clone(&backend) as Arc<dyn SessionBackend>,
                flow: FlowController::new(),
                encoding: Arc::new(RwLock::new(encoding_rs::UTF_8)),
                last_activity_ms: Arc::new(AtomicU64::new(now_epoch_ms())),
                uses_global_keepalive: false,
                keepalive_task: StdMutex::new(None),
                bg_tasks: Vec::new(),
                modem_intercept_tx: Arc::new(RwLock::new(None)),
                modem_cancel: Arc::new(AtomicBool::new(false)),
            },
        );
        let events = Arc::new(StdMutex::new(Vec::<String>::new()));
        let ev_c = Arc::clone(&events);
        manager
            .write_delayed(7, "abc\ndef", 2, 1, 1, "t1".into(), move |ev| {
                ev_c.lock().unwrap().push(ev.status);
            })
            .await
            .unwrap();
        let traffic = manager.get_session_traffic(7);
        assert_eq!(traffic.tx_bytes, 7);
        assert_eq!(events.lock().unwrap().last().map(String::as_str), Some("completed"));
        let sent: String = backend
            .take_writes()
            .await
            .into_iter()
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .collect();
        assert_eq!(sent, "abc\ndef");

        manager.close(7).await.unwrap();
        assert_eq!(manager.get_session_traffic(7).tx_bytes, 0);
    }
}

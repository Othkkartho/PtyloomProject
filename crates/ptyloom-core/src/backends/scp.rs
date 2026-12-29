use crate::backend::SessionError;
use crate::backends::sftp::{
    compute_local_path_size, detect_remote_os, join_remote_path, TransferProgressCallback,
    TRANSFER_PROGRESS_INTERVAL,
};
use crate::backends::ssh::SshClientHandler;
use crate::filename_norm::{normalize_local_target_path, normalize_nfc, normalize_remote_path_nfc};
use ptyloom_protocol::{ChmodRecursiveMode, RemoteOsKind, SftpEntry, SftpSessionInfo};
use russh::{client, ChannelMsg};
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SCP_CHUNK_SIZE: usize = 64 * 1024;
const EXEC_TIMEOUT: Duration = Duration::from_secs(15);

/// Escapes an arbitrary argument safely for POSIX `/bin/sh`.
pub fn shell_escape(arg: &str) -> String {
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('\'');
    for ch in arg.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

/// Converts a POSIX permission string such as `drwxr-xr-x` into octal mode bits.
pub fn parse_posix_mode(perms: &str) -> Option<u32> {
    let bytes = perms.as_bytes();
    if bytes.len() < 10 {
        return None;
    }
    let mut mode: u32 = 0;
    if bytes[1] == b'r' {
        mode |= 0o400;
    }
    if bytes[2] == b'w' {
        mode |= 0o200;
    }
    match bytes[3] {
        b'x' => mode |= 0o100,
        b's' => mode |= 0o4100,
        b'S' => mode |= 0o4000,
        _ => {}
    }
    if bytes[4] == b'r' {
        mode |= 0o040;
    }
    if bytes[5] == b'w' {
        mode |= 0o020;
    }
    match bytes[6] {
        b'x' => mode |= 0o010,
        b's' => mode |= 0o2010,
        b'S' => mode |= 0o2000,
        _ => {}
    }
    if bytes[7] == b'r' {
        mode |= 0o004;
    }
    if bytes[8] == b'w' {
        mode |= 0o002;
    }
    match bytes[9] {
        b'x' => mode |= 0o001,
        b't' => mode |= 0o1001,
        b'T' => mode |= 0o1000,
        _ => {}
    }
    Some(mode)
}

fn parse_iso_datetime(date_str: &str, time_str: &str) -> Option<u64> {
    let mut d = date_str.split('-');
    let year: i64 = d.next()?.parse().ok()?;
    let month: i64 = d.next()?.parse().ok()?;
    let day: i64 = d.next()?.parse().ok()?;
    let time_main = time_str.split('.').next().unwrap_or(time_str);
    let mut t = time_main.split(':');
    let hour: i64 = t.next()?.parse().ok()?;
    let min: i64 = t.next()?.parse().ok()?;
    let sec: i64 = t.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    // Howard Hinnant civil-from-days inverted (UTC approximation when offset omitted)
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * m + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + hour * 3_600 + min * 60 + sec;
    u64::try_from(secs).ok()
}

/// Parses a single `ls -la` or `ls -la --full-time` line into an `SftpEntry`.
pub fn parse_ls_line(line: &str, parent_dir: &str) -> Option<SftpEntry> {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    if trimmed.is_empty() || trimmed.starts_with("total ") {
        return None;
    }
    let first_byte = *trimmed.as_bytes().first()?;
    if !matches!(first_byte, b'-' | b'd' | b'l' | b'b' | b'c' | b'p' | b's') {
        return None;
    }

    // Split whitespace while keeping exact byte offset of the filename field
    let mut tokens: Vec<(usize, usize, &str)> = Vec::with_capacity(12);
    let mut in_ws = true;
    let mut start = 0;
    for (idx, ch) in trimmed.char_indices() {
        if ch.is_ascii_whitespace() {
            if !in_ws {
                tokens.push((start, idx, &trimmed[start..idx]));
                in_ws = true;
            }
        } else if in_ws {
            start = idx;
            in_ws = false;
        }
    }
    if !in_ws {
        tokens.push((start, trimmed.len(), &trimmed[start..]));
    }
    if tokens.len() < 8 {
        return None;
    }

    let perms_str = tokens[0].2;
    let is_dir = perms_str.starts_with('d');
    let is_symlink = perms_str.starts_with('l');
    let permissions = parse_posix_mode(perms_str);
    let owner = Some(tokens[2].2.to_string());
    let group = Some(tokens[3].2.to_string());
    let size = tokens[4].2.parse::<u64>().unwrap_or(0);

    // Detect GNU `--full-time` (`YYYY-MM-DD HH:MM:SS.nnnn +0000 name`) vs standard `Mon DD HH:MM name`
    let (name_start, modified) = if tokens.len() >= 9
        && tokens[5].2.len() == 10
        && tokens[5].2.as_bytes().get(4) == Some(&b'-')
        && tokens[5].2.as_bytes().get(7) == Some(&b'-')
        && tokens[6].2.contains(':')
    {
        let ts = parse_iso_datetime(tokens[5].2, tokens[6].2);
        // Check whether token 7 is a timezone offset (e.g. +0000 / -0500 / +09:00)
        let name_tok_idx = if tokens[7].2.starts_with('+') || tokens[7].2.starts_with('-') {
            8
        } else {
            7
        };
        (tokens.get(name_tok_idx)?.0, ts)
    } else if tokens.len() >= 9 {
        (tokens[8].0, None)
    } else {
        (tokens[7].0, None)
    };

    let raw_name_field = &trimmed[name_start..];
    let raw_name = if is_symlink {
        raw_name_field
            .split_once(" -> ")
            .map(|(lhs, _)| lhs)
            .unwrap_or(raw_name_field)
    } else {
        raw_name_field
    };
    if raw_name.is_empty() || raw_name == "." || raw_name == ".." {
        return None;
    }

    let name = normalize_nfc(raw_name);
    let path = join_remote_path(parent_dir, raw_name);
    Some(SftpEntry {
        name,
        path,
        is_dir,
        is_symlink,
        size: if is_dir { 0 } else { size },
        modified,
        permissions,
        owner,
        group,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScpControlMsg {
    File { mode: u32, size: u64, name: String },
    Dir { mode: u32, name: String },
    EndDir,
    Time,
}

/// Parses an SCP protocol control header line (`Cmode size name`, `Dmode 0 name`, `E`, `T...`).
pub fn parse_scp_header(line: &str) -> Result<ScpControlMsg, SessionError> {
    let clean = line.trim_end_matches(['\r', '\n']);
    let mut chars = clean.chars();
    let kind = chars
        .next()
        .ok_or_else(|| SessionError::Sftp("Empty SCP header".into()))?;
    let rest = chars.as_str();
    match kind {
        'E' => Ok(ScpControlMsg::EndDir),
        'T' => Ok(ScpControlMsg::Time),
        'C' => {
            let (mode_str, after_mode) = rest
                .split_once(' ')
                .ok_or_else(|| SessionError::Sftp(format!("Malformed SCP C header: {clean}")))?;
            let (size_str, name) = after_mode
                .split_once(' ')
                .ok_or_else(|| SessionError::Sftp(format!("Malformed SCP C header: {clean}")))?;
            let mode = u32::from_str_radix(mode_str, 8).unwrap_or(0o644);
            let size = size_str
                .parse::<u64>()
                .map_err(|_| SessionError::Sftp(format!("Invalid SCP file size: {size_str}")))?;
            Ok(ScpControlMsg::File {
                mode,
                size,
                name: name.to_string(),
            })
        }
        'D' => {
            let (mode_str, after_mode) = rest
                .split_once(' ')
                .ok_or_else(|| SessionError::Sftp(format!("Malformed SCP D header: {clean}")))?;
            let (_, name) = after_mode
                .split_once(' ')
                .ok_or_else(|| SessionError::Sftp(format!("Malformed SCP D header: {clean}")))?;
            let mode = u32::from_str_radix(mode_str, 8).unwrap_or(0o755);
            Ok(ScpControlMsg::Dir {
                mode,
                name: name.to_string(),
            })
        }
        other => Err(SessionError::Sftp(format!(
            "Unexpected SCP header opcode '{other}': {clean}"
        ))),
    }
}

fn split_remote_parent_and_name(remote_path: &str) -> (String, String) {
    let trimmed = remote_path.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed == "/" {
        return ("/".into(), String::new());
    }
    match trimmed.rsplit_once('/') {
        Some(("", name)) => ("/".into(), name.to_string()),
        Some((parent, name)) => (parent.to_string(), name.to_string()),
        None => (".".into(), trimmed.to_string()),
    }
}

async fn read_scp_ack<R: tokio::io::AsyncRead + Unpin>(reader: &mut R) -> Result<(), SessionError> {
    let mut b = [0u8; 1];
    reader
        .read_exact(&mut b)
        .await
        .map_err(|e| SessionError::Sftp(format!("SCP ACK read failed: {e}")))?;
    match b[0] {
        0 => Ok(()),
        1 | 2 => {
            let mut msg = Vec::new();
            let mut ch = [0u8; 1];
            while reader.read_exact(&mut ch).await.is_ok() {
                if ch[0] == b'\n' {
                    break;
                }
                msg.push(ch[0]);
                if msg.len() > 4096 {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&msg).trim().to_string();
            Err(SessionError::Sftp(if text.is_empty() {
                format!("SCP remote error (code {})", b[0])
            } else {
                format!("SCP error: {text}")
            }))
        }
        other => Err(SessionError::Sftp(format!(
            "Unexpected SCP ACK byte: 0x{other:02x}"
        ))),
    }
}

async fn read_scp_line<R: tokio::io::AsyncRead + Unpin>(
    reader: &mut R,
) -> Result<Option<String>, SessionError> {
    let mut first = [0u8; 1];
    match reader.read(&mut first).await {
        Ok(0) => return Ok(None),
        Ok(_) => {}
        Err(e) => return Err(SessionError::Sftp(format!("SCP read failed: {e}"))),
    }
    if first[0] == 1 || first[0] == 2 {
        let mut msg = Vec::new();
        let mut ch = [0u8; 1];
        while reader.read_exact(&mut ch).await.is_ok() {
            if ch[0] == b'\n' {
                break;
            }
            msg.push(ch[0]);
            if msg.len() > 4096 {
                break;
            }
        }
        let text = String::from_utf8_lossy(&msg).trim().to_string();
        return Err(SessionError::Sftp(if text.is_empty() {
            format!("SCP remote error (code {})", first[0])
        } else {
            format!("SCP error: {text}")
        }));
    }
    let mut line = vec![first[0]];
    if first[0] == b'\n' {
        return Ok(Some(String::new()));
    }
    let mut ch = [0u8; 1];
    loop {
        reader
            .read_exact(&mut ch)
            .await
            .map_err(|e| SessionError::Sftp(format!("SCP header read failed: {e}")))?;
        if ch[0] == b'\n' {
            break;
        }
        line.push(ch[0]);
        if line.len() > 16384 {
            return Err(SessionError::Sftp("SCP header line too long".into()));
        }
    }
    Ok(Some(String::from_utf8_lossy(&line).into_owned()))
}

pub struct ScpClient {
    handle: Arc<client::Handle<SshClientHandler>>,
    home_dir: String,
    remote_os: RemoteOsKind,
    last_path: RwLock<Option<String>>,
}

impl ScpClient {
    pub async fn connect(handle: Arc<client::Handle<SshClientHandler>>) -> Result<Self, SessionError> {
        let tmp = Self {
            handle,
            home_dir: ".".into(),
            remote_os: RemoteOsKind::Unknown,
            last_path: RwLock::new(None),
        };
        let pwd = tmp
            .exec_command("pwd")
            .await
            .map(|(out, _)| out.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "/".into());
        let uname = tmp
            .exec_command("uname -s")
            .await
            .map(|(out, _)| out.trim().to_string());
        let remote_os = detect_remote_os(&pwd, uname.as_deref());
        // Verify scp binary or exec works cleanly
        if tmp.exec_command("command -v scp").await.is_none() {
            return Err(SessionError::Sftp(
                "Neither SFTP subsystem nor SCP command is available on this server.".into(),
            ));
        }
        Ok(Self {
            handle: tmp.handle,
            home_dir: pwd,
            remote_os,
            last_path: RwLock::new(None),
        })
    }

    async fn exec_command(&self, command: &str) -> Option<(String, Option<u32>)> {
        let mut channel = self.handle.channel_open_session().await.ok()?;
        channel.exec(true, command).await.ok()?;
        let mut out = Vec::new();
        let mut exit_status: Option<u32> = None;
        let res = tokio::time::timeout(EXEC_TIMEOUT, async {
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => out.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status: code } => exit_status = Some(code),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
        })
        .await;
        let _ = channel.close().await;
        if res.is_err() && out.is_empty() {
            return None;
        }
        Some((String::from_utf8_lossy(&out).into_owned(), exit_status))
    }

    async fn exec_checked(&self, command: &str) -> Result<String, SessionError> {
        let mut channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        channel
            .exec(true, command)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        let mut out = Vec::new();
        let mut err = Vec::new();
        let mut exit_status: Option<u32> = None;
        let res = tokio::time::timeout(EXEC_TIMEOUT, async {
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => out.extend_from_slice(&data),
                    ChannelMsg::ExtendedData { data, .. } => err.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status: code } => exit_status = Some(code),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
        })
        .await;
        let _ = channel.close().await;
        if res.is_err() {
            return Err(SessionError::Sftp(format!("SCP command timed out: {command}")));
        }
        if exit_status.unwrap_or(0) != 0 {
            let stderr_text = String::from_utf8_lossy(&err).trim().to_string();
            let stdout_text = String::from_utf8_lossy(&out).trim().to_string();
            let detail = if !stderr_text.is_empty() {
                stderr_text
            } else if !stdout_text.is_empty() {
                stdout_text
            } else {
                format!("exit code {}", exit_status.unwrap_or(1))
            };
            return Err(SessionError::Sftp(format!("SCP error: {detail}")));
        }
        Ok(String::from_utf8_lossy(&out).into_owned())
    }

    pub fn last_path(&self) -> Option<String> {
        self.last_path
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn set_last_path(&self, path: String) {
        let mut guard = self.last_path.write().unwrap_or_else(|e| e.into_inner());
        *guard = Some(path);
    }

    pub fn session_info(&self) -> SftpSessionInfo {
        SftpSessionInfo {
            home_dir: self.home_dir.clone(),
            remote_os: self.remote_os,
            last_path: self.last_path(),
            supports_chmod: self.remote_os != RemoteOsKind::Windows,
            protocol_mode: "scp".into(),
        }
    }

    pub async fn list_dir(&self, path: &str) -> Result<Vec<SftpEntry>, SessionError> {
        let trimmed = path.trim();
        let target = if trimmed.is_empty() || trimmed == "." {
            self.home_dir.as_str()
        } else {
            trimmed
        };
        let esc = shell_escape(target);
        let cmd = format!(
            "LC_ALL=C ls -la --full-time {esc} 2>/dev/null || LC_ALL=C ls -la {esc}"
        );
        let output = self.exec_checked(&cmd).await?;
        self.set_last_path(target.to_string());

        let mut entries = Vec::new();
        for line in output.lines() {
            if let Some(mut entry) = parse_ls_line(line, target) {
                if entry.is_symlink {
                    let check = format!("test -d {} && echo D", shell_escape(&entry.path));
                    if let Some((res, _)) = self.exec_command(&check).await {
                        if res.trim() == "D" {
                            entry.is_dir = true;
                            entry.size = 0;
                        }
                    }
                }
                entries.push(entry);
            }
        }
        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
        Ok(entries)
    }

    pub async fn read_file(&self, path: &str) -> Result<Vec<u8>, SessionError> {
        let tmp = std::env::temp_dir().join(format!("ptyloom-scp-read-{}.tmp", uuid::Uuid::new_v4()));
        let res = self
            .download_to_local_with_progress(path, &tmp, false, 0, None)
            .await;
        let bytes = if res.is_ok() {
            tokio::fs::read(&tmp).await.map_err(SessionError::Io)
        } else {
            Err(res.unwrap_err())
        };
        let _ = tokio::fs::remove_file(&tmp).await;
        bytes
    }

    pub async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), SessionError> {
        let tmp = std::env::temp_dir().join(format!("ptyloom-scp-write-{}.tmp", uuid::Uuid::new_v4()));
        tokio::fs::write(&tmp, data).await?;
        let res = self.upload_from_local_with_progress(&tmp, path, None).await;
        let _ = tokio::fs::remove_file(&tmp).await;
        res.map(|_| ())
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SessionError> {
        let normalized = normalize_remote_path_nfc(path);
        let cmd = format!("mkdir -p -- {}", shell_escape(&normalized));
        self.exec_checked(&cmd).await.map(|_| ())
    }

    pub async fn remove_recursive(&self, path: &str, is_dir: bool) -> Result<(), SessionError> {
        let esc = shell_escape(path);
        let cmd = if is_dir {
            format!(
                "if [ -L {esc} ]; then rm -f -- {esc}; else rm -rf -- {esc}; fi"
            )
        } else {
            format!("rm -f -- {esc}")
        };
        self.exec_checked(&cmd).await.map(|_| ())
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SessionError> {
        let normalized_to = normalize_remote_path_nfc(to);
        let cmd = format!("mv -- {} {}", shell_escape(from), shell_escape(&normalized_to));
        self.exec_checked(&cmd).await.map(|_| ())
    }

    pub async fn chmod(
        &self,
        path: &str,
        mode: u32,
        recursive_mode: Option<ChmodRecursiveMode>,
    ) -> Result<(), SessionError> {
        let oct = format!("{:04o}", mode & 0o7777);
        let esc = shell_escape(path);
        let cmd = match recursive_mode {
            None => format!("chmod {oct} -- {esc}"),
            Some(ChmodRecursiveMode::All) => format!("chmod -R {oct} -- {esc}"),
            Some(ChmodRecursiveMode::FilesOnly) => {
                format!("find {esc} -type f -exec chmod {oct} {{}} +")
            }
            Some(ChmodRecursiveMode::DirsOnly) => {
                format!("find {esc} -type d -exec chmod {oct} {{}} +")
            }
        };
        self.exec_checked(&cmd).await.map(|_| ())
    }

    pub async fn upload_from_local_with_progress(
        &self,
        local_path: &Path,
        remote_path: &str,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<u64, SessionError> {
        let normalized_remote = normalize_remote_path_nfc(remote_path);
        let meta = tokio::fs::metadata(local_path).await?;
        let is_dir = meta.is_dir();
        let total = compute_local_path_size(local_path).await;
        let (parent_dir, target_name) = split_remote_parent_and_name(&normalized_remote);
        let target_name = if target_name.is_empty() {
            local_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "upload".into())
        } else {
            target_name
        };

        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        let scp_cmd = if is_dir {
            format!("scp -r -t -- {}", shell_escape(&parent_dir))
        } else {
            format!("scp -t -- {}", shell_escape(&parent_dir))
        };
        channel
            .exec(true, scp_cmd)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;

        let stream = channel.into_stream();
        let (mut reader, mut writer) = tokio::io::split(stream);
        read_scp_ack(&mut reader).await?;

        let mut transferred = 0u64;
        let mut last_emit = Instant::now() - TRANSFER_PROGRESS_INTERVAL;
        if let Some(cb) = &on_progress {
            cb(0, total);
        }

        if is_dir {
            Self::scp_send_dir_recursive(
                &mut reader,
                &mut writer,
                local_path,
                &target_name,
                &mut transferred,
                total,
                &on_progress,
                &mut last_emit,
            )
            .await?;
        } else {
            Self::scp_send_file(
                &mut reader,
                &mut writer,
                local_path,
                &target_name,
                &mut transferred,
                total,
                &on_progress,
                &mut last_emit,
            )
            .await?;
        }

        writer.shutdown().await?;
        if let Some(cb) = &on_progress {
            cb(transferred, total.max(transferred));
        }
        Ok(transferred)
    }

    #[allow(clippy::too_many_arguments)]
    async fn scp_send_file<R, W>(
        reader: &mut R,
        writer: &mut W,
        local_path: &Path,
        remote_name: &str,
        transferred: &mut u64,
        total: u64,
        on_progress: &Option<TransferProgressCallback>,
        last_emit: &mut Instant,
    ) -> Result<(), SessionError>
    where
        R: tokio::io::AsyncRead + Unpin,
        W: tokio::io::AsyncWrite + Unpin,
    {
        let mut file = tokio::fs::File::open(local_path).await?;
        let file_size = file.metadata().await?.len();
        let header = format!("C0644 {file_size} {remote_name}\n");
        writer.write_all(header.as_bytes()).await?;
        writer.flush().await?;
        read_scp_ack(reader).await?;

        let mut buf = vec![0u8; SCP_CHUNK_SIZE];
        loop {
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            writer.write_all(&buf[..n]).await?;
            *transferred += n as u64;
            if let Some(cb) = on_progress {
                if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                    cb(*transferred, total.max(*transferred));
                    *last_emit = Instant::now();
                }
            }
        }
        writer.write_all(&[0u8]).await?;
        writer.flush().await?;
        read_scp_ack(reader).await?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn scp_send_dir_recursive<'a, R, W>(
        reader: &'a mut R,
        writer: &'a mut W,
        local_dir: &'a Path,
        remote_name: &'a str,
        transferred: &'a mut u64,
        total: u64,
        on_progress: &'a Option<TransferProgressCallback>,
        last_emit: &'a mut Instant,
    ) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send + 'a>>
    where
        R: tokio::io::AsyncRead + Unpin + Send,
        W: tokio::io::AsyncWrite + Unpin + Send,
    {
        Box::pin(async move {
            let header = format!("D0755 0 {remote_name}\n");
            writer.write_all(header.as_bytes()).await?;
            writer.flush().await?;
            read_scp_ack(reader).await?;

            let mut dir = tokio::fs::read_dir(local_dir).await?;
            while let Some(entry) = dir.next_entry().await? {
                let entry_path = entry.path();
                let name = normalize_nfc(&entry.file_name().to_string_lossy());
                let meta = tokio::fs::metadata(&entry_path).await?;
                if meta.is_dir() {
                    Self::scp_send_dir_recursive(
                        reader,
                        writer,
                        &entry_path,
                        &name,
                        transferred,
                        total,
                        on_progress,
                        last_emit,
                    )
                    .await?;
                } else {
                    Self::scp_send_file(
                        reader,
                        writer,
                        &entry_path,
                        &name,
                        transferred,
                        total,
                        on_progress,
                        last_emit,
                    )
                    .await?;
                }
            }
            writer.write_all(b"E\n").await?;
            writer.flush().await?;
            read_scp_ack(reader).await?;
            Ok(())
        })
    }

    pub async fn download_to_local_with_progress(
        &self,
        remote_path: &str,
        local_path: &Path,
        is_dir: bool,
        expected_total: u64,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<u64, SessionError> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        let scp_cmd = if is_dir {
            format!("scp -r -f -- {}", shell_escape(remote_path))
        } else {
            format!("scp -f -- {}", shell_escape(remote_path))
        };
        channel
            .exec(true, scp_cmd)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;

        let stream = channel.into_stream();
        let (mut reader, mut writer) = tokio::io::split(stream);
        writer.write_all(&[0u8]).await?;
        writer.flush().await?;

        let mut dir_stack: Vec<std::path::PathBuf> = Vec::new();
        let mut root_dir_seen = false;
        let mut transferred = 0u64;
        let mut last_emit = Instant::now() - TRANSFER_PROGRESS_INTERVAL;
        if let Some(cb) = &on_progress {
            cb(0, expected_total);
        }

        while let Some(line) = read_scp_line(&mut reader).await? {
            if line.is_empty() {
                continue;
            }
            match parse_scp_header(&line)? {
                ScpControlMsg::Time => {
                    writer.write_all(&[0u8]).await?;
                    writer.flush().await?;
                }
                ScpControlMsg::Dir { name, .. } => {
                    let next_dir = if !root_dir_seen && is_dir {
                        root_dir_seen = true;
                        local_path.to_path_buf()
                    } else {
                        let base = dir_stack
                            .last()
                            .map(|p| p.as_path())
                            .unwrap_or(local_path);
                        let safe = normalize_nfc(&name);
                        normalize_local_target_path(&base.join(safe))
                    };
                    tokio::fs::create_dir_all(&next_dir).await?;
                    dir_stack.push(next_dir);
                    writer.write_all(&[0u8]).await?;
                    writer.flush().await?;
                }
                ScpControlMsg::EndDir => {
                    dir_stack.pop();
                    writer.write_all(&[0u8]).await?;
                    writer.flush().await?;
                    if is_dir && dir_stack.is_empty() {
                        break;
                    }
                }
                ScpControlMsg::File { size, name, .. } => {
                    let target = if is_dir {
                        let base = dir_stack
                            .last()
                            .map(|p| p.as_path())
                            .unwrap_or(local_path);
                        normalize_local_target_path(&base.join(normalize_nfc(&name)))
                    } else {
                        local_path.to_path_buf()
                    };
                    if let Some(parent) = target.parent() {
                        if !parent.as_os_str().is_empty() {
                            tokio::fs::create_dir_all(parent).await?;
                        }
                    }
                    let mut file = tokio::fs::File::create(&target).await?;
                    writer.write_all(&[0u8]).await?;
                    writer.flush().await?;

                    let mut remaining = size;
                    let mut buf = vec![0u8; SCP_CHUNK_SIZE];
                    while remaining > 0 {
                        let to_read = remaining.min(buf.len() as u64) as usize;
                        let n = reader
                            .read(&mut buf[..to_read])
                            .await
                            .map_err(|e| SessionError::Sftp(format!("SCP data read failed: {e}")))?;
                        if n == 0 {
                            return Err(SessionError::Sftp("SCP stream ended prematurely".into()));
                        }
                        file.write_all(&buf[..n]).await?;
                        remaining -= n as u64;
                        transferred += n as u64;
                        if let Some(cb) = &on_progress {
                            if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                                cb(transferred, expected_total.max(transferred));
                                last_emit = Instant::now();
                            }
                        }
                    }
                    file.flush().await?;
                    read_scp_ack(&mut reader).await?;
                    writer.write_all(&[0u8]).await?;
                    writer.flush().await?;
                    if !is_dir {
                        break;
                    }
                }
            }
        }

        if let Some(cb) = &on_progress {
            cb(transferred, expected_total.max(transferred));
        }
        Ok(transferred)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_escape_handles_quotes_and_spaces() {
        assert_eq!(shell_escape("/tmp/simple"), "'/tmp/simple'");
        assert_eq!(shell_escape("/tmp/my file.txt"), "'/tmp/my file.txt'");
        assert_eq!(shell_escape("it's here"), "'it'\\''s here'");
    }

    #[test]
    fn parse_posix_mode_converts_bits_accurately() {
        assert_eq!(parse_posix_mode("-rw-r--r--"), Some(0o644));
        assert_eq!(parse_posix_mode("drwxr-xr-x"), Some(0o755));
        assert_eq!(parse_posix_mode("-rwsr-xr-x"), Some(0o4755));
        assert_eq!(parse_posix_mode("drwxrwxrwt"), Some(0o1777));
        assert_eq!(parse_posix_mode("short"), None);
    }

    #[test]
    fn parse_ls_line_supports_gnu_full_time_bsd_and_symlinks() {
        let gnu = "-rw-r--r-- 1 ubuntu www-data 1234 2026-12-25 10:20:30.000000000 +0000 my report.txt";
        let e1 = parse_ls_line(gnu, "/var/www").unwrap();
        assert_eq!(e1.name, "my report.txt");
        assert_eq!(e1.path, "/var/www/my report.txt");
        assert!(!e1.is_dir);
        assert!(!e1.is_symlink);
        assert_eq!(e1.size, 1234);
        assert_eq!(e1.permissions, Some(0o644));
        assert_eq!(e1.owner.as_deref(), Some("ubuntu"));
        assert_eq!(e1.group.as_deref(), Some("www-data"));
        assert!(e1.modified.is_some());

        let sym = "lrwxrwxrwx 1 root root 11 Dec 25 10:20 current -> /srv/v2";
        let e2 = parse_ls_line(sym, "/srv").unwrap();
        assert_eq!(e2.name, "current");
        assert!(e2.is_symlink);
        assert_eq!(e2.path, "/srv/current");

        let dir = "drwxr-x--- 2 root wheel 4096 Dec 25 10:20 logs";
        let e3 = parse_ls_line(dir, "/var").unwrap();
        assert!(e3.is_dir);
        assert_eq!(e3.size, 0);
        assert_eq!(e3.permissions, Some(0o750));

        assert!(parse_ls_line("total 42", "/var").is_none());
        assert!(parse_ls_line("drwxr-xr-x 2 root root 4096 Dec 25 10:20 .", "/var").is_none());
        assert!(parse_ls_line("drwxr-xr-x 2 root root 4096 Dec 25 10:20 ..", "/var").is_none());
    }

    #[test]
    fn parse_scp_headers_handles_file_dir_end_and_time() {
        assert_eq!(
            parse_scp_header("C0644 1234 hello world.txt\n").unwrap(),
            ScpControlMsg::File {
                mode: 0o644,
                size: 1234,
                name: "hello world.txt".into(),
            }
        );
        assert_eq!(
            parse_scp_header("D0755 0 mydir\n").unwrap(),
            ScpControlMsg::Dir {
                mode: 0o755,
                name: "mydir".into(),
            }
        );
        assert_eq!(parse_scp_header("E\n").unwrap(), ScpControlMsg::EndDir);
        assert_eq!(
            parse_scp_header("T1700000000 0 1700000000 0\n").unwrap(),
            ScpControlMsg::Time
        );
        assert!(parse_scp_header("Xbad\n").is_err());
    }
}

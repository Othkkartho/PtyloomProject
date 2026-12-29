use crate::backend::SessionError;
use crate::filename_norm::{
    normalize_local_target_path, normalize_nfc, normalize_remote_path_nfc,
};
use ptyloom_protocol::{ChmodRecursiveMode, RemoteOsKind, SessionId, SftpEntry, SftpSessionInfo};
use russh_sftp::client::fs::File as SftpFile;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileAttributes;
use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SFTP_STREAM_CHUNK_SIZE: usize = 64 * 1024;
pub const TRANSFER_PROGRESS_INTERVAL: Duration = Duration::from_millis(80);

pub type TransferProgressCallback = Arc<dyn Fn(u64, u64) + Send + Sync>;

pub fn compute_local_path_size<'a>(
    local_path: &'a Path,
) -> Pin<Box<dyn Future<Output = u64> + Send + 'a>> {
    Box::pin(async move {
        let Ok(meta) = tokio::fs::metadata(local_path).await else {
            return 0;
        };
        if !meta.is_dir() {
            return meta.len();
        }
        let Ok(mut dir) = tokio::fs::read_dir(local_path).await else {
            return 0;
        };
        let mut total = 0u64;
        while let Ok(Some(entry)) = dir.next_entry().await {
            total += compute_local_path_size(&entry.path()).await;
        }
        total
    })
}

pub fn parse_etc_passwd_or_group(content: &str) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split(':');
        let Some(name) = parts.next() else { continue };
        let Some(_) = parts.next() else { continue };
        let Some(id_str) = parts.next() else { continue };
        if let Ok(id) = id_str.trim().parse::<u32>() {
            if !name.is_empty() {
                map.insert(id, name.to_string());
            }
        }
    }
    map
}

pub fn detect_remote_os(home_dir: &str, uname_s: Option<&str>) -> RemoteOsKind {
    let h = home_dir.trim();
    let is_windows_drive = |s: &str| -> bool {
        let bytes = s.as_bytes();
        (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
            || (bytes.len() >= 3
                && bytes[0] == b'/'
                && bytes[1].is_ascii_alphabetic()
                && bytes[2] == b':')
    };
    if is_windows_drive(h) || h.contains('\\') {
        return RemoteOsKind::Windows;
    }

    if let Some(u) = uname_s {
        let lower = u.trim().to_ascii_lowercase();
        if lower.contains("linux") {
            return RemoteOsKind::Linux;
        }
        if lower.contains("darwin") {
            return RemoteOsKind::Macos;
        }
        if lower.contains("mingw") || lower.contains("cygwin") || lower.contains("msys") {
            return RemoteOsKind::Windows;
        }
    }

    if h.starts_with('/') {
        RemoteOsKind::Linux
    } else {
        RemoteOsKind::Unknown
    }
}

pub fn join_remote_path(base: &str, name: &str) -> String {
    let clean_base = base.trim_end_matches('/');
    if clean_base.is_empty() && base.starts_with('/') {
        format!("/{name}")
    } else if clean_base.is_empty() || clean_base == "." {
        name.to_string()
    } else {
        format!("{clean_base}/{name}")
    }
}

pub struct SftpClient {
    session: SftpSession,
    home_dir: String,
    remote_os: RemoteOsKind,
    uid_map: HashMap<u32, String>,
    gid_map: HashMap<u32, String>,
    last_path: RwLock<Option<String>>,
}

impl SftpClient {
    pub fn new(
        session: SftpSession,
        home_dir: String,
        remote_os: RemoteOsKind,
        uid_map: HashMap<u32, String>,
        gid_map: HashMap<u32, String>,
    ) -> Self {
        Self {
            session,
            home_dir,
            remote_os,
            uid_map,
            gid_map,
            last_path: RwLock::new(None),
        }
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

    pub fn session(&self) -> &SftpSession {
        &self.session
    }

    pub fn session_info(&self) -> SftpSessionInfo {
        SftpSessionInfo {
            home_dir: self.home_dir.clone(),
            remote_os: self.remote_os,
            last_path: self.last_path(),
            supports_chmod: self.remote_os != RemoteOsKind::Windows,
            protocol_mode: "sftp".into(),
        }
    }

    pub async fn list_dir(&self, path: &str) -> Result<Vec<SftpEntry>, SessionError> {
        let trimmed = path.trim();
        let target = if trimmed.is_empty() || trimmed == "." {
            self.home_dir.as_str()
        } else {
            trimmed
        };
        let read_dir = self
            .session
            .read_dir(target)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        self.set_last_path(target.to_string());

        let mut entries = Vec::new();
        for item in read_dir {
            let raw_name = item.file_name();
            if raw_name == "." || raw_name == ".." {
                continue;
            }
            let meta = item.metadata();
            let is_symlink = meta.is_symlink();
            let full_path = join_remote_path(target, &raw_name);
            let is_dir = if is_symlink {
                match self.session.metadata(&full_path).await {
                    Ok(target_meta) => target_meta.is_dir(),
                    Err(_) => meta.is_dir(),
                }
            } else {
                meta.is_dir()
            };
            let name = normalize_nfc(&raw_name);
            let owner = if self.remote_os == RemoteOsKind::Windows {
                meta.user.clone()
            } else {
                meta.user.clone().or_else(|| {
                    meta.uid.map(|id| {
                        self.uid_map
                            .get(&id)
                            .cloned()
                            .unwrap_or_else(|| id.to_string())
                    })
                })
            };
            let group = if self.remote_os == RemoteOsKind::Windows {
                meta.group.clone()
            } else {
                meta.group.clone().or_else(|| {
                    meta.gid.map(|id| {
                        self.gid_map
                            .get(&id)
                            .cloned()
                            .unwrap_or_else(|| id.to_string())
                    })
                })
            };
            entries.push(SftpEntry {
                name,
                path: full_path,
                is_dir,
                is_symlink,
                size: if is_dir { 0 } else { meta.size.unwrap_or(0) },
                modified: meta.mtime.map(|m| m as u64),
                permissions: meta.permissions,
                owner,
                group,
            });
        }

        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
        Ok(entries)
    }

    pub async fn read_file(&self, path: &str) -> Result<Vec<u8>, SessionError> {
        let mut file = self
            .session
            .open(path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        let mut buf = Vec::new();
        file.read_to_end(&mut buf)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        Ok(buf)
    }

    pub async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), SessionError> {
        let normalized_path = normalize_remote_path_nfc(path);
        let mut file = self
            .session
            .create(normalized_path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        file.write_all(data)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        file.shutdown()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        Ok(())
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SessionError> {
        let normalized_path = normalize_remote_path_nfc(path);
        self.session
            .create_dir(normalized_path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    pub fn remove_recursive<'a>(
        &'a self,
        path: &'a str,
        is_dir: bool,
    ) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send + 'a>> {
        Box::pin(async move {
            if !is_dir {
                return self
                    .session
                    .remove_file(path)
                    .await
                    .map_err(|e| SessionError::Sftp(e.to_string()));
            }
            // Check symlink_metadata so deleting a symlinked directory unlinks it
            // instead of recursing into the target directory.
            if let Ok(meta) = self.session.symlink_metadata(path).await {
                if meta.is_symlink() {
                    return self
                        .session
                        .remove_file(path)
                        .await
                        .map_err(|e| SessionError::Sftp(e.to_string()));
                }
            }
            let children = self.list_dir(path).await?;
            for child in children {
                if child.is_symlink {
                    self.session
                        .remove_file(&child.path)
                        .await
                        .map_err(|e| SessionError::Sftp(e.to_string()))?;
                } else {
                    self.remove_recursive(&child.path, child.is_dir).await?;
                }
            }
            self.session
                .remove_dir(path)
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))
        })
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SessionError> {
        let normalized_to = normalize_remote_path_nfc(to);
        self.session
            .rename(from, normalized_to)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    async fn chmod_single(&self, path: &str, mode: u32) -> Result<(), SessionError> {
        let attrs = FileAttributes {
            permissions: Some(mode & 0o7777),
            ..FileAttributes::empty()
        };
        self.session
            .set_metadata(path, attrs)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    pub async fn chmod(
        &self,
        path: &str,
        mode: u32,
        recursive_mode: Option<ChmodRecursiveMode>,
    ) -> Result<(), SessionError> {
        let Some(rmode) = recursive_mode else {
            return self.chmod_single(path, mode).await;
        };
        self.chmod_recursive_inner(path, mode, rmode).await
    }

    fn chmod_recursive_inner<'a>(
        &'a self,
        path: &'a str,
        mode: u32,
        rmode: ChmodRecursiveMode,
    ) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send + 'a>> {
        Box::pin(async move {
            let meta = self
                .session
                .symlink_metadata(path)
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))?;
            if meta.is_symlink() {
                return Ok(());
            }
            if !meta.is_dir() {
                if matches!(rmode, ChmodRecursiveMode::All | ChmodRecursiveMode::FilesOnly) {
                    self.chmod_single(path, mode).await?;
                }
                return Ok(());
            }

            // Read children first (post-order traversal) so removing +r/+x from a dir doesn't lock out child access.
            let read_dir = self
                .session
                .read_dir(path)
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))?;
            let mut children = Vec::new();
            for item in read_dir {
                let name = item.file_name();
                if name == "." || name == ".." {
                    continue;
                }
                let child_meta = item.metadata();
                if child_meta.is_symlink() {
                    continue;
                }
                let child_path = join_remote_path(path, &name);
                children.push((child_path, child_meta.is_dir()));
            }

            for (child_path, child_is_dir) in children {
                if child_is_dir {
                    self.chmod_recursive_inner(&child_path, mode, rmode).await?;
                } else if matches!(rmode, ChmodRecursiveMode::All | ChmodRecursiveMode::FilesOnly) {
                    self.chmod_single(&child_path, mode).await?;
                }
            }

            if matches!(rmode, ChmodRecursiveMode::All | ChmodRecursiveMode::DirsOnly) {
                self.chmod_single(path, mode).await?;
            }
            Ok(())
        })
    }

    pub async fn upload_from_local(
        &self,
        local_path: &Path,
        remote_path: &str,
    ) -> Result<u64, SessionError> {
        stream_upload_from_path(&self.session, local_path, remote_path).await
    }

    pub async fn upload_from_local_with_progress(
        &self,
        local_path: &Path,
        remote_path: &str,
        on_progress: Option<TransferProgressCallback>,
    ) -> Result<u64, SessionError> {
        stream_upload_from_path_with_progress(&self.session, local_path, remote_path, on_progress)
            .await
    }

    pub fn download_to_local<'a>(
        &'a self,
        remote_path: &'a str,
        local_path: &'a Path,
        is_dir: bool,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        stream_download_to_local(&self.session, remote_path, local_path, is_dir)
    }

    pub fn download_to_local_with_progress<'a>(
        &'a self,
        remote_path: &'a str,
        local_path: &'a Path,
        is_dir: bool,
        expected_total: u64,
        on_progress: Option<TransferProgressCallback>,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        stream_download_to_local_with_progress(
            &self.session,
            remote_path,
            local_path,
            is_dir,
            expected_total,
            on_progress,
        )
    }
}

pub async fn stream_upload_from_path<'a>(
    session: &'a SftpSession,
    local_path: &'a Path,
    remote_path: &'a str,
) -> Result<u64, SessionError> {
    stream_upload_from_path_with_progress(session, local_path, remote_path, None).await
}

pub async fn stream_upload_from_path_with_progress<'a>(
    session: &'a SftpSession,
    local_path: &'a Path,
    remote_path: &'a str,
    on_progress: Option<TransferProgressCallback>,
) -> Result<u64, SessionError> {
    let expected_total = if on_progress.is_some() {
        compute_local_path_size(local_path).await
    } else {
        0
    };
    let mut transferred = 0u64;
    let mut last_emit = Instant::now() - TRANSFER_PROGRESS_INTERVAL;
    if let Some(cb) = on_progress.as_ref() {
        cb(0, expected_total);
    }
    let res = stream_upload_from_path_inner(
        session,
        local_path,
        remote_path,
        expected_total,
        &mut transferred,
        &mut last_emit,
        on_progress.as_deref(),
    )
    .await?;
    if let Some(cb) = on_progress.as_ref() {
        cb(transferred, expected_total.max(transferred));
    }
    Ok(res)
}

fn stream_upload_from_path_inner<'a>(
    session: &'a SftpSession,
    local_path: &'a Path,
    remote_path: &'a str,
    expected_total: u64,
    transferred: &'a mut u64,
    last_emit: &'a mut Instant,
    on_progress: Option<&'a (dyn Fn(u64, u64) + Send + Sync)>,
) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
    Box::pin(async move {
        let normalized_remote = normalize_remote_path_nfc(remote_path);
        let meta = tokio::fs::metadata(local_path).await?;
        if meta.is_dir() {
            let _ = session.create_dir(normalized_remote.as_str()).await;
            let mut dir = tokio::fs::read_dir(local_path).await?;
            let mut total = 0u64;
            while let Some(entry) = dir.next_entry().await? {
                let name = normalize_nfc(&entry.file_name().to_string_lossy());
                let child_remote = join_remote_path(&normalized_remote, &name);
                let child_local = entry.path();
                total += stream_upload_from_path_inner(
                    session,
                    &child_local,
                    &child_remote,
                    expected_total,
                    transferred,
                    last_emit,
                    on_progress,
                )
                .await?;
            }
            return Ok(total);
        }

        let mut local_file = tokio::fs::File::open(local_path).await?;
        let mut remote_file = session
            .create(normalized_remote)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;

        let mut buf = vec![0u8; SFTP_STREAM_CHUNK_SIZE];
        let mut total = 0u64;
        loop {
            let n = local_file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            remote_file
                .write_all(&buf[..n])
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))?;
            total += n as u64;
            *transferred += n as u64;
            if let Some(cb) = on_progress {
                if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                    cb(*transferred, expected_total.max(*transferred));
                    *last_emit = Instant::now();
                }
            }
        }
        remote_file
            .shutdown()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        Ok(total)
    })
}

pub fn stream_download_to_local<'a>(
    session: &'a SftpSession,
    remote_path: &'a str,
    local_path: &'a Path,
    is_dir: bool,
) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
    stream_download_to_local_with_progress(session, remote_path, local_path, is_dir, 0, None)
}

pub fn stream_download_to_local_with_progress<'a>(
    session: &'a SftpSession,
    remote_path: &'a str,
    local_path: &'a Path,
    is_dir: bool,
    expected_total: u64,
    on_progress: Option<TransferProgressCallback>,
) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
    Box::pin(async move {
        let mut transferred = 0u64;
        let mut last_emit = Instant::now() - TRANSFER_PROGRESS_INTERVAL;
        if let Some(cb) = on_progress.as_ref() {
            cb(0, expected_total);
        }
        let res = stream_download_to_local_inner(
            session,
            remote_path,
            local_path,
            is_dir,
            expected_total,
            &mut transferred,
            &mut last_emit,
            on_progress.as_deref(),
        )
        .await?;
        if let Some(cb) = on_progress.as_ref() {
            cb(transferred, expected_total.max(transferred));
        }
        Ok(res)
    })
}

#[allow(clippy::too_many_arguments)]
fn stream_download_to_local_inner<'a>(
    session: &'a SftpSession,
    remote_path: &'a str,
    local_path: &'a Path,
    is_dir: bool,
    expected_total: u64,
    transferred: &'a mut u64,
    last_emit: &'a mut Instant,
    on_progress: Option<&'a (dyn Fn(u64, u64) + Send + Sync)>,
) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
    Box::pin(async move {
        let target_local = normalize_local_target_path(local_path);
        if !is_dir {
            if let Some(parent) = target_local.parent() {
                if !parent.as_os_str().is_empty() {
                    tokio::fs::create_dir_all(parent).await?;
                }
            }
            let mut remote_file = session
                .open(remote_path)
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))?;
            let mut local_file = tokio::fs::File::create(&target_local).await?;
            let mut buf = vec![0u8; SFTP_STREAM_CHUNK_SIZE];
            let mut total = 0u64;
            loop {
                let n = remote_file
                    .read(&mut buf)
                    .await
                    .map_err(|e| SessionError::Sftp(e.to_string()))?;
                if n == 0 {
                    break;
                }
                local_file.write_all(&buf[..n]).await?;
                total += n as u64;
                *transferred += n as u64;
                if let Some(cb) = on_progress {
                    if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                        cb(*transferred, expected_total.max(*transferred));
                        *last_emit = Instant::now();
                    }
                }
            }
            local_file.flush().await?;
            return Ok(total);
        }

        tokio::fs::create_dir_all(&target_local).await?;
        let read_dir = session
            .read_dir(remote_path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        let mut children = Vec::new();
        for item in read_dir {
            let name = item.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let meta = item.metadata();
            children.push((name, meta.is_dir()));
        }

        let mut total = 0u64;
        for (name, child_is_dir) in children {
            let child_remote = join_remote_path(remote_path, &name);
            let child_local = target_local.join(normalize_nfc(&name));
            total += stream_download_to_local_inner(
                session,
                &child_remote,
                &child_local,
                child_is_dir,
                expected_total,
                transferred,
                last_emit,
                on_progress,
            )
            .await?;
        }
        Ok(total)
    })
}

pub struct ActiveChunkedUpload {
    pub session_id: SessionId,
    file: SftpFile,
    _transfer_session: Option<SftpSession>,
}

impl ActiveChunkedUpload {
    pub async fn open_with_session(
        session_id: SessionId,
        session: SftpSession,
        remote_path: &str,
    ) -> Result<Self, SessionError> {
        let normalized_path = normalize_remote_path_nfc(remote_path);
        let file = session
            .create(normalized_path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        Ok(Self {
            session_id,
            file,
            _transfer_session: Some(session),
        })
    }

    pub async fn open_borrowed(
        session_id: SessionId,
        session: &SftpSession,
        remote_path: &str,
    ) -> Result<Self, SessionError> {
        let normalized_path = normalize_remote_path_nfc(remote_path);
        let file = session
            .create(normalized_path)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))?;
        Ok(Self {
            session_id,
            file,
            _transfer_session: None,
        })
    }

    pub async fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), SessionError> {
        self.file
            .write_all(bytes)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    pub async fn finish(mut self) -> Result<(), SessionError> {
        self.file
            .shutdown()
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }
}

/// Resolves the initial SFTP working directory with priority:
/// 1. Last remembered path in the current app session
/// 2. Detected terminal working directory
/// 3. Remote user's home directory (`~`)
pub fn resolve_initial_sftp_path(
    last_path: Option<&str>,
    detected_cwd: Option<&str>,
    home_dir: &str,
) -> String {
    if let Some(last) = last_path.map(str::trim).filter(|s| !s.is_empty()) {
        return last.to_string();
    }
    if let Some(raw) = detected_cwd.map(str::trim).filter(|s| !s.is_empty()) {
        if raw == "~" {
            return home_dir.to_string();
        }
        if let Some(rest) = raw.strip_prefix("~/") {
            return if home_dir == "/" {
                format!("/{rest}")
            } else {
                format!("{}/{}", home_dir.trim_end_matches('/'), rest)
            };
        }
        return raw.to_string();
    }
    home_dir.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_etc_passwd_and_group_extracts_names() {
        let passwd = "\
# comment
root:x:0:0:root:/root:/bin/bash
ubuntu:x:1000:1000:Ubuntu:/home/ubuntu:/bin/bash
invalid-line
nobody:x:65534:65534:Kernel Overflow User:/:/sbin/nologin
";
        let map = parse_etc_passwd_or_group(passwd);
        assert_eq!(map.get(&0).map(String::as_str), Some("root"));
        assert_eq!(map.get(&1000).map(String::as_str), Some("ubuntu"));
        assert_eq!(map.get(&65534).map(String::as_str), Some("nobody"));
    }

    #[test]
    fn detect_remote_os_classifies_windows_linux_and_macos() {
        assert_eq!(
            detect_remote_os("C:\\Users\\alice", None),
            RemoteOsKind::Windows
        );
        assert_eq!(
            detect_remote_os("/C:/Users/alice", None),
            RemoteOsKind::Windows
        );
        assert_eq!(
            detect_remote_os("/home/ubuntu", Some("Linux\n")),
            RemoteOsKind::Linux
        );
        assert_eq!(
            detect_remote_os("/Users/alice", Some("Darwin\n")),
            RemoteOsKind::Macos
        );
        assert_eq!(
            detect_remote_os("/home/alice", None),
            RemoteOsKind::Linux
        );
    }

    #[test]
    fn join_remote_path_handles_root_relative_and_nested() {
        assert_eq!(join_remote_path("/", "etc"), "/etc");
        assert_eq!(join_remote_path("/home/user", "test.txt"), "/home/user/test.txt");
        assert_eq!(join_remote_path("/home/user/", "test.txt"), "/home/user/test.txt");
        assert_eq!(join_remote_path(".", "test.txt"), "test.txt");
    }

    #[test]
    fn sftp_session_info_and_initial_path_resolution() {
        let info = SftpSessionInfo {
            home_dir: "/home/alice".into(),
            remote_os: RemoteOsKind::Linux,
            last_path: Some("/var/log".into()),
            supports_chmod: true,
            protocol_mode: "sftp".into(),
        };
        let json = serde_json::to_string(&info).unwrap();
        let parsed: SftpSessionInfo = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.last_path.as_deref(), Some("/var/log"));

        assert_eq!(
            resolve_initial_sftp_path(Some("/var/log"), Some("/etc"), "/home/alice"),
            "/var/log"
        );
        assert_eq!(
            resolve_initial_sftp_path(None, Some("~/projects"), "/home/alice"),
            "/home/alice/projects"
        );
        assert_eq!(
            resolve_initial_sftp_path(None, Some("~"), "/home/alice"),
            "/home/alice"
        );
        assert_eq!(
            resolve_initial_sftp_path(None, None, "/home/alice"),
            "/home/alice"
        );
    }

    #[tokio::test]
    #[ignore = "requires live Docker SSH container ptyloom-test-ssh on 127.0.0.1:2222"]
    async fn live_docker_ssh_sftp_recursive_chmod() {
        use crate::backend::SessionBackend;
        use crate::backends::ssh::SshBackend;
        use ptyloom_protocol::SshAuth;

        let backend = SshBackend::connect_sftp_only(
            "127.0.0.1".into(),
            2222,
            "sshtest".into(),
            SshAuth::Password {
                password: "test00!".into(),
            },
        )
        .await
        .expect("connect to ptyloom-test-ssh");

        let sftp = backend.sftp().await.expect("open sftp");
        assert!(sftp.session_info().supports_chmod);

        let root = "/home/sshtest/__chmod_live_test";
        let _ = sftp.remove_recursive(root, true).await;
        sftp.mkdir(root).await.unwrap();
        sftp.mkdir("/home/sshtest/__chmod_live_test/sub")
            .await
            .unwrap();
        sftp.write_file("/home/sshtest/__chmod_live_test/a.txt", b"a")
            .await
            .unwrap();
        sftp.write_file("/home/sshtest/__chmod_live_test/sub/b.txt", b"b")
            .await
            .unwrap();

        // Reset known baseline perms
        sftp.chmod(root, 0o755, Some(ChmodRecursiveMode::DirsOnly))
            .await
            .unwrap();
        sftp.chmod(root, 0o644, Some(ChmodRecursiveMode::FilesOnly))
            .await
            .unwrap();

        // FilesOnly must leave directory bits untouched
        sftp.chmod(root, 0o600, Some(ChmodRecursiveMode::FilesOnly))
            .await
            .unwrap();
        let root_entries = sftp.list_dir(root).await.unwrap();
        let sub_entry = root_entries.iter().find(|e| e.name == "sub").unwrap();
        let a_entry = root_entries.iter().find(|e| e.name == "a.txt").unwrap();
        assert_eq!(sub_entry.permissions.unwrap() & 0o777, 0o755);
        assert_eq!(a_entry.permissions.unwrap() & 0o777, 0o600);

        // DirsOnly must leave file bits untouched
        sftp.chmod(root, 0o750, Some(ChmodRecursiveMode::DirsOnly))
            .await
            .unwrap();
        let root_entries = sftp.list_dir(root).await.unwrap();
        let sub_entry = root_entries.iter().find(|e| e.name == "sub").unwrap();
        let a_entry = root_entries.iter().find(|e| e.name == "a.txt").unwrap();
        assert_eq!(sub_entry.permissions.unwrap() & 0o777, 0o750);
        assert_eq!(a_entry.permissions.unwrap() & 0o777, 0o600);

        // All updates both dirs and files
        sftp.chmod(root, 0o700, Some(ChmodRecursiveMode::All))
            .await
            .unwrap();
        let root_entries = sftp.list_dir(root).await.unwrap();
        let sub_entries = sftp
            .list_dir("/home/sshtest/__chmod_live_test/sub")
            .await
            .unwrap();
        let sub_entry = root_entries.iter().find(|e| e.name == "sub").unwrap();
        let a_entry = root_entries.iter().find(|e| e.name == "a.txt").unwrap();
        let b_entry = sub_entries.iter().find(|e| e.name == "b.txt").unwrap();
        assert_eq!(sub_entry.permissions.unwrap() & 0o777, 0o700);
        assert_eq!(a_entry.permissions.unwrap() & 0o777, 0o700);
        assert_eq!(b_entry.permissions.unwrap() & 0o777, 0o700);

        let _ = sftp.remove_recursive(root, true).await;
        backend.close().await.unwrap();
    }
}

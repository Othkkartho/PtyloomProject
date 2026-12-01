use crate::backend::SessionError;
use ptyloom_protocol::{RemoteOsKind, SftpEntry, SftpSessionInfo};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileAttributes;
use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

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
        }
    }

    pub fn session_info(&self) -> SftpSessionInfo {
        SftpSessionInfo {
            home_dir: self.home_dir.clone(),
            remote_os: self.remote_os,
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

        let mut entries = Vec::new();
        for item in read_dir {
            let name = item.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let meta = item.metadata();
            let full_path = join_remote_path(target, &name);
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
                is_dir: meta.is_dir(),
                size: meta.size.unwrap_or(0),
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
        let mut file = self
            .session
            .create(path)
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
        self.session
            .create_dir(path)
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
            let children = self.list_dir(path).await?;
            for child in children {
                self.remove_recursive(&child.path, child.is_dir).await?;
            }
            self.session
                .remove_dir(path)
                .await
                .map_err(|e| SessionError::Sftp(e.to_string()))
        })
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SessionError> {
        self.session
            .rename(from, to)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    pub async fn chmod(&self, path: &str, mode: u32) -> Result<(), SessionError> {
        let attrs = FileAttributes {
            permissions: Some(mode & 0o7777),
            ..FileAttributes::empty()
        };
        self.session
            .set_metadata(path, attrs)
            .await
            .map_err(|e| SessionError::Sftp(e.to_string()))
    }

    pub fn download_to_local<'a>(
        &'a self,
        remote_path: &'a str,
        local_path: &'a Path,
        is_dir: bool,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        Box::pin(async move {
            if !is_dir {
                let data = self.read_file(remote_path).await?;
                if let Some(parent) = local_path.parent() {
                    if !parent.as_os_str().is_empty() {
                        tokio::fs::create_dir_all(parent).await?;
                    }
                }
                tokio::fs::write(local_path, &data).await?;
                return Ok(data.len() as u64);
            }

            tokio::fs::create_dir_all(local_path).await?;
            let children = self.list_dir(remote_path).await?;
            let mut total = 0u64;
            for child in children {
                let child_local = local_path.join(&child.name);
                total += self
                    .download_to_local(&child.path, &child_local, child.is_dir)
                    .await?;
            }
            Ok(total)
        })
    }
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
}

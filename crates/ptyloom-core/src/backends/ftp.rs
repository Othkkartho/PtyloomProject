use crate::backend::SessionError;
use crate::backends::sftp::{detect_remote_os, join_remote_path};
use crate::filename_norm::{
    normalize_local_target_path, normalize_nfc, normalize_remote_path_nfc,
};
use ptyloom_protocol::{
    FtpConnectionConfig, FtpTlsMode, RemoteOsKind, SftpEntry, SftpSessionInfo,
};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::str::FromStr;
use std::sync::{Arc, Once, RwLock};
use suppaftp::list::{File as FtpListFile, PosixPexQuery};
use suppaftp::tokio::{AsyncRustlsConnector, AsyncRustlsFtpStream};
use suppaftp::tokio_rustls::TlsConnector;
use suppaftp::types::{FileType, Mode};
use suppaftp::Status;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use tokio::sync::Mutex;

const FTP_STREAM_CHUNK_SIZE: usize = 64 * 1024;

static RUSTLS_PROVIDER_INIT: Once = Once::new();

#[allow(deprecated)]
pub(crate) fn ensure_rustls_ring_provider() {
    RUSTLS_PROVIDER_INIT.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

#[derive(Debug)]
struct AcceptAnyServerCert;

#[allow(deprecated)]
impl ServerCertVerifier for AcceptAnyServerCert {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

#[allow(deprecated)]
fn build_rustls_connector(ignore_cert: bool) -> AsyncRustlsConnector {
    ensure_rustls_ring_provider();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let builder = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("ring supports TLS 1.2/1.3");
    let config = if ignore_cert {
        builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(AcceptAnyServerCert))
            .with_no_client_auth()
    } else {
        let mut root_store = RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        builder
            .with_root_certificates(root_store)
            .with_no_client_auth()
    };
    AsyncRustlsConnector::from(TlsConnector::from(Arc::new(config)))
}

fn yyyymmddhhmmss_to_epoch(raw: &str) -> Option<u64> {
    let digits = raw.split('.').next()?.trim();
    if digits.len() < 14 || !digits[..14].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let year: i64 = digits[0..4].parse().ok()?;
    let month: i64 = digits[4..6].parse().ok()?;
    let day: i64 = digits[6..8].parse().ok()?;
    let hour: i64 = digits[8..10].parse().ok()?;
    let min: i64 = digits[10..12].parse().ok()?;
    let sec: i64 = digits[12..14].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    // Civil date to days since 1970-01-01 (Howard Hinnant algorithm)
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

pub fn parse_mlsd_line(line: &str, parent_dir: &str) -> Option<SftpEntry> {
    let trimmed_end = line.trim_end_matches(['\r', '\n']);
    let (facts_part, raw_name) = trimmed_end.split_once(' ')?;
    if raw_name.is_empty() || raw_name == "." || raw_name == ".." {
        return None;
    }

    let mut is_dir = false;
    let mut size: u64 = 0;
    let mut modified: Option<u64> = None;
    let mut permissions: Option<u32> = None;
    let mut owner: Option<String> = None;
    let mut group: Option<String> = None;

    for fact in facts_part.split(';') {
        if fact.is_empty() {
            continue;
        }
        let Some((key, val)) = fact.split_once('=') else {
            continue;
        };
        let key_lower = key.trim().to_ascii_lowercase();
        let val_trimmed = val.trim();
        match key_lower.as_str() {
            "type" => {
                let t = val_trimmed.to_ascii_lowercase();
                if t == "cdir" || t == "pdir" {
                    return None;
                }
                if t == "dir" {
                    is_dir = true;
                }
            }
            "size" | "sizd" => {
                if let Ok(parsed) = val_trimmed.parse::<u64>() {
                    size = parsed;
                }
            }
            "modify" => {
                modified = yyyymmddhhmmss_to_epoch(val_trimmed);
            }
            "unix.mode" => {
                if let Ok(mode) = u32::from_str_radix(val_trimmed, 8) {
                    permissions = Some(mode);
                }
            }
            "unix.owner" | "unix.ownername" => {
                if !val_trimmed.is_empty() {
                    owner = Some(val_trimmed.to_string());
                }
            }
            "unix.group" | "unix.groupname" => {
                if !val_trimmed.is_empty() {
                    group = Some(val_trimmed.to_string());
                }
            }
            "unix.uid" => {
                if owner.is_none() && !val_trimmed.is_empty() {
                    owner = Some(val_trimmed.to_string());
                }
            }
            "unix.gid" => {
                if group.is_none() && !val_trimmed.is_empty() {
                    group = Some(val_trimmed.to_string());
                }
            }
            _ => {}
        }
    }

    let full_path = join_remote_path(parent_dir, raw_name);
    let display_name = normalize_nfc(raw_name);
    Some(SftpEntry {
        name: display_name,
        path: full_path,
        is_dir,
        size: if is_dir { 0 } else { size },
        modified,
        permissions,
        owner,
        group,
    })
}

fn parse_list_line(line: &str, parent_dir: &str) -> Option<SftpEntry> {
    let parsed = FtpListFile::from_str(line.trim_end_matches(['\r', '\n'])).ok()?;
    let raw_name = parsed.name();
    if raw_name.is_empty() || raw_name == "." || raw_name == ".." {
        return None;
    }
    let is_dir = parsed.is_directory();
    let modified = parsed
        .modified()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs());

    let pex_bits = |who: PosixPexQuery| -> u32 {
        let mut bits = 0u32;
        if parsed.can_read(who) {
            bits |= 4;
        }
        if parsed.can_write(who) {
            bits |= 2;
        }
        if parsed.can_execute(who) {
            bits |= 1;
        }
        bits
    };
    let mode = (pex_bits(PosixPexQuery::Owner) << 6)
        | (pex_bits(PosixPexQuery::Group) << 3)
        | pex_bits(PosixPexQuery::Others);
    let permissions = if mode > 0 { Some(mode) } else { None };

    let full_path = join_remote_path(parent_dir, raw_name);
    Some(SftpEntry {
        name: normalize_nfc(raw_name),
        path: full_path,
        is_dir,
        size: if is_dir { 0 } else { parsed.size() as u64 },
        modified,
        permissions,
        owner: parsed.uid().map(|u| u.to_string()),
        group: parsed.gid().map(|g| g.to_string()),
    })
}

pub struct FtpClient {
    stream: Arc<Mutex<AsyncRustlsFtpStream>>,
    home_dir: String,
    remote_os: RemoteOsKind,
    last_path: RwLock<Option<String>>,
}

impl FtpClient {
    async fn open_stream(cfg: &FtpConnectionConfig) -> Result<AsyncRustlsFtpStream, SessionError> {
        ensure_rustls_ring_provider();
        let addr = format!("{}:{}", cfg.host.trim(), cfg.port);

        let mut stream = match cfg.tls_mode {
            FtpTlsMode::None => AsyncRustlsFtpStream::connect(addr.as_str())
                .await
                .map_err(|e| SessionError::Ftp(e.to_string()))?,
            FtpTlsMode::Explicit => {
                let plain = AsyncRustlsFtpStream::connect(addr.as_str())
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                let connector = build_rustls_connector(cfg.ignore_cert);
                plain
                    .into_secure(connector, cfg.host.trim())
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?
            }
            FtpTlsMode::Implicit => {
                let connector = build_rustls_connector(cfg.ignore_cert);
                let mut implicit_stream = AsyncRustlsFtpStream::connect_secure_implicit(
                    addr.as_str(),
                    connector,
                    cfg.host.trim(),
                )
                .await
                .map_err(|e| SessionError::Ftp(e.to_string()))?;
                // suppaftp's connect_secure_implicit omits PBSZ 0 / PROT P (unlike into_secure()),
                // so negotiate encrypted data channels explicitly for FTPS servers requiring them.
                implicit_stream
                    .custom_command("PBSZ 0", &[Status::CommandOk])
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                implicit_stream
                    .custom_command("PROT P", &[Status::CommandOk])
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                implicit_stream
            }
        };

        let user = if cfg.username.trim().is_empty() {
            "anonymous"
        } else {
            cfg.username.trim()
        };
        let pass = if user.eq_ignore_ascii_case("anonymous") && cfg.password.is_empty() {
            "anonymous@ptyloom.local"
        } else {
            cfg.password.as_str()
        };

        stream
            .login(user, pass)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))?;

        if cfg.passive {
            // Prefer RFC 2428 EPSV (required over IPv6 and supported by modern IPv4 servers).
            let use_epsv = stream
                .feat()
                .await
                .map(|features| features.keys().any(|k| k.eq_ignore_ascii_case("EPSV")))
                .unwrap_or(false);
            stream.set_mode(if use_epsv {
                Mode::ExtendedPassive
            } else {
                Mode::Passive
            });
        } else {
            stream.set_mode(Mode::Active);
        }

        // Enable UTF-8 mode when supported (FileZilla Server, vsftpd, proftpd)
        let _ = stream.opts("UTF8", Some("ON")).await;
        stream
            .transfer_type(FileType::Binary)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))?;

        Ok(stream)
    }

    pub async fn connect(cfg: &FtpConnectionConfig) -> Result<Self, SessionError> {
        let mut stream = Self::open_stream(cfg).await?;
        let home_dir = stream.pwd().await.unwrap_or_else(|_| "/".to_string());
        let remote_os = detect_remote_os(&home_dir, stream.get_welcome_msg());

        Ok(Self {
            stream: Arc::new(Mutex::new(stream)),
            home_dir,
            remote_os,
            last_path: RwLock::new(None),
        })
    }

    pub async fn test_connection(cfg: &FtpConnectionConfig) -> Result<(), SessionError> {
        let mut stream = Self::open_stream(cfg).await?;
        let _ = stream.pwd().await;
        let _ = stream.quit().await;
        Ok(())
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
        }
    }

    pub async fn list_dir(&self, path: &str) -> Result<Vec<SftpEntry>, SessionError> {
        let trimmed = path.trim();
        let target = if trimmed.is_empty() || trimmed == "." {
            self.home_dir.as_str()
        } else {
            trimmed
        };

        let mut stream = self.stream.lock().await;
        stream
            .cwd(target)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))?;
        let mut entries = match stream.mlsd(None).await {
            Ok(lines) => lines
                .iter()
                .filter_map(|line| parse_mlsd_line(line, target))
                .collect::<Vec<_>>(),
            Err(_) => {
                let lines = stream
                    .list(None)
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                lines
                    .iter()
                    .filter_map(|line| parse_list_line(line, target))
                    .collect::<Vec<_>>()
            }
        };
        drop(stream);

        self.set_last_path(target.to_string());
        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
                .then_with(|| a.name.cmp(&b.name))
        });
        Ok(entries)
    }

    pub async fn read_file(&self, path: &str) -> Result<Vec<u8>, SessionError> {
        let mut stream = self.stream.lock().await;
        let mut data_stream = stream
            .retr_as_stream(path)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))?;
        let mut buf = Vec::new();
        let read_res = data_stream.read_to_end(&mut buf).await;
        let finish_res = data_stream.finish().await;
        read_res.map_err(|e| SessionError::Ftp(e.to_string()))?;
        finish_res.map_err(|e| SessionError::Ftp(e.to_string()))?;
        Ok(buf)
    }

    pub async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), SessionError> {
        let normalized_path = normalize_remote_path_nfc(path);
        let mut stream = self.stream.lock().await;
        let mut cursor = std::io::Cursor::new(data);
        stream
            .put_file(normalized_path, &mut cursor)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))?;
        Ok(())
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SessionError> {
        let normalized_path = normalize_remote_path_nfc(path);
        let mut stream = self.stream.lock().await;
        stream
            .mkdir(normalized_path)
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))
    }

    pub fn remove_recursive<'a>(
        &'a self,
        path: &'a str,
        is_dir: bool,
    ) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send + 'a>> {
        Box::pin(async move {
            if !is_dir {
                let mut stream = self.stream.lock().await;
                return stream
                    .rm(path)
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()));
            }
            let children = self.list_dir(path).await?;
            for child in children {
                self.remove_recursive(&child.path, child.is_dir).await?;
            }
            let mut stream = self.stream.lock().await;
            stream
                .rmdir(path)
                .await
                .map_err(|e| SessionError::Ftp(e.to_string()))
        })
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SessionError> {
        let normalized_to = normalize_remote_path_nfc(to);
        let mut stream = self.stream.lock().await;
        stream
            .rename(from, normalized_to.as_str())
            .await
            .map_err(|e| SessionError::Ftp(e.to_string()))
    }

    pub async fn chmod(&self, path: &str, mode: u32) -> Result<(), SessionError> {
        let mut stream = self.stream.lock().await;
        stream
            .site(format!("CHMOD {:o} {}", mode & 0o7777, path))
            .await
            .map(|_| ())
            .map_err(|e| SessionError::Ftp(format!("CHMOD not supported or failed: {e}")))
    }

    pub fn upload_from_local<'a>(
        &'a self,
        local_path: &'a Path,
        remote_path: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        Box::pin(async move {
            let normalized_remote = normalize_remote_path_nfc(remote_path);
            let meta = tokio::fs::metadata(local_path).await?;
            if meta.is_dir() {
                let _ = self.mkdir(&normalized_remote).await;
                let mut dir = tokio::fs::read_dir(local_path).await?;
                let mut total = 0u64;
                while let Some(entry) = dir.next_entry().await? {
                    let name = normalize_nfc(&entry.file_name().to_string_lossy());
                    let child_remote = join_remote_path(&normalized_remote, &name);
                    let child_local = entry.path();
                    total += self.upload_from_local(&child_local, &child_remote).await?;
                }
                return Ok(total);
            }

            let mut local_file = tokio::fs::File::open(local_path).await?;
            let mut stream = self.stream.lock().await;
            let mut data_stream = stream
                .put_with_stream(&normalized_remote)
                .await
                .map_err(|e| SessionError::Ftp(e.to_string()))?;

            let mut buf = vec![0u8; FTP_STREAM_CHUNK_SIZE];
            let mut total = 0u64;
            loop {
                let n = local_file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                if let Err(err) = data_stream.write_all(&buf[..n]).await {
                    let _ = data_stream.finish().await;
                    return Err(SessionError::Ftp(err.to_string()));
                }
                total += n as u64;
            }
            data_stream
                .finish()
                .await
                .map_err(|e| SessionError::Ftp(e.to_string()))?;
            Ok(total)
        })
    }

    pub fn download_to_local<'a>(
        &'a self,
        remote_path: &'a str,
        local_path: &'a Path,
        is_dir: bool,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        Box::pin(async move {
            let target_local = normalize_local_target_path(local_path);
            if !is_dir {
                if let Some(parent) = target_local.parent() {
                    if !parent.as_os_str().is_empty() {
                        tokio::fs::create_dir_all(parent).await?;
                    }
                }
                let mut stream = self.stream.lock().await;
                let mut data_stream = stream
                    .retr_as_stream(remote_path)
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                let mut local_file = tokio::fs::File::create(&target_local).await?;
                let mut buf = vec![0u8; FTP_STREAM_CHUNK_SIZE];
                let mut total = 0u64;
                loop {
                    let n = match data_stream.read(&mut buf).await {
                        Ok(n) => n,
                        Err(err) => {
                            let _ = data_stream.finish().await;
                            return Err(SessionError::Ftp(err.to_string()));
                        }
                    };
                    if n == 0 {
                        break;
                    }
                    local_file.write_all(&buf[..n]).await?;
                    total += n as u64;
                }
                local_file.flush().await?;
                data_stream
                    .finish()
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?;
                return Ok(total);
            }

            tokio::fs::create_dir_all(&target_local).await?;
            let children = self.list_dir(remote_path).await?;
            let mut total = 0u64;
            for child in children {
                let child_local = target_local.join(normalize_nfc(&child.name));
                total += self
                    .download_to_local(&child.path, &child_local, child.is_dir)
                    .await?;
            }
            Ok(total)
        })
    }

    pub async fn close(&self) -> Result<(), SessionError> {
        let mut stream = self.stream.lock().await;
        let _ = stream.quit().await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_mlsd_line_handles_spaces_epoch_and_nfd_korean() {
        let nfd_name = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF} file.txt";
        let line = format!("type=file;size=2048;modify=20261213040000;UNIX.mode=0644;UNIX.owner=test; {nfd_name}");
        let entry = parse_mlsd_line(&line, "/pub").expect("should parse MLSD line");
        assert_eq!(entry.name, "한글 file.txt");
        assert_eq!(entry.path, format!("/pub/{nfd_name}"));
        assert!(!entry.is_dir);
        assert_eq!(entry.size, 2048);
        assert_eq!(entry.permissions, Some(0o644));
        assert_eq!(entry.owner.as_deref(), Some("test"));
        assert!(entry.modified.is_some());

        let cdir = parse_mlsd_line("type=cdir;modify=20261213040000; .", "/pub");
        assert!(cdir.is_none());

        let dir_line = "type=dir;modify=20261213040000; My Folder";
        let dir_entry = parse_mlsd_line(dir_line, "/").expect("should parse dir");
        assert!(dir_entry.is_dir);
        assert_eq!(dir_entry.name, "My Folder");
        assert_eq!(dir_entry.path, "/My Folder");
    }

    #[test]
    fn parse_list_line_handles_posix_and_dos_formats() {
        let posix = "-rw-r--r-- 1 alice dev 42 Dec 13 04:00 notes.txt";
        let entry = parse_list_line(posix, "/home/alice").unwrap();
        assert_eq!(entry.name, "notes.txt");
        assert!(!entry.is_dir);
        assert_eq!(entry.size, 42);
        assert_eq!(entry.permissions, Some(0o644));

        let dos = "12-13-26  04:00PM       <DIR>          Backup";
        let dos_entry = parse_list_line(dos, "/").unwrap();
        assert_eq!(dos_entry.name, "Backup");
        assert!(dos_entry.is_dir);
    }
}

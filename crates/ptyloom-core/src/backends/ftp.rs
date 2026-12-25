use crate::backend::SessionError;
use crate::backends::sftp::{
    compute_local_path_size, detect_remote_os, join_remote_path, TransferProgressCallback,
    TRANSFER_PROGRESS_INTERVAL,
};
use crate::net::{format_host_port, is_ipv6_literal, strip_ipv6_brackets};
use crate::filename_norm::{
    normalize_local_target_path, normalize_nfc, normalize_remote_path_nfc,
};
use ptyloom_protocol::{
    ChmodRecursiveMode, FtpConnectionConfig, FtpTlsMode, RemoteOsKind, SftpEntry, SftpSessionInfo,
};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Once, RwLock};
use std::time::{Duration, Instant};
use suppaftp::list::{File as FtpListFile, PosixPexQuery};
use suppaftp::tokio::{AsyncRustlsConnector, AsyncRustlsFtpStream};
use suppaftp::tokio_rustls::TlsConnector;
use suppaftp::types::{FileType, Mode};
use suppaftp::{FtpError, Status};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use tokio::sync::Mutex;

const FTP_STREAM_CHUNK_SIZE: usize = 64 * 1024;
const FTP_KEEPALIVE_INTERVAL: Duration = Duration::from_secs(30);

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
    let mut is_symlink = false;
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
                } else if t == "os.unix=symlink" || t == "symlink" || t == "link" {
                    is_symlink = true;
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
        is_symlink,
        size: if is_dir { 0 } else { size },
        modified,
        permissions,
        owner,
        group,
    })
}

fn parse_list_line(line: &str, parent_dir: &str) -> Option<SftpEntry> {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    let is_symlink = trimmed.starts_with('l');
    let parsed = FtpListFile::from_str(trimmed).ok()?;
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
        is_symlink,
        size: if is_dir { 0 } else { parsed.size() as u64 },
        modified,
        permissions,
        owner: parsed.uid().map(|u| u.to_string()),
        group: parsed.gid().map(|g| g.to_string()),
    })
}

fn contains_word_ci(haystack: &str, needle: &str) -> bool {
    haystack
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|token| token.eq_ignore_ascii_case(needle))
}

/// Determines whether an FTP server supports `SITE CHMOD` from `FEAT`, `SITE HELP`,
/// `HELP SITE`, and `SITE CHMOD` probe replies.
pub fn classify_chmod_probe(
    feat_keys: &[String],
    site_help_reply: Option<(u16, &str)>,
    help_site_reply: Option<(u16, &str)>,
    site_chmod_reply: Option<(u16, &str)>,
) -> bool {
    if feat_keys
        .iter()
        .any(|k| k.eq_ignore_ascii_case("CHMOD") || k.eq_ignore_ascii_case("SITE CHMOD"))
    {
        return true;
    }

    if let Some((code, body)) = site_help_reply {
        if code == 200 || code == 214 {
            return contains_word_ci(body, "chmod");
        }
    }

    if let Some((code, body)) = help_site_reply {
        if (code == 200 || code == 214) && contains_word_ci(body, "chmod") {
            return true;
        }
    }

    if let Some((code, msg)) = site_chmod_reply {
        let lower = msg.to_ascii_lowercase();
        if code == 502
            || code == 504
            || lower.contains("unknown")
            || lower.contains("unrecognized")
            || lower.contains("not implemented")
            || lower.contains("not supported")
            || lower.contains("disabled")
            || lower.contains("invalid site")
            || lower.contains("permission denied")
        {
            return false;
        }
        if lower.contains("chmod")
            && [
                "argument",
                "args",
                "usage",
                "syntax",
                "parameter",
                "needs",
                "missing",
                "format",
                "requires",
            ]
            .iter()
            .any(|kw| lower.contains(kw))
        {
            return true;
        }
    }

    false
}

async fn run_probe_command(
    stream: &mut AsyncRustlsFtpStream,
    cmd: &str,
) -> Option<(u16, String)> {
    match stream
        .custom_command(cmd, &[Status::Help, Status::CommandOk])
        .await
    {
        Ok(resp) => Some((
            resp.status.code() as u16,
            String::from_utf8_lossy(&resp.body).into_owned(),
        )),
        Err(FtpError::UnexpectedResponse(resp)) => Some((
            resp.status.code() as u16,
            String::from_utf8_lossy(&resp.body).into_owned(),
        )),
        Err(_) => None,
    }
}

async fn probe_chmod_support(stream: &mut AsyncRustlsFtpStream, feat_keys: &[String]) -> bool {
    if classify_chmod_probe(feat_keys, None, None, None) {
        return true;
    }

    let site_help = run_probe_command(stream, "SITE HELP").await;
    if let Some((code, ref body)) = site_help {
        if code == 200 || code == 214 {
            return classify_chmod_probe(
                feat_keys,
                Some((code, body.as_str())),
                None,
                None,
            );
        }
    }

    let help_site = run_probe_command(stream, "HELP SITE").await;
    if let Some((code, ref body)) = help_site {
        if (code == 200 || code == 214) && contains_word_ci(body, "chmod") {
            return true;
        }
    }

    let site_chmod = run_probe_command(stream, "SITE CHMOD").await;
    classify_chmod_probe(
        feat_keys,
        site_help.as_ref().map(|(c, b)| (*c, b.as_str())),
        help_site.as_ref().map(|(c, b)| (*c, b.as_str())),
        site_chmod.as_ref().map(|(c, b)| (*c, b.as_str())),
    )
}

fn spawn_ftp_keepalive_task(
    stream: Arc<Mutex<AsyncRustlsFtpStream>>,
    stop: Arc<AtomicBool>,
    interval: Duration,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ticker.tick().await;

        loop {
            ticker.tick().await;
            if stop.load(Ordering::Acquire) {
                break;
            }
            // Never contend with active directory listings or file transfers.
            let Ok(mut guard) = stream.try_lock() else {
                continue;
            };
            if stop.load(Ordering::Acquire) {
                break;
            }
            if let Err(err) = guard.noop().await {
                tracing::debug!("FTP keepalive NOOP stopped: {err}");
                break;
            }
        }
    })
}

pub struct FtpClient {
    stream: Arc<Mutex<AsyncRustlsFtpStream>>,
    home_dir: String,
    remote_os: RemoteOsKind,
    supports_chmod: bool,
    last_path: RwLock<Option<String>>,
    keepalive_stop: Arc<AtomicBool>,
    keepalive_task: std::sync::Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl Drop for FtpClient {
    fn drop(&mut self) {
        self.keepalive_stop.store(true, Ordering::Release);
        if let Ok(mut guard) = self.keepalive_task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
    }
}

impl FtpClient {
    async fn open_stream(
        cfg: &FtpConnectionConfig,
    ) -> Result<(AsyncRustlsFtpStream, Vec<String>), SessionError> {
        ensure_rustls_ring_provider();
        let addr = format_host_port(&cfg.host, cfg.port);
        let tls_host = strip_ipv6_brackets(&cfg.host);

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
                    .into_secure(connector, tls_host)
                    .await
                    .map_err(|e| SessionError::Ftp(e.to_string()))?
            }
            FtpTlsMode::Implicit => {
                let connector = build_rustls_connector(cfg.ignore_cert);
                let mut implicit_stream = AsyncRustlsFtpStream::connect_secure_implicit(
                    addr.as_str(),
                    connector,
                    tls_host,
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
            .map_err(|e| match e {
                FtpError::UnexpectedResponse(resp)
                    if resp.status == Status::NotLoggedIn
                        || matches!(resp.status.code(), 332 | 532) =>
                {
                    SessionError::Ftp(format!("FTP authentication failed ({resp})"))
                }
                other => SessionError::Ftp(other.to_string()),
            })?;

        let feat_keys: Vec<String> = stream
            .feat()
            .await
            .map(|features| features.into_keys().collect())
            .unwrap_or_default();

        if cfg.passive {
            // Prefer RFC 2428 EPSV (required over IPv6 and supported by modern IPv4 servers).
            let use_epsv = is_ipv6_literal(&cfg.host)
                || feat_keys.iter().any(|k| k.eq_ignore_ascii_case("EPSV"));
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

        Ok((stream, feat_keys))
    }

    pub async fn connect(cfg: &FtpConnectionConfig) -> Result<Self, SessionError> {
        Self::connect_with_keepalive(cfg, FTP_KEEPALIVE_INTERVAL).await
    }

    pub async fn connect_with_keepalive(
        cfg: &FtpConnectionConfig,
        keepalive_interval: Duration,
    ) -> Result<Self, SessionError> {
        let (mut stream, feat_keys) = Self::open_stream(cfg).await?;
        let home_dir = stream.pwd().await.unwrap_or_else(|_| "/".to_string());
        let remote_os = detect_remote_os(&home_dir, stream.get_welcome_msg());
        let supports_chmod = probe_chmod_support(&mut stream, &feat_keys).await;

        let shared_stream = Arc::new(Mutex::new(stream));
        let keepalive_stop = Arc::new(AtomicBool::new(false));
        let keepalive_handle = (!keepalive_interval.is_zero()).then(|| {
            spawn_ftp_keepalive_task(
                Arc::clone(&shared_stream),
                Arc::clone(&keepalive_stop),
                keepalive_interval,
            )
        });

        Ok(Self {
            stream: shared_stream,
            home_dir,
            remote_os,
            supports_chmod,
            last_path: RwLock::new(None),
            keepalive_stop,
            keepalive_task: std::sync::Mutex::new(keepalive_handle),
        })
    }

    pub async fn test_connection(cfg: &FtpConnectionConfig) -> Result<(), SessionError> {
        let (mut stream, _) = Self::open_stream(cfg).await?;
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
            supports_chmod: self.supports_chmod,
            protocol_mode: "ftp".into(),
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
        let mut probed_any = false;
        for entry in &mut entries {
            if entry.is_symlink && !entry.is_dir {
                probed_any = true;
                if stream.cwd(&entry.path).await.is_ok() {
                    entry.is_dir = true;
                    entry.size = 0;
                }
            }
        }
        if probed_any {
            let _ = stream.cwd(target).await;
        }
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

    async fn chmod_single(&self, path: &str, mode: u32) -> Result<(), SessionError> {
        let mut stream = self.stream.lock().await;
        stream
            .site(format!("CHMOD {:o} {}", mode & 0o7777, path))
            .await
            .map(|_| ())
            .map_err(|e| SessionError::Ftp(format!("CHMOD not supported or failed: {e}")))
    }

    pub async fn chmod(
        &self,
        path: &str,
        mode: u32,
        recursive_mode: Option<ChmodRecursiveMode>,
    ) -> Result<(), SessionError> {
        if !self.supports_chmod {
            return Err(SessionError::Ftp(
                "CHMOD is not supported by this FTP server".into(),
            ));
        }
        let Some(rmode) = recursive_mode else {
            return self.chmod_single(path, mode).await;
        };
        let prev_last_path = self.last_path();
        let res = self.chmod_recursive_inner(path, mode, rmode).await;
        if let Some(prev) = prev_last_path {
            self.set_last_path(prev);
        }
        res
    }

    fn chmod_recursive_inner<'a>(
        &'a self,
        path: &'a str,
        mode: u32,
        rmode: ChmodRecursiveMode,
    ) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send + 'a>> {
        Box::pin(async move {
            // Read children first (post-order) without holding stream lock across list_dir.
            let children = self.list_dir(path).await?;
            for child in children {
                if child.is_dir {
                    self.chmod_recursive_inner(&child.path, mode, rmode).await?;
                } else if matches!(rmode, ChmodRecursiveMode::All | ChmodRecursiveMode::FilesOnly) {
                    self.chmod_single(&child.path, mode).await?;
                }
            }
            if matches!(rmode, ChmodRecursiveMode::All | ChmodRecursiveMode::DirsOnly) {
                self.chmod_single(path, mode).await?;
            }
            Ok(())
        })
    }

    pub fn upload_from_local<'a>(
        &'a self,
        local_path: &'a Path,
        remote_path: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        self.upload_from_local_with_progress(local_path, remote_path, None)
    }

    pub fn upload_from_local_with_progress<'a>(
        &'a self,
        local_path: &'a Path,
        remote_path: &'a str,
        on_progress: Option<TransferProgressCallback>,
    ) -> Pin<Box<dyn Future<Output = Result<u64, SessionError>> + Send + 'a>> {
        Box::pin(async move {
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
            let res = self
                .upload_from_local_inner(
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
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn upload_from_local_inner<'a>(
        &'a self,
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
                let _ = self.mkdir(&normalized_remote).await;
                let mut dir = tokio::fs::read_dir(local_path).await?;
                let mut total = 0u64;
                while let Some(entry) = dir.next_entry().await? {
                    let name = normalize_nfc(&entry.file_name().to_string_lossy());
                    let child_remote = join_remote_path(&normalized_remote, &name);
                    let child_local = entry.path();
                    total += self
                        .upload_from_local_inner(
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
                *transferred += n as u64;
                if let Some(cb) = on_progress {
                    if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                        cb(*transferred, expected_total.max(*transferred));
                        *last_emit = Instant::now();
                    }
                }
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
        self.download_to_local_with_progress(remote_path, local_path, is_dir, 0, None)
    }

    pub fn download_to_local_with_progress<'a>(
        &'a self,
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
            let res = self
                .download_to_local_inner(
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
    fn download_to_local_inner<'a>(
        &'a self,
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
                    *transferred += n as u64;
                    if let Some(cb) = on_progress {
                        if last_emit.elapsed() >= TRANSFER_PROGRESS_INTERVAL {
                            cb(*transferred, expected_total.max(*transferred));
                            *last_emit = Instant::now();
                        }
                    }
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
                    .download_to_local_inner(
                        &child.path,
                        &child_local,
                        child.is_dir,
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

    pub async fn close(&self) -> Result<(), SessionError> {
        self.keepalive_stop.store(true, Ordering::Release);
        if let Ok(mut guard) = self.keepalive_task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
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
        assert!(!dos_entry.is_symlink);

        let symlink_line = "lrwxrwxrwx 1 alice dev 11 Dec 13 04:00 latest -> releases/v2";
        let symlink_entry = parse_list_line(symlink_line, "/app").unwrap();
        assert_eq!(symlink_entry.name, "latest");
        assert!(symlink_entry.is_symlink);

        let mlsd_link = "type=OS.unix=symlink;modify=20261213040000; current";
        let mlsd_entry = parse_mlsd_line(mlsd_link, "/app").unwrap();
        assert_eq!(mlsd_entry.name, "current");
        assert!(mlsd_entry.is_symlink);
    }

    #[test]
    fn classify_chmod_probe_handles_vsftpd_filezilla_and_feat() {
        assert!(classify_chmod_probe(&["SITE CHMOD".into()], None, None, None));
        assert!(classify_chmod_probe(
            &[],
            Some((214, "CHMOD UMASK HELP")),
            None,
            None
        ));
        assert!(!classify_chmod_probe(
            &[],
            Some((214, "UMASK HELP")),
            None,
            None
        ));
        assert!(!classify_chmod_probe(
            &[],
            Some((500, "Syntax error, command unrecognized.")),
            Some((214, "Command SITE is supported")),
            Some((502, "Command not implemented."))
        ));
        assert!(classify_chmod_probe(
            &[],
            Some((500, "Unknown command")),
            Some((500, "Unknown command")),
            Some((500, "SITE CHMOD needs 2 arguments."))
        ));
        assert!(!classify_chmod_probe(
            &[],
            Some((500, "Unknown command")),
            Some((500, "Unknown command")),
            Some((550, "Permission denied."))
        ));
    }

    async fn spawn_mock_ftp_server(
        chmod_supported: bool,
        noop_count: Arc<std::sync::atomic::AtomicUsize>,
    ) -> std::net::SocketAddr {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);
            let _ = write_half.write_all(b"220 MockFTP Ready\r\n").await;

            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let cmd = line.trim().to_ascii_uppercase();
                if cmd.starts_with("USER ") {
                    let _ = write_half.write_all(b"331 Password required\r\n").await;
                } else if cmd.starts_with("PASS ") {
                    let _ = write_half.write_all(b"230 Login successful.\r\n").await;
                } else if cmd == "FEAT" {
                    let _ = write_half
                        .write_all(b"211-Features:\r\n EPSV\r\n UTF8\r\n211 End\r\n")
                        .await;
                } else if cmd.starts_with("OPTS ") || cmd.starts_with("TYPE ") {
                    let _ = write_half.write_all(b"200 OK\r\n").await;
                } else if cmd == "PWD" {
                    let _ = write_half
                        .write_all(b"257 \"/\" is the current directory.\r\n")
                        .await;
                } else if cmd == "SITE HELP" {
                    if chmod_supported {
                        let _ = write_half.write_all(b"214 CHMOD UMASK HELP\r\n").await;
                    } else {
                        let _ = write_half
                            .write_all(b"502 Command not implemented.\r\n")
                            .await;
                    }
                } else if cmd == "HELP SITE" {
                    let _ = write_half
                        .write_all(b"214 Command SITE is supported\r\n")
                        .await;
                } else if cmd == "SITE CHMOD" {
                    if chmod_supported {
                        let _ = write_half
                            .write_all(b"500 SITE CHMOD needs 2 arguments.\r\n")
                            .await;
                    } else {
                        let _ = write_half
                            .write_all(b"500 Syntax error, command unrecognized.\r\n")
                            .await;
                    }
                } else if cmd == "NOOP" {
                    noop_count.fetch_add(1, Ordering::Relaxed);
                    let _ = write_half.write_all(b"200 NOOP ok.\r\n").await;
                } else if cmd == "QUIT" {
                    let _ = write_half.write_all(b"221 Goodbye.\r\n").await;
                    break;
                } else {
                    let _ = write_half.write_all(b"500 Unknown command\r\n").await;
                }
            }
        });

        addr
    }

    #[tokio::test]
    async fn ftp_keepalive_sends_noop_and_detects_chmod_capability() {
        let noop_count_no = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let addr_no = spawn_mock_ftp_server(false, Arc::clone(&noop_count_no)).await;
        let cfg_no = FtpConnectionConfig {
            host: addr_no.ip().to_string(),
            port: addr_no.port(),
            username: "test".into(),
            password: "pw".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };
        let client_no = FtpClient::connect_with_keepalive(&cfg_no, Duration::from_millis(40))
            .await
            .expect("mock FileZilla-like FTP connect");
        assert!(!client_no.session_info().supports_chmod);
        let chmod_err = client_no
            .chmod("/sample.txt", 0o644, None)
            .await
            .expect_err("chmod must fail when server lacks CHMOD");
        assert!(chmod_err.to_string().contains("not supported"));

        tokio::time::sleep(Duration::from_millis(180)).await;
        assert!(
            noop_count_no.load(Ordering::Relaxed) >= 2,
            "expected keepalive NOOPs while idle"
        );
        client_no.close().await.unwrap();
        let after_close = noop_count_no.load(Ordering::Relaxed);
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(noop_count_no.load(Ordering::Relaxed), after_close);

        let noop_count_yes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let addr_yes = spawn_mock_ftp_server(true, Arc::clone(&noop_count_yes)).await;
        let cfg_yes = FtpConnectionConfig {
            host: addr_yes.ip().to_string(),
            port: addr_yes.port(),
            username: "ftptest".into(),
            password: "pw".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };
        let client_yes = FtpClient::connect_with_keepalive(&cfg_yes, Duration::ZERO)
            .await
            .expect("mock vsftpd-like FTP connect");
        assert!(client_yes.session_info().supports_chmod);
        client_yes.close().await.unwrap();
    }

    #[tokio::test]
    async fn ftp_recursive_chmod_applies_post_order_by_mode() {
        use tokio::io::{AsyncBufReadExt, BufReader};

        let chmod_calls = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let recorded_calls = Arc::clone(&chmod_calls);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);
            let _ = write_half.write_all(b"220 MockFTP Recursive\r\n").await;

            let mut cwd = "/".to_string();
            let mut pending_data: Option<tokio::net::TcpListener> = None;
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let raw = line.trim().to_string();
                let upper = raw.to_ascii_uppercase();
                if upper.starts_with("USER ") {
                    let _ = write_half.write_all(b"331 Password required\r\n").await;
                } else if upper.starts_with("PASS ") {
                    let _ = write_half.write_all(b"230 Login ok\r\n").await;
                } else if upper == "FEAT" {
                    let _ = write_half
                        .write_all(b"211-Features:\r\n EPSV\r\n MLSD\r\n UTF8\r\n211 End\r\n")
                        .await;
                } else if upper.starts_with("OPTS ") || upper.starts_with("TYPE ") {
                    let _ = write_half.write_all(b"200 OK\r\n").await;
                } else if upper == "PWD" {
                    let _ = write_half
                        .write_all(format!("257 \"{cwd}\" is current.\r\n").as_bytes())
                        .await;
                } else if upper == "SITE HELP" {
                    let _ = write_half.write_all(b"214 CHMOD HELP\r\n").await;
                } else if upper == "EPSV" {
                    let data_listener =
                        tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                    let data_port = data_listener.local_addr().unwrap().port();
                    pending_data = Some(data_listener);
                    let _ = write_half
                        .write_all(
                            format!("229 Entering Extended Passive Mode (|||{data_port}|)\r\n")
                                .as_bytes(),
                        )
                        .await;
                } else if let Some(target) = raw.strip_prefix("CWD ").or_else(|| raw.strip_prefix("cwd ")) {
                    cwd = target.trim().to_string();
                    let _ = write_half.write_all(b"250 Directory changed.\r\n").await;
                } else if upper.starts_with("MLSD") {
                    let Some(data_listener) = pending_data.take() else {
                        let _ = write_half.write_all(b"425 Use EPSV first\r\n").await;
                        continue;
                    };
                    let _ = write_half.write_all(b"150 Opening data channel.\r\n").await;
                    let (mut data_conn, _) = data_listener.accept().await.unwrap();
                    let payload = if cwd == "/rootdir" {
                        "type=file;size=10;UNIX.mode=0644; a.txt\r\n\
                         type=dir;UNIX.mode=0755; sub\r\n"
                    } else if cwd == "/rootdir/sub" {
                        "type=file;size=20;UNIX.mode=0644; b.txt\r\n"
                    } else {
                        ""
                    };
                    let _ = data_conn.write_all(payload.as_bytes()).await;
                    let _ = data_conn.shutdown().await;
                    drop(data_conn);
                    let _ = write_half.write_all(b"226 Transfer complete.\r\n").await;
                } else if let Some(rest) = raw.strip_prefix("SITE ") {
                    if let Some(args) = rest.strip_prefix("CHMOD ") {
                        recorded_calls.lock().unwrap().push(args.to_string());
                    }
                    let _ = write_half.write_all(b"200 SITE CHMOD ok.\r\n").await;
                } else if upper == "QUIT" {
                    let _ = write_half.write_all(b"221 Bye\r\n").await;
                    break;
                } else {
                    let _ = write_half.write_all(b"500 Unknown command\r\n").await;
                }
            }
        });

        let cfg = FtpConnectionConfig {
            host: addr.ip().to_string(),
            port: addr.port(),
            username: "ftptest".into(),
            password: "pw".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };
        let client = FtpClient::connect_with_keepalive(&cfg, Duration::ZERO)
            .await
            .unwrap();
        client.set_last_path("/initial".into());

        // 1. Single target (recursive_mode = None)
        client.chmod("/rootdir", 0o750, None).await.unwrap();
        assert_eq!(
            chmod_calls.lock().unwrap().drain(..).collect::<Vec<_>>(),
            vec!["750 /rootdir"]
        );

        // 2. Recursive All (children first, sub before rootdir)
        client
            .chmod("/rootdir", 0o700, Some(ChmodRecursiveMode::All))
            .await
            .unwrap();
        assert_eq!(
            chmod_calls.lock().unwrap().drain(..).collect::<Vec<_>>(),
            vec![
                "700 /rootdir/sub/b.txt",
                "700 /rootdir/sub",
                "700 /rootdir/a.txt",
                "700 /rootdir",
            ]
        );
        // last_path must be preserved across recursive traversal
        assert_eq!(client.last_path().as_deref(), Some("/initial"));

        // 3. Recursive FilesOnly
        client
            .chmod("/rootdir", 0o640, Some(ChmodRecursiveMode::FilesOnly))
            .await
            .unwrap();
        assert_eq!(
            chmod_calls.lock().unwrap().drain(..).collect::<Vec<_>>(),
            vec!["640 /rootdir/sub/b.txt", "640 /rootdir/a.txt"]
        );

        // 4. Recursive DirsOnly
        client
            .chmod("/rootdir", 0o755, Some(ChmodRecursiveMode::DirsOnly))
            .await
            .unwrap();
        assert_eq!(
            chmod_calls.lock().unwrap().drain(..).collect::<Vec<_>>(),
            vec!["755 /rootdir/sub", "755 /rootdir"]
        );

        client.close().await.unwrap();
    }

    #[tokio::test]
    #[ignore = "requires live WSL2 vsftpd containers on 127.0.0.1:2121 and 127.0.0.1:2123"]
    async fn live_vsftpd_chmod_detection_and_keepalive() {
        let make_cfg = |port: u16| FtpConnectionConfig {
            host: "127.0.0.1".into(),
            port,
            username: "ftptest".into(),
            password: "test00!".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };

        let chmod_on = FtpClient::connect_with_keepalive(&make_cfg(2121), Duration::from_secs(2))
            .await
            .expect("connect to CHMOD-enabled vsftpd (:2121)");
        assert!(
            chmod_on.session_info().supports_chmod,
            ":2121 should advertise SITE CHMOD"
        );
        chmod_on
            .write_file("/chmod_probe_test.txt", b"hello")
            .await
            .expect("upload test file on :2121");
        chmod_on
            .chmod("/chmod_probe_test.txt", 0o644, None)
            .await
            .expect("chmod should succeed on :2121");
        let _ = chmod_on.remove_recursive("/chmod_probe_test.txt", false).await;
        chmod_on.close().await.unwrap();

        let chmod_off = FtpClient::connect_with_keepalive(&make_cfg(2123), Duration::from_secs(2))
            .await
            .expect("connect to CHMOD-disabled vsftpd (:2123)");
        assert!(
            !chmod_off.session_info().supports_chmod,
            ":2123 with chmod_enable=NO must report supports_chmod=false"
        );
        let err = chmod_off
            .chmod("/README.txt", 0o644, None)
            .await
            .expect_err("chmod must be blocked when supports_chmod is false");
        assert!(err.to_string().contains("not supported"));
        chmod_off.close().await.unwrap();
    }

    #[tokio::test]
    #[ignore = "requires live WSL2 vsftpd container on 127.0.0.1:2121"]
    async fn live_docker_ftp_recursive_chmod() {
        let cfg = FtpConnectionConfig {
            host: "127.0.0.1".into(),
            port: 2121,
            username: "ftptest".into(),
            password: "test00!".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };
        let client = FtpClient::connect_with_keepalive(&cfg, Duration::ZERO)
            .await
            .expect("connect to ptyloom-test-ftp");
        assert!(client.session_info().supports_chmod);

        let root = "/__ftp_chmod_live_test";
        let _ = client.remove_recursive(root, true).await;
        client.mkdir(root).await.unwrap();
        client.mkdir("/__ftp_chmod_live_test/sub").await.unwrap();
        client
            .write_file("/__ftp_chmod_live_test/a.txt", b"a")
            .await
            .unwrap();
        client
            .write_file("/__ftp_chmod_live_test/sub/b.txt", b"b")
            .await
            .unwrap();

        client
            .chmod(root, 0o755, Some(ChmodRecursiveMode::DirsOnly))
            .await
            .unwrap();
        client
            .chmod(root, 0o644, Some(ChmodRecursiveMode::FilesOnly))
            .await
            .unwrap();

        // FilesOnly changes only files
        client
            .chmod(root, 0o600, Some(ChmodRecursiveMode::FilesOnly))
            .await
            .unwrap();
        let root_entries = client.list_dir(root).await.unwrap();
        let sub_entry = root_entries.iter().find(|e| e.name == "sub").unwrap();
        let a_entry = root_entries.iter().find(|e| e.name == "a.txt").unwrap();
        assert_eq!(sub_entry.permissions.unwrap() & 0o777, 0o755);
        assert_eq!(a_entry.permissions.unwrap() & 0o777, 0o600);

        // All changes both dirs and files
        client
            .chmod(root, 0o750, Some(ChmodRecursiveMode::All))
            .await
            .unwrap();
        let sub_entries = client.list_dir("/__ftp_chmod_live_test/sub").await.unwrap();
        let b_entry = sub_entries.iter().find(|e| e.name == "b.txt").unwrap();
        assert_eq!(b_entry.permissions.unwrap() & 0o777, 0o750);

        let _ = client.remove_recursive(root, true).await;
        client.close().await.unwrap();
    }

    #[tokio::test]
    async fn ftp_login_530_returns_authentication_failed_error() {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);
            let _ = write_half.write_all(b"220 MockFTP Ready\r\n").await;

            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let cmd = line.trim().to_ascii_uppercase();
                if cmd.starts_with("USER ") {
                    let _ = write_half.write_all(b"331 Password required\r\n").await;
                } else if cmd.starts_with("PASS ") {
                    let _ = write_half
                        .write_all(b"530 Login or password incorrect!\r\n")
                        .await;
                    break;
                } else if cmd == "QUIT" {
                    let _ = write_half.write_all(b"221 Goodbye.\r\n").await;
                    break;
                } else {
                    let _ = write_half.write_all(b"500 Unknown command\r\n").await;
                }
            }
        });

        let cfg = FtpConnectionConfig {
            host: addr.ip().to_string(),
            port: addr.port(),
            username: "test".into(),
            password: "wrong".into(),
            tls_mode: FtpTlsMode::None,
            passive: true,
            ignore_cert: false,
        };
        let err = match FtpClient::connect_with_keepalive(&cfg, Duration::ZERO).await {
            Ok(_) => panic!("530 response must fail authentication"),
            Err(err) => err,
        };
        let msg = err.to_string();
        assert!(msg.contains("FTP authentication failed"), "got: {msg}");
        assert!(msg.contains("530"), "got: {msg}");
    }
}

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FtpTlsMode {
    #[default]
    None,
    Explicit,
    Implicit,
}

impl FtpTlsMode {
    pub fn from_protocol_and_opt(protocol: &str, raw: Option<&str>) -> Self {
        if protocol.eq_ignore_ascii_case("ftp") {
            return FtpTlsMode::None;
        }
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "implicit" => FtpTlsMode::Implicit,
            _ => FtpTlsMode::Explicit,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpConnectionConfig {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub tls_mode: FtpTlsMode,
    #[serde(default = "default_true")]
    pub passive: bool,
    #[serde(default)]
    pub ignore_cert: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TftpTransferMode {
    #[default]
    Octet,
    Netascii,
}

impl TftpTransferMode {
    pub fn as_protocol_str(&self) -> &'static str {
        match self {
            TftpTransferMode::Octet => "octet",
            TftpTransferMode::Netascii => "netascii",
        }
    }

    pub fn from_str_opt(raw: Option<&str>) -> Self {
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "netascii" | "ascii" => TftpTransferMode::Netascii,
            _ => TftpTransferMode::Octet,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TftpConnectionConfig {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub mode: TftpTransferMode,
    #[serde(default = "default_block_size")]
    pub block_size: u16,
}

fn default_block_size() -> u16 {
    512
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TftpTransferResult {
    pub bytes: u64,
    pub elapsed_ms: u64,
    pub remote_name: String,
    pub local_path: String,
}

use serde::{Deserialize, Serialize};

pub type SessionId = u32;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct TerminalSize {
    pub cols: u16,
    pub rows: u16,
}

impl Default for TerminalSize {
    fn default() -> Self {
        Self { cols: 100, rows: 30 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "auth_type", rename_all = "snake_case")]
pub enum SshAuth {
    None,
    Password {
        password: String,
    },
    PrivateKey {
        key_path: String,
        passphrase: Option<String>,
    },
}

fn default_encoding() -> String {
    "utf-8".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelnetConfig {
    pub host: String,
    pub port: u16,
    pub size: TerminalSize,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub startup_command: Option<String>,
    #[serde(default)]
    pub keepalive_interval_secs: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "protocol", rename_all = "snake_case")]
pub enum SessionConfig {
    LocalPty {
        shell: Option<String>,
        cwd: Option<String>,
        size: TerminalSize,
        #[serde(default = "default_encoding")]
        encoding: String,
        #[serde(default)]
        startup_command: Option<String>,
        #[serde(default)]
        keepalive_interval_secs: Option<u32>,
    },
    Ssh {
        host: String,
        port: u16,
        username: String,
        auth: SshAuth,
        size: TerminalSize,
        #[serde(default = "default_encoding")]
        encoding: String,
        #[serde(default)]
        startup_command: Option<String>,
        #[serde(default)]
        keepalive_interval_secs: Option<u32>,
    },
    Telnet(TelnetConfig),
}

impl SessionConfig {
    pub fn encoding(&self) -> &str {
        match self {
            SessionConfig::LocalPty { encoding, .. }
            | SessionConfig::Ssh { encoding, .. } => encoding,
            SessionConfig::Telnet(cfg) => &cfg.encoding,
        }
    }

    pub fn startup_command(&self) -> Option<&str> {
        match self {
            SessionConfig::LocalPty {
                startup_command, ..
            }
            | SessionConfig::Ssh {
                startup_command, ..
            } => startup_command.as_deref(),
            SessionConfig::Telnet(cfg) => cfg.startup_command.as_deref(),
        }
    }

    pub fn keepalive_interval_secs(&self) -> Option<u32> {
        match self {
            SessionConfig::LocalPty {
                keepalive_interval_secs,
                ..
            }
            | SessionConfig::Ssh {
                keepalive_interval_secs,
                ..
            } => *keepalive_interval_secs,
            SessionConfig::Telnet(cfg) => cfg.keepalive_interval_secs,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: SessionId,
    pub protocol: String,
    pub label: String,
}

/// Emitted when a remote `lrzsz` command starts a transfer handshake in a terminal session.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModemTriggerEvent {
    pub session_id: SessionId,
    /// `"zmodem"`, `"ymodem"` or `"xmodem"`.
    pub protocol: String,
    /// `"send"` (local to remote) or `"receive"` (remote to local).
    pub direction: String,
}

/// Progress of a running X/Y/ZMODEM transfer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModemProgressEvent {
    pub session_id: SessionId,
    pub protocol: String,
    pub direction: String,
    pub file_name: String,
    pub transferred: u64,
    pub total: u64,
    /// `"running"`, `"completed"`, `"skipped"`, `"cancelled"` or `"error"`.
    pub status: String,
    #[serde(default)]
    pub error: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modem_events_serialize_with_snake_case_fields() {
        let trigger = ModemTriggerEvent {
            session_id: 3,
            protocol: "zmodem".into(),
            direction: "send".into(),
        };
        assert_eq!(
            serde_json::to_string(&trigger).unwrap(),
            r#"{"session_id":3,"protocol":"zmodem","direction":"send"}"#
        );

        let json = r#"{"session_id":3,"protocol":"ymodem","direction":"receive","file_name":"a","transferred":1,"total":2,"status":"running"}"#;
        let progress: ModemProgressEvent = serde_json::from_str(json).unwrap();
        assert_eq!(progress.file_name, "a");
        assert_eq!(progress.error, None);
    }

    #[test]
    fn ssh_auth_none_roundtrip() {
        let auth = SshAuth::None;
        let json = serde_json::to_string(&auth).unwrap();
        assert_eq!(json, r#"{"auth_type":"none"}"#);
        let decoded: SshAuth = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, SshAuth::None);
    }
}

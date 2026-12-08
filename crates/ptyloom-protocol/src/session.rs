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

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SerialParity {
    None,
    Odd,
    Even,
}

impl Default for SerialParity {
    fn default() -> Self {
        Self::None
    }
}

fn default_data_bits() -> u8 {
    8
}

fn default_stop_bits() -> u8 {
    1
}

fn default_encoding() -> String {
    "utf-8".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SerialConfig {
    pub port_name: String,
    pub baud_rate: u32,
    #[serde(default = "default_data_bits")]
    pub data_bits: u8,
    #[serde(default)]
    pub parity: SerialParity,
    #[serde(default = "default_stop_bits")]
    pub stop_bits: u8,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub startup_command: Option<String>,
    #[serde(default)]
    pub keepalive_interval_secs: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelnetConfig {
    pub host: String,
    pub port: u16,
    pub size: TerminalSize,
    #[serde(default = "default_encoding")]
    pub encoding: String,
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
    Serial(SerialConfig),
    Telnet(TelnetConfig),
}

impl SessionConfig {
    pub fn encoding(&self) -> &str {
        match self {
            SessionConfig::LocalPty { encoding, .. }
            | SessionConfig::Ssh { encoding, .. } => encoding,
            SessionConfig::Serial(cfg) => &cfg.encoding,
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
            SessionConfig::Serial(cfg) => cfg.startup_command.as_deref(),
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
            SessionConfig::Serial(cfg) => cfg.keepalive_interval_secs,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_auth_none_roundtrip() {
        let auth = SshAuth::None;
        let json = serde_json::to_string(&auth).unwrap();
        assert_eq!(json, r#"{"auth_type":"none"}"#);
        let decoded: SshAuth = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, SshAuth::None);
    }
}

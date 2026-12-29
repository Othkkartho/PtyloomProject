use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RemoteOsKind {
    Linux,
    Windows,
    Macos,
    Unknown,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChmodRecursiveMode {
    All,
    FilesOnly,
    DirsOnly,
}

fn default_true() -> bool {
    true
}

fn default_protocol_mode() -> String {
    "sftp".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SftpSessionInfo {
    pub home_dir: String,
    pub remote_os: RemoteOsKind,
    #[serde(default)]
    pub last_path: Option<String>,
    #[serde(default = "default_true")]
    pub supports_chmod: bool,
    #[serde(default = "default_protocol_mode")]
    pub protocol_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(default)]
    pub is_symlink: bool,
    pub size: u64,
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
    #[serde(default)]
    pub owner: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferProgressEvent {
    pub transfer_id: String,
    pub transferred: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalFsInfo {
    pub home_dir: String,
    pub roots: Vec<String>,
    pub separator: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalFsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(default)]
    pub is_symlink: bool,
    pub size: u64,
    pub modified: Option<u64>,
    pub file_type: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chmod_recursive_mode_serde_roundtrip() {
        for (variant, expected_json) in [
            (ChmodRecursiveMode::All, "\"all\""),
            (ChmodRecursiveMode::FilesOnly, "\"files_only\""),
            (ChmodRecursiveMode::DirsOnly, "\"dirs_only\""),
        ] {
            let encoded = serde_json::to_string(&variant).unwrap();
            assert_eq!(encoded, expected_json);
            let decoded: ChmodRecursiveMode = serde_json::from_str(&encoded).unwrap();
            assert_eq!(decoded, variant);
        }
    }
}

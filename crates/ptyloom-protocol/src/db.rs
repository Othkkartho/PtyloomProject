use crate::SessionId;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DbEngine {
    Postgresql,
    Mysql,
    Mariadb,
    Sqlite,
}

impl DbEngine {
    pub fn as_str(&self) -> &'static str {
        match self {
            DbEngine::Postgresql => "postgresql",
            DbEngine::Mysql => "mysql",
            DbEngine::Mariadb => "mariadb",
            DbEngine::Sqlite => "sqlite",
        }
    }

    pub fn from_str_opt(raw: Option<&str>) -> Self {
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "mysql" => DbEngine::Mysql,
            "mariadb" => DbEngine::Mariadb,
            "sqlite" | "sqlite3" => DbEngine::Sqlite,
            _ => DbEngine::Postgresql,
        }
    }

    pub fn default_port(&self) -> u16 {
        match self {
            DbEngine::Postgresql => 5432,
            DbEngine::Mysql | DbEngine::Mariadb => 3306,
            DbEngine::Sqlite => 0,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum DbSslMode {
    Disable,
    #[default]
    Prefer,
    Require,
}

impl DbSslMode {
    pub fn from_str_opt(raw: Option<&str>) -> Self {
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "disable" | "disabled" => DbSslMode::Disable,
            "require" | "required" => DbSslMode::Require,
            _ => DbSslMode::Prefer,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DbConnectionConfig {
    pub engine: DbEngine,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub database: String,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub ssl_mode: DbSslMode,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DbColumnMeta {
    pub name: String,
    pub type_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DbQueryResult {
    pub is_result_set: bool,
    pub columns: Vec<DbColumnMeta>,
    pub rows: Vec<Vec<Option<String>>>,
    pub rows_affected: u64,
    pub elapsed_ms: u64,
    pub message: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DbSessionInfo {
    pub session_id: SessionId,
    pub engine: DbEngine,
    pub label: String,
    pub database: String,
    pub server_version: Option<String>,
}

use crate::backend::SessionError;
use crate::backends::ftp::ensure_rustls_ring_provider;
use futures_util::StreamExt;
use ptyloom_protocol::{
    DbColumnMeta, DbConnectionConfig, DbEngine, DbQueryResult, DbSslMode,
};
use rusqlite::types::ValueRef as SqliteValueRef;
use rusqlite::Connection as SqliteConnection;
use sqlx_core::column::Column;
use sqlx_core::raw_sql::raw_sql;
use sqlx_core::row::Row;
use sqlx_core::sql_str::AssertSqlSafe;
use sqlx_core::type_info::TypeInfo;
use sqlx_core::value::ValueRef;
use sqlx_core::Either;
use sqlx_mysql::{MySqlConnectOptions, MySqlPool, MySqlPoolOptions, MySqlRow, MySqlSslMode};
use sqlx_postgres::{PgConnectOptions, PgPool, PgPoolOptions, PgRow, PgSslMode};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_DISPLAY_ROWS: usize = 5000;

enum DbBackendHandle {
    Postgres(PgPool),
    Mysql(MySqlPool),
    Sqlite(Arc<Mutex<SqliteConnection>>),
}

pub struct DatabaseClient {
    engine: DbEngine,
    database: String,
    label: String,
    server_version: Option<String>,
    handle: DbBackendHandle,
}

fn format_hex_bytes(bytes: &[u8]) -> String {
    const MAX_HEX_BYTES: usize = 1024;
    let slice = if bytes.len() > MAX_HEX_BYTES {
        &bytes[..MAX_HEX_BYTES]
    } else {
        bytes
    };
    let mut out = String::with_capacity(2 + slice.len() * 2 + 16);
    out.push_str("0x");
    for b in slice {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    if bytes.len() > MAX_HEX_BYTES {
        out.push_str(&format!("... ({} bytes)", bytes.len()));
    }
    out
}

fn sql_looks_like_query(sql: &str) -> bool {
    let mut s = sql.trim_start();
    loop {
        if let Some(rest) = s.strip_prefix("--") {
            match rest.find('\n') {
                Some(idx) => s = rest[idx + 1..].trim_start(),
                None => return false,
            }
        } else if let Some(rest) = s.strip_prefix("/*") {
            match rest.find("*/") {
                Some(idx) => s = rest[idx + 2..].trim_start(),
                None => return false,
            }
        } else {
            break;
        }
    }
    let first_word = s
        .split(|c: char| c.is_whitespace() || c == '(' || c == ';')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    matches!(
        first_word.as_str(),
        "SELECT" | "WITH" | "SHOW" | "EXPLAIN" | "PRAGMA" | "DESCRIBE" | "DESC" | "TABLE" | "VALUES"
    )
}

fn decode_pg_cell(row: &PgRow, idx: usize) -> Option<String> {
    let raw = row.try_get_raw(idx).ok()?;
    if raw.is_null() {
        return None;
    }
    if let Ok(Some(s)) = row.try_get_unchecked::<Option<String>, _>(idx) {
        return Some(s);
    }
    if let Ok(Some(bytes)) = row.try_get_unchecked::<Option<Vec<u8>>, _>(idx) {
        return Some(match String::from_utf8(bytes) {
            Ok(s) => s,
            Err(e) => format_hex_bytes(e.as_bytes()),
        });
    }
    Some("<unsupported>".to_string())
}

fn decode_mysql_cell(row: &MySqlRow, idx: usize) -> Option<String> {
    let raw = row.try_get_raw(idx).ok()?;
    if raw.is_null() {
        return None;
    }
    if let Ok(Some(s)) = row.try_get_unchecked::<Option<String>, _>(idx) {
        return Some(s);
    }
    if let Ok(Some(bytes)) = row.try_get_unchecked::<Option<Vec<u8>>, _>(idx) {
        return Some(match String::from_utf8(bytes) {
            Ok(s) => s,
            Err(e) => format_hex_bytes(e.as_bytes()),
        });
    }
    Some("<unsupported>".to_string())
}

fn build_result_message(is_result_set: bool, row_count: usize, rows_affected: u64, truncated: bool) -> String {
    if is_result_set {
        if truncated {
            format!("Query executed successfully (showing first {row_count} rows, truncated)")
        } else {
            format!("Query executed successfully ({row_count} rows returned)")
        }
    } else {
        format!("Statement executed successfully ({rows_affected} rows affected)")
    }
}

fn build_pg_options(cfg: &DbConnectionConfig) -> PgConnectOptions {
    let ssl_mode = match cfg.ssl_mode {
        DbSslMode::Disable => PgSslMode::Disable,
        DbSslMode::Prefer => PgSslMode::Prefer,
        DbSslMode::Require => PgSslMode::Require,
    };
    let mut opts = PgConnectOptions::new()
        .host(if cfg.host.trim().is_empty() {
            "127.0.0.1"
        } else {
            cfg.host.trim()
        })
        .port(if cfg.port == 0 { 5432 } else { cfg.port })
        .ssl_mode(ssl_mode);
    if !cfg.username.trim().is_empty() {
        opts = opts.username(cfg.username.trim());
    }
    if !cfg.password.is_empty() {
        opts = opts.password(&cfg.password);
    }
    if !cfg.database.trim().is_empty() {
        opts = opts.database(cfg.database.trim());
    }
    opts
}

fn build_mysql_options(cfg: &DbConnectionConfig) -> MySqlConnectOptions {
    let ssl_mode = match cfg.ssl_mode {
        DbSslMode::Disable => MySqlSslMode::Disabled,
        DbSslMode::Prefer => MySqlSslMode::Preferred,
        DbSslMode::Require => MySqlSslMode::Required,
    };
    let mut opts = MySqlConnectOptions::new()
        .host(if cfg.host.trim().is_empty() {
            "127.0.0.1"
        } else {
            cfg.host.trim()
        })
        .port(if cfg.port == 0 { 3306 } else { cfg.port })
        .ssl_mode(ssl_mode);
    if !cfg.username.trim().is_empty() {
        opts = opts.username(cfg.username.trim());
    }
    if !cfg.password.is_empty() {
        opts = opts.password(&cfg.password);
    }
    if !cfg.database.trim().is_empty() {
        opts = opts.database(cfg.database.trim());
    }
    opts
}

impl DatabaseClient {
    pub async fn connect(cfg: &DbConnectionConfig) -> Result<Self, SessionError> {
        ensure_rustls_ring_provider();
        match cfg.engine {
            DbEngine::Postgresql => {
                let opts = build_pg_options(cfg);
                let pool = PgPoolOptions::new()
                    .max_connections(4)
                    .acquire_timeout(Duration::from_secs(10))
                    .connect_with(opts)
                    .await
                    .map_err(|e| SessionError::Database(e.to_string()))?;

                let server_version: Option<String> = raw_sql("SELECT version()")
                    .fetch_optional(&pool)
                    .await
                    .ok()
                    .flatten()
                    .and_then(|row| decode_pg_cell(&row, 0));

                let db_name = if cfg.database.trim().is_empty() {
                    "postgres".to_string()
                } else {
                    cfg.database.trim().to_string()
                };
                let host = if cfg.host.trim().is_empty() {
                    "127.0.0.1"
                } else {
                    cfg.host.trim()
                };
                let port = if cfg.port == 0 { 5432 } else { cfg.port };
                let label = format!("{host}:{port}/{db_name}");

                Ok(Self {
                    engine: DbEngine::Postgresql,
                    database: db_name,
                    label,
                    server_version,
                    handle: DbBackendHandle::Postgres(pool),
                })
            }
            DbEngine::Mysql | DbEngine::Mariadb => {
                let opts = build_mysql_options(cfg);
                let pool = MySqlPoolOptions::new()
                    .max_connections(4)
                    .acquire_timeout(Duration::from_secs(10))
                    .connect_with(opts)
                    .await
                    .map_err(|e| SessionError::Database(e.to_string()))?;

                let server_version: Option<String> = raw_sql("SELECT VERSION()")
                    .fetch_optional(&pool)
                    .await
                    .ok()
                    .flatten()
                    .and_then(|row| decode_mysql_cell(&row, 0));

                let db_name = cfg.database.trim().to_string();
                let host = if cfg.host.trim().is_empty() {
                    "127.0.0.1"
                } else {
                    cfg.host.trim()
                };
                let port = if cfg.port == 0 { 3306 } else { cfg.port };
                let label = if db_name.is_empty() {
                    format!("{host}:{port}")
                } else {
                    format!("{host}:{port}/{db_name}")
                };

                Ok(Self {
                    engine: cfg.engine,
                    database: db_name,
                    label,
                    server_version,
                    handle: DbBackendHandle::Mysql(pool),
                })
            }
            DbEngine::Sqlite => {
                let file_path = cfg
                    .file_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|p| !p.is_empty())
                    .map(str::to_string)
                    .ok_or_else(|| SessionError::Database("SQLite database file path is required".into()))?;

                let path_clone = file_path.clone();
                let (conn, ver) = tokio::task::spawn_blocking(move || {
                    let conn = SqliteConnection::open(&path_clone)
                        .map_err(|e| SessionError::Database(e.to_string()))?;
                    let ver: Option<String> = conn
                        .query_row("SELECT sqlite_version()", [], |r| r.get(0))
                        .ok();
                    Ok::<_, SessionError>((conn, ver))
                })
                .await
                .map_err(|e| SessionError::Database(e.to_string()))??;

                let db_name = std::path::Path::new(&file_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| file_path.clone());

                Ok(Self {
                    engine: DbEngine::Sqlite,
                    database: db_name,
                    label: file_path,
                    server_version: ver,
                    handle: DbBackendHandle::Sqlite(Arc::new(Mutex::new(conn))),
                })
            }
        }
    }

    pub fn engine(&self) -> DbEngine {
        self.engine
    }

    pub fn database(&self) -> &str {
        &self.database
    }

    pub fn label(&self) -> &str {
        &self.label
    }

    pub fn server_version(&self) -> Option<&str> {
        self.server_version.as_deref()
    }

    pub async fn test_connection(cfg: &DbConnectionConfig) -> Result<Option<String>, SessionError> {
        let client = Self::connect(cfg).await?;
        let version = client.server_version().map(str::to_string);
        let _ = client.execute_query("SELECT 1").await?;
        client.close().await;
        Ok(version)
    }

    pub async fn execute_query(&self, sql: &str) -> Result<DbQueryResult, SessionError> {
        let trimmed = sql.trim();
        if trimmed.is_empty() {
            return Err(SessionError::Database("SQL query cannot be empty".into()));
        }

        let started = Instant::now();
        let looks_like_select = sql_looks_like_query(trimmed);

        match &self.handle {
            DbBackendHandle::Postgres(pool) => {
                let mut columns: Vec<DbColumnMeta> = Vec::new();
                let mut rows: Vec<Vec<Option<String>>> = Vec::new();
                let mut rows_affected: u64 = 0;
                let mut saw_result_set = false;
                let mut truncated = false;

                {
                    let mut stream = raw_sql(AssertSqlSafe(trimmed.to_string())).fetch_many(pool);
                    while let Some(item) = stream.next().await {
                        match item.map_err(|e| SessionError::Database(e.to_string()))? {
                            Either::Left(done) => {
                                rows_affected = rows_affected.saturating_add(done.rows_affected());
                            }
                            Either::Right(row) => {
                                saw_result_set = true;
                                if columns.is_empty() {
                                    columns = row
                                        .columns()
                                        .iter()
                                        .map(|c| DbColumnMeta {
                                            name: c.name().to_string(),
                                            type_name: c.type_info().name().to_string(),
                                        })
                                        .collect();
                                }
                                if rows.len() < MAX_DISPLAY_ROWS {
                                    let mut vals = Vec::with_capacity(row.columns().len());
                                    for i in 0..row.columns().len() {
                                        vals.push(decode_pg_cell(&row, i));
                                    }
                                    rows.push(vals);
                                } else {
                                    truncated = true;
                                }
                            }
                        }
                    }
                }

                let is_result_set = saw_result_set || looks_like_select;
                let elapsed_ms = started.elapsed().as_millis() as u64;
                let message = build_result_message(is_result_set, rows.len(), rows_affected, truncated);
                Ok(DbQueryResult {
                    is_result_set,
                    columns,
                    rows,
                    rows_affected,
                    elapsed_ms,
                    message,
                    truncated,
                })
            }
            DbBackendHandle::Mysql(pool) => {
                let mut columns: Vec<DbColumnMeta> = Vec::new();
                let mut rows: Vec<Vec<Option<String>>> = Vec::new();
                let mut rows_affected: u64 = 0;
                let mut saw_result_set = false;
                let mut truncated = false;

                {
                    let mut stream = raw_sql(AssertSqlSafe(trimmed.to_string())).fetch_many(pool);
                    while let Some(item) = stream.next().await {
                        match item.map_err(|e| SessionError::Database(e.to_string()))? {
                            Either::Left(done) => {
                                rows_affected = rows_affected.saturating_add(done.rows_affected());
                            }
                            Either::Right(row) => {
                                saw_result_set = true;
                                if columns.is_empty() {
                                    columns = row
                                        .columns()
                                        .iter()
                                        .map(|c| DbColumnMeta {
                                            name: c.name().to_string(),
                                            type_name: c.type_info().name().to_string(),
                                        })
                                        .collect();
                                }
                                if rows.len() < MAX_DISPLAY_ROWS {
                                    let mut vals = Vec::with_capacity(row.columns().len());
                                    for i in 0..row.columns().len() {
                                        vals.push(decode_mysql_cell(&row, i));
                                    }
                                    rows.push(vals);
                                } else {
                                    truncated = true;
                                }
                            }
                        }
                    }
                }

                let is_result_set = saw_result_set || looks_like_select;
                let elapsed_ms = started.elapsed().as_millis() as u64;
                let message = build_result_message(is_result_set, rows.len(), rows_affected, truncated);
                Ok(DbQueryResult {
                    is_result_set,
                    columns,
                    rows,
                    rows_affected,
                    elapsed_ms,
                    message,
                    truncated,
                })
            }
            DbBackendHandle::Sqlite(conn_arc) => {
                let conn_arc = Arc::clone(conn_arc);
                let sql_owned = trimmed.to_string();
                let mut result = tokio::task::spawn_blocking(move || {
                    let conn = conn_arc
                        .lock()
                        .map_err(|_| SessionError::Database("SQLite connection lock poisoned".into()))?;
                    execute_sqlite_query(&conn, &sql_owned, looks_like_select)
                })
                .await
                .map_err(|e| SessionError::Database(e.to_string()))??;
                result.elapsed_ms = started.elapsed().as_millis() as u64;
                Ok(result)
            }
        }
    }

    pub async fn close(&self) {
        match &self.handle {
            DbBackendHandle::Postgres(pool) => pool.close().await,
            DbBackendHandle::Mysql(pool) => pool.close().await,
            DbBackendHandle::Sqlite(_) => {}
        }
    }
}

fn execute_sqlite_query(
    conn: &SqliteConnection,
    sql: &str,
    looks_like_select: bool,
) -> Result<DbQueryResult, SessionError> {
    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(err) => {
            // Multi-statement DDL/DML scripts fail prepare() with multi-statement error or run via execute_batch
            let before_changes = conn.total_changes();
            if conn.execute_batch(sql).is_ok() {
                let affected = conn.total_changes().saturating_sub(before_changes);
                return Ok(DbQueryResult {
                    is_result_set: false,
                    columns: Vec::new(),
                    rows: Vec::new(),
                    rows_affected: affected,
                    elapsed_ms: 0,
                    message: build_result_message(false, 0, affected, false),
                    truncated: false,
                });
            }
            return Err(SessionError::Database(err.to_string()));
        }
    };

    let col_count = stmt.column_count();
    if col_count > 0 || looks_like_select {
        let columns: Vec<DbColumnMeta> = stmt
            .column_names()
            .into_iter()
            .map(|name| DbColumnMeta {
                name: name.to_string(),
                type_name: "ANY".to_string(),
            })
            .collect();

        let mut rows_out = Vec::new();
        let mut truncated = false;
        let mut raw_rows = stmt
            .query([])
            .map_err(|e| SessionError::Database(e.to_string()))?;

        while let Some(row) = raw_rows
            .next()
            .map_err(|e| SessionError::Database(e.to_string()))?
        {
            if rows_out.len() >= MAX_DISPLAY_ROWS {
                truncated = true;
                break;
            }
            let mut row_vals = Vec::with_capacity(col_count);
            for i in 0..col_count {
                let val_ref = row
                    .get_ref(i)
                    .map_err(|e| SessionError::Database(e.to_string()))?;
                let formatted = match val_ref {
                    SqliteValueRef::Null => None,
                    SqliteValueRef::Integer(n) => Some(n.to_string()),
                    SqliteValueRef::Real(f) => Some(f.to_string()),
                    SqliteValueRef::Text(bytes) => {
                        Some(String::from_utf8_lossy(bytes).into_owned())
                    }
                    SqliteValueRef::Blob(bytes) => Some(format_hex_bytes(bytes)),
                };
                row_vals.push(formatted);
            }
            rows_out.push(row_vals);
        }

        let message = build_result_message(true, rows_out.len(), 0, truncated);
        Ok(DbQueryResult {
            is_result_set: true,
            columns,
            rows: rows_out,
            rows_affected: 0,
            elapsed_ms: 0,
            message,
            truncated,
        })
    } else {
        let affected = stmt
            .execute([])
            .map_err(|e| SessionError::Database(e.to_string()))? as u64;
        let message = build_result_message(false, 0, affected, false);
        Ok(DbQueryResult {
            is_result_set: false,
            columns: Vec::new(),
            rows: Vec::new(),
            rows_affected: affected,
            elapsed_ms: 0,
            message,
            truncated: false,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_create_insert_select_update_delete_and_error() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let db_path = std::env::temp_dir().join(format!("ptyloom_db_test_{nanos}.sqlite"));

        let cfg = DbConnectionConfig {
            engine: DbEngine::Sqlite,
            host: String::new(),
            port: 0,
            username: String::new(),
            password: String::new(),
            database: String::new(),
            file_path: Some(db_path.to_string_lossy().into_owned()),
            ssl_mode: DbSslMode::Disable,
        };

        let ver = DatabaseClient::test_connection(&cfg).await.unwrap();
        assert!(ver.is_some());

        let client = DatabaseClient::connect(&cfg).await.unwrap();
        let create_res = client
            .execute_query("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, score REAL, note TEXT, raw BLOB)")
            .await
            .unwrap();
        assert!(!create_res.is_result_set);

        let ins_res = client
            .execute_query("INSERT INTO items (id, name, score, note, raw) VALUES (1, '한글', 98.5, NULL, X'CAFE'), (2, 'beta', 10.0, 'ok', NULL)")
            .await
            .unwrap();
        assert!(!ins_res.is_result_set);
        assert_eq!(ins_res.rows_affected, 2);

        let sel_res = client
            .execute_query("SELECT id, name, score, note, raw FROM items ORDER BY id ASC")
            .await
            .unwrap();
        assert!(sel_res.is_result_set);
        assert_eq!(sel_res.columns.len(), 5);
        assert_eq!(sel_res.columns[1].name, "name");
        assert_eq!(sel_res.rows.len(), 2);
        assert_eq!(sel_res.rows[0][0].as_deref(), Some("1"));
        assert_eq!(sel_res.rows[0][1].as_deref(), Some("한글"));
        assert_eq!(sel_res.rows[0][2].as_deref(), Some("98.5"));
        assert_eq!(sel_res.rows[0][3], None);
        assert_eq!(sel_res.rows[0][4].as_deref(), Some("0xcafe"));

        let empty_sel = client
            .execute_query("SELECT id, name FROM items WHERE id = 999")
            .await
            .unwrap();
        assert!(empty_sel.is_result_set);
        assert_eq!(empty_sel.columns.len(), 2);
        assert!(empty_sel.rows.is_empty());

        let upd_res = client
            .execute_query("UPDATE items SET note = 'updated' WHERE id = 1")
            .await
            .unwrap();
        assert!(!upd_res.is_result_set);
        assert_eq!(upd_res.rows_affected, 1);

        let del_res = client
            .execute_query("DELETE FROM items")
            .await
            .unwrap();
        assert!(!del_res.is_result_set);
        assert_eq!(del_res.rows_affected, 2);

        let err = client.execute_query("SELECT * FROM nonexistent_table").await.unwrap_err();
        assert!(err.to_string().contains("nonexistent_table"));

        client.close().await;
        let _ = std::fs::remove_file(&db_path);
    }
}

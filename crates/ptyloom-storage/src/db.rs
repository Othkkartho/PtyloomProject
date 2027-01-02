use crate::vault::{
    create_config_vault_section, decrypt_aes256_cbc_with_key, derive_convenience_key,
    derive_vault_keys, encrypt_aes256_cbc_with_key, generate_salt, load_vault_config,
    save_vault_config, unwrap_config_vault_section, SecretVault, VaultConfigFile, VaultError,
    VAULT_PBKDF2_ITERATIONS,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::Utc;
use ptyloom_protocol::{
    AppSettings, Bookmark, BookmarkExportBundle, BookmarkImportRequest, BookmarkImportResult,
    BookmarkTree, ExportVaultMetadata, ExportedBookmark, Folder, FtpConnectionConfig, FtpTlsMode,
    ImportMode, MasterKeyMode, MasterPasswordStatus, PasteBookmarkItemsRequest,
    PasteBookmarkItemsResult, PasteMode, SessionConfig, SshAuth, TelnetConfig, TerminalSize,
    TreeReorderRequest, WorkspaceState,
};
use pbkdf2::pbkdf2_hmac;
use rand::rngs::SysRng;
use rand::TryRng;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use subtle::ConstantTimeEq;
use thiserror::Error;
use uuid::Uuid;
use zeroize::Zeroizing;

const KEYRING_SERVICE: &str = "ptyloom-terminal";
const KEYRING_ACCOUNT: &str = "master-key";

fn validate_folder_hierarchy(
    parent_map: &HashMap<String, Option<String>>,
) -> Result<(), StorageError> {
    for id in parent_map.keys() {
        let mut visited = HashSet::new();
        let mut cur = Some(id.as_str());
        while let Some(node_id) = cur {
            if !visited.insert(node_id) {
                return Err(StorageError::Invalid(
                    "Folder hierarchy cycle detected".into(),
                ));
            }
            cur = parent_map.get(node_id).and_then(|p| p.as_deref());
        }
    }
    Ok(())
}

/// Canonicalizes a keyboard shortcut combo so duplicate checks are case- and order-insensitive.
pub fn canonicalize_shortcut(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let parts: Vec<String> = trimmed
        .split('+')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| match s.to_ascii_lowercase().as_str() {
            "cmd" | "command" | "meta" | "super" | "cmdorctrl" | "ctrl" | "control" => {
                "ctrl".into()
            }
            "option" | "alt" => "alt".into(),
            "shift" => "shift".into(),
            "return" | "enter" => "enter".into(),
            "esc" | "escape" => "escape".into(),
            other => other.to_string(),
        })
        .collect();
    if parts.is_empty() {
        return String::new();
    }
    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut key_parts = Vec::new();
    for p in parts {
        match p.as_str() {
            "ctrl" => has_ctrl = true,
            "alt" => has_alt = true,
            "shift" => has_shift = true,
            _ => key_parts.push(p),
        }
    }
    let mut out = Vec::new();
    if has_ctrl {
        out.push("ctrl".to_string());
    }
    if has_alt {
        out.push("alt".to_string());
    }
    if has_shift {
        out.push("shift".to_string());
    }
    out.extend(key_parts);
    out.join("+")
}

/// Migrates renamed legacy shortcut keys, removes obsolete unknown keys,
/// and optionally fills newly added default shortcuts without introducing collisions.
pub fn sanitize_shortcuts(
    shortcuts: &mut HashMap<String, String>,
    fill_missing_defaults: bool,
) {
    let defaults = AppSettings::default().shortcuts;

    // Legacy rename: `toggle_sftp` -> `open_sftp`.
    if let Some(legacy_sftp) = shortcuts.remove("toggle_sftp") {
        let open_missing_or_empty = shortcuts
            .get("open_sftp")
            .map(|v| v.trim().is_empty())
            .unwrap_or(true);
        if open_missing_or_empty && !legacy_sftp.trim().is_empty() {
            shortcuts.insert("open_sftp".into(), legacy_sftp);
        }
    }

    // Prune obsolete/removed action IDs (e.g. `toggle_open_sessions`).
    shortcuts.retain(|k, _| defaults.contains_key(k));

    if fill_missing_defaults {
        let mut used_shortcuts: HashSet<String> = shortcuts
            .values()
            .map(|v| canonicalize_shortcut(v))
            .filter(|v| !v.is_empty())
            .collect();
        for (k, v) in defaults {
            if !shortcuts.contains_key(&k) {
                let canon = canonicalize_shortcut(&v);
                if canon.is_empty() || used_shortcuts.contains(&canon) {
                    shortcuts.insert(k, String::new());
                } else {
                    used_shortcuts.insert(canon);
                    shortcuts.insert(k, v);
                }
            }
        }
    }
}

/// Rejects duplicate non-empty shortcut bindings across actions.
pub fn validate_no_duplicate_shortcuts(
    shortcuts: &HashMap<String, String>,
) -> Result<(), StorageError> {
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut keys: Vec<&String> = shortcuts.keys().collect();
    keys.sort();
    for action in keys {
        let raw = &shortcuts[action];
        let canon = canonicalize_shortcut(raw);
        if canon.is_empty() {
            continue;
        }
        if let Some(existing_action) = seen.insert(canon, action.clone()) {
            return Err(StorageError::Invalid(format!(
                "Duplicate shortcut '{raw}' assigned to both '{existing_action}' and '{action}'."
            )));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredMasterPassword {
    salt_b64: String,
    hash_b64: String,
    iterations: u32,
}

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("Vault error: {0}")]
    Vault(#[from] VaultError),
    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("Bookmark not found: {0}")]
    NotFound(String),
    #[error("Invalid operation: {0}")]
    Invalid(String),
    #[error("Lock poisoned")]
    Lock,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyCheck {
    Trusted,
    NewlyAdded,
    Mismatch { expected: String, actual: String },
}

struct VaultRuntime {
    config: VaultConfigFile,
    active_vault: Option<SecretVault>,
    active_vault_password: Option<Zeroizing<String>>,
}

pub struct StorageRepository {
    conn: Mutex<Connection>,
    config_path: Option<PathBuf>,
    fallback_key_path: Option<PathBuf>,
    vault_state: RwLock<VaultRuntime>,
}

impl StorageRepository {
    pub fn open(db_path: &Path) -> Result<Self, StorageError> {
        let data_dir = db_path.parent().unwrap_or_else(|| Path::new("."));
        if !data_dir.as_os_str().is_empty() {
            std::fs::create_dir_all(data_dir).ok();
        }
        let conn = Connection::open(db_path)?;
        let fallback_key_path = data_dir.join(".ptyloom-master.key");
        let config_path = data_dir.join("ptyloom.config.json");
        let config = load_vault_config(&config_path)?;

        let active_vault = match config.master_key_mode {
            MasterKeyMode::Vault if config.vault.is_some() => None,
            MasterKeyMode::Convenience => Some(SecretVault::from_raw_key(*derive_convenience_key())),
            _ => Some(SecretVault::open(
                KEYRING_SERVICE,
                KEYRING_ACCOUNT,
                &fallback_key_path,
            )?),
        };

        let repo = Self {
            conn: Mutex::new(conn),
            config_path: Some(config_path),
            fallback_key_path: Some(fallback_key_path),
            vault_state: RwLock::new(VaultRuntime {
                config,
                active_vault,
                active_vault_password: None,
            }),
        };
        repo.init_schema()?;
        Ok(repo)
    }

    pub fn open_in_memory() -> Result<Self, StorageError> {
        let conn = Connection::open_in_memory()?;
        let repo = Self {
            conn: Mutex::new(conn),
            config_path: None,
            fallback_key_path: None,
            vault_state: RwLock::new(VaultRuntime {
                config: VaultConfigFile::default(),
                active_vault: Some(SecretVault::ephemeral()),
                active_vault_password: None,
            }),
        };
        repo.init_schema()?;
        Ok(repo)
    }

    fn encrypt_with_active_vault(&self, plaintext: &str) -> Result<String, StorageError> {
        let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
        let vault = state
            .active_vault
            .as_ref()
            .ok_or_else(|| StorageError::Invalid("Vault is locked".into()))?;
        Ok(vault.encrypt(plaintext)?)
    }

    fn decrypt_with_active_vault(&self, ciphertext: &str) -> Result<String, StorageError> {
        let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
        let vault = state
            .active_vault
            .as_ref()
            .ok_or_else(|| StorageError::Invalid("Vault is locked".into()))?;
        Ok(vault.decrypt(ciphertext)?)
    }

    pub fn master_key_mode(&self) -> Result<MasterKeyMode, StorageError> {
        let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
        Ok(state.config.master_key_mode)
    }

    fn init_schema(&self) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                parent_id TEXT NULL,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS bookmarks (
                id TEXT PRIMARY KEY,
                folder_id TEXT NULL,
                name TEXT NOT NULL,
                protocol TEXT NOT NULL,
                host TEXT NULL,
                port INTEGER NULL,
                username TEXT NULL,
                shell TEXT NULL,
                cwd TEXT NULL,
                serial_port TEXT NULL,
                baud_rate INTEGER NULL,
                auth_type TEXT NULL,
                key_path TEXT NULL,
                credential_id TEXT NULL,
                encoding TEXT NOT NULL DEFAULT 'utf-8',
                sort_order INTEGER NOT NULL DEFAULT 0,
                port_forwards_json TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '',
                startup_command TEXT NULL,
                keepalive_interval_secs INTEGER NULL,
                ftp_tls_mode TEXT NULL,
                ftp_passive INTEGER NULL,
                ftp_ignore_cert INTEGER NULL,
                tftp_mode TEXT NULL,
                tftp_block_size INTEGER NULL,
                db_engine TEXT NULL,
                db_name TEXT NULL,
                db_file_path TEXT NULL,
                db_ssl_mode TEXT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS secrets (
                id TEXT PRIMARY KEY,
                ciphertext_b64 TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS known_hosts (
                host_port TEXT PRIMARY KEY,
                algorithm TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                first_seen_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            ",
        )?;

        let existing_cols: HashSet<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(bookmarks)")?;
            let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
            cols.collect::<Result<HashSet<_>, _>>()?
        };

        let migrations = [
            ("sort_order", "INTEGER NOT NULL DEFAULT 0"),
            ("encoding", "TEXT NOT NULL DEFAULT 'utf-8'"),
            ("startup_command", "TEXT NULL"),
            ("keepalive_interval_secs", "INTEGER NULL"),
            ("ftp_tls_mode", "TEXT NULL"),
            ("ftp_passive", "INTEGER NULL"),
            ("ftp_ignore_cert", "INTEGER NULL"),
            ("tftp_mode", "TEXT NULL"),
            ("tftp_block_size", "INTEGER NULL"),
            ("db_engine", "TEXT NULL"),
            ("db_name", "TEXT NULL"),
            ("db_file_path", "TEXT NULL"),
            ("db_ssl_mode", "TEXT NULL"),
        ];
        for (col_name, col_def) in migrations {
            if !existing_cols.contains(col_name) {
                conn.execute(
                    &format!("ALTER TABLE bookmarks ADD COLUMN {col_name} {col_def}"),
                    [],
                )?;
            }
        }

        let existing_folder_cols: HashSet<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(folders)")?;
            let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
            cols.collect::<Result<HashSet<_>, _>>()?
        };
        if !existing_folder_cols.contains("updated_at") {
            conn.execute(
                "ALTER TABLE folders ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        Ok(())
    }

    fn row_to_bookmark(row: &rusqlite::Row) -> rusqlite::Result<Bookmark> {
        let pf_json: String = row.get(14)?;
        let port_forwards = serde_json::from_str(&pf_json).unwrap_or_default();
        Ok(Bookmark {
            id: row.get(0)?,
            folder_id: row.get(1)?,
            name: row.get(2)?,
            protocol: row.get(3)?,
            host: row.get(4)?,
            port: row.get::<_, Option<i64>>(5)?.map(|p| p as u16),
            username: row.get(6)?,
            shell: row.get(7)?,
            cwd: row.get(8)?,
            auth_type: row.get(9)?,
            key_path: row.get(10)?,
            credential_id: row.get(11)?,
            encoding: row.get(12)?,
            sort_order: row.get(13)?,
            port_forwards,
            notes: row.get(15)?,
            startup_command: row.get(16)?,
            keepalive_interval_secs: row
                .get::<_, Option<i64>>(17)?
                .and_then(|v| u32::try_from(v).ok()),
            ftp_tls_mode: row.get(18)?,
            ftp_passive: row.get::<_, Option<i64>>(19)?.map(|v| v != 0),
            ftp_ignore_cert: row.get::<_, Option<i64>>(20)?.map(|v| v != 0),
            updated_at: row.get::<_, Option<i64>>(21)?.filter(|&v| v > 0),
        })
    }

    pub fn list_tree(&self) -> Result<BookmarkTree, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;

        let mut f_stmt = conn.prepare(
            "SELECT id, parent_id, name, sort_order, updated_at FROM folders ORDER BY sort_order ASC, name ASC",
        )?;
        let folders = f_stmt
            .query_map([], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    parent_id: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    updated_at: row.get::<_, Option<i64>>(4)?.filter(|&v| v > 0),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut b_stmt = conn.prepare(
            "SELECT id, folder_id, name, protocol, host, port, username, shell, cwd,
                    auth_type, key_path, credential_id,
                    encoding, sort_order, port_forwards_json, notes,
                    startup_command, keepalive_interval_secs,
                    ftp_tls_mode, ftp_passive, ftp_ignore_cert, updated_at
             FROM bookmarks
             WHERE LOWER(protocol) NOT IN ('db', 'database', 'serial')
             ORDER BY sort_order ASC, name ASC",
        )?;
        let bookmarks = b_stmt
            .query_map([], Self::row_to_bookmark)?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(BookmarkTree { folders, bookmarks })
    }

    pub fn upsert_folder(&self, folder: &Folder) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        if folder.parent_id.as_deref() == Some(folder.id.as_str()) {
            return Err(StorageError::Invalid(
                "Folder cannot be its own parent".into(),
            ));
        }
        let mut parent_map: HashMap<String, Option<String>> = HashMap::new();
        {
            let mut stmt = conn.prepare("SELECT id, parent_id FROM folders")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })?;
            for row in rows {
                let (id, pid) = row?;
                parent_map.insert(id, pid);
            }
        }
        parent_map.insert(folder.id.clone(), folder.parent_id.clone());
        validate_folder_hierarchy(&parent_map)?;

        let now = Utc::now().timestamp();
        conn.execute(
            "INSERT INTO folders (id, parent_id, name, sort_order, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               parent_id = excluded.parent_id,
               name = excluded.name,
               sort_order = excluded.sort_order,
               updated_at = excluded.updated_at",
            params![folder.id, folder.parent_id, folder.name, folder.sort_order, now],
        )?;
        Ok(())
    }

    pub fn paste_items(
        &self,
        req: &PasteBookmarkItemsRequest,
    ) -> Result<PasteBookmarkItemsResult, StorageError> {
        let now = Utc::now().timestamp();
        let target_parent = req
            .target_folder_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let mut conn = self.conn.lock().map_err(|_| StorageError::Lock)?;

        let mut folder_rows: HashMap<String, Folder> = HashMap::new();
        let mut children_by_parent: HashMap<Option<String>, Vec<String>> = HashMap::new();
        {
            let mut stmt = conn.prepare(
                "SELECT id, parent_id, name, sort_order, updated_at FROM folders ORDER BY sort_order ASC, name ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    parent_id: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    updated_at: row.get::<_, Option<i64>>(4)?.filter(|&v| v > 0),
                })
            })?;
            for row in rows {
                let f = row?;
                children_by_parent
                    .entry(f.parent_id.clone())
                    .or_default()
                    .push(f.id.clone());
                folder_rows.insert(f.id.clone(), f);
            }
        }

        if let Some(ref tid) = target_parent {
            if !folder_rows.contains_key(tid) {
                return Err(StorageError::NotFound(format!("Target folder not found: {tid}")));
            }
        }

        // Deduplicate requested folders and drop descendants of other selected folders.
        let mut selected_folder_set: HashSet<String> = HashSet::new();
        let mut dedup_folders: Vec<String> = Vec::new();
        for fid in &req.folder_ids {
            if folder_rows.contains_key(fid) && selected_folder_set.insert(fid.clone()) {
                dedup_folders.push(fid.clone());
            }
        }

        let is_descendant_of_selected = |fid: &str| -> bool {
            let mut cur = folder_rows.get(fid).and_then(|f| f.parent_id.as_deref());
            let mut seen = HashSet::new();
            while let Some(pid) = cur {
                if selected_folder_set.contains(pid) {
                    return true;
                }
                if !seen.insert(pid.to_string()) {
                    break;
                }
                cur = folder_rows.get(pid).and_then(|f| f.parent_id.as_deref());
            }
            false
        };

        let top_folder_ids: Vec<String> = dedup_folders
            .into_iter()
            .filter(|fid| !is_descendant_of_selected(fid))
            .collect();

        // Collect every folder inside the selected subtrees.
        let mut all_selected_subtree_folders: HashSet<String> = HashSet::new();
        let mut queue: VecDeque<String> = VecDeque::new();
        for fid in &top_folder_ids {
            if all_selected_subtree_folders.insert(fid.clone()) {
                queue.push_back(fid.clone());
            }
        }
        while let Some(cur) = queue.pop_front() {
            if let Some(kids) = children_by_parent.get(&Some(cur)) {
                for kid in kids {
                    if all_selected_subtree_folders.insert(kid.clone()) {
                        queue.push_back(kid.clone());
                    }
                }
            }
        }

        let mut selected_bm_set: HashSet<String> = HashSet::new();
        let mut top_bookmark_ids: Vec<String> = Vec::new();
        {
            let mut stmt = conn.prepare("SELECT id, folder_id FROM bookmarks")?;
            let mut bm_folder_map: HashMap<String, Option<String>> = HashMap::new();
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })?;
            for row in rows {
                let (id, fid) = row?;
                bm_folder_map.insert(id, fid);
            }
            for bid in &req.bookmark_ids {
                let Some(existing_fid) = bm_folder_map.get(bid) else {
                    continue;
                };
                if existing_fid
                    .as_ref()
                    .is_some_and(|fid| all_selected_subtree_folders.contains(fid))
                {
                    continue;
                }
                if selected_bm_set.insert(bid.clone()) {
                    top_bookmark_ids.push(bid.clone());
                }
            }
        }

        if top_folder_ids.is_empty() && top_bookmark_ids.is_empty() {
            return Ok(PasteBookmarkItemsResult {
                folders_affected: 0,
                bookmarks_affected: 0,
            });
        }

        let _ = (
            folder_rows.len(),
            children_by_parent.len(),
        );

        match req.mode {
            PasteMode::Cut => {
                let mut parent_map: HashMap<String, Option<String>> = folder_rows
                    .values()
                    .map(|f| (f.id.clone(), f.parent_id.clone()))
                    .collect();
                for fid in &top_folder_ids {
                    parent_map.insert(fid.clone(), target_parent.clone());
                }
                validate_folder_hierarchy(&parent_map)?;

                let moving_bm_set: HashSet<&str> =
                    top_bookmark_ids.iter().map(String::as_str).collect();
                let mut dest_bm_names: HashSet<String> = HashSet::new();
                {
                    let mut stmt = conn.prepare(
                        "SELECT id, name FROM bookmarks WHERE folder_id IS ?1",
                    )?;
                    let rows = stmt.query_map(params![target_parent], |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                    })?;
                    for row in rows {
                        let (id, name) = row?;
                        if !moving_bm_set.contains(id.as_str()) {
                            dest_bm_names.insert(name.trim().to_string());
                        }
                    }
                }
                for bid in &top_bookmark_ids {
                    let name: String = conn.query_row(
                        "SELECT name FROM bookmarks WHERE id = ?1",
                        params![bid],
                        |row| row.get(0),
                    )?;
                    let trimmed = name.trim().to_string();
                    if !dest_bm_names.insert(trimmed.clone()) {
                        return Err(StorageError::Invalid(format!(
                            "같은 폴더에 이미 '{trimmed}' 이름의 세션이 존재합니다. 다른 이름을 입력해 주세요."
                        )));
                    }
                }

                let tx = conn.transaction()?;
                let mut next_folder_order: i32 = tx.query_row(
                    "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM folders WHERE parent_id IS ?1",
                    params![target_parent],
                    |row| row.get(0),
                )?;
                let mut next_bm_order: i32 = tx.query_row(
                    "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM bookmarks WHERE folder_id IS ?1",
                    params![target_parent],
                    |row| row.get(0),
                )?;

                for fid in &top_folder_ids {
                    tx.execute(
                        "UPDATE folders SET parent_id = ?1, sort_order = ?2, updated_at = ?3 WHERE id = ?4",
                        params![target_parent, next_folder_order, now, fid],
                    )?;
                    next_folder_order += 1;
                }
                for bid in &top_bookmark_ids {
                    tx.execute(
                        "UPDATE bookmarks SET folder_id = ?1, sort_order = ?2, updated_at = ?3 WHERE id = ?4",
                        params![target_parent, next_bm_order, now, bid],
                    )?;
                    next_bm_order += 1;
                }
                tx.commit()?;
                Ok(PasteBookmarkItemsResult {
                    folders_affected: top_folder_ids.len(),
                    bookmarks_affected: top_bookmark_ids.len(),
                })
            }
            PasteMode::Copy => {
                let tx = conn.transaction()?;

                // Load existing bookmark names scoped per folder for unique name disambiguation.
                let mut used_bm_names_by_folder: HashMap<Option<String>, HashSet<String>> =
                    HashMap::new();
                {
                    let mut stmt = tx.prepare("SELECT folder_id, name FROM bookmarks")?;
                    let rows = stmt.query_map([], |row| {
                        Ok((row.get::<_, Option<String>>(0)?, row.get::<_, String>(1)?))
                    })?;
                    for row in rows {
                        let (fid, name) = row?;
                        used_bm_names_by_folder
                            .entry(fid)
                            .or_default()
                            .insert(name.trim().to_lowercase());
                    }
                }

                // Load existing sibling folder names under target_parent.
                let mut used_dest_folder_names: HashSet<String> = HashSet::new();
                {
                    let mut stmt =
                        tx.prepare("SELECT name FROM folders WHERE parent_id IS ?1")?;
                    let rows = stmt.query_map(params![target_parent], |row| row.get::<_, String>(0))?;
                    for row in rows {
                        used_dest_folder_names.insert(row?.trim().to_lowercase());
                    }
                }

                let make_unique_folder_name =
                    |base: &str, used: &mut HashSet<String>| -> String {
                        let trimmed = base.trim();
                        let base_name = if trimmed.is_empty() { "Folder" } else { trimmed };
                        if used.insert(base_name.to_lowercase()) {
                            return base_name.to_string();
                        }
                        let copy1 = format!("{base_name} (Copy)");
                        if used.insert(copy1.to_lowercase()) {
                            return copy1;
                        }
                        let mut n = 2usize;
                        loop {
                            let cand = format!("{base_name} (Copy {n})");
                            if used.insert(cand.to_lowercase()) {
                                return cand;
                            }
                            n += 1;
                        }
                    };

                let make_unique_bm_name = |base: &str, used: &mut HashSet<String>| -> String {
                    let trimmed = base.trim();
                    let base_name = if trimmed.is_empty() { "Session" } else { trimmed };
                    if used.insert(base_name.to_lowercase()) {
                        return base_name.to_string();
                    }
                    let mut n = 2usize;
                    loop {
                        let cand = format!("{base_name} ({n})");
                        if used.insert(cand.to_lowercase()) {
                            return cand;
                        }
                        n += 1;
                    }
                };

                let clone_bookmark_row = |tx: &rusqlite::Transaction<'_>,
                                          src_bm_id: &str,
                                          new_folder_id: &Option<String>,
                                          new_sort_order: i32,
                                          used_names: &mut HashSet<String>|
                 -> Result<(), StorageError> {
                    let (mut bm, existing_cred): (Bookmark, Option<String>) = tx.query_row(
                        "SELECT id, folder_id, name, protocol, host, port, username, shell, cwd,
                                auth_type, key_path, credential_id,
                                encoding, sort_order, port_forwards_json, notes,
                                startup_command, keepalive_interval_secs,
                                ftp_tls_mode, ftp_passive, ftp_ignore_cert, updated_at
                         FROM bookmarks WHERE id = ?1",
                        params![src_bm_id],
                        |row| {
                            let bm = Self::row_to_bookmark(row)?;
                            let cid = bm.credential_id.clone();
                            Ok((bm, cid))
                        },
                    )?;

                    let new_cred_id = if let Some(old_cid) = existing_cred {
                        let cipher: Option<String> = tx
                            .query_row(
                                "SELECT ciphertext_b64 FROM secrets WHERE id = ?1",
                                params![old_cid],
                                |row| row.get(0),
                            )
                            .optional()?;
                        if let Some(ciphertext) = cipher {
                            let fresh_cid = Uuid::new_v4().to_string();
                            tx.execute(
                                "INSERT INTO secrets (id, ciphertext_b64, updated_at) VALUES (?1, ?2, ?3)",
                                params![fresh_cid, ciphertext, now],
                            )?;
                            Some(fresh_cid)
                        } else {
                            None
                        }
                    } else {
                        None
                    };

                    bm.id = Uuid::new_v4().to_string();
                    bm.folder_id = new_folder_id.clone();
                    bm.name = make_unique_bm_name(&bm.name, used_names);
                    bm.credential_id = new_cred_id;
                    bm.sort_order = new_sort_order;
                    let pf_json = serde_json::to_string(&bm.port_forwards)?;
                    tx.execute(
                        "INSERT INTO bookmarks (
                            id, folder_id, name, protocol, host, port, username, shell, cwd,
                            auth_type, key_path, credential_id,
                            encoding, sort_order, port_forwards_json, notes,
                            startup_command, keepalive_interval_secs,
                            ftp_tls_mode, ftp_passive, ftp_ignore_cert, updated_at
                         ) VALUES (
                            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                            ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20,
                            ?21, ?22
                         )",
                        params![
                            bm.id,
                            bm.folder_id,
                            bm.name,
                            bm.protocol,
                            bm.host,
                            bm.port.map(|p| p as i64),
                            bm.username,
                            bm.shell,
                            bm.cwd,
                            bm.auth_type,
                            bm.key_path,
                            bm.credential_id,
                            bm.encoding,
                            bm.sort_order,
                            pf_json,
                            bm.notes,
                            bm.startup_command,
                            bm.keepalive_interval_secs.map(|v| v as i64),
                            bm.ftp_tls_mode,
                            bm.ftp_passive.map(|v| if v { 1i64 } else { 0i64 }),
                            bm.ftp_ignore_cert.map(|v| if v { 1i64 } else { 0i64 }),
                            now,
                        ],
                    )?;
                    Ok(())
                };

                let mut folders_created = 0usize;
                let mut bookmarks_created = 0usize;

                let mut next_root_folder_order: i32 = tx.query_row(
                    "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM folders WHERE parent_id IS ?1",
                    params![target_parent],
                    |row| row.get(0),
                )?;

                let mut clone_queue: VecDeque<(String, Option<String>, i32, bool)> = VecDeque::new();
                for fid in &top_folder_ids {
                    clone_queue.push_back((
                        fid.clone(),
                        target_parent.clone(),
                        next_root_folder_order,
                        true,
                    ));
                    next_root_folder_order += 1;
                }

                while let Some((src_fid, dest_pid, order, is_top)) = clone_queue.pop_front() {
                    let Some(src_folder) = folder_rows.get(&src_fid) else {
                        continue;
                    };
                    let new_fid = Uuid::new_v4().to_string();
                    let new_name = if is_top {
                        make_unique_folder_name(&src_folder.name, &mut used_dest_folder_names)
                    } else {
                        src_folder.name.clone()
                    };
                    tx.execute(
                        "INSERT INTO folders (id, parent_id, name, sort_order, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![new_fid, dest_pid, new_name, order, now],
                    )?;
                    folders_created += 1;

                    let child_bm_ids: Vec<String> = {
                        let mut stmt = tx.prepare(
                            "SELECT id FROM bookmarks WHERE folder_id = ?1 ORDER BY sort_order ASC, name ASC",
                        )?;
                        let rows = stmt.query_map(params![src_fid], |row| row.get::<_, String>(0))?;
                        rows.collect::<Result<Vec<_>, _>>()?
                    };
                    for (idx, bm_id) in child_bm_ids.into_iter().enumerate() {
                        let used = used_bm_names_by_folder
                            .entry(Some(new_fid.clone()))
                            .or_default();
                        clone_bookmark_row(
                            &tx,
                            &bm_id,
                            &Some(new_fid.clone()),
                            idx as i32,
                            used,
                        )?;
                        bookmarks_created += 1;
                    }

                    if let Some(kids) = children_by_parent.get(&Some(src_fid)) {
                        for (idx, kid_id) in kids.iter().enumerate() {
                            clone_queue.push_back((
                                kid_id.clone(),
                                Some(new_fid.clone()),
                                idx as i32,
                                false,
                            ));
                        }
                    }
                }

                let mut next_bm_order: i32 = tx.query_row(
                    "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM bookmarks WHERE folder_id IS ?1",
                    params![target_parent],
                    |row| row.get(0),
                )?;
                for bid in &top_bookmark_ids {
                    let used = used_bm_names_by_folder
                        .entry(target_parent.clone())
                        .or_default();
                    clone_bookmark_row(
                        &tx,
                        bid,
                        &target_parent,
                        next_bm_order,
                        used,
                    )?;
                    next_bm_order += 1;
                    bookmarks_created += 1;
                }

                tx.commit()?;
                Ok(PasteBookmarkItemsResult {
                    folders_affected: folders_created,
                    bookmarks_affected: bookmarks_created,
                })
            }
        }
    }

    pub fn delete_folder(&self, folder_id: &str) -> Result<(), StorageError> {
        let deleted_bookmark_ids: Vec<String> = {
            let mut conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            let mut children_by_parent: HashMap<String, Vec<String>> = HashMap::new();
            {
                let mut stmt = conn.prepare("SELECT id, parent_id FROM folders")?;
                let rows = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                })?;
                for row in rows {
                    let (id, parent_id) = row?;
                    if let Some(pid) = parent_id {
                        children_by_parent.entry(pid).or_default().push(id);
                    }
                }
            }

            let mut to_delete_folders: Vec<String> = Vec::new();
            let mut folder_set: HashSet<String> = HashSet::new();
            let mut queue: std::collections::VecDeque<String> = std::collections::VecDeque::new();
            folder_set.insert(folder_id.to_string());
            queue.push_back(folder_id.to_string());

            while let Some(current) = queue.pop_front() {
                to_delete_folders.push(current.clone());
                if let Some(children) = children_by_parent.get(&current) {
                    for child in children {
                        if folder_set.insert(child.clone()) {
                            queue.push_back(child.clone());
                        }
                    }
                }
            }

            let tx = conn.transaction()?;
            let mut bm_ids: Vec<String> = Vec::new();
            let mut cred_ids: Vec<String> = Vec::new();
            {
                let mut stmt = tx.prepare("SELECT id, credential_id FROM bookmarks WHERE folder_id = ?1")?;
                for fid in &to_delete_folders {
                    let rows = stmt.query_map(params![fid], |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                    })?;
                    for row in rows {
                        let (bm_id, cred_id) = row?;
                        bm_ids.push(bm_id);
                        if let Some(cid) = cred_id {
                            cred_ids.push(cid);
                        }
                    }
                }
            }

            for bm_id in &bm_ids {
                tx.execute("DELETE FROM bookmarks WHERE id = ?1", params![bm_id])?;
            }
            for cid in &cred_ids {
                tx.execute("DELETE FROM secrets WHERE id = ?1", params![cid])?;
            }
            for fid in &to_delete_folders {
                tx.execute("DELETE FROM folders WHERE id = ?1", params![fid])?;
            }
            tx.commit()?;
            bm_ids
        };

        for bm_id in deleted_bookmark_ids {
            let _ = self.set_sftp_last_local_dir(&format!("bookmark:{bm_id}"), None);
        }
        Ok(())
    }

    pub fn upsert_bookmark(
        &self,
        bookmark: &Bookmark,
        secret_plaintext: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut bookmark_to_save = bookmark.clone();
        if bookmark_to_save.protocol.eq_ignore_ascii_case("db")
            || bookmark_to_save.protocol.eq_ignore_ascii_case("database")
            || bookmark_to_save.protocol.eq_ignore_ascii_case("serial")
        {
            return Err(StorageError::Invalid(
                "Unsupported bookmark protocol".into(),
            ));
        }
        bookmark_to_save.name = bookmark_to_save.name.trim().to_string();
        if bookmark_to_save.name.is_empty() {
            return Err(StorageError::Invalid("세션 이름을 입력해 주세요.".into()));
        }
        if bookmark_to_save.encoding.trim().is_empty() {
            bookmark_to_save.encoding = "utf-8".into();
        }

        {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            let duplicate: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM bookmarks WHERE TRIM(name) = ?1 AND folder_id IS ?2 AND id != ?3 LIMIT 1",
                    params![
                        bookmark_to_save.name,
                        bookmark_to_save.folder_id,
                        bookmark_to_save.id
                    ],
                    |row| row.get(0),
                )
                .optional()?;
            if duplicate.is_some() {
                return Err(StorageError::Invalid(format!(
                    "같은 폴더에 이미 '{}' 이름의 세션이 존재합니다. 다른 이름을 입력해 주세요.",
                    bookmark_to_save.name
                )));
            }
        }

        let clears_secret = matches!(
            bookmark_to_save.auth_type.as_deref(),
            Some("none") | Some("private_key")
        );

        if clears_secret {
            if let Some(old_cred_id) = bookmark_to_save.credential_id.take() {
                let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
                conn.execute("DELETE FROM secrets WHERE id = ?1", params![old_cred_id])?;
            }
        } else if let Some(secret) = secret_plaintext {
            if !secret.is_empty() {
                let cred_id = bookmark_to_save
                    .credential_id
                    .clone()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                self.save_secret(&cred_id, secret)?;
                bookmark_to_save.credential_id = Some(cred_id);
            }
        }

        let pf_json = serde_json::to_string(&bookmark_to_save.port_forwards)?;
        let now = Utc::now().timestamp();
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.execute(
            "INSERT INTO bookmarks (
                id, folder_id, name, protocol, host, port, username, shell, cwd,
                auth_type, key_path, credential_id,
                encoding, sort_order, port_forwards_json, notes,
                startup_command, keepalive_interval_secs,
                ftp_tls_mode, ftp_passive, ftp_ignore_cert,
                updated_at
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20,
                ?21, ?22
             )
             ON CONFLICT(id) DO UPDATE SET
                folder_id = excluded.folder_id,
                name = excluded.name,
                protocol = excluded.protocol,
                host = excluded.host,
                port = excluded.port,
                username = excluded.username,
                shell = excluded.shell,
                cwd = excluded.cwd,
                auth_type = excluded.auth_type,
                key_path = excluded.key_path,
                credential_id = excluded.credential_id,
                encoding = excluded.encoding,
                sort_order = excluded.sort_order,
                port_forwards_json = excluded.port_forwards_json,
                notes = excluded.notes,
                startup_command = excluded.startup_command,
                keepalive_interval_secs = excluded.keepalive_interval_secs,
                ftp_tls_mode = excluded.ftp_tls_mode,
                ftp_passive = excluded.ftp_passive,
                ftp_ignore_cert = excluded.ftp_ignore_cert,
                updated_at = excluded.updated_at",
            params![
                bookmark_to_save.id,
                bookmark_to_save.folder_id,
                bookmark_to_save.name,
                bookmark_to_save.protocol,
                bookmark_to_save.host,
                bookmark_to_save.port.map(|p| p as i64),
                bookmark_to_save.username,
                bookmark_to_save.shell,
                bookmark_to_save.cwd,
                bookmark_to_save.auth_type,
                bookmark_to_save.key_path,
                bookmark_to_save.credential_id,
                bookmark_to_save.encoding,
                bookmark_to_save.sort_order,
                pf_json,
                bookmark_to_save.notes,
                bookmark_to_save.startup_command,
                bookmark_to_save.keepalive_interval_secs.map(|v| v as i64),
                bookmark_to_save.ftp_tls_mode,
                bookmark_to_save.ftp_passive.map(|v| if v { 1i64 } else { 0i64 }),
                bookmark_to_save.ftp_ignore_cert.map(|v| if v { 1i64 } else { 0i64 }),
                now
            ],
        )?;
        Ok(())
    }

    /// Updates folder parent/sort_order and bookmark folder_id/sort_order atomically,
    /// rejecting any folder hierarchy cycles.
    pub fn reorder_tree(&self, req: &TreeReorderRequest) -> Result<(), StorageError> {
        let mut conn = self.conn.lock().map_err(|_| StorageError::Lock)?;

        // Build full folder parent map after applying requested changes to validate cycles & depth
        let mut parent_map: HashMap<String, Option<String>> = HashMap::new();
        {
            let mut stmt = conn.prepare("SELECT id, parent_id FROM folders")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })?;
            for row in rows {
                let (id, pid) = row?;
                parent_map.insert(id, pid);
            }
        }
        for fp in &req.folders {
            if parent_map.contains_key(&fp.id) {
                if fp.parent_id.as_deref() == Some(fp.id.as_str()) {
                    return Err(StorageError::Invalid("Folder cannot be its own parent".into()));
                }
                parent_map.insert(fp.id.clone(), fp.parent_id.clone());
            }
        }
        validate_folder_hierarchy(&parent_map)?;

        // Reject bookmark moves that would create duplicate names in the same folder
        {
            let overrides: HashMap<&str, &Option<String>> = req
                .bookmarks
                .iter()
                .map(|bp| (bp.id.as_str(), &bp.folder_id))
                .collect();
            let mut seen_in_folder: HashSet<(Option<String>, String)> = HashSet::new();
            let mut stmt = conn.prepare("SELECT id, folder_id, name FROM bookmarks")?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;
            for row in rows {
                let (id, existing_fid, name) = row?;
                let effective_fid = overrides
                    .get(id.as_str())
                    .map(|fid| (*fid).clone())
                    .unwrap_or(existing_fid);
                let trimmed = name.trim().to_string();
                if !seen_in_folder.insert((effective_fid, trimmed.clone())) {
                    return Err(StorageError::Invalid(format!(
                        "같은 폴더에 이미 '{trimmed}' 이름의 세션이 존재합니다. 다른 이름을 입력해 주세요."
                    )));
                }
            }
        }

        let tx = conn.transaction()?;
        for fp in &req.folders {
            tx.execute(
                "UPDATE folders SET parent_id = ?1, sort_order = ?2 WHERE id = ?3",
                params![fp.parent_id, fp.sort_order, fp.id],
            )?;
        }
        for bp in &req.bookmarks {
            tx.execute(
                "UPDATE bookmarks SET folder_id = ?1, sort_order = ?2 WHERE id = ?3",
                params![bp.folder_id, bp.sort_order, bp.id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn export_bookmarks(&self, include_secrets: bool) -> Result<BookmarkExportBundle, StorageError> {
        let tree = self.list_tree()?;
        let (mode, vault_password) = {
            let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
            (
                state.config.master_key_mode,
                state.active_vault_password.clone(),
            )
        };

        let export_vault_keys = if include_secrets && mode == MasterKeyMode::Vault {
            let pw = vault_password.ok_or_else(|| {
                StorageError::Invalid(
                    "Vault mode requires an unlocked master password to export secrets".into(),
                )
            })?;
            let salt = generate_salt()?;
            let iterations = VAULT_PBKDF2_ITERATIONS;
            let (enc_key, mac_key, verifier) = derive_vault_keys(&pw, &salt, iterations);
            Some((
                enc_key,
                mac_key,
                ExportVaultMetadata {
                    kdf: "pbkdf2-sha512".into(),
                    cipher: "aes-256-cbc".into(),
                    iterations,
                    salt_b64: B64.encode(salt),
                    verifier_b64: B64.encode(verifier),
                },
            ))
        } else {
            None
        };

        let mut exported = Vec::with_capacity(tree.bookmarks.len());
        for mut bm in tree.bookmarks {
            let mut secret = None;
            let mut encrypted_secret = None;
            if include_secrets && bm.auth_type.as_deref() != Some("private_key") {
                if let Some(cid) = bm.credential_id.as_deref() {
                    if let Some(pt) = self.load_secret(cid)? {
                        if let Some((enc_key, mac_key, _)) = &export_vault_keys {
                            encrypted_secret = Some(encrypt_aes256_cbc_with_key(
                                enc_key,
                                mac_key,
                                pt.as_bytes(),
                            )?);
                        } else {
                            secret = Some(pt);
                        }
                    }
                }
            } else {
                bm.credential_id = None;
            }
            exported.push(ExportedBookmark {
                bookmark: bm,
                secret,
                encrypted_secret,
            });
        }

        Ok(BookmarkExportBundle {
            version: if export_vault_keys.is_some() { 2 } else { 1 },
            exported_at: Utc::now().to_rfc3339(),
            folders: tree.folders,
            bookmarks: exported,
            vault: export_vault_keys.map(|(_, _, meta)| meta),
        })
    }

    pub fn import_bookmarks(
        &self,
        req: &BookmarkImportRequest,
    ) -> Result<BookmarkImportResult, StorageError> {
        let has_encrypted_secrets = req
            .bundle
            .bookmarks
            .iter()
            .any(|b| b.encrypted_secret.is_some());

        // Verify Vault password and decrypt all encrypted secrets BEFORE mutating DB
        let mut pre_decrypted_secrets: Vec<Option<String>> =
            Vec::with_capacity(req.bundle.bookmarks.len());
        if has_encrypted_secrets {
            let meta = req.bundle.vault.as_ref().ok_or_else(|| {
                StorageError::Invalid("Missing vault metadata for encrypted export bundle".into())
            })?;
            let pw = req
                .vault_password
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    StorageError::Invalid(
                        "Master password is required to import Vault-encrypted bookmarks.".into(),
                    )
                })?;
            let salt = B64
                .decode(&meta.salt_b64)
                .map_err(|_| StorageError::Invalid("Invalid vault salt encoding".into()))?;
            let expected_verifier = B64
                .decode(&meta.verifier_b64)
                .map_err(|_| StorageError::Invalid("Invalid vault verifier encoding".into()))?;
            if expected_verifier.len() != 32 {
                return Err(StorageError::Invalid("Invalid vault verifier length".into()));
            }
            let (enc_key, mac_key, verifier) = derive_vault_keys(pw, &salt, meta.iterations);
            if !bool::from(verifier.ct_eq(&expected_verifier)) {
                return Err(StorageError::Invalid(
                    "Invalid master password for encrypted export bundle.".into(),
                ));
            }
            for item in &req.bundle.bookmarks {
                if let Some(enc_payload) = &item.encrypted_secret {
                    let pt_bytes = decrypt_aes256_cbc_with_key(&enc_key, &mac_key, enc_payload)?;
                    let pt = String::from_utf8(pt_bytes.to_vec())
                        .map_err(|_| StorageError::Invalid("Decrypted secret is not valid UTF-8".into()))?;
                    pre_decrypted_secrets.push(Some(pt));
                } else {
                    pre_decrypted_secrets.push(item.secret.clone());
                }
            }
        } else {
            for item in &req.bundle.bookmarks {
                pre_decrypted_secrets.push(item.secret.clone());
            }
        }

        if req.mode == ImportMode::Replace {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            conn.execute_batch("DELETE FROM bookmarks; DELETE FROM folders; DELETE FROM secrets;")?;
        }

        let mut known_folders: HashSet<String> = self
            .list_tree()?
            .folders
            .into_iter()
            .map(|f| f.id)
            .collect();
        for f in &req.bundle.folders {
            known_folders.insert(f.id.clone());
        }

        let mut folders_imported = 0;
        for f in &req.bundle.folders {
            let mut folder = f.clone();
            if folder.parent_id.as_deref() == Some(folder.id.as_str())
                || folder
                    .parent_id
                    .as_ref()
                    .is_some_and(|pid| !known_folders.contains(pid))
            {
                folder.parent_id = None;
            }
            self.upsert_folder(&folder)?;
            folders_imported += 1;
        }

        let mut bookmarks_imported = 0;
        for (item, decrypted_secret) in req.bundle.bookmarks.iter().zip(pre_decrypted_secrets.iter()) {
            let mut bm = item.bookmark.clone();
            if bm.protocol.eq_ignore_ascii_case("db")
                || bm.protocol.eq_ignore_ascii_case("database")
                || bm.protocol.eq_ignore_ascii_case("serial")
            {
                continue;
            }
            if bm
                .folder_id
                .as_ref()
                .is_some_and(|fid| !known_folders.contains(fid))
            {
                bm.folder_id = None;
            }
            let import_secret = if bm.auth_type.as_deref() == Some("private_key") {
                bm.credential_id = None;
                None
            } else {
                if decrypted_secret.is_none() {
                    bm.credential_id = None;
                }
                decrypted_secret.as_deref()
            };
            self.upsert_bookmark(&bm, import_secret)?;
            bookmarks_imported += 1;
        }

        Ok(BookmarkImportResult {
            folders_imported,
            bookmarks_imported,
        })
    }

    pub fn delete_bookmark(&self, id: &str) -> Result<(), StorageError> {
        {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            let cred_id: Option<String> = conn
                .query_row(
                    "SELECT credential_id FROM bookmarks WHERE id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![id])?;
            if let Some(cid) = cred_id {
                conn.execute("DELETE FROM secrets WHERE id = ?1", params![cid])?;
            }
        }
        let _ = self.set_sftp_last_local_dir(&format!("bookmark:{id}"), None);
        Ok(())
    }

    /// Removes all saved folders, bookmarks, and encrypted session secrets while preserving app settings and layout.
    pub fn reset_saved_sessions(&self) -> Result<(), StorageError> {
        let mut ws = self.get_workspace_state()?;
        ws.tabs.clear();
        ws.active_tab_id = None;
        ws.active_pane_id = None;
        let ws_json = serde_json::to_string(&ws)?;

        let mut conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let tx = conn.transaction()?;
        tx.execute_batch("DELETE FROM bookmarks; DELETE FROM folders; DELETE FROM secrets;")?;
        tx.execute(
            "DELETE FROM settings WHERE key IN ('sftp_last_local_dirs', 'sftp_last_local_dir')",
            [],
        )?;
        tx.execute(
            "INSERT INTO settings (key, value_json) VALUES ('workspace_state', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![ws_json],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn update_bookmark_encoding(
        &self,
        bookmark_id: &str,
        encoding: &str,
    ) -> Result<(), StorageError> {
        let normalized = if encoding.trim().is_empty() {
            "utf-8"
        } else {
            encoding.trim()
        };
        let now = Utc::now().timestamp();
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let rows = conn.execute(
            "UPDATE bookmarks SET encoding = ?1, updated_at = ?2 WHERE id = ?3",
            params![normalized, now, bookmark_id],
        )?;
        if rows == 0 {
            return Err(StorageError::NotFound(bookmark_id.to_string()));
        }
        Ok(())
    }

    pub fn load_bookmark_secret(&self, bookmark_id: &str) -> Result<Option<String>, StorageError> {
        let cred_id: Option<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            conn.query_row(
                "SELECT credential_id FROM bookmarks WHERE id = ?1",
                params![bookmark_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten()
        };
        match cred_id {
            Some(cid) => self.load_secret(&cid),
            None => Ok(None),
        }
    }

    pub fn save_secret(&self, id: &str, plaintext: &str) -> Result<(), StorageError> {
        let encrypted = self.encrypt_with_active_vault(plaintext)?;
        let now = Utc::now().timestamp();
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.execute(
            "INSERT INTO secrets (id, ciphertext_b64, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET
               ciphertext_b64 = excluded.ciphertext_b64,
               updated_at = excluded.updated_at",
            params![id, encrypted, now],
        )?;
        Ok(())
    }

    pub fn load_secret(&self, id: &str) -> Result<Option<String>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let cipher: Option<String> = conn
            .query_row(
                "SELECT ciphertext_b64 FROM secrets WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        drop(conn);
        match cipher {
            Some(c) => Ok(Some(self.decrypt_with_active_vault(&c)?)),
            None => Ok(None),
        }
    }

    pub fn verify_or_store_host_key(
        &self,
        host_port: &str,
        algorithm: &str,
        fingerprint: &str,
    ) -> Result<HostKeyCheck, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let existing: Option<String> = conn
            .query_row(
                "SELECT fingerprint FROM known_hosts WHERE host_port = ?1",
                params![host_port],
                |row| row.get(0),
            )
            .optional()?;

        match existing {
            Some(expected) if expected == fingerprint => Ok(HostKeyCheck::Trusted),
            Some(expected) => Ok(HostKeyCheck::Mismatch {
                expected,
                actual: fingerprint.to_string(),
            }),
            None => {
                let now = Utc::now().timestamp();
                conn.execute(
                    "INSERT INTO known_hosts (host_port, algorithm, fingerprint, first_seen_at)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![host_port, algorithm, fingerprint, now],
                )?;
                Ok(HostKeyCheck::NewlyAdded)
            }
        }
    }

    pub fn get_settings(&self) -> Result<AppSettings, StorageError> {
        let raw: Option<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            conn.query_row(
                "SELECT value_json FROM settings WHERE key = 'app_settings'",
                [],
                |row| row.get(0),
            )
            .optional()?
        };
        let mut settings = match raw {
            Some(json) => serde_json::from_str::<AppSettings>(&json)?,
            None => AppSettings::default(),
        };
        // Migrate renamed legacy keys, prune removed keys, and populate newly added
        // default shortcuts without introducing collisions against user assignments.
        sanitize_shortcuts(&mut settings.shortcuts, true);
        if let Ok(state) = self.vault_state.read() {
            settings.master_key_mode = state.config.master_key_mode;
            settings.master_password_enabled =
                state.config.master_key_mode == MasterKeyMode::Vault && state.config.vault.is_some();
        }
        Ok(settings)
    }

    fn save_settings_raw(&self, settings: &AppSettings) -> Result<(), StorageError> {
        let json = serde_json::to_string(settings)?;
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.execute(
            "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![json],
        )?;
        Ok(())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), StorageError> {
        if settings.custom_themes.len() > 6 {
            return Err(StorageError::Invalid(
                "At most 6 custom color templates are allowed.".into(),
            ));
        }
        let mut to_save = settings.clone();
        sanitize_shortcuts(&mut to_save.shortcuts, false);
        validate_no_duplicate_shortcuts(&to_save.shortcuts)?;
        let prev = self.get_settings()?;
        if to_save.language != "en" && to_save.language != "ko" {
            to_save.language = "en".into();
        }
        to_save.line_height = to_save.line_height.clamp(1.0, 2.5);
        to_save.terminal_padding = to_save.terminal_padding.min(40);
        to_save.sftp_default_local_dir = to_save.sftp_default_local_dir.trim().to_string();
        to_save.cursor_color = to_save.cursor_color.trim().to_string();
        to_save.non_ascii_font_family = to_save.non_ascii_font_family.trim().to_string();
        to_save.master_password_enabled = prev.master_password_enabled;
        to_save.master_key_mode = prev.master_key_mode;
        self.save_settings_raw(&to_save)
    }

    fn load_sftp_last_local_dirs_map(
        conn: &Connection,
    ) -> Result<HashMap<String, String>, StorageError> {
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'sftp_last_local_dirs'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(HashMap::new()),
        }
    }

    pub fn get_sftp_last_local_dir(
        &self,
        session_key: &str,
    ) -> Result<Option<String>, StorageError> {
        let key = session_key.trim();
        if key.is_empty() {
            return Ok(None);
        }
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let map = Self::load_sftp_last_local_dirs_map(&conn)?;
        Ok(map
            .get(key)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()))
    }

    pub fn set_sftp_last_local_dir(
        &self,
        session_key: &str,
        path: Option<&str>,
    ) -> Result<(), StorageError> {
        let key = session_key.trim();
        if key.is_empty() {
            return Ok(());
        }
        let trimmed = path.map(str::trim).filter(|s| !s.is_empty());
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let mut map = Self::load_sftp_last_local_dirs_map(&conn)?;
        match trimmed {
            Some(dir) => {
                map.insert(key.to_string(), dir.to_string());
            }
            None => {
                map.remove(key);
            }
        }
        let json = serde_json::to_string(&map)?;
        conn.execute(
            "INSERT INTO settings (key, value_json) VALUES ('sftp_last_local_dirs', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![json],
        )?;
        Ok(())
    }

    pub fn get_workspace_state(&self) -> Result<WorkspaceState, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'workspace_state'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(WorkspaceState::default()),
        }
    }

    pub fn save_workspace_state(&self, state: &WorkspaceState) -> Result<(), StorageError> {
        let json = serde_json::to_string(state)?;
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.execute(
            "INSERT INTO settings (key, value_json) VALUES ('workspace_state', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![json],
        )?;
        Ok(())
    }

    pub fn get_master_password_status(&self) -> Result<MasterPasswordStatus, StorageError> {
        let (mode, has_vault_section, unlocked) = {
            let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
            (
                state.config.master_key_mode,
                state.config.vault.is_some(),
                state.active_vault.is_some(),
            )
        };
        let legacy_configured = {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            let raw: Option<String> = conn
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'master_password_hash'",
                    [],
                    |row| row.get(0),
                )
                .optional()?;
            raw.is_some()
        };
        let settings_enabled = self.get_settings()?.master_password_enabled;
        let enabled = mode == MasterKeyMode::Vault || (settings_enabled && legacy_configured);
        let configured = has_vault_section || legacy_configured;
        let effective_unlocked = if enabled && configured {
            if has_vault_section {
                unlocked
            } else {
                false
            }
        } else {
            true
        };
        Ok(MasterPasswordStatus {
            enabled,
            configured,
            unlocked: effective_unlocked,
            mode: if enabled && !has_vault_section && legacy_configured {
                MasterKeyMode::Vault
            } else {
                mode
            },
        })
    }

    fn verify_legacy_master_password(&self, candidate: &str) -> Result<bool, StorageError> {
        let raw: Option<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            conn.query_row(
                "SELECT value_json FROM settings WHERE key = 'master_password_hash'",
                [],
                |row| row.get(0),
            )
            .optional()?
        };
        let Some(json) = raw else {
            return Ok(false);
        };
        let stored: StoredMasterPassword = serde_json::from_str(&json)?;
        let salt = B64
            .decode(stored.salt_b64)
            .map_err(|_| StorageError::Invalid("손상된 마스터 패스워드 데이터".into()))?;
        let expected = B64
            .decode(stored.hash_b64)
            .map_err(|_| StorageError::Invalid("손상된 마스터 패스워드 데이터".into()))?;
        if expected.len() != 32 {
            return Ok(false);
        }
        let mut derived = [0u8; 32];
        pbkdf2_hmac::<Sha256>(candidate.as_bytes(), &salt, stored.iterations, &mut derived);
        Ok(bool::from(derived.ct_eq(&expected)))
    }

    pub fn verify_master_password(&self, candidate: &str) -> Result<bool, StorageError> {
        self.unlock_with_master_password(candidate)
    }

    pub fn unlock_with_master_password(&self, candidate: &str) -> Result<bool, StorageError> {
        let section_opt = {
            let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
            state.config.vault.clone()
        };
        if let Some(section) = section_opt {
            match unwrap_config_vault_section(&section, candidate) {
                Ok(Some(raw_key)) => {
                    let mut state = self.vault_state.write().map_err(|_| StorageError::Lock)?;
                    state.active_vault = Some(SecretVault::from_raw_key(*raw_key));
                    state.active_vault_password = Some(Zeroizing::new(candidate.to_string()));
                    return Ok(true);
                }
                Ok(None) => return Ok(false),
                Err(_) => return Ok(false),
            }
        }

        // Legacy master_password_hash migration path
        if self.verify_legacy_master_password(candidate)? {
            self.set_master_key_mode(MasterKeyMode::Vault, Some(candidate), Some(candidate))?;
            return Ok(true);
        }
        Ok(false)
    }

    pub fn set_master_key_mode(
        &self,
        target_mode: MasterKeyMode,
        new_password: Option<&str>,
        current_password: Option<&str>,
    ) -> Result<MasterPasswordStatus, StorageError> {
        let (current_mode, has_vault_section) = {
            let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
            (state.config.master_key_mode, state.config.vault.is_some())
        };

        // Verify current password when changing/leaving Vault mode
        if current_mode == MasterKeyMode::Vault && has_vault_section {
            let cur = current_password.unwrap_or("");
            let section = {
                let state = self.vault_state.read().map_err(|_| StorageError::Lock)?;
                state.config.vault.clone().unwrap()
            };
            let ok = unwrap_config_vault_section(&section, cur)
                .ok()
                .flatten()
                .is_some();
            if !ok {
                return Err(StorageError::Invalid(
                    "현재 마스터 패스워드가 일치하지 않습니다.".into(),
                ));
            }
        } else if self.get_master_password_status()?.configured
            && current_mode != MasterKeyMode::Vault
        {
            // Legacy hash check when migrating off legacy hash
            let cur = current_password.unwrap_or("");
            if !self.verify_legacy_master_password(cur)? {
                return Err(StorageError::Invalid(
                    "현재 마스터 패스워드가 일치하지 않습니다.".into(),
                ));
            }
        }

        let new_pw_opt = new_password.filter(|s| !s.is_empty());
        if target_mode == MasterKeyMode::Vault && new_pw_opt.is_none() {
            return Err(StorageError::Invalid("마스터 패스워드를 입력해 주세요.".into()));
        }

        // Decrypt all existing secrets into zeroized memory while old vault is still active
        let existing_secrets: Vec<(String, Zeroizing<String>)> = {
            let rows: Vec<(String, String)> = {
                let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
                let mut stmt = conn.prepare("SELECT id, ciphertext_b64 FROM secrets")?;
                let iter = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })?;
                iter.collect::<Result<Vec<_>, _>>()?
            };
            let mut out = Vec::with_capacity(rows.len());
            for (id, cipher) in rows {
                let pt = self.decrypt_with_active_vault(&cipher)?;
                out.push((id, Zeroizing::new(pt)));
            }
            out
        };

        // Construct target vault & config section
        let (new_vault, new_vault_section, new_vault_pw) = match target_mode {
            MasterKeyMode::Default => {
                let v = match self.fallback_key_path.as_deref() {
                    Some(path) => SecretVault::open(KEYRING_SERVICE, KEYRING_ACCOUNT, path)?,
                    None => SecretVault::ephemeral(),
                };
                (v, None, None)
            }
            MasterKeyMode::Convenience => {
                let key = derive_convenience_key();
                (SecretVault::from_raw_key(*key), None, None)
            }
            MasterKeyMode::Vault => {
                let pw = new_pw_opt.unwrap();
                let mut raw_key = Zeroizing::new([0u8; 32]);
                SysRng
                    .try_fill_bytes(&mut *raw_key)
                    .map_err(|e| StorageError::Invalid(format!("난수 생성 실패: {e}")))?;
                let section =
                    create_config_vault_section(pw, &raw_key, VAULT_PBKDF2_ITERATIONS)?;
                (
                    SecretVault::from_raw_key(*raw_key),
                    Some(section),
                    Some(Zeroizing::new(pw.to_string())),
                )
            }
        };

        // Re-encrypt all secrets with the new vault in a single atomic transaction
        let now = Utc::now().timestamp();
        {
            let mut conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
            let tx = conn.transaction()?;
            for (id, pt) in &existing_secrets {
                let new_cipher = new_vault.encrypt(pt)?;
                tx.execute(
                    "UPDATE secrets SET ciphertext_b64 = ?1, updated_at = ?2 WHERE id = ?3",
                    params![new_cipher, now, id],
                )?;
            }
            // Clear legacy master_password_hash once migrated to config vault / switched mode
            tx.execute(
                "DELETE FROM settings WHERE key = 'master_password_hash'",
                [],
            )?;
            tx.commit()?;
        }

        // Persist config file
        let next_config = VaultConfigFile {
            version: 1,
            master_key_mode: target_mode,
            vault: new_vault_section,
        };
        if let Some(cfg_path) = self.config_path.as_deref() {
            save_vault_config(cfg_path, &next_config)?;
        }

        // Remove OS keyring master key when entering Vault mode (or Convenience mode)
        if target_mode == MasterKeyMode::Vault && self.config_path.is_some() {
            SecretVault::delete_keyring_entry(
                KEYRING_SERVICE,
                KEYRING_ACCOUNT,
                self.fallback_key_path.as_deref(),
            );
        }

        {
            let mut state = self.vault_state.write().map_err(|_| StorageError::Lock)?;
            state.config = next_config;
            state.active_vault = Some(new_vault);
            state.active_vault_password = new_vault_pw;
        }

        let mut settings = self.get_settings()?;
        settings.master_key_mode = target_mode;
        settings.master_password_enabled = target_mode == MasterKeyMode::Vault;
        self.save_settings_raw(&settings)?;

        self.get_master_password_status()
    }

    pub fn set_master_password(
        &self,
        new_password: &str,
        current_password: Option<&str>,
    ) -> Result<(), StorageError> {
        let _ = self.set_master_key_mode(MasterKeyMode::Vault, Some(new_password), current_password)?;
        Ok(())
    }

    pub fn disable_master_password(&self, current_password: &str) -> Result<(), StorageError> {
        let _ = self.set_master_key_mode(MasterKeyMode::Default, None, Some(current_password))?;
        Ok(())
    }

    pub fn get_bookmark(&self, bookmark_id: &str) -> Result<Bookmark, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::Lock)?;
        conn.query_row(
            "SELECT id, folder_id, name, protocol, host, port, username, shell, cwd,
                    auth_type, key_path, credential_id,
                    encoding, sort_order, port_forwards_json, notes,
                    startup_command, keepalive_interval_secs,
                    ftp_tls_mode, ftp_passive, ftp_ignore_cert, updated_at
             FROM bookmarks WHERE id = ?1",
            params![bookmark_id],
            Self::row_to_bookmark,
        )
        .optional()?
        .ok_or_else(|| StorageError::NotFound(bookmark_id.to_string()))
    }

    /// Resolves a stored FTP/FTPS bookmark and decrypts any associated password into FtpConnectionConfig.
    pub fn build_ftp_config(
        &self,
        bookmark_id: &str,
        password_override: Option<String>,
    ) -> Result<FtpConnectionConfig, StorageError> {
        let bm = self.get_bookmark(bookmark_id)?;
        if bm.protocol != "ftp" && bm.protocol != "ftps" {
            return Err(StorageError::Invalid(format!(
                "Bookmark '{}' is not an FTP/FTPS/FTPES bookmark",
                bm.name
            )));
        }
        let stored_secret = match bm.credential_id.as_deref() {
            Some(cid) => self.load_secret(cid)?,
            None => None,
        };
        let password = match password_override.filter(|p| !p.is_empty()) {
            Some(p) => p,
            None => stored_secret.unwrap_or_default(),
        };
        let tls_mode = FtpTlsMode::from_protocol_and_opt(&bm.protocol, bm.ftp_tls_mode.as_deref());
        let default_port = if tls_mode == FtpTlsMode::Implicit {
            990
        } else {
            21
        };
        let username = if bm.auth_type.as_deref() == Some("none") {
            "anonymous".to_string()
        } else {
            bm.username
                .filter(|u| !u.trim().is_empty())
                .unwrap_or_else(|| "anonymous".to_string())
        };
        Ok(FtpConnectionConfig {
            host: bm
                .host
                .filter(|h| !h.trim().is_empty())
                .unwrap_or_else(|| "127.0.0.1".to_string()),
            port: bm.port.unwrap_or(default_port),
            username,
            password,
            tls_mode,
            passive: bm.ftp_passive.unwrap_or(true),
            ignore_cert: bm.ftp_ignore_cert.unwrap_or(false),
        })
    }

    /// Resolves a stored bookmark and decrypts any associated secret into a runnable SessionConfig.
    pub fn build_session_config(
        &self,
        bookmark_id: &str,
        size: TerminalSize,
    ) -> Result<SessionConfig, StorageError> {
        let bm = self.get_bookmark(bookmark_id)?;

        let secret = match bm.credential_id.as_deref() {
            Some(cid) => self.load_secret(cid)?,
            None => None,
        };

        let encoding = if bm.encoding.trim().is_empty() {
            "utf-8".to_string()
        } else {
            bm.encoding
        };

        match bm.protocol.as_str() {
            "ssh" => {
                let auth = match bm.auth_type.as_deref() {
                    Some("none") => SshAuth::None,
                    Some("private_key") => SshAuth::PrivateKey {
                        key_path: bm.key_path.unwrap_or_default(),
                        passphrase: None,
                    },
                    _ => SshAuth::Password {
                        password: secret.unwrap_or_default(),
                    },
                };
                Ok(SessionConfig::Ssh {
                    host: bm.host.unwrap_or_else(|| "127.0.0.1".into()),
                    port: bm.port.unwrap_or(22),
                    username: bm.username.unwrap_or_else(|| "root".into()),
                    auth,
                    size,
                    encoding,
                    startup_command: bm.startup_command,
                    keepalive_interval_secs: bm.keepalive_interval_secs,
                })
            }
            "telnet" => {
                let (username, password) = if bm.auth_type.as_deref() == Some("none") {
                    (None, None)
                } else {
                    (
                        bm.username.filter(|u| !u.trim().is_empty()),
                        secret.filter(|p| !p.is_empty()),
                    )
                };
                Ok(SessionConfig::Telnet(TelnetConfig {
                    host: bm.host.unwrap_or_else(|| "127.0.0.1".into()),
                    port: bm.port.unwrap_or(23),
                    size,
                    encoding,
                    username,
                    password,
                    startup_command: bm.startup_command,
                    keepalive_interval_secs: bm.keepalive_interval_secs,
                }))
            }
            _ => Ok(SessionConfig::LocalPty {
                shell: bm.shell,
                cwd: bm.cwd,
                size,
                encoding,
                startup_command: bm.startup_command,
                keepalive_interval_secs: bm.keepalive_interval_secs,
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_bookmarks_and_secrets_crud() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let folder = Folder {
            id: "f1".into(),
            parent_id: None,
            name: "Production".into(),
            sort_order: 0,
            updated_at: None,
        };
        repo.upsert_folder(&folder).unwrap();

        let bm = Bookmark {
            id: "b1".into(),
            folder_id: Some("f1".into()),
            name: "Prod Web".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.10".into()),
            port: Some(22),
            username: Some("ubuntu".into()),
            shell: None,
            cwd: None,
            auth_type: Some("password".into()),
            key_path: None,
            credential_id: Some("cred-1".into()),
            encoding: "utf-8".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: "Main node".into(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };
        repo.upsert_bookmark(&bm, Some("my-secret-pass")).unwrap();

        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.folders.len(), 1);
        assert_eq!(tree.bookmarks.len(), 1);
        assert_eq!(tree.bookmarks[0].name, "Prod Web");

        let loaded = repo.load_secret("cred-1").unwrap().unwrap();
        assert_eq!(loaded, "my-secret-pass");

        repo.delete_bookmark("b1").unwrap();
        assert!(repo.load_secret("cred-1").unwrap().is_none());
    }

    #[test]
    fn host_key_tofu_and_settings() {
        let repo = StorageRepository::open_in_memory().unwrap();
        assert_eq!(
            repo.verify_or_store_host_key("example.com:22", "ssh-ed25519", "SHA256:abc")
                .unwrap(),
            HostKeyCheck::NewlyAdded
        );
        assert_eq!(
            repo.verify_or_store_host_key("example.com:22", "ssh-ed25519", "SHA256:abc")
                .unwrap(),
            HostKeyCheck::Trusted
        );
        assert_eq!(
            repo.verify_or_store_host_key("example.com:22", "ssh-ed25519", "SHA256:xyz")
                .unwrap(),
            HostKeyCheck::Mismatch {
                expected: "SHA256:abc".into(),
                actual: "SHA256:xyz".into(),
            }
        );

        let mut settings = repo.get_settings().unwrap();
        assert!(settings.confirm_on_close);
        settings.font_size = 16;
        settings.theme = "tokyo-night".into();
        settings.confirm_on_close = false;
        repo.save_settings(&settings).unwrap();

        let reloaded = repo.get_settings().unwrap();
        assert_eq!(reloaded.font_size, 16);
        assert_eq!(reloaded.theme, "tokyo-night");
        assert!(!reloaded.confirm_on_close);
    }

    #[test]
    fn nested_folders_crud_and_cascade_delete() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_folder(&Folder {
            id: "root".into(),
            parent_id: None,
            name: "Root".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_folder(&Folder {
            id: "child".into(),
            parent_id: Some("root".into()),
            name: "Child".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_folder(&Folder {
            id: "grandchild".into(),
            parent_id: Some("child".into()),
            name: "Grandchild".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-root-sibling".into(),
                folder_id: Some("root".into()),
                name: "Root Sibling".into(),
                protocol: "ssh".into(),
                host: Some("192.168.0.5".into()),
                port: Some(22),
                username: Some("test".into()),
                auth_type: Some("password".into()),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            Some("root-pw"),
        )
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-nested".into(),
                folder_id: Some("child".into()),
                name: "Nested SSH".into(),
                protocol: "ssh".into(),
                host: Some("192.168.0.10".into()),
                port: Some(22),
                username: Some("test".into()),
                shell: None,
                cwd: None,
                auth_type: Some("password".into()),
                key_path: None,
                credential_id: None,
                encoding: "utf-8".into(),
                sort_order: 0,
                port_forwards: vec![],
                notes: String::new(),
                startup_command: None,
                keepalive_interval_secs: None,
                ..Default::default()
            },
            Some("child-pw"),
        )
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-grandchild".into(),
                folder_id: Some("grandchild".into()),
                name: "Grandchild SSH".into(),
                protocol: "ssh".into(),
                host: Some("192.168.0.20".into()),
                port: Some(22),
                username: Some("test".into()),
                auth_type: Some("password".into()),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            Some("grandchild-pw"),
        )
        .unwrap();
        repo.set_sftp_last_local_dir("bookmark:bm-nested", Some("/tmp/nested"))
            .unwrap();
        repo.set_sftp_last_local_dir("bookmark:bm-grandchild", Some("/tmp/grandchild"))
            .unwrap();
        repo.set_sftp_last_local_dir("bookmark:bm-root-sibling", Some("/tmp/root"))
            .unwrap();

        repo.delete_folder("child").unwrap();

        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.folders.len(), 1);
        assert_eq!(tree.folders[0].id, "root");
        assert_eq!(tree.bookmarks.len(), 1);
        assert_eq!(tree.bookmarks[0].id, "bm-root-sibling");

        let secrets_count: i64 = {
            let conn = repo.conn.lock().unwrap();
            conn.query_row("SELECT COUNT(*) FROM secrets", [], |row| row.get(0))
                .unwrap()
        };
        assert_eq!(secrets_count, 1);

        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-nested").unwrap(),
            None
        );
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-grandchild").unwrap(),
            None
        );
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-root-sibling")
                .unwrap()
                .as_deref(),
            Some("/tmp/root")
        );
    }

    #[test]
    fn rename_folder_preserves_hierarchy_and_bookmarks() {
        let repo = StorageRepository::open_in_memory().unwrap();
        for (id, parent, name, sort_order) in [
            ("d1", None, "Level1", 0),
            ("d2", Some("d1"), "Level2", 1),
            ("d3", Some("d2"), "Level3", 2),
        ] {
            repo.upsert_folder(&Folder {
                id: id.into(),
                parent_id: parent.map(str::to_string),
                name: name.into(),
                sort_order,
                updated_at: None,
            })
            .unwrap();
        }
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-in-d3".into(),
                folder_id: Some("d3".into()),
                name: "Deep SSH".into(),
                protocol: "ssh".into(),
                host: Some("127.0.0.1".into()),
                port: Some(2222),
                username: Some("sshtest".into()),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            None,
        )
        .unwrap();

        // Rename root and depth-3 folders while keeping parent/sort/children/bookmarks intact
        repo.upsert_folder(&Folder {
            id: "d1".into(),
            parent_id: None,
            name: "Level1 Renamed".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_folder(&Folder {
            id: "d3".into(),
            parent_id: Some("d2".into()),
            name: "Level3 Renamed".into(),
            sort_order: 2,
            updated_at: None,
        })
        .unwrap();

        let tree = repo.list_tree().unwrap();
        let d1 = tree.folders.iter().find(|f| f.id == "d1").unwrap();
        let d2 = tree.folders.iter().find(|f| f.id == "d2").unwrap();
        let d3 = tree.folders.iter().find(|f| f.id == "d3").unwrap();
        assert_eq!(d1.name, "Level1 Renamed");
        assert_eq!(d1.parent_id, None);
        assert_eq!(d2.parent_id.as_deref(), Some("d1"));
        assert_eq!(d3.name, "Level3 Renamed");
        assert_eq!(d3.parent_id.as_deref(), Some("d2"));
        assert_eq!(d3.sort_order, 2);

        let bm = tree.bookmarks.iter().find(|b| b.id == "bm-in-d3").unwrap();
        assert_eq!(bm.folder_id.as_deref(), Some("d3"));
    }

    #[test]
    fn reorder_tree_moves_and_rejects_cycles() {
        use ptyloom_protocol::{BookmarkPosition, FolderPosition};

        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_folder(&Folder {
            id: "f1".into(),
            parent_id: None,
            name: "Alpha".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_folder(&Folder {
            id: "f2".into(),
            parent_id: Some("f1".into()),
            name: "Beta".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "b1".into(),
                folder_id: Some("f1".into()),
                name: "S1".into(),
                protocol: "ssh".into(),
                host: Some("10.0.0.1".into()),
                port: Some(22),
                username: Some("root".into()),
                shell: None,
                cwd: None,
                auth_type: Some("password".into()),
                key_path: None,
                credential_id: None,
                encoding: "utf-8".into(),
                sort_order: 1,
                port_forwards: vec![],
                notes: String::new(),
                startup_command: None,
                keepalive_interval_secs: None,
                ..Default::default()
            },
            None,
        )
        .unwrap();

        // Cycle attempt: f1 -> child of f2
        let bad = repo.reorder_tree(&TreeReorderRequest {
            folders: vec![FolderPosition {
                id: "f1".into(),
                parent_id: Some("f2".into()),
                sort_order: 0,
            }],
            bookmarks: vec![],
        });
        assert!(bad.is_err());

        // Valid move: f2 -> root at sort_order 0, f1 -> sort_order 1, b1 -> f2 at sort_order 0
        repo.reorder_tree(&TreeReorderRequest {
            folders: vec![
                FolderPosition {
                    id: "f2".into(),
                    parent_id: None,
                    sort_order: 0,
                },
                FolderPosition {
                    id: "f1".into(),
                    parent_id: None,
                    sort_order: 1,
                },
            ],
            bookmarks: vec![BookmarkPosition {
                id: "b1".into(),
                folder_id: Some("f2".into()),
                sort_order: 0,
            }],
        })
        .unwrap();

        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.folders[0].id, "f2");
        assert_eq!(tree.folders[0].parent_id, None);
        assert_eq!(tree.bookmarks[0].folder_id.as_deref(), Some("f2"));
    }

    #[test]
    fn export_and_import_bookmarks_merge_and_replace() {
        let src = StorageRepository::open_in_memory().unwrap();
        src.upsert_folder(&Folder {
            id: "f1".into(),
            parent_id: None,
            name: "Prod".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        src.upsert_bookmark(
            &Bookmark {
                id: "b1".into(),
                folder_id: Some("f1".into()),
                name: "Web1".into(),
                protocol: "ssh".into(),
                host: Some("10.0.0.2".into()),
                port: Some(22),
                username: Some("admin".into()),
                shell: None,
                cwd: None,
                auth_type: Some("password".into()),
                key_path: None,
                credential_id: Some("c1".into()),
                encoding: "utf-8".into(),
                sort_order: 0,
                port_forwards: vec![],
                notes: String::new(),
                startup_command: None,
                keepalive_interval_secs: None,
                ..Default::default()
            },
            Some("s3cr3t"),
        )
        .unwrap();

        let no_secret_bundle = src.export_bookmarks(false).unwrap();
        assert!(no_secret_bundle.bookmarks[0].secret.is_none());
        assert!(no_secret_bundle.bookmarks[0].bookmark.credential_id.is_none());

        let with_secret_bundle = src.export_bookmarks(true).unwrap();
        assert_eq!(
            with_secret_bundle.bookmarks[0].secret.as_deref(),
            Some("s3cr3t")
        );

        let dst = StorageRepository::open_in_memory().unwrap();
        dst.upsert_folder(&Folder {
            id: "existing".into(),
            parent_id: None,
            name: "Existing".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();

        let res_merge = dst
            .import_bookmarks(&BookmarkImportRequest {
                bundle: with_secret_bundle.clone(),
                mode: ImportMode::Merge,
                vault_password: None,
            })
            .unwrap();
        assert_eq!(res_merge.folders_imported, 1);
        assert_eq!(res_merge.bookmarks_imported, 1);
        assert_eq!(dst.list_tree().unwrap().folders.len(), 2);

        let res_replace = dst
            .import_bookmarks(&BookmarkImportRequest {
                bundle: with_secret_bundle,
                mode: ImportMode::Replace,
                vault_password: None,
            })
            .unwrap();
        assert_eq!(res_replace.folders_imported, 1);
        let after = dst.list_tree().unwrap();
        assert_eq!(after.folders.len(), 1);
        assert_eq!(
            dst.load_secret(after.bookmarks[0].credential_id.as_deref().unwrap())
                .unwrap()
                .as_deref(),
            Some("s3cr3t")
        );
    }

    #[test]
    fn encoding_persists_in_bookmark_and_session_config() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let bm = Bookmark {
            id: "bm-kr".into(),
            folder_id: None,
            name: "Legacy EUC-KR".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.9".into()),
            port: Some(22),
            username: Some("legacy".into()),
            shell: None,
            cwd: None,
            auth_type: Some("password".into()),
            key_path: None,
            credential_id: None,
            encoding: "euc-kr".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };
        repo.upsert_bookmark(&bm, Some("pw")).unwrap();
        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.bookmarks[0].encoding, "euc-kr");

        let cfg = repo
            .build_session_config("bm-kr", TerminalSize::default())
            .unwrap();
        assert_eq!(cfg.encoding(), "euc-kr");
    }

    #[test]
    fn duplicate_bookmark_name_is_rejected_and_self_update_allowed() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_folder(&Folder {
            id: "f1".into(),
            parent_id: None,
            name: "Group A".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_folder(&Folder {
            id: "f2".into(),
            parent_id: None,
            name: "Group B".into(),
            sort_order: 1,
            updated_at: None,
        })
        .unwrap();

        let make_bm = |id: &str, folder_id: Option<&str>, name: &str| Bookmark {
            id: id.into(),
            folder_id: folder_id.map(str::to_string),
            name: name.into(),
            protocol: "local_pty".into(),
            host: None,
            port: None,
            username: None,
            shell: None,
            cwd: None,
            auth_type: None,
            key_path: None,
            credential_id: None,
            encoding: "utf-8".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };

        repo.upsert_bookmark(&make_bm("b1", None, "Prod Server"), None)
            .unwrap();
        // Same ID update should succeed
        repo.upsert_bookmark(&make_bm("b1", None, "Prod Server"), None)
            .unwrap();
        // Different ID with same trimmed name in same folder (root) should fail
        assert!(repo
            .upsert_bookmark(&make_bm("b2", None, "  Prod Server "), None)
            .is_err());

        // Same name in different folders should succeed (issue #33)
        repo.upsert_bookmark(&make_bm("b3", Some("f1"), "Prod Server"), None)
            .unwrap();
        repo.upsert_bookmark(&make_bm("b4", Some("f2"), "Prod Server"), None)
            .unwrap();
        // Duplicate inside the same non-root folder should fail
        assert!(repo
            .upsert_bookmark(&make_bm("b5", Some("f1"), "Prod Server"), None)
            .is_err());

        // Moving b4 into f1 (where "Prod Server" already exists) via reorder_tree should fail
        let move_dup = repo.reorder_tree(&TreeReorderRequest {
            folders: vec![],
            bookmarks: vec![ptyloom_protocol::BookmarkPosition {
                id: "b4".into(),
                folder_id: Some("f1".into()),
                sort_order: 1,
            }],
        });
        assert!(move_dup.is_err());

        // Cut-paste b4 into f1 should fail due to same-folder collision
        let cut_dup = repo.paste_items(&PasteBookmarkItemsRequest {
            mode: PasteMode::Cut,
            folder_ids: vec![],
            bookmark_ids: vec!["b4".into()],
            target_folder_id: Some("f1".into()),
        });
        assert!(cut_dup.is_err());

        // Copy-paste b3 into f1 should disambiguate to "Prod Server (2)"
        repo.paste_items(&PasteBookmarkItemsRequest {
            mode: PasteMode::Copy,
            folder_ids: vec![],
            bookmark_ids: vec!["b3".into()],
            target_folder_id: Some("f1".into()),
        })
        .unwrap();
        let tree_after_same_copy = repo.list_tree().unwrap();
        let f1_names: Vec<String> = tree_after_same_copy
            .bookmarks
            .iter()
            .filter(|b| b.folder_id.as_deref() == Some("f1"))
            .map(|b| b.name.clone())
            .collect();
        assert!(f1_names.contains(&"Prod Server".to_string()));
        assert!(f1_names.contains(&"Prod Server (2)".to_string()));

        // Copy-paste folder f2 into f1 should preserve inner bookmark name "Prod Server"
        repo.paste_items(&PasteBookmarkItemsRequest {
            mode: PasteMode::Copy,
            folder_ids: vec!["f2".into()],
            bookmark_ids: vec![],
            target_folder_id: Some("f1".into()),
        })
        .unwrap();
        let tree_after_folder_copy = repo.list_tree().unwrap();
        let copied_folder = tree_after_folder_copy
            .folders
            .iter()
            .find(|f| f.parent_id.as_deref() == Some("f1") && f.name == "Group B")
            .unwrap();
        let copied_bm = tree_after_folder_copy
            .bookmarks
            .iter()
            .find(|b| b.folder_id.as_deref() == Some(copied_folder.id.as_str()))
            .unwrap();
        assert_eq!(copied_bm.name, "Prod Server");
    }

    #[test]
    fn reset_saved_sessions_clears_tree_and_secrets_preserves_settings() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_folder(&Folder {
            id: "f1".into(),
            parent_id: None,
            name: "F1".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "b1".into(),
                folder_id: Some("f1".into()),
                name: "S1".into(),
                protocol: "ssh".into(),
                host: Some("10.0.0.1".into()),
                port: Some(22),
                username: Some("root".into()),
                shell: None,
                cwd: None,
                auth_type: Some("password".into()),
                key_path: None,
                credential_id: Some("sec-1".into()),
                encoding: "utf-8".into(),
                sort_order: 0,
                port_forwards: vec![],
                notes: String::new(),
                startup_command: None,
                keepalive_interval_secs: None,
                ..Default::default()
            },
            Some("secret"),
        )
        .unwrap();

        let mut s = repo.get_settings().unwrap();
        s.theme = "github-light".into();
        repo.save_settings(&s).unwrap();

        repo.reset_saved_sessions().unwrap();
        let tree = repo.list_tree().unwrap();
        assert!(tree.folders.is_empty());
        assert!(tree.bookmarks.is_empty());
        assert!(repo.load_secret("sec-1").unwrap().is_none());
        assert_eq!(repo.get_settings().unwrap().theme, "github-light");
    }

    #[test]
    fn master_password_lifecycle_and_settings_preservation() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let initial = repo.get_master_password_status().unwrap();
        assert!(!initial.enabled);
        assert!(!initial.configured);
        assert!(initial.unlocked);

        repo.set_master_password("s3cret-master", None).unwrap();
        let enabled = repo.get_master_password_status().unwrap();
        assert!(enabled.enabled);
        assert!(enabled.configured);
        assert!(enabled.unlocked);
        assert_eq!(enabled.mode, MasterKeyMode::Vault);

        assert!(repo.verify_master_password("s3cret-master").unwrap());
        assert!(!repo.verify_master_password("wrong").unwrap());

        // General save_settings must not overwrite master_password_enabled to false
        let mut settings = repo.get_settings().unwrap();
        settings.master_password_enabled = false;
        settings.theme = "pure-white".into();
        repo.save_settings(&settings).unwrap();
        assert!(repo.get_settings().unwrap().master_password_enabled);

        // Changing password requires valid current password
        assert!(repo.set_master_password("next-pw", Some("wrong")).is_err());
        repo.set_master_password("next-pw", Some("s3cret-master"))
            .unwrap();
        assert!(repo.verify_master_password("next-pw").unwrap());

        // Disabling requires valid current password
        assert!(repo.disable_master_password("wrong").is_err());
        repo.disable_master_password("next-pw").unwrap();
        let disabled = repo.get_master_password_status().unwrap();
        assert!(!disabled.enabled);
        assert!(!disabled.configured);
        assert!(disabled.unlocked);
    }

    #[test]
    fn update_bookmark_encoding_persists_and_rejects_missing() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let bm = Bookmark {
            id: "bm-enc".into(),
            folder_id: None,
            name: "Enc Test".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.5".into()),
            port: Some(22),
            username: Some("user".into()),
            shell: None,
            cwd: None,
            auth_type: Some("password".into()),
            key_path: None,
            credential_id: None,
            encoding: "utf-8".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };
        repo.upsert_bookmark(&bm, None).unwrap();

        repo.update_bookmark_encoding("bm-enc", "euc-kr").unwrap();
        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.bookmarks[0].encoding, "euc-kr");

        let cfg = repo
            .build_session_config("bm-enc", TerminalSize::default())
            .unwrap();
        assert_eq!(cfg.encoding(), "euc-kr");

        assert!(repo.update_bookmark_encoding("does-not-exist", "utf-8").is_err());
    }

    #[test]
    fn workspace_state_roundtrip_persists_layout_and_tabs() {
        use ptyloom_protocol::{SavedPaneNode, SavedSplitNode, SavedTabItem};

        let repo = StorageRepository::open_in_memory().unwrap();
        let initial = repo.get_workspace_state().unwrap();
        assert!(initial.tabs.is_empty());
        assert_eq!(initial.layout.view_zone.get("sftp"), None);
        assert_eq!(initial.layout.view_zone.get("broadcast").map(String::as_str), Some("bottom"));

        let mut next = initial;
        next.layout
            .view_zone
            .insert("sftp".into(), "right".into());
        next.layout.right_open = true;
        next.layout.right_active_view = Some("sftp".into());
        next.layout.right_width = 340;
        next.active_tab_id = Some("tab-1".into());
        next.active_pane_id = Some("pane-1".into());
        next.tabs.push(SavedTabItem {
            id: "tab-1".into(),
            title: "Prod".into(),
            root: SavedSplitNode::Pane(SavedPaneNode {
                id: "pane-1".into(),
                title: "Prod".into(),
                protocol: "ssh".into(),
                bookmark_id: Some("bm-1".into()),
                host: Some("10.0.0.1".into()),
                port: Some(22),
                username: Some("root".into()),
                auth_type: Some("password".into()),
                key_path: None,
                shell: None,
                cwd: None,
                encoding: "euc-kr".into(),
                startup_command: None,
                keepalive_interval_secs: None,
            }),
        });

        repo.save_workspace_state(&next).unwrap();
        let reloaded = repo.get_workspace_state().unwrap();
        assert_eq!(reloaded, next);
    }

    #[test]
    fn save_settings_enforces_max_six_custom_themes_and_legacy_defaults() {
        use ptyloom_protocol::CustomThemeTemplate;

        let repo = StorageRepository::open_in_memory().unwrap();
        let make_tpl = |idx: usize| CustomThemeTemplate {
            id: format!("custom-{idx}"),
            name: format!("Custom {idx}"),
            is_light: false,
            bg_base: "#101010".into(),
            bg_surface: "#181818".into(),
            bg_elevated: "#202020".into(),
            border: "#303030".into(),
            text_primary: "#ffffff".into(),
            text_muted: "#aaaaaa".into(),
            accent: "#4488ff".into(),
            background: "#202020".into(),
            foreground: "#ffffff".into(),
            cursor: "#ffffff".into(),
            selection_background: "#444444".into(),
            red: "#ff5555".into(),
            green: "#55ff55".into(),
            yellow: "#ffff55".into(),
            blue: "#5555ff".into(),
            magenta: "#ff55ff".into(),
            cyan: "#55ffff".into(),
        };

        let mut settings = repo.get_settings().unwrap();
        settings.language = "invalid-lang".into();
        settings.custom_themes = (1..=6).map(make_tpl).collect();
        repo.save_settings(&settings).unwrap();

        let saved = repo.get_settings().unwrap();
        assert_eq!(saved.language, "en");
        assert_eq!(saved.custom_themes.len(), 6);

        settings.custom_themes.push(make_tpl(7));
        assert!(repo.save_settings(&settings).is_err());

        let legacy_json = r#"{
            "theme": "dracula",
            "font_family": "Consolas",
            "font_size": 15,
            "ligatures": false,
            "cursor_style": "bar",
            "cursor_blink": false,
            "scrollback": 5000,
            "confirm_on_close": false,
            "master_password_enabled": false,
            "shortcuts": {}
        }"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.theme, "dracula");
        assert_eq!(parsed.language, "en");
        assert!(parsed.copy_on_select);
        assert!(parsed.right_click_paste);
        assert!(parsed.custom_themes.is_empty());
        assert_eq!(parsed.keepalive_interval_secs, 0);
    }

    #[test]
    fn unlimited_folder_depth_allowed_and_cycles_rejected() {
        use ptyloom_protocol::FolderPosition;

        let repo = StorageRepository::open_in_memory().unwrap();
        let make_folder = |id: &str, parent_id: Option<&str>, name: &str| Folder {
            id: id.into(),
            parent_id: parent_id.map(str::to_string),
            name: name.into(),
            sort_order: 0,
            updated_at: None,
        };

        // 5-level deep folder nesting must succeed
        repo.upsert_folder(&make_folder("f1", None, "test1")).unwrap();
        repo.upsert_folder(&make_folder("f2", Some("f1"), "test2")).unwrap();
        repo.upsert_folder(&make_folder("f3", Some("f2"), "test3")).unwrap();
        repo.upsert_folder(&make_folder("f4", Some("f3"), "test4")).unwrap();
        repo.upsert_folder(&make_folder("f5", Some("f4"), "test5")).unwrap();

        // Creating a bookmark inside a depth-5 folder is allowed
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-d5".into(),
                folder_id: Some("f5".into()),
                name: "Depth 5 Session".into(),
                protocol: "local_pty".into(),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            None,
        )
        .unwrap();

        // Moving a root folder with a child underneath a depth-4 folder is allowed
        repo.upsert_folder(&make_folder("g1", None, "g1")).unwrap();
        repo.upsert_folder(&make_folder("g2", Some("g1"), "g2")).unwrap();
        repo.reorder_tree(&TreeReorderRequest {
            folders: vec![FolderPosition {
                id: "g1".into(),
                parent_id: Some("f4".into()),
                sort_order: 0,
            }],
            bookmarks: vec![],
        })
        .unwrap();

        // Cycles must still be rejected
        let cycle = repo.reorder_tree(&TreeReorderRequest {
            folders: vec![FolderPosition {
                id: "f1".into(),
                parent_id: Some("f5".into()),
                sort_order: 0,
            }],
            bookmarks: vec![],
        });
        assert!(cycle.is_err());
    }

    #[test]
    fn startup_command_and_keepalive_persist_in_bookmark_and_config() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let bm = Bookmark {
            id: "bm-su".into(),
            folder_id: None,
            name: "Su Target".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.15".into()),
            port: Some(22),
            username: Some("admin".into()),
            shell: None,
            cwd: None,
            auth_type: Some("password".into()),
            key_path: None,
            credential_id: None,
            encoding: "utf-8".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: Some("su - testuser".into()),
            keepalive_interval_secs: Some(30),
            ..Default::default()
        };
        repo.upsert_bookmark(&bm, Some("pw")).unwrap();

        let tree = repo.list_tree().unwrap();
        assert_eq!(
            tree.bookmarks[0].startup_command.as_deref(),
            Some("su - testuser")
        );
        assert_eq!(tree.bookmarks[0].keepalive_interval_secs, Some(30));

        let cfg = repo
            .build_session_config("bm-su", TerminalSize::default())
            .unwrap();
        assert_eq!(cfg.startup_command(), Some("su - testuser"));
        assert_eq!(cfg.keepalive_interval_secs(), Some(30));
    }

    #[test]
    fn ssh_auth_none_and_empty_password_bookmark_behavior() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let none_bm = Bookmark {
            id: "bm-none".into(),
            folder_id: None,
            name: "No Auth SSH".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.20".into()),
            port: Some(22),
            username: Some("guest".into()),
            shell: None,
            cwd: None,
            auth_type: Some("none".into()),
            key_path: None,
            credential_id: Some("old-cred".into()),
            encoding: "utf-8".into(),
            sort_order: 0,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };
        repo.save_secret("old-cred", "stale-secret").unwrap();
        repo.upsert_bookmark(&none_bm, Some("ignored")).unwrap();

        let tree = repo.list_tree().unwrap();
        let saved_none = tree.bookmarks.iter().find(|b| b.id == "bm-none").unwrap();
        assert_eq!(saved_none.auth_type.as_deref(), Some("none"));
        assert!(saved_none.credential_id.is_none());
        assert!(repo.load_secret("old-cred").unwrap().is_none());

        let cfg = repo
            .build_session_config("bm-none", TerminalSize::default())
            .unwrap();
        match cfg {
            SessionConfig::Ssh { auth, .. } => assert_eq!(auth, SshAuth::None),
            other => panic!("Expected SSH config, got {other:?}"),
        }

        let pw_empty_bm = Bookmark {
            id: "bm-pw-empty".into(),
            folder_id: None,
            name: "Prompt PW SSH".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.21".into()),
            port: Some(22),
            username: Some("admin".into()),
            shell: None,
            cwd: None,
            auth_type: Some("password".into()),
            key_path: None,
            credential_id: None,
            encoding: "utf-8".into(),
            sort_order: 1,
            port_forwards: vec![],
            notes: String::new(),
            startup_command: None,
            keepalive_interval_secs: None,
            ..Default::default()
        };
        repo.upsert_bookmark(&pw_empty_bm, None).unwrap();
        let tree = repo.list_tree().unwrap();
        let saved_pw = tree
            .bookmarks
            .iter()
            .find(|b| b.id == "bm-pw-empty")
            .unwrap();
        assert!(saved_pw.credential_id.is_none());
    }

    #[test]
    fn ftp_ftps_ftpes_bookmarks_persist_and_reject_legacy_db() {
        let repo = StorageRepository::open_in_memory().unwrap();

        let ftp_bm = Bookmark {
            id: "bm-ftp".into(),
            name: "Local FTP".into(),
            protocol: "ftp".into(),
            host: Some("127.0.0.1".into()),
            port: Some(21),
            username: Some("test".into()),
            auth_type: Some("password".into()),
            ftp_tls_mode: Some("none".into()),
            ftp_passive: Some(true),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&ftp_bm, Some("ftp-pass")).unwrap();
        let ftp_cfg = repo.build_ftp_config("bm-ftp", None).unwrap();
        assert_eq!(ftp_cfg.host, "127.0.0.1");
        assert_eq!(ftp_cfg.port, 21);
        assert_eq!(ftp_cfg.username, "test");
        assert_eq!(ftp_cfg.password, "ftp-pass");
        assert_eq!(ftp_cfg.tls_mode, FtpTlsMode::None);
        assert!(ftp_cfg.passive);

        let ftps_bm = Bookmark {
            id: "bm-ftps".into(),
            name: "Secure FTPS".into(),
            protocol: "ftp".into(),
            host: Some("files.example.com".into()),
            port: None,
            username: Some("uploader".into()),
            auth_type: Some("password".into()),
            ftp_tls_mode: Some("implicit".into()),
            ftp_passive: Some(false),
            ftp_ignore_cert: Some(true),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&ftps_bm, Some("ftps-pass")).unwrap();
        let ftps_cfg = repo.build_ftp_config("bm-ftps", Some("override".into())).unwrap();
        assert_eq!(ftps_cfg.tls_mode, FtpTlsMode::Implicit);
        assert_eq!(ftps_cfg.port, 990);
        assert!(!ftps_cfg.passive);
        assert!(ftps_cfg.ignore_cert);
        assert_eq!(ftps_cfg.password, "override");

        let ftpes_bm = Bookmark {
            id: "bm-ftpes".into(),
            name: "Explicit FTPES".into(),
            protocol: "ftp".into(),
            host: Some("files.example.com".into()),
            port: None,
            username: Some("uploader".into()),
            auth_type: Some("password".into()),
            ftp_tls_mode: Some("explicit".into()),
            ftp_passive: Some(true),
            ftp_ignore_cert: Some(true),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&ftpes_bm, Some("ftpes-pass")).unwrap();
        let ftpes_cfg = repo.build_ftp_config("bm-ftpes", None).unwrap();
        assert_eq!(ftpes_cfg.tls_mode, FtpTlsMode::Explicit);
        assert_eq!(ftpes_cfg.port, 21);
        assert!(ftpes_cfg.passive);
        assert!(ftpes_cfg.ignore_cert);
        assert_eq!(ftpes_cfg.password, "ftpes-pass");

        let rejected_db = Bookmark {
            id: "bm-db-rejected".into(),
            name: "Removed DB".into(),
            protocol: "database".into(),
            ..Default::default()
        };
        assert!(repo.upsert_bookmark(&rejected_db, None).is_err());

        let rejected_serial = Bookmark {
            id: "bm-serial-rejected".into(),
            name: "Removed Serial".into(),
            protocol: "serial".into(),
            ..Default::default()
        };
        assert!(repo.upsert_bookmark(&rejected_serial, None).is_err());

        // Legacy rows with protocol 'db'/'database'/'serial' must be filtered out from list_tree
        {
            let conn = repo.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO bookmarks (id, name, protocol, updated_at) VALUES ('legacy-db', 'Old DB', 'database', 0)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO bookmarks (id, name, protocol, updated_at) VALUES ('legacy-serial', 'Old Serial', 'serial', 0)",
                [],
            )
            .unwrap();
        }
        let tree = repo.list_tree().unwrap();
        assert!(tree
            .bookmarks
            .iter()
            .all(|b| b.id != "legacy-db" && b.id != "legacy-serial"));
    }

    #[test]
    fn schema_migration_adds_ftp_tftp_db_columns_to_legacy_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE folders (
                id TEXT PRIMARY KEY,
                parent_id TEXT NULL,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE bookmarks (
                id TEXT PRIMARY KEY,
                folder_id TEXT NULL,
                name TEXT NOT NULL,
                protocol TEXT NOT NULL,
                host TEXT NULL,
                port INTEGER NULL,
                username TEXT NULL,
                shell TEXT NULL,
                cwd TEXT NULL,
                serial_port TEXT NULL,
                baud_rate INTEGER NULL,
                auth_type TEXT NULL,
                key_path TEXT NULL,
                credential_id TEXT NULL,
                port_forwards_json TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL
            );
            ",
        )
        .unwrap();
        let repo = StorageRepository {
            conn: Mutex::new(conn),
            config_path: None,
            fallback_key_path: None,
            vault_state: RwLock::new(VaultRuntime {
                config: VaultConfigFile::default(),
                active_vault: Some(SecretVault::ephemeral()),
                active_vault_password: None,
            }),
        };
        repo.init_schema().unwrap();

        let tree = repo.list_tree().unwrap();
        assert!(tree.bookmarks.is_empty());
    }

    #[test]
    fn private_key_passphrase_is_never_persisted() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let pk_bm = Bookmark {
            id: "bm-pk-1".into(),
            name: "Prod Key SSH".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.10".into()),
            port: Some(22),
            username: Some("deploy".into()),
            auth_type: Some("private_key".into()),
            key_path: Some("/Users/dev/.ssh/id_ed25519".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&pk_bm, Some("never-save-passphrase"))
            .unwrap();

        let saved = repo.get_bookmark("bm-pk-1").unwrap();
        assert!(saved.credential_id.is_none());
        assert_eq!(repo.load_bookmark_secret("bm-pk-1").unwrap(), None);

        let cfg = repo
            .build_session_config("bm-pk-1", TerminalSize::default())
            .unwrap();
        match cfg {
            SessionConfig::Ssh {
                auth: SshAuth::PrivateKey { key_path, passphrase },
                ..
            } => {
                assert_eq!(key_path, "/Users/dev/.ssh/id_ed25519");
                assert!(passphrase.is_none());
            }
            other => panic!("unexpected session config: {other:?}"),
        }

        // Switching a password bookmark to private_key clears any previously saved secret
        let mut pw_bm = Bookmark {
            id: "bm-pw-to-pk".into(),
            name: "Switch Auth".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.11".into()),
            port: Some(22),
            username: Some("admin".into()),
            auth_type: Some("password".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&pw_bm, Some("old-password")).unwrap();
        let with_pw = repo.get_bookmark("bm-pw-to-pk").unwrap();
        assert!(with_pw.credential_id.is_some());

        pw_bm.auth_type = Some("private_key".into());
        pw_bm.key_path = Some("C:\\keys\\id_ed25519".into());
        pw_bm.credential_id = with_pw.credential_id;
        repo.upsert_bookmark(&pw_bm, Some("passphrase-ignored"))
            .unwrap();
        let after = repo.get_bookmark("bm-pw-to-pk").unwrap();
        assert!(after.credential_id.is_none());
        assert_eq!(repo.load_bookmark_secret("bm-pw-to-pk").unwrap(), None);
    }

    #[test]
    fn sftp_last_local_dir_is_scoped_per_session_and_survives_settings_updates() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let bm1 = Bookmark {
            id: "bm-1".into(),
            name: "Server 1".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.1".into()),
            port: Some(22),
            username: Some("root".into()),
            auth_type: Some("none".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        let bm2 = Bookmark {
            id: "bm-2".into(),
            name: "Server 2".into(),
            protocol: "ssh".into(),
            host: Some("10.0.0.2".into()),
            port: Some(22),
            username: Some("root".into()),
            auth_type: Some("none".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&bm1, None).unwrap();
        repo.upsert_bookmark(&bm2, None).unwrap();

        assert_eq!(repo.get_sftp_last_local_dir("bookmark:bm-1").unwrap(), None);
        assert_eq!(repo.get_sftp_last_local_dir("bookmark:bm-2").unwrap(), None);

        repo.set_sftp_last_local_dir("bookmark:bm-1", Some("  D:\\workspace\\logs  "))
            .unwrap();
        repo.set_sftp_last_local_dir("bookmark:bm-2", Some("C:\\Users\\dev\\deploy"))
            .unwrap();
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-1")
                .unwrap()
                .as_deref(),
            Some("D:\\workspace\\logs")
        );
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-2")
                .unwrap()
                .as_deref(),
            Some("C:\\Users\\dev\\deploy")
        );

        // Changing sftp_default_local_dir preserves existing per-session memories
        let mut settings = repo.get_settings().unwrap();
        settings.sftp_default_local_dir = "  C:\\Users\\dev\\Downloads  ".into();
        repo.save_settings(&settings).unwrap();
        assert_eq!(
            repo.get_settings().unwrap().sftp_default_local_dir,
            "C:\\Users\\dev\\Downloads"
        );
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-1")
                .unwrap()
                .as_deref(),
            Some("D:\\workspace\\logs")
        );
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-2")
                .unwrap()
                .as_deref(),
            Some("C:\\Users\\dev\\deploy")
        );

        // Clearing one session does not affect the other
        repo.set_sftp_last_local_dir("bookmark:bm-1", Some("   "))
            .unwrap();
        assert_eq!(repo.get_sftp_last_local_dir("bookmark:bm-1").unwrap(), None);
        assert_eq!(
            repo.get_sftp_last_local_dir("bookmark:bm-2")
                .unwrap()
                .as_deref(),
            Some("C:\\Users\\dev\\deploy")
        );

        // Deleting a bookmark cleans up its stored SFTP local dir
        repo.delete_bookmark("bm-2").unwrap();
        assert_eq!(repo.get_sftp_last_local_dir("bookmark:bm-2").unwrap(), None);

        // Resetting saved sessions clears all remaining entries
        repo.set_sftp_last_local_dir("direct:sftp:root@10.0.0.3:22", Some("E:\\data"))
            .unwrap();
        repo.reset_saved_sessions().unwrap();
        assert_eq!(
            repo.get_sftp_last_local_dir("direct:sftp:root@10.0.0.3:22")
                .unwrap(),
            None
        );
    }

    #[test]
    fn telnet_auth_persists_and_clears_when_none() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let bm_pw = Bookmark {
            id: "telnet-pw".into(),
            name: "Telnet Box".into(),
            protocol: "telnet".into(),
            host: Some("127.0.0.1".into()),
            port: Some(2323),
            username: Some("telnettest".into()),
            auth_type: Some("password".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&bm_pw, Some("test00!")).unwrap();

        match repo
            .build_session_config("telnet-pw", TerminalSize::default())
            .unwrap()
        {
            SessionConfig::Telnet(cfg) => {
                assert_eq!(cfg.host, "127.0.0.1");
                assert_eq!(cfg.port, 2323);
                assert_eq!(cfg.username.as_deref(), Some("telnettest"));
                assert_eq!(cfg.password.as_deref(), Some("test00!"));
            }
            _ => panic!("Expected Telnet config"),
        }

        let bm_none = Bookmark {
            id: "telnet-none".into(),
            name: "Telnet Open".into(),
            protocol: "telnet".into(),
            host: Some("127.0.0.1".into()),
            port: Some(2323),
            username: Some("ignored".into()),
            auth_type: Some("none".into()),
            encoding: "utf-8".into(),
            ..Default::default()
        };
        repo.upsert_bookmark(&bm_none, None).unwrap();

        match repo
            .build_session_config("telnet-none", TerminalSize::default())
            .unwrap()
        {
            SessionConfig::Telnet(cfg) => {
                assert_eq!(cfg.username, None);
                assert_eq!(cfg.password, None);
            }
            _ => panic!("Expected Telnet config"),
        }
    }

    #[test]
    fn updated_at_persists_for_folders_and_bookmarks() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_folder(&Folder {
            id: "f-ts".into(),
            parent_id: None,
            name: "Timestamped".into(),
            sort_order: 0,
            updated_at: None,
        })
        .unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "b-ts".into(),
                folder_id: Some("f-ts".into()),
                name: "TS Host".into(),
                protocol: "ssh".into(),
                host: Some("10.0.0.9".into()),
                port: Some(22),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            None,
        )
        .unwrap();

        let tree = repo.list_tree().unwrap();
        assert!(tree.folders[0].updated_at.is_some());
        assert!(tree.bookmarks[0].updated_at.is_some());
    }

    #[test]
    fn paste_items_copy_and_cut_enforce_depth_and_clone_secrets() {
        let repo = StorageRepository::open_in_memory().unwrap();
        for (id, parent, name) in [
            ("src-root", None, "Source"),
            ("src-sub", Some("src-root"), "Sub"),
            ("dest-root", None, "Dest"),
        ] {
            repo.upsert_folder(&Folder {
                id: id.into(),
                parent_id: parent.map(str::to_string),
                name: name.into(),
                sort_order: 0,
                updated_at: None,
            })
            .unwrap();
        }
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-sub".into(),
                folder_id: Some("src-sub".into()),
                name: "App01".into(),
                protocol: "ssh".into(),
                host: Some("10.1.0.1".into()),
                port: Some(22),
                username: Some("ubuntu".into()),
                auth_type: Some("password".into()),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            Some("top-secret"),
        )
        .unwrap();

        // Copy subtree into Dest (depth 1 + height 2 = 3, allowed)
        let copy_res = repo
            .paste_items(&PasteBookmarkItemsRequest {
                mode: PasteMode::Copy,
                folder_ids: vec!["src-root".into(), "src-sub".into()],
                bookmark_ids: vec!["bm-sub".into()],
                target_folder_id: Some("dest-root".into()),
            })
            .unwrap();
        assert_eq!(copy_res.folders_affected, 2);
        assert_eq!(copy_res.bookmarks_affected, 1);

        let tree = repo.list_tree().unwrap();
        assert_eq!(tree.folders.len(), 5);
        assert_eq!(tree.bookmarks.len(), 2);
        let cloned_bm = tree.bookmarks.iter().find(|b| b.id != "bm-sub").unwrap();
        // Copied into a different folder, so original bookmark name is preserved (issue #33)
        assert_eq!(cloned_bm.name, "App01");
        assert_ne!(cloned_bm.credential_id, tree.bookmarks.iter().find(|b| b.id == "bm-sub").unwrap().credential_id);
        assert_eq!(
            repo.load_bookmark_secret(&cloned_bm.id).unwrap().as_deref(),
            Some("top-secret")
        );

        // Copying subtree into deeper folder is now allowed (unlimited depth)
        let deep_copy = repo
            .paste_items(&PasteBookmarkItemsRequest {
                mode: PasteMode::Copy,
                folder_ids: vec!["src-root".into()],
                bookmark_ids: vec![],
                target_folder_id: Some("src-sub".into()),
            })
            .unwrap();
        assert!(deep_copy.folders_affected >= 1);

        // Cut folder into itself -> rejected cycle
        let cycle = repo.paste_items(&PasteBookmarkItemsRequest {
            mode: PasteMode::Cut,
            folder_ids: vec!["src-root".into()],
            bookmark_ids: vec![],
            target_folder_id: Some("src-sub".into()),
        });
        assert!(cycle.is_err());

        // Cut bm-sub into dest-root -> moved cleanly
        let cut_res = repo
            .paste_items(&PasteBookmarkItemsRequest {
                mode: PasteMode::Cut,
                folder_ids: vec![],
                bookmark_ids: vec!["bm-sub".into()],
                target_folder_id: Some("dest-root".into()),
            })
            .unwrap();
        assert_eq!(cut_res.bookmarks_affected, 1);
        assert_eq!(
            repo.get_bookmark("bm-sub").unwrap().folder_id.as_deref(),
            Some("dest-root")
        );
    }

    #[test]
    fn master_key_modes_switch_and_vault_export_import() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.upsert_bookmark(
            &Bookmark {
                id: "bm-sec".into(),
                name: "Secret SSH".into(),
                protocol: "ssh".into(),
                host: Some("10.0.0.5".into()),
                port: Some(22),
                username: Some("root".into()),
                auth_type: Some("password".into()),
                encoding: "utf-8".into(),
                ..Default::default()
            },
            Some("hunter2!"),
        )
        .unwrap();

        // Default mode exports plaintext secret
        let def_bundle = repo.export_bookmarks(true).unwrap();
        assert!(def_bundle.vault.is_none());
        assert_eq!(def_bundle.bookmarks[0].secret.as_deref(), Some("hunter2!"));
        assert!(def_bundle.bookmarks[0].encrypted_secret.is_none());

        // Switch to Convenience mode -> secret remains readable & exports plaintext
        repo.set_master_key_mode(MasterKeyMode::Convenience, None, None)
            .unwrap();
        assert_eq!(
            repo.load_bookmark_secret("bm-sec").unwrap().as_deref(),
            Some("hunter2!")
        );
        let conv_bundle = repo.export_bookmarks(true).unwrap();
        assert!(conv_bundle.vault.is_none());
        assert_eq!(conv_bundle.bookmarks[0].secret.as_deref(), Some("hunter2!"));

        // Switch to Vault mode -> secret re-encrypted, export encrypts with PBKDF2-SHA512 + AES-256-CBC
        repo.set_master_key_mode(MasterKeyMode::Vault, Some("vault-pw-123"), None)
            .unwrap();
        assert_eq!(
            repo.load_bookmark_secret("bm-sec").unwrap().as_deref(),
            Some("hunter2!")
        );
        let vault_bundle = repo.export_bookmarks(true).unwrap();
        assert!(vault_bundle.vault.is_some());
        assert!(vault_bundle.bookmarks[0].secret.is_none());
        assert!(vault_bundle.bookmarks[0].encrypted_secret.is_some());

        // Cross-user import into a fresh repository
        let other_repo = StorageRepository::open_in_memory().unwrap();
        // Wrong password must fail before touching DB
        assert!(other_repo
            .import_bookmarks(&BookmarkImportRequest {
                bundle: vault_bundle.clone(),
                mode: ImportMode::Merge,
                vault_password: Some("wrong-pw".into()),
            })
            .is_err());
        assert!(other_repo.list_tree().unwrap().bookmarks.is_empty());

        // Correct password imports and re-encrypts into destination vault
        other_repo
            .import_bookmarks(&BookmarkImportRequest {
                bundle: vault_bundle,
                mode: ImportMode::Merge,
                vault_password: Some("vault-pw-123".into()),
            })
            .unwrap();
        assert_eq!(
            other_repo.load_bookmark_secret("bm-sec").unwrap().as_deref(),
            Some("hunter2!")
        );

        // Switching back to Default mode requires current Vault password
        assert!(repo
            .set_master_key_mode(MasterKeyMode::Default, None, Some("wrong-pw"))
            .is_err());
        repo.set_master_key_mode(MasterKeyMode::Default, None, Some("vault-pw-123"))
            .unwrap();
        assert_eq!(
            repo.load_bookmark_secret("bm-sec").unwrap().as_deref(),
            Some("hunter2!")
        );
    }

    #[test]
    fn partial_legacy_settings_preserve_values_and_fill_new_defaults() {
        let repo = StorageRepository::open_in_memory().unwrap();
        {
            let conn = repo.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)",
                params![r#"{"theme":"dracula","font_size":18,"language":"ko"}"#],
            )
            .unwrap();
        }
        let loaded = repo.get_settings().unwrap();
        assert_eq!(loaded.theme, "dracula");
        assert_eq!(loaded.font_size, 18);
        assert_eq!(loaded.language, "ko");
        assert_eq!(loaded.master_key_mode, MasterKeyMode::Default);
        assert!(loaded.shortcuts.contains_key("font_size_increase"));
        assert!(loaded.shortcuts.contains_key("open_sftp"));
        assert!(loaded.shortcuts.contains_key("toggle_fullscreen"));
        assert!(loaded.shortcuts.contains_key("toggle_quick_commands"));
        assert!(loaded.shortcuts.contains_key("open_session_manager"));
    }

    #[test]
    fn save_settings_rejects_duplicate_shortcuts_and_clamps_values() {
        let repo = StorageRepository::open_in_memory().unwrap();
        let mut settings = AppSettings::default();
        settings.shortcuts.insert("new_tab".into(), "Ctrl+W".into());
        assert!(repo.save_settings(&settings).is_err());

        // Order and case insensitivity for duplicate detection
        let mut reordered = AppSettings::default();
        reordered
            .shortcuts
            .insert("new_tab".into(), "shift+ctrl+e".into());
        assert!(repo.save_settings(&reordered).is_err());

        // Empty shortcuts are allowed and don't collide with each other
        let mut valid = AppSettings::default();
        valid.shortcuts.insert("new_tab".into(), "".into());
        valid.shortcuts.insert("open_sftp".into(), "".into());
        valid.line_height = 5.0;
        valid.terminal_padding = 99;
        repo.save_settings(&valid).unwrap();
        let loaded = repo.get_settings().unwrap();
        assert_eq!(loaded.line_height, 2.5);
        assert_eq!(loaded.terminal_padding, 40);
    }

    #[test]
    fn v0121_settings_survive_save_and_legacy_rows_get_defaults() {
        let repo = StorageRepository::open_in_memory().unwrap();
        repo.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)",
                params![r#"{"theme":"dracula","shortcuts":{"new_tab":"Ctrl+Shift+T"}}"#],
            )
            .unwrap();
        let mut settings = repo.get_settings().unwrap();
        assert!(!settings.tutorial_completed);
        assert!(settings.custom_key_mappings.is_empty());
        // Every default action is filled in, including the many unbound ones.
        assert_eq!(settings.shortcuts, AppSettings::default().shortcuts);

        settings.tutorial_completed = true;
        settings.custom_key_mappings = vec![ptyloom_protocol::CustomKeyMapping {
            id: "k1".into(),
            shortcut: "Ctrl+Alt+K".into(),
            sequence: "\x1b[A".into(),
            label: "Up".into(),
        }];
        settings
            .shortcuts
            .insert("terminal_clear".into(), "Ctrl+Shift+K".into());
        repo.save_settings(&settings).unwrap();
        let loaded = repo.get_settings().unwrap();
        assert!(loaded.tutorial_completed);
        assert_eq!(loaded.custom_key_mappings, settings.custom_key_mappings);
        assert_eq!(loaded.shortcuts, settings.shortcuts);

        // Real collisions with the new actions are still rejected.
        settings
            .shortcuts
            .insert("focus_pane_up".into(), "shift+ctrl+k".into());
        assert!(repo.save_settings(&settings).is_err());
    }

    #[test]
    fn get_settings_does_not_assign_colliding_new_default_shortcut() {
        let repo = StorageRepository::open_in_memory().unwrap();
        {
            let conn = repo.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)",
                params![r#"{"shortcuts":{"new_tab":"Alt+Enter"}}"#],
            )
            .unwrap();
        }
        let loaded = repo.get_settings().unwrap();
        assert_eq!(loaded.shortcuts.get("new_tab").map(String::as_str), Some("Alt+Enter"));
        assert_eq!(
            loaded.shortcuts.get("toggle_fullscreen").map(String::as_str),
            Some("")
        );
    }

    #[test]
    fn legacy_toggle_sftp_migrates_and_obsolete_shortcuts_are_pruned() {
        // 1. Legacy-only `toggle_sftp` migrates to `open_sftp`, obsolete keys are pruned.
        let repo = StorageRepository::open_in_memory().unwrap();
        {
            let conn = repo.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)",
                params![
                    r#"{"shortcuts":{"toggle_sftp":"Ctrl+Shift+S","toggle_open_sessions":"Ctrl+Shift+L"}}"#
                ],
            )
            .unwrap();
        }
        let loaded = repo.get_settings().unwrap();
        assert_eq!(
            loaded.shortcuts.get("open_sftp").map(String::as_str),
            Some("Ctrl+Shift+S")
        );
        assert!(!loaded.shortcuts.contains_key("toggle_sftp"));
        assert!(!loaded.shortcuts.contains_key("toggle_open_sessions"));
        assert!(repo.save_settings(&loaded).is_ok());

        // 2. Both `toggle_sftp` and `open_sftp` present with the same binding: no conflict.
        let repo2 = StorageRepository::open_in_memory().unwrap();
        {
            let conn = repo2.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO settings (key, value_json) VALUES ('app_settings', ?1)",
                params![
                    r#"{"shortcuts":{"toggle_sftp":"Ctrl+Shift+S","open_sftp":"Ctrl+Shift+S"}}"#
                ],
            )
            .unwrap();
        }
        let loaded2 = repo2.get_settings().unwrap();
        assert_eq!(
            loaded2.shortcuts.get("open_sftp").map(String::as_str),
            Some("Ctrl+Shift+S")
        );
        assert!(!loaded2.shortcuts.contains_key("toggle_sftp"));
        assert!(repo2.save_settings(&loaded2).is_ok());

        // 3. Direct save_settings payload with stale `toggle_sftp` strips it cleanly,
        // while collisions between two active actions are still rejected.
        let mut payload = AppSettings::default();
        payload
            .shortcuts
            .insert("toggle_sftp".into(), "Ctrl+Shift+S".into());
        assert!(repo2.save_settings(&payload).is_ok());
        let after = repo2.get_settings().unwrap();
        assert!(!after.shortcuts.contains_key("toggle_sftp"));
        assert_eq!(
            after.shortcuts.get("open_sftp").map(String::as_str),
            Some("Ctrl+Shift+S")
        );

        let mut active_dup = AppSettings::default();
        active_dup
            .shortcuts
            .insert("new_tab".into(), "Ctrl+Shift+S".into());
        assert!(repo2.save_settings(&active_dup).is_err());
    }
}

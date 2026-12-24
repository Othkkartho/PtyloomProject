use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub sort_order: i32,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PortForwardKind {
    Local,
    Remote,
    Dynamic,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortForwardRule {
    pub id: String,
    pub kind: PortForwardKind,
    pub bind_host: String,
    pub bind_port: u16,
    pub target_host: Option<String>,
    pub target_port: Option<u16>,
}

pub fn default_encoding() -> String {
    "utf-8".into()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Bookmark {
    pub id: String,
    pub folder_id: Option<String>,
    pub name: String,
    pub protocol: String, // "local_pty" | "ssh" | "telnet" | "ftp"
    pub host: Option<String>,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub shell: Option<String>,
    pub cwd: Option<String>,
    pub auth_type: Option<String>, // "none" | "password" | "private_key"
    pub key_path: Option<String>,
    pub credential_id: Option<String>,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub port_forwards: Vec<PortForwardRule>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub startup_command: Option<String>,
    #[serde(default)]
    pub keepalive_interval_secs: Option<u32>,
    #[serde(default)]
    pub ftp_tls_mode: Option<String>,
    #[serde(default)]
    pub ftp_passive: Option<bool>,
    #[serde(default)]
    pub ftp_ignore_cert: Option<bool>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderPosition {
    pub id: String,
    pub parent_id: Option<String>,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkPosition {
    pub id: String,
    pub folder_id: Option<String>,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeReorderRequest {
    pub folders: Vec<FolderPosition>,
    pub bookmarks: Vec<BookmarkPosition>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum MasterKeyMode {
    #[default]
    Default,
    Vault,
    Convenience,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExportVaultMetadata {
    pub kdf: String,
    pub cipher: String,
    pub iterations: u32,
    pub salt_b64: String,
    pub verifier_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EncryptedSecretPayload {
    pub iv_b64: String,
    pub ciphertext_b64: String,
    pub mac_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedBookmark {
    #[serde(flatten)]
    pub bookmark: Bookmark,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted_secret: Option<EncryptedSecretPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkExportBundle {
    pub version: u32,
    pub exported_at: String,
    pub folders: Vec<Folder>,
    pub bookmarks: Vec<ExportedBookmark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vault: Option<ExportVaultMetadata>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ImportMode {
    #[default]
    NewFolder,
    Merge,
    Replace,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkImportRequest {
    pub bundle: BookmarkExportBundle,
    #[serde(default)]
    pub mode: ImportMode,
    #[serde(default)]
    pub vault_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkImportResult {
    pub folders_imported: usize,
    pub bookmarks_imported: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkUpsertRequest {
    pub bookmark: Bookmark,
    /// Optional plaintext password or private-key passphrase to encrypt into vault
    pub secret: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkTree {
    pub folders: Vec<Folder>,
    pub bookmarks: Vec<Bookmark>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PasteMode {
    Copy,
    Cut,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasteBookmarkItemsRequest {
    pub mode: PasteMode,
    #[serde(default)]
    pub folder_ids: Vec<String>,
    #[serde(default)]
    pub bookmark_ids: Vec<String>,
    #[serde(default)]
    pub target_folder_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PasteBookmarkItemsResult {
    pub folders_affected: usize,
    pub bookmarks_affected: usize,
}

fn default_confirm_on_close() -> bool {
    true
}

fn default_language() -> String {
    "en".into()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CustomThemeTemplate {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub is_light: bool,
    pub bg_base: String,
    pub bg_surface: String,
    pub bg_elevated: String,
    pub border: String,
    pub text_primary: String,
    pub text_muted: String,
    pub accent: String,
    pub background: String,
    pub foreground: String,
    pub cursor: String,
    pub selection_background: String,
    pub red: String,
    pub green: String,
    pub yellow: String,
    pub blue: String,
    pub magenta: String,
    pub cyan: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub theme: String,
    pub font_family: String,
    pub font_size: u16,
    pub ligatures: bool,
    pub cursor_style: String, // "block" | "underline" | "bar"
    pub cursor_blink: bool,
    pub scrollback: u32,
    #[serde(default = "default_confirm_on_close")]
    pub confirm_on_close: bool,
    #[serde(default)]
    pub master_password_enabled: bool,
    #[serde(default)]
    pub master_key_mode: MasterKeyMode,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_true")]
    pub copy_on_select: bool,
    #[serde(default = "default_true")]
    pub right_click_paste: bool,
    #[serde(default)]
    pub keepalive_interval_secs: u32,
    #[serde(default)]
    pub sftp_default_local_dir: String,
    #[serde(default)]
    pub custom_themes: Vec<CustomThemeTemplate>,
    pub shortcuts: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MasterPasswordStatus {
    pub enabled: bool,
    pub configured: bool,
    pub unlocked: bool,
    #[serde(default)]
    pub mode: MasterKeyMode,
}

impl Default for AppSettings {
    fn default() -> Self {
        let mut shortcuts = HashMap::new();
        shortcuts.insert("manual".into(), "F1".into());
        shortcuts.insert("close_session".into(), "Ctrl+W".into());
        shortcuts.insert("new_tab".into(), "Ctrl+Shift+T".into());
        shortcuts.insert("next_tab".into(), "Ctrl+Tab".into());
        shortcuts.insert("prev_tab".into(), "Ctrl+Shift+Tab".into());
        shortcuts.insert("quick_connect".into(), "Ctrl+Shift+E".into());
        shortcuts.insert("save_bookmark".into(), "Ctrl+Shift+D".into());
        shortcuts.insert("toggle_bookmarks".into(), "Ctrl+Shift+B".into());
        shortcuts.insert("toggle_broadcast".into(), "Ctrl+Shift+M".into());
        shortcuts.insert("open_sftp".into(), "Ctrl+Shift+S".into());
        shortcuts.insert("toggle_left_sidebar".into(), "Ctrl+B".into());
        shortcuts.insert("toggle_bottom_panel".into(), "Ctrl+J".into());
        shortcuts.insert("toggle_right_sidebar".into(), "Ctrl+Alt+B".into());
        shortcuts.insert("search_terminal".into(), "Ctrl+Shift+F".into());
        shortcuts.insert("font_size_increase".into(), "Ctrl+=".into());
        shortcuts.insert("font_size_decrease".into(), "Ctrl+-".into());
        shortcuts.insert("font_size_reset".into(), "Ctrl+0".into());
        shortcuts.insert("open_settings".into(), "Ctrl+,".into());

        Self {
            theme: "tokyo-night".into(),
            font_family: "\"Cascadia Code\", \"JetBrainsMono Nerd Font\", \"FiraCode Nerd Font\", monospace".into(),
            font_size: 14,
            ligatures: true,
            cursor_style: "bar".into(),
            cursor_blink: true,
            scrollback: 10000,
            confirm_on_close: true,
            master_password_enabled: false,
            master_key_mode: MasterKeyMode::Default,
            language: "en".into(),
            copy_on_select: true,
            right_click_paste: true,
            keepalive_interval_secs: 0,
            sftp_default_local_dir: String::new(),
            custom_themes: Vec::new(),
            shortcuts,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LayoutState {
    pub view_zone: HashMap<String, String>,
    pub left_open: bool,
    pub left_active_view: Option<String>,
    pub left_width: u32,
    pub right_open: bool,
    pub right_active_view: Option<String>,
    pub right_width: u32,
    pub bottom_open: bool,
    pub bottom_active_view: Option<String>,
    pub bottom_height: u32,
    pub broadcast_mode: String,
}

impl Default for LayoutState {
    fn default() -> Self {
        let mut view_zone = HashMap::new();
        view_zone.insert("bookmarks".into(), "left".into());
        view_zone.insert("broadcast".into(), "bottom".into());

        Self {
            view_zone,
            left_open: true,
            left_active_view: Some("bookmarks".into()),
            left_width: 260,
            right_open: false,
            right_active_view: None,
            right_width: 260,
            bottom_open: false,
            bottom_active_view: Some("broadcast".into()),
            bottom_height: 195,
            broadcast_mode: "visible".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedPaneNode {
    pub id: String,
    pub title: String,
    pub protocol: String,
    #[serde(default)]
    pub bookmark_id: Option<String>,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_type: Option<String>,
    #[serde(default)]
    pub key_path: Option<String>,
    #[serde(default)]
    pub shell: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub startup_command: Option<String>,
    #[serde(default)]
    pub keepalive_interval_secs: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SavedSplitNode {
    Pane(SavedPaneNode),
    Split {
        id: String,
        direction: String,
        ratio: f64,
        first: Box<SavedSplitNode>,
        second: Box<SavedSplitNode>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedTabItem {
    pub id: String,
    pub title: String,
    pub root: SavedSplitNode,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedWorkspaceGroup {
    pub id: String,
    #[serde(default)]
    pub tabs: Vec<SavedPaneNode>,
    #[serde(default)]
    pub active_tab_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SavedWorkspaceNode {
    Group(SavedWorkspaceGroup),
    Split {
        id: String,
        direction: String,
        ratio: f64,
        first: Box<SavedWorkspaceNode>,
        second: Box<SavedWorkspaceNode>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct WorkspaceState {
    #[serde(default)]
    pub layout: LayoutState,
    #[serde(default)]
    pub tabs: Vec<SavedTabItem>,
    #[serde(default)]
    pub active_tab_id: Option<String>,
    #[serde(default)]
    pub active_pane_id: Option<String>,
    #[serde(default)]
    pub workspace_tree: Option<SavedWorkspaceNode>,
    #[serde(default)]
    pub active_group_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_values() {
        let settings = AppSettings::default();
        assert_eq!(settings.theme, "tokyo-night");
        assert_eq!(settings.language, "en");
        assert_eq!(settings.font_size, 14);
        assert_eq!(settings.cursor_style, "bar");
        assert!(settings.confirm_on_close);
        assert!(settings.copy_on_select);
        assert!(settings.right_click_paste);
        assert!(settings.sftp_default_local_dir.is_empty());
        assert!(settings.custom_themes.is_empty());
        assert!(!settings.master_password_enabled);
        assert_eq!(
            settings.shortcuts.get("quick_connect").map(String::as_str),
            Some("Ctrl+Shift+E")
        );
        assert_eq!(
            settings.shortcuts.get("close_session").map(String::as_str),
            Some("Ctrl+W")
        );
    }
}

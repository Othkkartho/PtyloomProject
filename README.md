# Ptyloom — Multi-Protocol Desktop Terminal Emulator & Session Manager (`v0.9.4`)

> Language: **English (Default)** | [한국어 (Korean)](README.ko.md)

Ptyloom is a high-performance, cross-platform multi-protocol terminal emulator and session manager powered by a **Rust** core engine (`tokio`, `portable-pty`, `russh`, `russh-sftp`, `suppaftp`, `sqlx`, `rusqlite`, `tokio-serial`) and **Tauri v2** desktop shell.

![Ptyloom Multi-Pane Workspace and Startup Update Notification](docs/images/01-workspace-split-update.png)

---

## Key Features (`v0.9.2`)

### 1. Multi-Protocol Session Management & Credential Safety
- **Local PTY**: Native OS shells including Windows PowerShell / CMD, macOS Zsh, and Linux Bash (`portable-pty`).
- **SSH (`russh`, `russh-keys`)**:
  - Supports **None (no authentication)**, **Password**, and **Private Key (passphrase supported)** authentication, post-connect startup commands, per-session or global Keep-Alive intervals, initial WebGL cell-metric PTY size sync (`TIOCSWINSZ`), and port forwarding rules.
  - **Prompt & Auto-Save Password on Connect**: When an SSH, FTP/FTPS/FTPES, or Database bookmark configured for Password authentication has no stored password, connecting prompts at connect time and automatically encrypts and stores the entered password in the bookmark once the connection succeeds.
  - **Quick Connect (`Ctrl+Shift+E` / `Cmd+Shift+E`)**: Ad-hoc **SSH**, **SFTP**, **FTP**, **FTPS**, and **FTPES** connections (`user@host[:port]` or `scheme://user@host:port`) without modifying bookmarks.
- **FTP, FTPS & FTPES File Transfers**:
  - Bookmark or directly connect via **FTP** with sub-protocol selection for **FTP (Plain)**, **FTPS (Implicit TLS)**, or **FTPES (Explicit TLS)** and open directly in a main-workspace transfer tab (`SftpTabView`), with background `NOOP` keep-alive and **Linux-standard UTF-8 NFC filename normalization** so macOS NFD Hangul filenames transfer without Jamo separation.
- **Database SQL Workbench (`DbTabView`)**:
  - Connect to **PostgreSQL**, **MySQL**, **MariaDB**, or **SQLite** from bookmarks or ad-hoc connections; write and execute SQL (`Ctrl+Enter` / `Cmd+Enter`) in the top editor and inspect tabular query results (`SELECT` + CSV export) or completion status, affected row counts, and execution duration (`ms`) in the bottom result pane.
- **Serial (`tokio-serial`)**: Auto-enumerates local COM / `ttyUSB` serial ports with configurable baud rate, data bits, parity, and stop bits.
- **Telnet (`tokio::net`)**: RFC 854 IAC negotiation and NAWS window resize synchronization.
- **Dynamic Bookmark Protocol Filtering**: Filter session bookmarks in the sidebar by keyword and by the protocols actually present in your saved bookmarks (showing **`All`** plus active protocol pills).

### 2. Unlimited Recursive Splits, Keyboard Pane Navigation & Broadcast
- **Unlimited Split Panes & Tab Reordering**: Drag tabs along the top strip to reorder, or drop tabs, pane headers, or bookmarks onto any pane edge (`left`/`right`/`top`/`bottom`) to split recursively without pane limits—or drop at the center to swap and onto the tab strip to detach.
- **Directional Split Pane Navigation**: Switch focus across split panes freely with **`Ctrl + Up/Down/Left/Right`** on Windows/Linux (**`Cmd + Up/Down/Left/Right`** on macOS).
- **Bottom Broadcast Input (`Ctrl+Shift+M` / `Cmd+Shift+M`)**: Zero-copy (`Bytes::clone`) broadcast across **All Sessions**, **Visible Panes Only**, or **Focused Session Only**.
- **Workspace & Encoding Persistence**: Restores open tabs, recursive split ratios, Activity Bar dock placements, and per-bookmark locked encodings (`UTF-8`, `EUC-KR`, `Shift_JIS`, `GBK`, etc.) on relaunch, with an active-session close guard.

### 3. Dual-Pane SFTP / FTP Manager & Docked Explorer
- **Dual-Pane File Transfer Manager**: Right-click any SSH bookmark (**Connect SFTP**) or connect via **FTP/FTPS/FTPES** to work in a FileZilla-style two-pane manager with marquee drag selection, `Shift+Click` / `Ctrl+Click` multi-selection, batch drag-and-drop upload/download, context-menu batch actions, server CHMOD capability detection, and a Queued/Failed/Completed transfer queue.
- **Duplicate Upload Conflict Prompt**: When uploading a file that already exists at the destination path, Ptyloom prompts you to **Overwrite**, **Save with numbered suffix (`-1`, `-2`, ...)**, or **Skip**, with a checkbox to remember your choice for the active SFTP session.
- **Docked SFTP Panel & Pop-Out**: Opens at the terminal's detected CWD or remote home (`~`), remembers the last directory per session, and streams heavy uploads cleanly without freezing terminal I/O.

![Dual-Pane SFTP Window](docs/images/03-dual-sftp-window.png)
![SFTP Duplicate File Upload Conflict Dialog](docs/images/04-sftp-upload-conflict.png)

### 4. Nested Folder Bookmarks & Xshell / PuTTY Import
- **Bookmarks & Folder Tree**: Searchable file-explorer-style folder picker supporting nested folders up to 3 levels deep and **Envelope Encryption** (`keyring` 256-bit Master Key + `AES-256-GCM` in SQLite + optional startup Master Password lock).
- **Xshell & PuTTY Import**: Import existing **Xshell** (`.xsh` files or entire `Sessions` folder trees with nested subfolders clamped cleanly to depth 3), **PuTTY** (`.reg` exports, Unix/macOS session files, or direct Windows Registry export from `HKCU\Software\SimonTatham\PuTTY\Sessions`), and **Ptyloom JSON** backups (`Merge` or `Replace`).

![Session Bookmark Import Modal (Ptyloom JSON, Xshell, PuTTY)](docs/images/05-bookmark-import-modal.png)

### 5. Customization, In-App Auto-Update & Startup Notification
- **Startup Update Check & One-Click Prompt**: Automatically checks GitHub Releases on unlock and shows a clickable bottom-right badge (`Update available: vX.Y.Z`) when a release is ready—click to open the **Do you want to update?** confirmation dialog directly without entering Settings.
- **Obsidian-Style Settings (`Ctrl+,` / `Cmd+,`)**: Searchable **General**, **Appearance**, **Terminal**, **Security**, and **Updates** categories, searchable OS font and font-size comboboxes, 4 built-in themes (**GitHub Light**, **Pure White**, **Tokyo Night**, **Dracula**) + up to **4 Custom Color Templates**, and built-in **User Manual (`F1`)**.

| Startup Update Confirmation | Settings Appearance & Font Combobox |
|---|---|
| ![Update Confirmation Modal](docs/images/02-update-confirm-modal.png) | ![Settings Appearance Tab](docs/images/06-settings-appearance.png) |

---

## System Architecture

```mermaid
flowchart TB
    subgraph Frontend["Frontend (React + TypeScript + Zustand + xterm.js)"]
        UI["UI Layer (Tabs / Recursive SplitLayout / SftpTabView / Settings / UpdateNotification)"]
        Xterm["xterm.js (WebGL / Fit / Search / WebLinks)"]
        Transport["TauriTransport (IPC + Binary Channel)"]

        UI --> Xterm
        Xterm <--> Transport
    end

    subgraph Desktop["Application Host Layer"]
        TauriHost["apps/desktop (Tauri v2 Windows + Localized Native Menu + External Session Importers)"]
    end

    subgraph Workspace["Shared Rust Core"]
        Protocol["ptyloom-protocol (DTO, WorkspaceState, BookmarkTree)"]
        Core["ptyloom-core (SessionManager, Coalescer, System Fonts, Self-Updater, LocalFS, Backends)"]
        Storage["ptyloom-storage (SQLite + Keyring + AES-256-GCM Vault)"]
    end

    Transport <==>|"Tauri v2 Binary IPC Channel"| TauriHost
    TauriHost --> Core
    TauriHost --> Storage
    Core --> Protocol
    Storage --> Protocol
```

---

## Directory Structure

```text
PtyloomProject/
├── Cargo.toml                  # Cargo workspace root (v0.9.2)
├── .github/workflows/          # CI tests/checks and Windows/macOS portable release packaging
├── scripts/                    # Desktop icon generation script
├── docs/                       # Architecture, streaming, security, user manual, and screenshots
├── crates/
│   ├── ptyloom-protocol/       # Shared DTOs, session/bookmark/settings/workspace models
│   ├── ptyloom-core/           # SessionManager, Coalescer, fonts, local_fs, updater, PTY/SSH/SFTP/Serial/Telnet
│   └── ptyloom-storage/        # SQLite bookmarks/settings/workspace/known_hosts + Keyring AES-256-GCM Vault
├── apps/
│   ├── desktop/                # Tauri v2 desktop host (main window, standalone SFTP windows, native menu)
│   └── uninstaller/            # Cross-platform clean uninstaller (uninstaller / uninstaller.exe)
└── frontend/                   # React + TypeScript + Zustand + xterm.js UI
```

---

## Quick Start

### Option 1. Download Release Archive (Recommended)
Download the portable package for your OS from GitHub [Releases](../../releases):
- **Windows (`x86_64` & `arm64`)**: Install using the `.msi` installer (compatible with MSIX Packaging Tool / Microsoft Store conversion) or extract `.zip` and run `ptyloom.exe` (update via startup notification or Settings -> Updates; remove via `uninstaller.exe` or Windows Settings).
- **macOS Universal (`arm64` + `x86_64`)**: Open `.dmg` and drag `Ptyloom Terminal.app` to Applications (Ad-hoc signed; if Gatekeeper prompts on first launch, allow via **System Settings -> Privacy & Security -> Open Anyway**; update via startup notification or Settings -> Updates; remove via `./uninstaller`).
- **Linux**: Prebuilt release assets are planned for a future release; Linux users can build from source below.

### Option 2. Build & Run from Source

#### Prerequisites
- **Rust**: 1.80+ (`rustup`, `cargo`)
- **Node.js**: 26 LTS (`npm`)
- **OS-specific Tauri v2 dependencies**:
  - Windows: WebView2 Runtime, Visual Studio Build Tools (C++)
  - macOS: Xcode Command Line Tools
  - Linux: `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `libsecret-1-dev`, `libudev-dev`

```bash
node scripts/generate-icons.mjs
cd frontend
npm install
npm run build
cd ..
cargo run -p ptyloom-desktop
```

Build a Windows `.msi` installer locally (for MSIX / Microsoft Store packaging):
```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-msi.ps1
```

Run tests:
```bash
npm --prefix frontend test
cargo test --workspace
```

---

## Default Shortcuts

On **macOS**, primary shortcuts automatically map **`Ctrl`** to **`Cmd`**, while **`Ctrl+Tab`** / **`Ctrl+Shift+Tab`** continue cycling tabs.

| Windows / Linux | macOS | Action |
|---|---|---|
| `F1` | `F1` | Open built-in User Manual |
| `Ctrl + W` | `Cmd + W` | Close active session (or standalone SFTP window) |
| `Ctrl + Up/Down/Left/Right` | `Cmd + Up/Down/Left/Right` | Move focus between split terminal panes |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | `Ctrl + Tab` / `Ctrl + Shift + Tab` | Cycle next / previous session tab |
| `Ctrl + B` / `Ctrl + J` / `Ctrl + Alt + B` | `Cmd + B` / `Cmd + J` / `Cmd + Alt + B` | Toggle left / bottom / right dock panel |
| `Ctrl + Shift + B` / `M` / `S` | `Cmd + Shift + B` / `M` / `S` | Toggle Bookmarks / Broadcast / SFTP view |
| `Ctrl + Shift + T` | `Cmd + Shift + T` | Open new Local Terminal tab |
| `Ctrl + Shift + E` | `Cmd + Shift + E` | Quick SSH Connect (`user@host`) |
| `Ctrl + Shift + D` | `Cmd + Shift + D` | Save current session to bookmarks |
| `Ctrl + Shift + F` | `Cmd + Shift + F` | Search terminal output |
| `Ctrl + ,` | `Cmd + ,` | Open Terminal Settings |

---

## Documentation

- [01. System Architecture](docs/01-architecture.md)
- [02. Dataflow & Streaming](docs/02-dataflow-and-streaming.md)
- [03. Storage & Envelope Encryption](docs/03-storage-and-security.md)
- [04. Ptyloom User Manual](docs/04-user-manual.md)

---

## License

[MIT License](LICENSE)

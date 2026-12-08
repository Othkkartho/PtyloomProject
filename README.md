# Ptyloom — Multi-Protocol Desktop Terminal Emulator & Session Manager

> Language: **English (Default)** | [한국어 (Korean)](README.ko.md)

Ptyloom is a high-performance, cross-platform multi-protocol terminal emulator and session manager powered by a **Rust** core engine (`tokio`, `portable-pty`, `russh`, `russh-sftp`, `tokio-serial`) and **Tauri v2** desktop shell for **Windows, macOS, and Linux**.

---

## Key Features

- **Multi-Protocol Session Management**
  - **Local PTY**: Native OS shells including Windows PowerShell / CMD, macOS Zsh, and Linux Bash (`portable-pty`).
  - **SSH**: Password and private-key (passphrase supported) authentication, post-connect startup commands, periodic keepalive input, port forwarding infrastructure (`russh`, `russh-keys`), and Quick SSH Connect (`Ctrl+Shift+E`).
  - **SFTP**: GUI file explorer multiplexed over the active SSH connection with CWD/home start, OS-adaptive columns, sorting, unit switching (`B/KB/MB/GB`), rename/chmod/download/delete context menu, transfer history tab, and drag-and-drop upload (`russh-sftp`).
  - **Serial**: Automatic local serial port enumeration with configurable baud rate (`tokio-serial`).
  - **Telnet**: RFC 854 IAC negotiation and NAWS window resize synchronization (`tokio::net`).
- **Workspace & Session Persistence**
  - **Session Restoration**: Automatically saves open tabs, split layouts, and active bookmark connections on exit and restores them on launch (ad-hoc SSH password sessions prompt cleanly without storing plaintext credentials).
  - **Persistent Layout State**: Remembers Activity Bar dock placements (left/right/bottom for Bookmarks, Broadcast, and SFTP Explorer) and panel sizes across restarts.
  - **Locked Per-Bookmark Encoding**: Switching character encoding (`UTF-8`, `EUC-KR`, `Shift_JIS`, `GBK`, etc.) in a bookmark-backed pane automatically updates and locks the encoding on that bookmark.
- **Tabs, 2×2 Drag-to-Split, Broadcast & Log Export**
  - Drag tabs, terminal headers, or bookmarks to split panes up to **2×2**, swap panes, or detach into new tabs.
  - **Bottom Broadcast Input (`Ctrl+Shift+M`)**: Zero-copy (`Bytes::clone`) broadcast across **All Sessions**, **Visible Panes**, or **Focused Session Only**.
  - **Terminal Log & Bookmark Export**: Save full scrollback output (`.log`) or bookmark backups (`.json`) to any chosen path via a native OS Save dialog.
  - **Active Session Exit Guard**: Prompts for confirmation when closing the application while sessions are connected.
- **VS Code-Style Activity Bar & Nested Folder Bookmarks**
  - Searchable **file-explorer-style Folder Picker** when saving or editing bookmarks (nested folders up to 3 levels deep).
  - SQLite persistence for nested folders, drag-to-reorder, JSON import/export, and SSH `known_hosts` TOFU (`rusqlite`).
  - **Envelope Encryption** (`keyring` 256-bit master key + `AES-256-GCM`) plus optional startup **Master Password** lock.
- **Terminal Settings & Customization (`Ctrl+,`)**
  - Organized into **General**, **Colors**, **Security**, and **Updates** tabs with a **Reset Defaults** button and in-app self-update support.
  - **Language**: English (default) and Korean (`한국어`), updating both the UI and native OS menus.
  - **Color Templates**: 4 built-in templates (**GitHub Light**, **Pure White**, **Tokyo Night**, **Dracula**) + up to **4 Custom Color Templates** with live preview before **Save & Apply**.
  - **OS System Fonts & Size**: Compact searchable dropdown comboboxes for installed OS fonts and font size, ligatures, cursor style, periodic keepalive, and **Mouse Interaction** toggles (auto-copy on selection & right-click paste).
  - **Built-in User Manual**: Press `F1` or click **Manual** anytime.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Frontend["Frontend (React + TypeScript + Zustand + xterm.js)"]
        UI["UI Layer (Tabs / Split Panes / ActivityBar / SFTP / Settings / Manual)"]
        Xterm["xterm.js (WebGL / Fit / Search / WebLinks)"]
        Transport["TauriTransport (IPC + Binary Channel)"]

        UI --> Xterm
        Xterm <--> Transport
    end

    subgraph Desktop["Application Host Layer"]
        TauriHost["apps/desktop (Tauri v2 Native Window + Localized Menu)"]
    end

    subgraph Workspace["Shared Rust Core"]
        Protocol["ptyloom-protocol (DTO & WorkspaceState)"]
        Core["ptyloom-core (SessionManager / Coalescer / System Fonts / Backends)"]
        Storage["ptyloom-storage (SQLite + Keyring + AES-256-GCM)"]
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
ptyloom/
├── Cargo.toml                  # Cargo Workspace root
├── .github/workflows/          # CI test/check and OS portable release builds
├── scripts/                    # Desktop icon generation script
├── docs/                       # Architecture, streaming, security, and user manual
├── crates/
│   ├── ptyloom-protocol/       # Shared DTOs, session/bookmark/settings/workspace models
│   ├── ptyloom-core/           # SessionManager, Adaptive Coalescer, OS font parser, PTY/SSH/SFTP/Serial/Telnet
│   └── ptyloom-storage/        # SQLite bookmarks/settings/workspace/known_hosts + Keyring AES-256-GCM Vault
├── apps/
│   ├── desktop/                # Tauri v2 desktop app host (native menu & exit guard)
│   └── uninstaller/            # Cross-platform clean uninstaller (uninstaller)
└── frontend/                   # React + TypeScript + Zustand + xterm.js UI
```

---

## Quick Start

### Option 1. Download Release Archive (Recommended)
Download the archive for your OS from GitHub [Releases](../../releases), extract it, and run the binary directly:
- **Windows (`x86_64`)**: Extract `.zip` and run `ptyloom.exe` (update via Settings -> Updates; uninstall: `uninstaller.exe`)
- **macOS (`arm64`)**: Extract `.tar.gz` or `.zip` and open `Ptyloom Terminal.app` (Ad-hoc signed; if Gatekeeper prompts on first launch, allow via **System Settings -> Privacy & Security -> Open Anyway**; update via Settings -> Updates; uninstall: `./uninstaller`)
- **Linux (`x86_64`)**: Extract `.tar.gz` and run `./ptyloom` (requires `libwebkit2gtk-4.1`; update via Settings -> Updates; uninstall: `./uninstaller`)

### Option 2. Build & Run from Source

#### Prerequisites
- **Rust**: 1.80+ (`rustup`, `cargo`)
- **Node.js**: 22+ (`npm`)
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

Run workspace tests:
```bash
cargo test --workspace
```

---

## Default Shortcuts

| Shortcut | Action |
|---|---|
| `F1` | Open built-in User Manual |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | Cycle next / previous session tab |
| `Ctrl + B` / `Ctrl + J` / `Ctrl + Alt + B` | Toggle left / bottom / right dock panel |
| `Ctrl + Shift + B` / `M` / `S` | Toggle Bookmarks / Broadcast / SFTP view |
| `Ctrl + Shift + T` | Open new Local Terminal tab |
| `Ctrl + Shift + E` | Quick SSH Connect (`user@host`) |
| `Ctrl + Shift + D` | Save current session to bookmarks |
| `Ctrl + Shift + F` | Search terminal output |
| `Ctrl + ,` | Open Terminal Settings |

---

## Documentation

- [01. System Architecture](docs/01-architecture.md)
- [02. Dataflow & Streaming](docs/02-dataflow-and-streaming.md)
- [03. Storage & Envelope Encryption](docs/03-storage-and-security.md)
- [04. Ptyloom User Manual](docs/04-user-manual.md)

---

## License

[MIT License](LICENSE)

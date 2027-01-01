# Ptyloom — Multi-Protocol Desktop Terminal Emulator & Session Manager (`v0.12.0`)

> Language: **English (Default)** | [한국어 (Korean)](README.ko.md)

Ptyloom is a high-performance, cross-platform multi-protocol terminal emulator and session manager powered by a **Rust** core engine (`tokio`, `portable-pty`, `russh`, `russh-sftp`, `suppaftp`) and a **Qt 6 (LGPLv3)** desktop shell that talks to the engine over **Rust FFI**.

![Ptyloom Multi-Pane Workspace and Startup Update Notification](docs/images/01-workspace-split-update.png)

---

## Key Features (`v0.12.0`)

### 1. Multi-Protocol Session Management & Credential Safety
- **Local PTY**: Native OS shells including Windows PowerShell / CMD, macOS Zsh, and Linux Bash (`portable-pty`).
- **SSH (`russh`, `russh-keys`)**:
  - Supports **None (no authentication)**, **Password**, and **Private Key (passphrase supported)** authentication, post-connect startup commands, per-session or global Keep-Alive intervals, initial WebGL cell-metric PTY size sync (`TIOCSWINSZ`), and port forwarding rules.
  - **Prompt & Auto-Save Password on Connect**: When an SSH or FTP/FTPS/FTPES bookmark configured for Password authentication has no stored password, connecting prompts at connect time and automatically encrypts and stores the entered password in the bookmark once the connection succeeds.
  - **Quick Connect (`Ctrl+Shift+E` / `Cmd+Shift+E`)**: Ad-hoc **SSH**, **SFTP**, **FTP**, **FTPS**, and **FTPES** connections (`user@host[:port]` or `scheme://user@host:port`) without modifying bookmarks.
- **FTP, FTPS & FTPES File Transfers**:
  - Bookmark or directly connect via **FTP** with sub-protocol selection for **FTP (Plain)**, **FTPS (Implicit TLS)**, or **FTPES (Explicit TLS)** and open directly in a main-workspace transfer tab (`SftpTabView`), with background `NOOP` keep-alive and **Linux-standard UTF-8 NFC filename normalization** so macOS NFD Hangul filenames transfer without Jamo separation.
- **Telnet (`tokio::net`)**: RFC 854 IAC negotiation and NAWS window resize synchronization.
- **Dynamic Bookmark Protocol Filtering**: Filter session bookmarks in the sidebar by keyword and by the protocols actually present in your saved bookmarks (showing **`All`** plus active protocol pills).

### 2. Unlimited Recursive Splits, Keyboard Pane Navigation & Broadcast
- **Unlimited Split Panes & Tab Reordering**: Drag tabs along the top strip to reorder, or drop tabs, pane headers, or bookmarks onto any pane edge (`left`/`right`/`top`/`bottom`) to split recursively without pane limits—or drop at the center to swap and onto the tab strip to detach.
- **Directional Split Pane Navigation**: Switch focus across split panes freely with **`Ctrl + Up/Down/Left/Right`** on Windows/Linux (**`Cmd + Up/Down/Left/Right`** on macOS).
- **Bottom Broadcast Input (`Ctrl+Shift+M` / `Cmd+Shift+M`)**: Zero-copy (`Bytes::clone`) broadcast across **All Sessions**, **Visible Panes Only**, or **Focused Session Only**.
- **Input Sync**: Type in one terminal and have every keystroke sent live to all sessions on screen or to all open sessions. Toggle it from the toolbar or Tools menu; synced panes show a `SYNC` badge, and a status bar pill turns it off with one click.
- **Workspace & Encoding Persistence**: Restores open tabs, recursive split ratios, Activity Bar dock placements, and per-bookmark locked encodings (`UTF-8`, `EUC-KR`, `Shift_JIS`, `GBK`, etc.) on relaunch, with an active-session close guard.

### 3. Dual-Pane SFTP / FTP Manager & Docked Explorer
- **Dual-Pane File Transfer Manager**: Right-click any SSH bookmark (**Connect SFTP**) or connect via **FTP/FTPS/FTPES** to work in a FileZilla-style two-pane manager with marquee drag selection, `Shift+Click` / `Ctrl+Click` multi-selection, batch drag-and-drop upload/download, context-menu batch actions, server CHMOD capability detection, and a Queued/Failed/Completed transfer queue.
- **Duplicate Upload Conflict Prompt**: When uploading a file that already exists at the destination path, Ptyloom prompts you to **Overwrite**, **Save with numbered suffix (`-1`, `-2`, ...)**, or **Skip**, with a checkbox to remember your choice for the active SFTP session.
- **Terminal File Transfer (`lrzsz`)**: Drop files onto a connected SSH or Telnet terminal to upload them to the current remote directory through `rz`, or type `rz` / `sz <file>` in the shell to upload or download (ZMODEM, plus X/YMODEM through `rx`/`rb`/`sx`/`sb`). The remote Linux host needs the `lrzsz` package.
- **Docked SFTP Panel & Pop-Out**: Opens at the terminal's detected CWD or remote home (`~`), remembers the last directory per session, and streams heavy uploads cleanly without freezing terminal I/O.

![Dual-Pane SFTP Window](docs/images/03-dual-sftp-window.png)
![SFTP Duplicate File Upload Conflict Dialog](docs/images/04-sftp-upload-conflict.png)

### 4. Nested Folder Bookmarks & Xshell / PuTTY Import
- **Bookmarks & Folder Tree**: Searchable file-explorer-style folder picker supporting nested folders up to 3 levels deep and **Envelope Encryption** (`keyring` 256-bit Master Key + `AES-256-GCM` in SQLite + optional startup Master Password lock).
- **Xshell & PuTTY Import**: Import existing **Xshell** (`.xsh` files or entire `Sessions` folder trees with nested subfolders clamped cleanly to depth 3), **PuTTY** (`.reg` exports, Unix/macOS session files, or direct Windows Registry export from `HKCU\Software\SimonTatham\PuTTY\Sessions`), and **Ptyloom JSON** backups (`Merge` or `Replace`).

![Session Bookmark Import Modal (Ptyloom JSON, Xshell, PuTTY)](docs/images/05-bookmark-import-modal.png)

### 5. Customization, In-App Auto-Update & Startup Notification
- **Startup Update Check & One-Click Prompt**: Automatically checks GitHub Releases on unlock and shows a clickable bottom-right badge (`Update available: vX.Y.Z`) when a release is ready—click to open the **Do you want to update?** confirmation dialog directly without entering Settings.
- **Obsidian-Style Settings (`Ctrl+,` / `Cmd+,`)**: Searchable **General**, **Appearance**, **Terminal**, **Security**, and **Updates** categories, searchable OS font (with OS-registered localized names) and font-size comboboxes, 6 built-in themes (**GitHub Light**, **Pure White**, **Catppuccin Latte**, **Tokyo Night**, **Dracula**, **Nord**) + up to **6 Custom Color Templates**, and built-in **User Manual (`F1`)**.
- **Open Source Licenses Viewer**: **Help -> About -> Open Source Licenses** lists Qt, Chromium, and the Rust and frontend libraries with searchable full license texts.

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
        Transport["QtTransport (QWebChannel)"]

        UI --> Xterm
        Xterm <--> Transport
    end

    subgraph Desktop["Application Host Layer"]
        QtHost["apps/desktop (Qt 6 Windows + Qt WebEngine + macOS Native Menu)"]
        Bridge["ptyloom-bridge (C ABI Rust FFI + External Session Importers)"]
        QtHost <--> Bridge
    end

    subgraph Workspace["Shared Rust Core"]
        Protocol["ptyloom-protocol (DTO, WorkspaceState, BookmarkTree)"]
        Core["ptyloom-core (SessionManager, Coalescer, System Fonts, Self-Updater, LocalFS, Backends)"]
        Storage["ptyloom-storage (SQLite + Keyring + AES-256-GCM Vault)"]
    end

    Transport <==>|"QWebChannel"| QtHost
    Bridge --> Core
    Bridge --> Storage
    Core --> Protocol
    Storage --> Protocol
```

---

## Directory Structure

```text
PtyloomProject/
├── Cargo.toml                  # Cargo workspace root (v0.12.0)
├── .github/workflows/          # CI tests/checks and Windows/macOS portable release packaging
├── scripts/                    # Desktop icon generation script
├── docs/                       # Architecture, streaming, security, user manual, and screenshots
├── crates/
│   ├── ptyloom-protocol/       # Shared DTOs, session/bookmark/settings/workspace models
│   ├── ptyloom-core/           # SessionManager, Coalescer, fonts, local_fs, updater, PTY/SSH/SFTP/FTP/Telnet, lrzsz
│   ├── ptyloom-bridge/         # C ABI static library that connects the Qt host to the Rust crates
│   └── ptyloom-storage/        # SQLite bookmarks/settings/workspace/known_hosts + Keyring AES-256-GCM Vault
├── apps/
│   ├── desktop/                # Qt 6 (C++20, CMake) desktop host (main window, standalone windows, native menu)
│   └── uninstaller/            # Cross-platform clean uninstaller (uninstaller / uninstaller.exe)
└── frontend/                   # React + TypeScript + Zustand + xterm.js UI
```

---

## Quick Start

### Option 1. Download Release Archive (Recommended)
Download the portable package for your OS from GitHub [Releases](../../releases):
- **Windows (`x86_64`)**: Install using the `.msi` installer (compatible with MSIX Packaging Tool / Microsoft Store conversion) or extract the whole `.zip` and run `ptyloom.exe` from the extracted folder (update via startup notification or Settings -> Updates; remove via `uninstaller.exe` or Windows Settings). There is no native `arm64` package since `v0.12.0`; Windows 11 on Arm can use the `x86_64` package through emulation.
- **macOS Universal (`arm64` + `x86_64`, macOS 13 or later)**: Open `.dmg` and drag `Ptyloom Terminal.app` to Applications (Ad-hoc signed; if Gatekeeper prompts on first launch, allow via **System Settings -> Privacy & Security -> Open Anyway**; update via startup notification or Settings -> Updates; remove via `./uninstaller`).
- **Linux**: Prebuilt release assets are planned for a future release; Linux users can build from source below.

### Option 2. Build & Run from Source

#### Prerequisites
- **Rust**: 1.80+ (`rustup`, `cargo`)
- **Node.js**: 26 LTS (`npm`)
- **CMake** 3.21+ and **Ninja**
- **Qt 6.10.3** with the `qtwebengine`, `qtwebchannel`, and `qtpositioning` modules
- **C++20 compiler**:
  - Windows: Visual Studio 2022 Build Tools (C++); run the commands from an *x64 Native Tools* prompt
  - macOS: Xcode Command Line Tools
  - Linux: GCC or Clang

```bash
node scripts/generate-icons.mjs
cd frontend
npm install
npm run build
cd ..
cargo build --release -p ptyloom-bridge
cmake -S apps/desktop -B build/desktop -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH=<Qt directory, e.g. C:/Qt/6.10.3/msvc2022_64>
cmake --build build/desktop
```

Then run `build/desktop/ptyloom-desktop`. On Windows, add the `bin` folder of Qt to `PATH` first, or deploy the Qt DLLs next to the executable with `windeployqt`.

The `.zip`, `.msi` (WiX v5), and `.dmg` packages are built by [`.github/workflows/release.yml`](.github/workflows/release.yml).

Run tests:
```bash
npm --prefix frontend test
cargo test --workspace

# Browser E2E (letter spacing & Korean IME)
cd frontend
npx playwright install chromium webkit
npm run build
npm run test:e2e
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

Ptyloom is released under the [MIT License](LICENSE).

It uses **Qt 6.10.3** under the **GNU LGPL v3**. Only LGPLv3 Qt modules are used; they are unmodified and dynamically linked, so you can replace the bundled Qt libraries with your own interface-compatible build. See [LGPL-3.0.txt](LGPL-3.0.txt) for the license, [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) for all third-party notices and replacement instructions, and [download.qt.io](https://download.qt.io/official_releases/qt/6.10/6.10.3/) for the Qt source code.

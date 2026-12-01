# 04. Ptyloom User Manual (v0.5.0)

> This document mirrors the built-in **User Manual modal (`F1` or top-bar `Manual` button)**. You can also switch between **English (default)** and **Korean (`한국어`)** inside **Terminal Settings (`Ctrl+,`) -> General -> Language**.

---

## 1. Getting Started & Session Persistence

- **Tauri v2 Desktop App**: Runs on a native window and OS menu bar (`View`, `Help` / `보기`, `도움말`) over Binary IPC channels with your encryption master key stored in the OS keyring.
- **Automatic Session & Layout Restoration**:
  - Open tabs, split-pane ratios, and panel positions (Bookmarks, Broadcast, and SFTP Explorer placed on left/right/bottom) are persisted in SQLite across restarts.
  - Bookmark-backed sessions automatically reconnect on launch. Ad-hoc Quick SSH password sessions do not store plaintext passwords on disk and display a **Reconnect** prompt when restored.

---

## 2. Multi-Protocol, Quick SSH & Encoding Lock

- **Quick SSH Connect (`Ctrl+Shift+E` or `New Connection`)**: Enter `user@host` or `user@host:port`, then supply your password (and an optional post-connect startup command such as `su - testuser`) on the next screen to connect immediately without saving a bookmark.
- **Save to Bookmarks (`Ctrl+Shift+D`) & Folder Picker**: Save active sessions or create new bookmarks using the **file-explorer-style Folder Picker** with live folder search and collapsible nested trees (bookmark folders support up to 3 depth levels).
- **Startup Commands & Keep-Alive**: Configure a command to run automatically right after connection and an optional keep-alive interval (in seconds, sending periodic Enter input) per bookmark or globally in Settings.
- **Locked Per-Bookmark Encoding**: Changing character encoding (`UTF-8`, `EUC-KR`, `Shift_JIS`, `GBK`, etc.) in the header of a bookmark-backed terminal automatically updates and locks that encoding onto the bookmark.
- **Export Terminal Log & Bookmarks**: Click **Export Log** in any terminal header (`.log`) or **Export Bookmarks** (`.json`) to choose a save location via a native Save File dialog.

---

## 3. Drag-to-Split (Up to 2×2), Mouse Interaction & Broadcast

- **Drag-to-Split**: Drag tabs, pane headers, or bookmarks onto another terminal pane's edge to split horizontally/vertically (up to **2×2 = 4 panes**), or drop on the center to swap positions. Drop a pane header on the top tab strip to detach it into a new tab.
- **Mouse Interaction**: Enable or disable **Auto-copy text on drag selection** and **Paste on right-click** in **Terminal Settings -> General**.
- **Bottom Broadcast Input (`Ctrl+Shift+M`)**:
  1. **Broadcast All Sessions**: Sends input to all connected panes across every tab.
  2. **Broadcast Visible Panes Only**: Sends input to connected panes in the currently active tab.
  3. **Focused Session Only**: Sends input strictly to the focused pane.

---

## 4. Activity Bar, SFTP Explorer & Security

- **Dockable Panels**: Drag Activity Bar icons between the left, right, and bottom rails; their positions and sizes persist across restarts.
- **SFTP File Explorer (`Ctrl+Shift+S`)**:
  - Opens at your active terminal's current working directory (when detected) or the account home directory.
  - Displays OS-adaptive columns (**Name**, **Size**, **Modified** on Windows; plus **Permissions** and **Owner/Group** on Linux/macOS/Unix), supports column sorting, and lets you switch size units (**B / KB / MB / GB**) by right-clicking the **Size** header.
  - Right-click any entry to **Download**, **Rename**, **Change Permissions (`chmod`)**, or **Delete** (with confirmation).
  - Switch to the **History** tab to inspect pending, failed, and succeeded transfers (cleared automatically when closing SFTP/app, or via right-click **Clear All**).
- **Envelope Encryption & Master Password**: A single 256-bit master key is stored in the OS keyring while bookmark credentials are encrypted with `AES-256-GCM` in SQLite. Startup Master Password lock can be enabled in **Terminal Settings -> Security**.

---

## 5. Terminal Settings (`Ctrl+,`) & Custom Color Templates

- **General Tab**:
  - **Language**: `English` (default) or `한국어`.
  - **Font & Font Size**: Compact searchable dropdown comboboxes with LIKE substring filtering and live sample preview.
  - **Mouse Interaction**, **Ligatures**, **Cursor Style/Blink**, **Scrollback**, **Keep-Alive Input Interval**, and **Session Close Behavior**.
- **Colors Tab**:
  - **Built-in Color Templates (4)**: `GitHub Light`, `Pure White`, `Tokyo Night` (default), `Dracula`.
  - **Custom Color Templates (Up to 4)**: Create, edit, and delete custom templates with full UI and ANSI color pickers.
  - Clicking a template updates the **Live Preview**; changes take effect globally only when you click **Save & Apply**.
- **Security Tab & Reset Defaults**:
  - Manage **Master Password** or **Reset Saved Sessions**.
  - Click **Reset Defaults** in the settings footer to restore default terminal settings.
- **Updates Tab & Uninstaller**:
  - Check GitHub Releases for new versions and run **Download & Update Now** directly inside **Terminal Settings -> Updates** (the app closes automatically to replace files and relaunches).
  - Use the bundled `uninstaller` executable (`uninstaller.exe` on Windows, `./uninstaller` on macOS/Linux) when you want to completely remove Ptyloom and its data.

---

## 6. Exit Protection & Keyboard Shortcuts

- **Active Session Exit Confirmation**: Closing the application window while sessions are active displays a confirmation dialog (**Close All & Exit**) to prevent accidental disconnection.

| Shortcut | Action |
|---|---|
| `F1` | Open User Manual |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | Next / Previous session tab |
| `Ctrl + B` / `Ctrl + J` / `Ctrl + Alt + B` | Toggle Left / Bottom / Right panel |
| `Ctrl + Shift + B` / `M` / `S` | Toggle Bookmarks / Broadcast / SFTP |
| `Ctrl + Shift + T` | New Local Terminal tab |
| `Ctrl + Shift + E` | Quick SSH Connect |
| `Ctrl + Shift + D` | Save current session to bookmarks |
| `Ctrl + Shift + F` | Search terminal output |
| `Ctrl + ,` | Open Terminal Settings |

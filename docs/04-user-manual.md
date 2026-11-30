# 04. Ptyloom User Manual (v0.4.0)

> This document mirrors the built-in **User Manual modal (`F1` or top-bar `Manual` button)**. You can also switch between **English (default)** and **Korean (`한국어`)** inside **Terminal Settings (`Ctrl+,`) -> General -> Language**.

---

## 1. Getting Started & Session Persistence

- **Tauri v2 Desktop App**: Runs on a native window and OS menu bar (`View`, `Help` / `보기`, `도움말`) over Binary IPC channels with your encryption master key stored in the OS keyring.
- **Automatic Session & Layout Restoration**:
  - Open tabs, split-pane ratios, and panel positions (Bookmarks, Broadcast, and SFTP Explorer placed on left/right/bottom) are persisted in SQLite across restarts.
  - Bookmark-backed sessions automatically reconnect on launch. Ad-hoc Quick SSH password sessions do not store plaintext passwords on disk and display a **Reconnect** prompt when restored.

---

## 2. Multi-Protocol, Quick SSH & Encoding Lock

- **Quick SSH Connect (`Ctrl+Shift+E` or `New Connection`)**: Enter `user@host` or `user@host:port`, then supply your password on the next screen to connect immediately without saving a bookmark (password remembering has been removed for security).
- **Save to Bookmarks (`Ctrl+Shift+D`) & Folder Picker**: Save active sessions or create new bookmarks using the **file-explorer-style Folder Picker** with live folder search and collapsible nested trees.
- **Locked Per-Bookmark Encoding**: Changing character encoding (`UTF-8`, `EUC-KR`, `Shift_JIS`, `GBK`, etc.) in the header of a bookmark-backed terminal automatically updates and locks that encoding onto the bookmark.
- **Export Terminal Log**: Click the **Export Log** button in any terminal header to download its scrollback buffer as a `.log` file.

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
- **SFTP File Explorer (`Ctrl+Shift+S`)**: Browse remote directories, drag & drop files to upload, download files, create folders, and delete entries over your active SSH session.
- **Envelope Encryption & Master Password**: A single 256-bit master key is stored in the OS keyring while bookmark credentials are encrypted with `AES-256-GCM` in SQLite. Startup Master Password lock can be enabled in **Terminal Settings -> Security**.

---

## 5. Terminal Settings (`Ctrl+,`) & Custom Color Templates

- **General Tab**:
  - **Language**: `English` (default) or `한국어`.
  - **Font**: Searchable list of OS-installed system fonts with live sample preview.
  - **Font Size**: Direct numeric input (`8`–`48` px) paired with a preset size dropdown.
  - **Mouse Interaction**, **Ligatures**, **Cursor Style/Blink**, **Scrollback**, and **Session Close Behavior**.
- **Colors Tab**:
  - **Built-in Color Templates (4)**: `GitHub Light`, `Pure White`, `Tokyo Night` (default), `Dracula`.
  - **Custom Color Templates (Up to 4)**: Create, edit, and delete custom templates with full UI and ANSI color pickers.
  - Clicking a template updates the **Live Preview**; changes take effect globally only when you click **Save & Apply**.
- **Security Tab & Reset Defaults**:
  - Manage **Master Password** or **Reset Saved Sessions**.
  - Click **Reset Defaults** in the settings footer to restore default terminal settings.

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

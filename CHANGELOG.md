# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html),
and commit messages follow [Conventional Commits v1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

> **Versioning Policy**: Initial development begins at `0.1.0`. Major version increments (e.g., `1.0.0`) occur only upon explicit project owner approval.

## [0.12.1] - 2027-01-02

<!-- lang:ko -->

### Added
- **세부 단축키 지정 (`keybindings.ts`, `SettingsModal.tsx`, `App.tsx`)**: 세션 복제·다시 연결·연결 끊기, 터미널 복사·붙여넣기·지우기, 컬럼 선택, 로그 내보내기, 키 입력 동기화, 창 이동에도 단축키를 지정할 수 있으며 단축키 설정을 분류별로 보여 줍니다.
- **사용자 지정 키 시퀀스 매핑 (`keybindings.ts`, `terminalRegistry.ts`)**: 원하는 키 조합으로 `\e[A`, `\x03`, `ls -la\r` 같은 문자열과 제어 시퀀스를 보냅니다. 키 입력 동기화 대상 세션에도 함께 전송합니다.
- **X/Y/ZMODEM 전송 메뉴 (`ModemTransferMenu.tsx`)**: 세션 탭 우클릭 메뉴에서 프로토콜을 골라 파일을 보내거나 받고, 멈춘 전송에 취소 코드를 보낼 수 있습니다.
- **우클릭 붙여넣기 설정 (`SettingsModal.tsx`, `terminalRegistry.ts`)**: 끄면 우클릭할 때 X/Y/ZMODEM을 포함한 터미널 메뉴가 열립니다.
- **세션 복제와 다중 창 전체 화면 (`TabGroupView.tsx`, `useAppStore.ts`)**: 탭 우클릭 메뉴에서 세션을 복제하고, `Alt+Shift+Enter`로 분할 화면 전체를 전체 화면으로 봅니다.
- **시작 튜토리얼 (`OnboardingTutorial.tsx`)**: 첫 실행 때 말풍선으로 주요 기능을 안내하며, 도움말 메뉴에서 다시 볼 수 있습니다.
- **세션 정보 패널 (`SessionInfoPanel.tsx`)**: 북마크나 세션 관리에서 세션을 선택하면 연결 정보를 요약해 보여 줍니다.

### Changed
- **키 입력 동기화 범위 (`inputSync.ts`, `TopBar.tsx`, `StatusBar.tsx`)**: 이름을 키 입력 동기화로 바꾸고 현재 세션, 연결된 세션, 현재 세션 그룹 중에서 범위를 고를 수 있습니다.
- **글꼴과 인코딩 선택 (`TopBar.tsx`, `encodings.ts`)**: 도구 모음에서 글꼴과 글자 크기를 바로 바꾸고, 인코딩은 자주 쓰는 항목을 먼저 보여 준 뒤 나머지는 자세히에 모았습니다.
- **업데이트 내용 표시 (`releaseNotesFormatter.ts`, `UpdateNotification.tsx`, `release.yml`)**: 앱 언어에 맞춘 짧은 목록으로 보여 주고, 원문은 펼쳐서 볼 수 있습니다.
- **탭 제목 (`tabTitles.ts`)**: 이름이 같은 세션 탭을 번호로 구분합니다.

### Fixed
- **ZMODEM 업로드 실패 (`zmodem.rs`)**: `rz -e`, `rz -be`처럼 수신 측이 제어 문자 이스케이프(`ESCCTL`)를 요구하면 모든 제어 문자를 이스케이프하고, CRC-32를 지원하지 않는 수신 측에는 CRC-16을 사용합니다. 특정 배포판이 아니라 이 옵션을 쓰는 모든 서버에 해당하는 문제였습니다.
- **터미널 화면 깨짐 (`terminalRegistry.ts`, `webglPool.ts`)**: 탭이나 창을 전환한 뒤 글자가 깨지거나 빈 화면이 나오던 문제를 수정하고, WebGL 렌더러를 최대 6개 패인까지 유지합니다.
- **지운 단축키가 터미널에 전달되지 않던 문제 (`platform.ts`)**: 기본 단축키를 지우거나 바꾸면 `Ctrl+B` 같은 키가 셸로 전달됩니다.
- **동기화 배지 (`TerminalPane.tsx`)**: 현재 세션 범위에서는 실제로 입력을 받는 패인에만 `SYNC` 배지를 표시합니다.

### Removed
- **웹 검색 엔진 설정 (`SettingsModal.tsx`)**: 더 이상 사용하지 않는 설정을 제거했습니다.

<!-- lang:en -->

### Added
- **Granular shortcuts**: Bind keys to duplicate, reconnect, or disconnect a session, copy, paste, or clear the terminal, select columns, export the log, toggle Key Input Sync, and move between panes. Shortcuts are grouped by category.
- **Custom key-to-sequence mapping**: Send text or control sequences such as `\e[A`, `\x03`, or `ls -la\r` with your own key combination, including to synced sessions.
- **X/Y/ZMODEM transfer menu**: Right-click a session tab to send or receive files with a specific protocol, or to send a cancel code to a stuck transfer.
- **Right-Click Paste setting**: Turn it off to open the terminal menu, which includes X/Y/ZMODEM, on right-click.
- **Session duplication and multi-pane fullscreen**: Duplicate a session from its tab menu, and press `Alt+Shift+Enter` to view all split panes in fullscreen.
- **Onboarding tutorial**: Speech bubbles introduce the main features on first launch. Replay it from the Help menu.
- **Session info panel**: Select a session in the bookmarks or Session Manager to see a summary of its connection details.

### Changed
- **Key Input Sync scopes**: Input Sync is now called Key Input Sync and can target the current session, connected sessions, or the current session group.
- **Font and encoding pickers**: Change the font and its size from the toolbar. Common encodings come first, with the others under More.
- **Update notes**: Updates are described in a short list in the app language, with the original notes one click away.
- **Tab titles**: Tabs of sessions with the same name are numbered.

### Fixed
- **Failed ZMODEM uploads**: All control characters are escaped when the receiver asks for it (`ESCCTL`), as `rz -e` and `rz -be` do, and CRC-16 is used for receivers without CRC-32. This affected any server using these options, not one distribution.
- **Garbled terminal display**: Text no longer breaks or disappears after switching tabs or windows, and up to six panes keep a WebGL renderer.
- **Cleared shortcuts**: Keys such as `Ctrl+B` reach the shell once their default shortcut is cleared or changed.
- **Sync badge**: With the current session scope, only the pane that receives input shows the `SYNC` badge.

### Removed
- **Web search engine setting**: Removed a setting that was no longer used.

<!-- /lang -->

## [0.12.0] - 2027-01-01

### Added
- **입력 동기화 (`inputSync.ts`, `TopBar.tsx`, `StatusBar.tsx`, `TerminalPane.tsx`, `useAppStore.ts`)**:
  - 터미널에 입력하는 모든 키와 붙여넣기를 **현재 화면 세션** 또는 **전체 세션**에 실시간으로 전송합니다. 도구 모음 버튼과 도구 메뉴로 전환하며, 패인 `SYNC` 배지와 상태 표시줄 표시로 상태를 보여 줍니다. 커서 위치 응답, 포커스·마우스 보고 같은 터미널 자동 응답은 다른 세션에 전송하지 않습니다.
- **Linux `lrzsz` 터미널 파일 전송 (`ptyloom-core/src/modem`, `ssh.rs`, `telnet.rs`, `App.tsx`)**:
  - SSH·Telnet 터미널에 파일을 드래그 앤 드롭하면 `rz`로 업로드하고, 셸에서 입력한 `rz`/`sz`(ZMODEM), `rb`/`sb`(YMODEM), `rx`/`sx`(XMODEM)를 자동 감지해 파일·폴더 선택 창을 엽니다.
  - SSH에서는 별도 채널로 원격의 `lrzsz` 설치 여부를 확인해 설치 방법을 안내하고, 전송 중 키 입력과 Keep-Alive를 차단하며, 취소·오류 시 원격 셸을 복구합니다. 받은 파일은 기존 파일을 덮어쓰지 않고 이름을 UTF-8 NFC로 정규화합니다.
- **오픈소스 라이선스 보기 및 LGPLv3 준수 (`OpenSourceLicensesModal.tsx`, `openSourceLicenses.ts`, `LGPL-3.0.txt`, `THIRD_PARTY_LICENSES.txt`)**:
  - **도움말 → 소프트웨어 정보 → 오픈소스 라이선스**에서 Qt, Chromium, Rust·프론트엔드 라이브러리의 라이선스 전문을 검색·확인할 수 있으며, 모든 배포 패키지에 LGPLv3 전문과 서드파티 고지(Qt 교체 방법, 소스 코드 링크)를 포함합니다.
- **`Ctrl+Insert` / `Shift+Insert` 복사·붙여넣기 (`terminalClipboard.ts`, `PtyloomWebView.cpp`)**: 모든 플랫폼의 터미널에서 지원하며, macOS에서는 Insert 키(Help 키)를 호스트에서 처리합니다.
- **글꼴 간격·한글 IME E2E 테스트 (`frontend/e2e/typography-and-ime.mjs`)**: Playwright Chromium·WebKit으로 글자 간격과 한글 조합 입력을 검증하며, CI에서 Linux·macOS로 실행합니다.

### Changed
- **데스크톱 호스트를 Tauri v2에서 Qt 6 (LGPLv3) + Rust FFI로 전환 (`apps/desktop`, `crates/ptyloom-bridge`, `transport/qt.ts`)**:
  - Qt 6.10.3 WebEngine 기반 C++ 호스트가 C ABI 정적 라이브러리 `ptyloom-bridge`로 Rust 코어를 호출하고, 프론트엔드와는 `QWebChannel`로 통신합니다. 모든 플랫폼이 같은 Chromium 엔진을 사용하며 WebView2·WKWebView에 더 이상 의존하지 않습니다.
  - LGPLv3 Qt 모듈만 동적 링크하고, CI에서 링크된 모듈을 허용 목록과 대조합니다.
- **메모리 사용량 절감 (`webglPool.ts`, `terminalRegistry.ts`, `stream.rs`, `pty.rs`)**:
  - WebGL 렌더러를 최근 사용한 4개 패인으로 제한하고 검색 애드온을 처음 검색할 때 생성하며, 출력 병합 버퍼와 PTY 스레드 스택 크기를 줄였습니다.
- **배포 패키지 (`release.yml`, `ci.yml`, `Ptyloom.wxs`)**:
  - Windows `.zip`·`.msi`(WiX v5)와 macOS `.dmg`·`.tar.gz`에 Qt 런타임을 포함합니다.
  - Windows `arm64` 전용 패키지 제공을 중단했습니다. Windows 11 on Arm에서는 `x86_64` 패키지를 에뮬레이션으로 사용할 수 있습니다.
  - macOS 최소 지원 버전이 11에서 **13**으로 올라갔습니다.

### Fixed
- **macOS WebKit 한글 중복 입력 및 Enter 순서 (`macWebKitIme.ts`)**:
  - IME 이벤트 리스너를 `textarea`가 아닌 상위 요소의 캡처 단계에 등록해 xterm.js보다 먼저 처리되도록 했습니다. 한글이 두 번 입력되거나 Enter가 마지막 음절보다 먼저 전송되던 문제를 해결합니다.
  - 분해된(NFD) 한글 입력을 NFC로 정규화해 자모가 분리되지 않도록 했고, WebKit 전용 처리기는 macOS WebKit에서만 동작합니다.
- **Telnet 바이너리 데이터 손상 (`telnet.rs`)**: 전송 데이터의 `0xFF` 바이트를 RFC 854에 따라 이스케이프합니다.

## [0.11.2] - 2026-12-29

### Fixed
- **macOS WKWebView Korean IME Breakdown (`macWebKitIme.ts`, `terminalRegistry.ts`, `app.css`)**:
  - Added a dedicated macOS WebKit Korean IME compatibility handler intercepting `insertText` / `insertReplacementText` / `composition*` / `deleteContentBackward` with a cursor-aligned preedit overlay to prevent split jamo (`ㄴㅓㅇ...`) and dropped vowels caused by WebKit Bug #274700 / xterm.js #6284.
- **macOS Korean Font Spacing, CoreText Priority & Terminal Font Refresh (`fonts.rs`, `fontUtils.ts`, `terminalRegistry.ts`)**:
  - Seeded macOS CoreText family discovery (`CTFontManagerCopyAvailableFontFamilyNames`) ahead of disk scanning so CSS family names are authoritative, added known proportional macOS/Windows CJK font detection (`Apple SD Gothic Neo`, `AppleGothic`, `AppleMyungjo`, `NanumGothic`, etc.) + DOM-based width measurement so English spacing is always anchored cleanly (`"Menlo", "Monaco"` / `"Cascadia Mono", "Consolas"`), forced full font preload + cache reset + `fontFamily` remeasure + WebGL/terminal texture atlas clear + `refresh()` when fonts finish loading or tabs re-attach, and cleared stale `webglAddon` references on context loss.
- **macOS Shell `Ctrl+<key>` Conflict (`keybindings.ts`, `keybindings.test.mjs`)**:
  - Reserved `Ctrl+<key>` (except `Ctrl+Tab` / `Ctrl+Shift+Tab`) for Unix shell control sequences on macOS by requiring `Cmd` (`metaKey`) for app shortcuts mapped from `Ctrl+...`.

## [0.11.1] - 2026-12-28

### Changed
- **Open SFTP at Active Terminal CWD (`sftpInitialPath.ts`, `terminalRegistry.ts`, `commands.rs`, `useAppStore.ts`, `DualSftpWindowApp.tsx`, `SftpTabView.tsx`)**:
  - Pressing the SFTP shortcut (`Ctrl+Shift+S`) or toolbar button now opens (or retargets) the SFTP remote pane at the active terminal's current working directory using OSC 7, prompt-line parsing, or title detection with graceful fallback to last path / home directory.
- **Folder-Scoped Duplicate Bookmark Names (Issue #33) (`db.rs`, `QuickConnectModal.tsx`, `sessionImporter.ts`)**:
  - Allowed duplicate session bookmark names across different folders while rejecting duplicates within the same folder across create/edit, drag-move (`reorder_tree`), copy/cut paste, and external import.
- **Standalone Terminal Settings Window (`SettingsWindowApp.tsx`, `SettingsModal.tsx`, `commands.rs`, `lib.rs`, `App.tsx`, `default.json`)**:
  - Opened **Terminal Settings** in a dedicated standalone OS window (`index.html?mode=settings`), matching the SFTP and Session Manager windows, instead of an in-workspace tab, with single-instance focus, working Close button/`Ctrl+W`/`Cmd+W` via `close_current_window` and explicit `core:window:allow-close` capability, and live cross-window settings sync back to open terminals.
- **Separated Toolbar Font Size & Color Theme Controls (`TopBar.tsx`, `messages.ts`)**:
  - Split the combined `Aa` dropdown into separate **Font Size (`Aa`)** and **Color Theme (`Palette`)** toolbar dropdown menus (including custom themes in the Theme dropdown).
- **Removed XMODEM/YMODEM/ZMODEM File Transfer (`ptyloom-core`, `ptyloom-protocol`, `commands.rs`, `ModemTransferModal.tsx`, `TopBar.tsx`, `TerminalPane.tsx`)**:
  - Removed the X/Y/ZMODEM protocol implementation, Tauri commands, auto-detect stream hook, modal UI, menu entries, and related i18n/manual/CSS definitions while keeping adaptive delayed send intact.

### Fixed
- **Bookmark Drag-to-Split With Single Open Session (`workspaceTree.ts`, `useAppStore.ts`)**:
  - Removed the single-session split restriction for bookmark drops so dragging a bookmark onto any edge of a single open SSH/terminal session splits the workspace cleanly (including password-prompt SSH bookmarks).
- **Legacy Shortcut Conflict When Saving Settings (`db.rs`, `keybindings.ts`, `useAppStore.ts`, `SettingsModal.tsx`, `SettingsWindowApp.tsx`)**:
  - Automatically migrated renamed legacy shortcut `toggle_sftp` → `open_sftp` and pruned obsolete removed shortcut keys (such as `toggle_open_sessions`) on load and save so orphaned keys can no longer cause hidden duplicate-shortcut errors when saving settings.
- **Cursor Color Control Alignment (`SettingsModal.tsx`)**:
  - Sized the Cursor Color swatch, hex input, and theme-default reset button together to match the `250px` width of the font dropdown controls above.
- **`Ctrl+Tab` Session Switching & Immediate Terminal Focus (`workspaceTree.ts`, `useAppStore.ts`, `TerminalPane.tsx`)**:
  - Added `resolveCycledTabTarget` so `Ctrl+Tab`/`Ctrl+Shift+Tab` properly switches active sessions across single and split workspace groups via `commitTree`, and ensured immediate keyboard focus is restored to the terminal after `Ctrl+Tab` and `Ctrl+Arrow` navigation so users can type immediately.
- **macOS Hangul Jamo Decomposition (`hangulNfc.ts`, `unicodeEmojiProvider.ts`, `terminalRegistry.ts`, `App.tsx`, `pty.rs`, `local_fs.rs`)**:
  - Added streaming UTF-8 NFD→NFC Hangul composition for terminal output, NFC normalization for input/paste and local file listings, combining-mark width/join rules for NFD Hangul jamo, IME composition guards (`isComposing` / `keyCode 229`), and UTF-8 locale defaults (`LANG=en_US.UTF-8` / `LC_CTYPE=UTF-8`) for macOS/Unix PTY shells.
- **macOS Font Application & Windows Proportional Korean Font Margins (`fonts.rs`, `fontUtils.ts`, `terminalRegistry.ts`, `SettingsModal.tsx`)**:
  - Added macOS CoreText family discovery (`CTFontManagerCopyAvailableFontFamilyNames`) and `/System/Library/AssetsV2` scanning, disabled unreliable `@font-face src: local()` aliasing on macOS WKWebView, mapped proportional CJK fonts to their bundled monospace twins (`Gulim`→`GulimChe`, `Dotum`→`DotumChe`, `Batang`→`BatangChe`, `Gungsuh`→`GungsuhChe`), anchored proportional Korean fonts without a twin with platform monospace cell metrics, prevented dual-font `@font-face` aliasing from bypassing proportional guards when both ASCII and Non-ASCII fonts are set to the same proportional font, triggered `document.fonts.load` + texture atlas refresh on font changes, and fixed localized non-ASCII font preview/label display.

## [0.11.0] - 2026-12-25

### Added
- **Quick Commands Sidebar with Nested Folders (`QuickCommandPanel`, `QuickCommandModal`, `QuickCommandBar`, `quickCommandTree.ts`)**:
  - Removed the separate Open Sessions tab-manager sidebar and focused the left sidebar on **Session Bookmarks** and **Quick Commands** (`Ctrl+Shift+Q`).
  - Added nested folder creation, inline renaming, drag-and-drop moving, cycle prevention, confirmation modal deletion, and automatic migration from legacy flat group names for Quick Commands.
  - Defaulted **Quick Commands** to the left sidebar (`layout_version: 2`).
- **Customizable Keybindings (`keybindings.ts`, `SettingsModal`, `db.rs`, `App`, `lib.rs`)**:
  - Added a **Keybindings** settings tab with click-to-record capture, duplicate shortcut rejection (both frontend and SQLite backend), per-action reset/clear, and live Tauri native menu accelerator updates.
- **IPv6 Support (`net.rs`, `ssh.rs`, `ftp.rs`, `telnet.rs`, `manager.rs`, `sshParser.ts`)**:
  - Added IPv6 literal detection, bracket stripping, `[host]:port` formatting (including zone IDs), bare IPv6 quick-connect parsing, and automatic `EPSV` passive mode for IPv6 FTP connections.
- **Terminal Enhancements (`terminalRegistry.ts`, `TerminalPane`, `SettingsModal`, `HighlightRulesModal`, `TaskNotificationToasts`)**:
  - Added **Regex (`.*`)** and **Match Case (`Aa`)** toggles placed on the far right, stretched search input with inline match counter/validation, and up/down arrow navigation buttons with a minimum-width layout guard.
  - Added **Column Selection Mode** (`Alt+Drag` or context menu toggle) with rectangular overlay and CJK wide-char extraction.
  - Added **Smart `Ctrl+C` / `Ctrl+V`** copy/paste toggle (copies when selected, sends SIGINT otherwise; universal `Ctrl+Shift+C`/`V` preserved) plus configurable **Copy on Select** and **Right-Click Paste**.
  - Added **Line Height** (`1.0–2.5`) and **Terminal Padding** (`0–40 px`) controls.
  - Added **Web Search Engine** presets and custom `{query}` template for searching selected text from the terminal context menu.
  - Added **Color Emoji** (`UnicodeEmojiProvider` v15 ZWJ/flag/skin-tone width & join handling, always enabled by default) and **Font Ligatures** (`findLigatureRanges` character joiner + CSS ligatures).
  - Added **Task Progress Auto-Detection** (`OSC 9;4`, `OSC 133`, and CLI progress bars) with a 3px tab-top progress bar, completion toast/OS notifications, default setting toggle, and per-tab right-click toggle.
- **Appearance & Workspace UX (`TopBar`, `StatusBar`, `QuickCommandBar`, `QuickCommandPanel`, `QuickCommandModal`, `fontUtils.ts`, `toolbarConfig.ts`)**:
  - Added custom **Cursor Color** picker with theme-default reset.
  - Added separate **ASCII** and **Non-ASCII (Korean/CJK)** font selection using `unicode-range: U+0000-007F`.
  - Added an **Xshell-style Two-Tier Menu Bar (`File(F)`, `Edit(E)`, `View(V)`, `Tools(T)`, `Help(H)`)** and grouped compact **Standard Toolbar** (`New Terminal`, `Sessions ▾`, `Quick Connect`, `Disconnect` / `Reconnect`, `SFTP ▾`, `Search`, `Encoding ▾`, `Aa ▾`, layout toggles, fullscreen, and settings). Native OS menu bar is kept on macOS and hidden on Windows/Linux to avoid duplication.
  - Opened **Settings** as a draggable, splittable workspace **Tab** (`SettingsView`) instead of a blocking modal overlay.
  - Added optional **Quick Command Bar** toggled from the View menu and add/edit modal.
  - Added **Fullscreen View** (`Alt+Enter`, toolbar button, and View menu).
  - Added **Status Bar** (security lock indicator, session info, encoding, dimensions, adaptive delayed-send progress, and real-time Up/Down network traffic counters) toggled via **View > Status Bar** checkmark menu.
  - Simplified Settings by removing noisy inline descriptions and adding hover `(!)` tooltips only where guidance is needed.
- **File Transfer & Reliability (`scp.rs`, `modem/`, `manager.rs`, `ModemTransferModal`, `SftpTabView`)**:
  - Added automatic **SFTP → SCP fallback** when a remote SSH server does not support the SFTP subsystem, with an informational banner and `SCP` protocol badge.
  - Added **XMODEM / YMODEM / ZMODEM** send and receive with CRC-16/CRC-32, ZDLE escaping, RAII output interception, progress reporting, cancellation, and ZMODEM auto-detection prompt.
  - Added automatic always-on **Adaptive Delayed Send** for large or multi-line pastes and broadcasts with UTF-8 char-boundary chunking, automatic pacing, and compact cancellable Status Bar progress.

## [0.10.3] - 2026-12-24

### Added
- **Unified Tab-Group Workspace (`TabGroupView`, `WorkspaceSplitLayout`, `workspaceTree.ts`, `useAppStore`, `TopBar`)**:
  - Merged the redundant top-level tab strip and pane headers into a single unified tab-group bar where tabs and split panes share one model (dragging `test2` from `| test1, test2 |` to the right splits it into `| test1 | test2 |`).
  - Disallowed splitting when only 1 session is open in total.
  - Added a live connection status dot right next to each tab's session name (green when connected, red when disconnected/error, amber when connecting).
- **Font Size Zoom Shortcuts (`fontZoom.ts`, `App`, `useAppStore`, `lib.rs`, Issue #31)**:
  - Added `Ctrl/Cmd + = / +` (increase), `Ctrl/Cmd + -` (decrease), `Ctrl/Cmd + 0` (reset to 14px), and `Ctrl/Cmd + Mouse Wheel` zoom with clamping (`8–48px`), immediate terminal updates, debounced persistence, and a transient HUD badge.
- **Bookmark A–Z / Custom Sort Toggle (`Sidebar`, Issue #30)**:
  - Added a compact sort toggle in the Session Bookmarks header to switch between manual custom ordering and alphabetical (A–Z) sorting.
- **3-Mode SSH Master Key Management (`vault.rs`, `db.rs`, `commands.rs`, `SettingsModal`, `BookmarkTransferModal`)**:
  - **Default Mode**: encrypts credentials in SQLite with the master key stored in the OS Keychain; exports passwords as plaintext JSON.
  - **Vault Mode**: encrypts the master key inside `ptyloom.config.json` using PBKDF2-HMAC-SHA512 + AES-256-CBC (with SHA-512 Encrypt-then-MAC); exports passwords encrypted so recipients can decrypt and import with the same master password.
  - **Convenience Mode**: derives the master key deterministically from device-unique identifiers hashed with an app-internal secret (no OS Keychain required); exports passwords as plaintext JSON.
  - Added atomic re-encryption across all stored secrets when switching modes, and verified Vault password before mutating SQLite on import.

### Changed
- **Unlimited Session Folder Depth (`db.rs`, `sessionManagerUtils.ts`, `sessionImporter.ts`, `Sidebar`, `SessionManagerWindowApp`, Issue #30)**:
  - Removed the 3-level folder nesting depth limit across storage, UI, drag-and-drop, copy/paste, and bookmark import while retaining cycle detection.
- **Removed Sidebar SFTP Explorer (`ActivityBar`, `DockPanels`, `App`, `lib.rs`)**:
  - Removed the sidebar SFTP Explorer dock panel. Open SFTP via right-click → **Connect SFTP** on an SSH bookmark, the active SSH group toolbar button, or `Ctrl/Cmd+Shift+S`.
- **Settings Preservation Across Updates (`bookmark.rs`, `db.rs`, `useAppStore.ts`)**:
  - Added struct-level `#[serde(default)]` on `AppSettings` and merged newly introduced default shortcuts during `get_settings()` so upgrading preserves all existing user settings.

### Fixed
- **Session Manager Parent Fallback on Folder Deletion (`SessionManagerWindowApp`, `sessionManagerUtils.ts`)**:
  - Deleting the currently viewed nested folder (e.g., `test3` inside `test1 -> test2 -> test3`) now navigates to its immediate surviving parent (`test2`) instead of jumping back to root.
- **FTP/SFTP Filename-Only Highlight, Direct Filename Drag & Bounded Marquee (`SftpTabView`, `fileSelection.ts`, `app.css`)**:
  - Selection highlighting now applies only to the filename chip rather than the full table row.
  - Clicking/dragging directly on a filename now always initiates file transfer drag (auto-selecting the item if unselected) instead of starting a marquee box.
  - Clamped marquee drag rectangles to the container's snapshotted scroll bounds so dragging right or down never creates runaway scrollbars.

## [0.10.2] - 2026-12-23

### Added
- **Session Manager Window ("세션 관리" / "Session Manager") (`SessionManagerWindowApp`, `sessionManagerUtils.ts`, `commands.rs`, `lib.rs`, `TopBar`, `Sidebar`)**:
  - Added a dedicated Session Manager window opened via the **Open** / **열기** button, sidebar pop-out button, View menu, or `Ctrl+O` / `Cmd+O`.
  - Supports folder navigation with breadcrumb and global search, creating folders and sessions, **Copy / Cut / Paste** (`Ctrl+C`/`X`/`V`) with atomic backend transaction and encrypted secret cloning, **Drag-and-Drop Move & Reorder** (folders and sessions in both the table and left folder tree, including `..` parent row and Root, with manual `sort_order` default), **Properties** (`Alt+Enter`, with clean two-line Keep-Alive label), multi-selection (`Click`, `Shift+Click`, `Ctrl/Cmd+Click`, `Ctrl/Cmd+A`), double-click / single- or multi-select context menu / `Enter` connection to the main window, and sortable columns for **Name**, **Host**, **Username**, **Protocol**, **Port**, and **Date Modified** (`updated_at`).
  - Added a **Folder** parent selector (including Root, filtered to prevent cycles and depth > 3) inside the **Edit Folder** modal in both the Session Manager window and the sidebar bookmark tree.
  - Added `bookmarks-updated` and `connect-bookmarks-requested` cross-window events so changes stay synchronized across main and Session Manager windows.
- **Telnet Authentication (`session.rs`, `telnet.rs`, `db.rs`, `QuickConnectModal`, `authUtils`, `useAppStore`)**:
  - Added `username` and `password` fields to `TelnetConfig`, enabled the **Authentication** tab for Telnet in **New Connection / Edit Bookmark**, persisted encrypted Telnet credentials in SQLite, supported deferred password prompts on connect, and implemented an ANSI-aware `TelnetAutoLogin` state machine with timeout and manual-input cancellation.

### Changed
- **Single-Session Right-Click Connect (`Sidebar`, `SessionManagerWindowApp`, `messages.ts`)**:
  - Right-clicking a single selected session in either Session Bookmarks or Session Manager now shows **Connect Session** / **세션 연결**, while multi-selection continues to show the bulk open option.
- **Smart Single-Root-Folder Import (`sessionImporter.ts`, `BookmarkTransferModal`)**:
  - When importing a bundle that is already grouped inside a single top-level folder (with no root-level bookmarks), `new_folder` mode now preserves that folder directly instead of adding an extra wrapper folder, disambiguating the root folder name only if a conflict exists and displaying an explanatory hint.

## [0.10.1] - 2026-12-23

### Added
- **macOS `.tar.gz` + `.dmg` Release Assets (`.github/workflows/release.yml`, `updater.rs`)**:
  - Added `ptyloom-v<version>-macos-universal.tar.gz` alongside `.dmg` in macOS release builds and prioritized `.tar.gz` over `.zip`/`.dmg` in the in-app updater so macOS auto-updates install cleanly while manual downloads still offer `.dmg`.
- **Software Info / About Modal (`AboutModal`, `TopBar`, `lib.rs`, `commands.rs`)**:
  - Added **About Ptyloom** / **소프트웨어 정보** under the Help menu and top bar displaying the theme-adaptive icon, version, MIT license, GitHub repository/issues/releases links (opened via validated `open_external_url`), and a shortcut to the User Manual (`F1`).
- **Session Bookmark Multi-Select Connect (`Sidebar`, `useAppStore`, `TopBar`, `TerminalPane`, `App`)**:
  - Added multi-selection (`Click`, `Shift+Click`, `Ctrl/Cmd+Click`, `Ctrl/Cmd+A`, `Escape`) in Session Bookmarks with `Enter`, double-click, context menu, and drag-and-drop multi-session launch (plus multi-bookmark folder reordering).
- **SFTP & FTP Transfer Progress Sub-Row (`sftp.rs`, `ftp.rs`, `manager.rs`, `commands.rs`, `SftpTabView`, `transferProgress.ts`)**:
  - Emitted throttled `sftp-transfer-progress` events for streaming uploads/downloads and chunked uploads, displaying a progress bar, percentage, `transferred/total` sizes, and transfer speed directly beneath active transfer rows.
- **New Folder Import Mode (Default) (`bookmark.rs`, `sessionImporter.ts`, `BookmarkTransferModal`)**:
  - Added `new_folder` as the default import mode, wrapping imported bookmarks and folders inside an editable root folder (e.g., `xshell_import`) with depth-3 clamping and duplicate name disambiguation.
- **Theme-Adaptive App Icons (`apps/desktop/src-tauri/icons`, `frontend/src/assets`, `TopBar`, `App`)**:
  - Replaced placeholder icons with rounded-corner light and dark app icons, multi-resolution `icon.ico` (16–256px), high-contrast top bar brand icon (light icon on dark themes, dark icon on light themes), and dynamic favicon switching.

### Changed
- **Cascade Delete for Bookmark Folders (`ptyloom-storage`, `useAppStore`, `ConfirmDeleteModal`, `messages.ts`)**:
  - Deleting a bookmark folder now recursively deletes all nested subfolders, bookmarks, stored credentials, and per-session SFTP last-local-dir records inside a single transaction, with an updated warning showing the total descendant count.
- **Cursor Style Defaults & Bar Position (`bookmark.rs`, `useAppStore`, `app.css`)**:
  - Set `bar` as the default cursor style and moved the Bar cursor preview glyph to the right side of the character.

### Fixed
- **macOS App Icon Not Displaying (`.github/workflows/release.yml`, `scripts/generate-icons.mjs`)**:
  - Fixed `icon_512x512@2x.png` resize dimensions (`512` → `1024`), used `icon-1024.png` as the `.icns` source, removed the silent `icon.png` fallback, asserted `AppIcon.icns` exists, and set `CFBundleIconFile` to `AppIcon.icns` with `CFBundleIconName = AppIcon`.
- **Persistent Cursor Blink in `vi` and After `:q` (`cursorBlinkFilter.ts`, `terminalRegistry.ts`)**:
  - Added a streaming CSI filter stripping `DECRST 12` and mapping steady `DECSCUSR` (`2/4/6`) to blinking (`1/3/5`) whenever `cursor_blink` is enabled, resetting cursor mode on settings apply.
- **Xshell `.xts` / `.zip` / `.xsh` Import (`zipExtractor.ts`, `sessionImporter.ts`, `commands.rs`)**:
  - Added zero-dependency `.xts`/`.zip` archive extraction using `DecompressionStream('deflate-raw')` (with EUC-KR filename fallback, `Sessions/` prefix stripping, and encrypted-archive detection), hardened `.xsh` parsing for BOM, mixed-case `[Connection]`, `SFTP`/`FTP`/`FTPS`, and raised `MAX_IMPORT_FILE_BYTES` to `20 MB`.
- **Swapped Import & Export Icons (`Sidebar`, `BookmarkTransferModal`)**:
  - Fixed swapped icons so Export uses `Upload` and Import uses `Download` across the sidebar toolbar, modal tabs, and import dropzone.
- **Symlinked Folders Hidden in SFTP/FTP/Local (`sftp.rs`, `ftp.rs`, `local_fs.rs`, `SftpTabView`, `SftpDrawer`)**:
  - Resolved symlink targets to detect symlinked directories safely, unlinked symlinked directories without recursing on deletion, and rendered them with the `FolderSymlink` shortcut icon in both file lists and folder trees.

## [0.10.0] - 2026-12-22

### Added
- **Terminal Enter-to-Reconnect (`terminalReconnect`, `terminalRegistry`, `TerminalPane`)**:
  - Updated disconnected terminal output to display `[Ptyloom] Session disconnected. Press Enter to reconnect.` and enabled pressing `Enter` in a disconnected pane to reconnect in-place using the latest pane configuration (with connection-attempt sequence guards to avoid race conditions).
  - Displayed a `Closed` / `종료됨` status badge in the pane header while disconnected.
- **Native OS Clipboard Integration (`clipboard.rs`, `commands.rs`, `transport`, `terminalRegistry`)**:
  - Replaced WebView `navigator.clipboard` calls in terminal auto-copy, macOS `Cmd+C`, and right-click paste with direct native OS clipboard Tauri commands (Win32 `CF_UNICODETEXT` FFI on Windows, `pbcopy`/`pbpaste` on macOS, `wl-clipboard`/`xclip`/`xsel` on Linux) so copying/pasting never triggers browser clipboard permission prompts.
- **Configurable SFTP Default Local Folder & Per-Session Last-Visited Memory (`ptyloom-protocol`, `ptyloom-storage`, `SettingsModal`, `SftpTabView`)**:
  - Added **SFTP Default Local Folder** (`sftp_default_local_dir`) in **Terminal Settings → General** using an aligned click-to-browse folder picker with inline clear and overflow-only middle ellipsis truncation (`truncatePathMiddleToFit`).
  - Persisted the most recently visited local folder per session (`sftp_last_local_dirs`) in SQLite, resolving initial folders in order: `session last visited -> configured default -> home directory` (automatically clearing stale deleted paths and cleaning up entries when bookmarks are deleted or sessions are reset).
- **Docker Telnet Test Environment (`scripts/telnet-test-env`)**:
  - Added an Alpine BusyBox `telnetd` Docker Compose setup exposed on `127.0.0.1:2323` (`telnettest` / `test00!`) for testing Telnet connections and disconnect/reconnect flows.

### Fixed
- **SFTP Folder Tree Synchronization on Direct Path Entry (`SftpTabView`, `sftpPathUtils`)**:
  - Uppercased Windows drive letters during path normalization, keyed local folder tree state case-insensitively on Windows, awaited ancestor directory loads, and scrolled the selected tree node into view when navigating via direct path input, parent navigation, or double-click.
- **SFTP Parent (`..`) Row Cursor (`SftpTabView`, `app.css`)**:
  - Applied `cursor: pointer` across the entire parent (`..`) row in both Local and Remote SFTP panes so clickability is visually clear on hover.

## [0.9.6] - 2026-12-20

### Added
- **Password Re-Entry & Auto-Save on Authentication Failure (`ptyloom-core::backends::ftp`, `authUtils`, `useAppStore`, `SshPasswordModal`, `DualSftpWindowApp`, `TerminalPane`)**:
  - Normalized FTP login failures (`530 NotLoggedIn` / `NeedAccount`) into explicit `FTP authentication failed (...)` errors.
  - Automatically prompted for a new password in-place when SSH, SFTP, or FTP/FTPS/FTPES authentication fails (e.g., after a server password change), keeping the existing terminal pane, transfer tab, or standalone SFTP window.
  - Automatically encrypted and updated the saved bookmark password once reconnection succeeds (strictly limited to password-authenticated bookmarks; SSH private key passphrases are never persisted).

## [0.9.5] - 2026-12-16

### Added
- **Theme Templates & Cursor Preview (`presets.ts`, `SettingsModal`, `fontUtils`)**:
  - Added **Catppuccin Latte** (Light) and **Nord** (Dark) built-in presets so Settings offers **3 Light + 3 Dark** built-in templates in a 3-column grid, and expanded the custom color template limit from **4** to **6**.
  - Added fixed-width inline visual cursor previews (`Block`, `Underline`, `Bar`) with left-aligned labels and right-aligned samples in Terminal Settings, and extended font size presets up to `48px`.
- **Native SSH Private Key File Picker (`commands.rs`, `QuickConnectModal`)**:
  - Replaced manual private key path entry with a native OS file picker showing only the selected key filename (truncated cleanly with ellipsis when long) and strictly prevented persisting SSH private key passphrases (`개인키 암호구문`).
- **Localized System Font Names (`ptyloom-core::fonts`, `SettingsModal`, `fontUtils`)**:
  - Extracted OS-registered localized family names (e.g., Korean `0x0412` alongside English `0x0409`) directly from OpenType/TrueType `name` tables and displayed fonts in the user's active language when registered by the OS font file.

### Changed
- **Always-On Mouse Copy/Paste & Context Menus (`terminalRegistry`, `BroadcastDrawer`, `Sidebar`)**:
  - Enabled drag-select auto-copy and right-click paste by default without extra toggle settings, suppressed the native browser context menu on the Broadcast command input box, and simplified folder context menu labels (`Add Subfolder` / `Add Session` / `Edit Folder` and Korean `하위 폴더 추가` / `세션 추가` / `폴더 편집`).
- **Package & App Metadata (`0.9.5`)**: Bumped workspace, desktop, and frontend versions to `0.9.5` and updated Windows MSI metadata description to `SSH and FTP connection client`.

### Fixed
- **Settings Updates Tab & Combobox Popovers (`SettingsModal`, `SearchableComboBox`)**:
  - Prevented checking for updates from resetting the active Settings tab back to General.
  - Rendered `SearchableComboBox` dropdown popovers inside a fixed-position portal so opening Font or Font Size dropdowns no longer expands the parent setting row.

### Removed
- **Database Connection & SQL Workbench**: Completely removed database session support (PostgreSQL, MySQL/MariaDB, SQLite), `DbTabView`, SQL query execution/result views, `sqlx-*` workspace crates, Tauri database commands, and DB bookmark filter/quick-connect options so Ptyloom stays focused on terminal and file-transfer protocols.
- **Serial Protocol, Ligatures Toggle & Mouse Interaction Toggles**: Removed `tokio-serial` / Serial connection support (including filtering/rejecting legacy `serial` bookmarks alongside `db`/`database`), removed the Font Ligatures toggle, and removed the redundant Mouse Interaction ON/OFF switches.

## [0.9.4] - 2026-12-16

### Added
- **Windows `.msi` Installer Packaging for MSIX / Microsoft Store (`tauri.conf.json`, `scripts/build-msi.ps1`, `scripts/windows-msi/Ptyloom.wxs`, `.github/workflows/release.yml`)**:
  - Configured Tauri v2 Windows bundler metadata (`Othkkartho.Ptyloom` / `Ptyloom` / `Othkkartho`, silent WebView2 bootstrapper) and added `@tauri-apps/cli` + `scripts/build-msi.ps1` to package Windows `x86_64` builds into `.msi` installers ready for Microsoft Store MSIX conversion.
  - Added a WiX v5 definition (`scripts/windows-msi/Ptyloom.wxs`) for `windows-arm64` `.msi` generation and updated the GitHub Release workflow to publish both `.msi` installers and portable `.zip` archives for Windows `x86_64` and `arm64`.
- **MSIX / Microsoft Store Auto-Update Suppression (`ptyloom-core::updater`, `UpdateNotification`, `SettingsModal`)**:
  - Detected MSIX package identity (`GetCurrentPackageFullName`), `WindowsApps` execution paths, and compile-time `store-build` feature / `PTYLOOM_STORE_BUILD` flags to automatically hide the startup update toast, confirmation dialog, and Settings Updates tab/buttons when distributed via Microsoft Store.

## [0.9.3] - 2026-12-15

### Fixed
- **Prevent Windows Console (`cmd`) Window on Startup (`apps/desktop/src-tauri/src/main.rs`)**: Configured `#![cfg_attr(all(target_os = "windows", not(test)), windows_subsystem = "windows")]` so both debug and release desktop builds use the `WINDOWS_GUI` subsystem (`2`) instead of `WINDOWS_CUI` (`3`), preventing an extra `cmd`/console window from opening alongside the app.
- **PE Subsystem Regression Test (`apps/desktop/src-tauri/tests/windows_subsystem.rs`)**: Added a PE header check verifying the built Windows desktop executable targets `IMAGE_SUBSYSTEM_WINDOWS_GUI`.

## [0.9.2] - 2026-12-15

### Added
- **Multi-Select & Drag-and-Drop File Transfers (`SftpTabView`, `SftpDrawer`, `fileSelection`)**:
  - Added rubber-band marquee drag selection, `Shift+Click` range selection, `Ctrl+Click` / `Cmd+Click` toggle selection, and `Ctrl+A` / `Cmd+A` select-all across both local and remote panes.
  - Dragging selected items between local and remote panes (list or folder tree) enqueues batch uploads or downloads, and right-click context menus support multi-item upload, download, download-to-folder, and batch delete.
- **Recursive Directory CHMOD (`ChmodModal`, `ptyloom-core::backends::sftp`, `ftp`)**:
  - Added directory recursion options when modifying folder permissions (**Apply to subdirectories** with **Apply to all files and directories**, **Apply to files only**, and **Apply to directories only**) executed post-order across both SFTP and FTP sessions.
- **FTP Session Keep-Alive (`ptyloom-core::backends::ftp`)**: Added a background `NOOP` keep-alive task (`30s` interval) using non-blocking `try_lock` so idle FTP/FTPS/FTPES sessions remain open until explicitly closed without contending with active transfers.
- **Multi-Protocol Quick Connect (`SshPasswordModal`, `sshParser`)**: Expanded Quick Connect (`Ctrl+Shift+E` / `Cmd+Shift+E`) to support **SSH**, **SFTP**, **FTP**, **FTPS**, and **FTPES** with protocol pills, URL scheme auto-detection, and certificate verification bypass toggle.
- **macOS Universal `.dmg` & Windows `arm64` Releases (`.github/workflows/release.yml`, `ci.yml`, `ptyloom-core::updater`)**:
  - Combined `aarch64-apple-darwin` and `x86_64-apple-darwin` release builds via `lipo` into a single Universal Binary `.app` packaged inside `.dmg`, and added `windows-11-arm` (`windows-arm64`) to CI and Release assets alongside `.dmg` extraction support in the auto-updater.
- **Docker SSH / SFTP Test Environment (`scripts/ssh-test-env`)**: Added an Alpine OpenSSH + SFTP container exposed on `127.0.0.1:2222` (`sshtest` / `test00!`) alongside the FTP test containers for local terminal and recursive permission testing.

### Changed
- **Connection, Sidebar, CHMOD & Selection UX Refinements (`Sidebar`, `ChmodModal`, `QuickConnectModal`, `FolderPicker`, `SettingsModal`, `SftpTabView`)**:
  - Added **Rename Folder** (`폴더 이름 변경`) to the bookmark folder right-click context menu.
  - Redesigned the CHMOD dialog with grouped permission boxes (`Owner`/`Group`/`Public` with unified `Read (R)`/`Write (W)`/`Execute (X)` labels) and `Octal Permissions` input.
  - Restricted row click-selection and HTML5 file-transfer dragging strictly to the **Name** column so dragging inside non-name columns (`Size`, `Filetype`, `Modified`, `Permissions`, `Owner/Group`) smoothly starts rubber-band marquee selection.
  - Replaced the inline folder dropdown with a centered Folder Picker modal dialog, standardized right-hand control widths (`240px`) for crisp start/end edge alignment, shortened `"파일 권한 변경"` to `"권한 변경"`, and removed redundant helper descriptions.

### Fixed
- **Protocol-Accurate Connecting Status (`SftpTabView`)**: Fixed FTP/FTPS/FTPES tabs displaying `"SFTP 세션 연결 중..."` while connecting so each protocol shows its own protocol name.
- **FTP Server CHMOD Capability Detection (`ptyloom-core::backends::ftp`, `SftpSessionInfo`)**: Probed server capabilities (`FEAT`, `SITE HELP`, `HELP SITE`, `SITE CHMOD`) upon connection and automatically hid the `"권한 변경"` menu action when the FTP server does not support `SITE CHMOD`.
- **Theme-Matched Scrollbars & WebView Context Menu Suppression (`app.css`, `App.tsx`, `main.tsx`)**: Synchronized `color-scheme` and CSS scrollbar variables across dark/light themes (including `.xterm-viewport`), and suppressed the browser's default right-click menu on non-editable areas.

## [0.9.1] - 2026-12-14

### Changed
- **Dynamic Bookmark Protocol Filter (`bookmarkFilter`, `Sidebar`)**: The bookmark filter bar now renders only the protocols present in saved bookmarks (plus **All** when at least one bookmark exists), reclaiming vertical sidebar space when only a few protocols are configured.
- **Unified FTP Connection with Sub-Protocols (`FTP` / `FTPS` / `FTPES`) & TFTP Removal**:
  - Removed `TFTP` protocol support across `ptyloom-protocol`, `ptyloom-storage`, `ptyloom-core`, Tauri commands, and frontend UI.
  - Consolidated file-transfer sessions under **FTP** in the connection dialog with an inline **FTP Sub-Protocol** selector (**FTP (Plain)**, **FTPS (Implicit TLS)** on port 990, and **FTPES (Explicit TLS)** on port 21) and matching protocol badges in tabs and sidebar.

### Added
- **WSL2 FTP / FTPS / FTPES Test Environment (`scripts/ftp-test-env`)**: Added a ready-to-run Docker Compose stack (`vsftpd` over Alpine Linux) exposing simultaneous FTP (`:2121`), FTPES (`:2122`), and FTPS (`:2190`) endpoints on `127.0.0.1` with UTF-8 NFC support for cross-mode testing from Windows.

### Fixed
- **Desktop Blank Screen on Parallel `tauri-codegen` Builds (`apps/desktop/src-tauri`)**: Gated `tauri::generate_context!()` behind `#[cfg(not(test))]` so `cargo test --workspace` no longer triggers concurrent Brotli writes to `$OUT_DIR/tauri-codegen-assets`, added `cargo:rerun-if-changed=../../../frontend/dist` in `build.rs`, and added an `embedded_assets_integrity` integration test verifying every embedded frontend asset decompresses cleanly.
- **Implicit FTPS Data Channel Encryption (`ptyloom-core::backends::ftp`)**: Issued `PBSZ 0` and `PROT P` on implicit FTPS connections so strict TLS servers (e.g. `vsftpd`) accept data transfers.

## [0.9.0] - 2026-12-13

### Added
- **FTP, FTPS, and TFTP Support with Linux NFC Filename Normalization (`ptyloom-core::backends::ftp`, `ptyloom-core::backends::tftp`, `ptyloom-core::filename_norm`, `SftpTabView`)**:
  - Added full FTP and Explicit/Implicit FTPS support (`suppaftp` + `rustls`), supporting passive/active modes, optional certificate verification bypass, and bookmark / direct connections that open in the dual-pane file transfer tab (`SftpTabView`).
  - Added async UDP TFTP client support (RFC 1350 RRQ/WRQ + RFC 2348 `blksize` negotiation) integrated into the file transfer tab with RRQ download, WRQ upload, and transfer log (`bytes` and elapsed `ms`).
  - Normalized remote paths and transferred filenames across SFTP, FTP/FTPS, and TFTP to Linux-standard UTF-8 NFC via `unicode-normalization` so macOS NFD Hangul filenames do not experience Jamo decomposition on Windows or Linux.
- **Database Connection & SQL Workbench (`ptyloom-core::backends::database`, `DbTabView`)**:
  - Added bookmark and ad-hoc connection support for **PostgreSQL**, **MySQL**, **MariaDB** (via `sqlx-postgres` / `sqlx-mysql`), and **SQLite** (via `rusqlite`), including SSL/TLS mode configuration and connection testing.
  - Added the interactive `DbTabView` split workbench: top SQL editor (`Ctrl+Enter` / `Cmd+Enter` execution + query history), bottom scrollable data table (`SELECT` rows, column types, `NULL` badges, 5,000-row safety cap, CSV export) or completion status card (status message, `rows_affected`, and elapsed `ms` for `INSERT`/`UPDATE`/`DELETE`/DDL statements).
- **Session Bookmark Protocol Filter (`Sidebar`, `bookmarkFilter`)**: Added quick protocol filter pills (`All`, `SSH`, `FTP`, `DB`, `Local`, `Telnet`, `Serial`) that filter bookmarks and preserve ancestor folder paths while automatically expanding matching branches.
- **macOS Intel (`x86_64`) & Apple Silicon (`arm64`) Release Assets**: Updated `.github/workflows/release.yml` and `ptyloom-core::updater` to build, code-sign, and attach separate native archives for `macos-arm64` and `macos-x86_64`.

### Changed
- **Toolchain & Dependencies Upgraded to Active LTS / Latest Stable**:
  - Upgraded CI/Release Node.js toolchain from 22 to **Node.js 26 Active LTS**, frontend npm dependencies (`react@^19.3.1`, `vite@^8.4.2`, `typescript@^7.0.2`, `zustand@^5.1.0`, `@tauri-apps/api@^2.13.0`, `@xterm/xterm@^6.0.0`), and Rust workspace crates (`tokio 1.54`, `russh 0.66`, `russh-sftp 4.0`, `suppaftp 13.1`, `sqlx-postgres`/`sqlx-mysql 0.9`, `rusqlite 0.44`, `tauri 2.12`, `keyring 4.2`, `aes-gcm 0.11`, etc.).

## [0.8.3] - 2026-12-10

### Added
- **Startup Auto-Update Check & One-Click Prompt (`UpdateNotification`, `useAppStore`)**: Automatically checks GitHub Releases on app launch (after unlock), displays a clickable floating bottom-right notification badge when a newer version is available, and opens a confirmation modal (`Do you want to update?` / `업데이트 하시겠습니까?`) to install immediately without entering Settings.
- **Directional Split Pane Navigation (`Ctrl+Arrow` / `Cmd+Arrow`)**: Navigate focus seamlessly across recursively split terminal panes using `Ctrl+Up/Down/Left/Right` on Windows/Linux and `Cmd+Up/Down/Left/Right` on macOS via geometric layout partitioning (`computeSplitPaneRects`, `findAdjacentPane`).
- **SFTP Duplicate Upload Conflict Dialog (`SftpConflictModal`, `sftpConflict`)**: Prompts before overwriting an existing remote filename with options to **Overwrite**, **Save with numbered suffix (`-1`, `-2`, ...)**, or **Skip**, plus a session-scoped checkbox to apply the chosen policy automatically while that SFTP session remains open.
- **Auto-Save Bookmark Password on Connect**: When an SSH bookmark with Password authentication has no stored credential, entering the password at connect time (terminal or standalone SFTP) now automatically saves the encrypted password into that bookmark once the connection succeeds.

### Documentation
- Rewrote `README.md`, `README.ko.md`, and `docs/01`–`04` to reflect the complete v0.8.3 architecture and feature set with captured live UI screenshots in `docs/images/`.

## [0.8.2] - 2026-12-09

### Added
- **Xshell & PuTTY Session Import (`BookmarkTransferModal`, `sessionImporter`)**: Added support for importing Xshell (`.xsh` files or a `Sessions` folder preserving nested subfolders clamped to depth 3) and PuTTY (`.reg` exports, Unix/macOS session files, or direct Windows Registry import from `HKCU\Software\SimonTatham\PuTTY\Sessions`) into Session Bookmarks with automatic format detection, encoding normalization (`UTF-16LE` / `UTF-8` / `CP949`), and merge/replace duplicate-name disambiguation.

### Fixed
- **Initial Linux SSH Line Wrap & PTY Size Sync**: Loaded xterm's `WebglAddon` before running the initial `FitAddon.fit()` so initial `cols`/`rows` reflect WebGL cell metrics, added container dimension guards (`canFitContainer`) and resize deduplication (`shouldSendTerminalResize`), forced a post-handshake PTY size sync (plus rAF / delayed / font-ready settlement syncs) when `createSession` resolves, and routed font/appearance setting updates through `fitAndResizeTerminal` so freshly connected SSH shells wrap lines cleanly without overwriting line starts.
- **Settings Combobox Clipping (`SearchableComboBox`, `app.css`)**: Constrained `.obsidian-setting-control` text/number/password/select minimum widths to direct children (`>`) so nested search inputs inside `.searchable-combobox-popover` no longer push dropdown rows past narrow containers, aligned popovers cleanly (`right: 0; left: auto; min-width: 100%;`), and ensured labels and active checkmarks align and shrink properly.

## [0.8.1] - 2026-12-08

### Fixed
- **macOS Gatekeeper "Damaged App" Packaging & Updater Fix**: Added Ad-hoc code signing (`codesign --force --deep --sign - --identifier "dev.ptyloom.terminal"` + `codesign --verify --deep --strict`), `PkgInfo`, `LSMinimumSystemVersion`, extended-attribute cleanup (`xattr -cr`), and signature-safe archiving (`COPYFILE_DISABLE=1 tar` and `ditto -c -k --keepParent`) in `.github/workflows/release.yml`, and updated the macOS in-app updater to remove the existing `.app` bundle before copying the new release so stale code signature seals are never left behind.

## [0.8.0] - 2026-12-08

### Added
- **Standalone Dual-Pane SFTP Window (`DualSftpWindowApp`)**: Right-clicking an SSH bookmark and selecting **Connect SFTP** (`SFTP 연결`) now opens the FileZilla-style dual-pane SFTP manager in a dedicated standalone window (`sftp-dual-<id>`) with `dragDropEnabled: false` and automatic session cleanup when the window closes.
- **Resizable & Sticky SFTP Table Headers**: Added sticky `<thead>` column headers (staying pinned on scroll) and draggable column width dividers across SFTP tables (`SftpTabView` Local/Remote/Queue tables and `SftpDrawer` file table, with double-click to reset default ratios).
- **Close Active Session Shortcut (`Ctrl+W` / `Cmd+W`)**: Added `Ctrl+W` (Windows) / `Cmd+W` (macOS) shortcut and native menu accelerator (`CmdOrCtrl+W`) to close the focused terminal pane/tab or standalone SFTP window.
- **SSH Authentication `None` & Deferred Password Prompt**: Added `None` (`인증 방식 없음`, `SshAuth::None`) to SSH Session Settings. Bookmarks configured with `Password` authentication and no saved password now prompt cleanly via `SshPasswordModal` upon connecting (Terminal, Split-Drop, or SFTP).
- **Unlimited Recursive Split Panes**: Removed the 2×2 split limit in `splitTree` / `canDropOnPane` so panes can be split recursively without pane-count caps, with `flex` overflow containment.

### Changed
- **macOS `Command` Key Shortcut Mapping & Native Edit Menu**: Mapped primary `Ctrl` shortcuts to `Command` (`Cmd`) on macOS (while keeping `Ctrl+Tab` / `Ctrl+Shift+Tab` for tab cycling), updated UI tooltips/manual labels dynamically per OS, and added standard macOS App/Edit menus (`Cmd+C/V/X/A/Z`).
- **CI & Release Targets**: Removed `ubuntu-latest` / `linux-x86_64` from `.github/workflows/ci.yml` and `.github/workflows/release.yml` (targeting Windows and macOS; Linux support deferred), and added `npm test` to CI.

### Fixed
- **macOS New Folder Modal (`Sidebar`)**: Replaced the blocking `window.prompt()` call (which failed on macOS WKWebView) with an in-app React folder creation modal.
- **Split-Pane Detach / Close Tab Title Synchronization**: Fixed `resolveTabTitle` across `detachPaneToNewTab`, `closePane`, and `dropOnPane` so detaching or closing the original pane (e.g., `test1` after merging `test2`) updates the remaining tab title to `test2` instead of keeping `test1` on both tabs.

## [0.7.1] - 2026-12-05

### Added
- **Bookmark Right-Click `Connect SFTP` (`SFTP 연결`)**: Right-clicking an SSH bookmark in Session Bookmarks now offers **Connect SFTP**, opening a dedicated SFTP-only SSH session in a new top tab without spawning a shell PTY.
- **FileZilla-Style Dual-Pane SFTP Tab (`SftpTabView`)**:
  - Side-by-side resizable **Local site** (left) and **Remote site** (right) panels, each featuring an editable path bar, expandable lazy-loaded folder tree above, and sortable file listing below.
  - Supports double-click and drag-and-drop file transfers between Local and Remote panels (and OS file drops), local/remote folder creation, rename, delete confirmation, and `chmod`.
  - Added a bottom resizable transfer queue and history panel with **Queued files**, **Failed transfers** (with right-click Retry), and **Successful transfers** sub-tabs plus queue count summary.
- **Native Local Filesystem & Direct SFTP Session APIs**: Added `ptyloom_core::local_fs` (`local_fs_info`, `local_fs_list_dir`, `local_fs_mkdir`, `local_fs_rename`, `local_fs_remove`) and `create_sftp_session` (`SshBackend::connect_sftp_only`).

### Removed
- **SFTP Open Mode Setting**: Removed the `SFTP Open Mode` (`Sidebar` / `New Tab`) option from Terminal Settings (`General`); the Activity Bar SFTP icon and `Ctrl+Shift+S` always toggle the docked SFTP explorer panel, while bookmark right-click **Connect SFTP** opens the dual-pane SFTP tab.

## [0.7.0] - 2026-12-04

### Added
- **Configurable SFTP Open Mode (`Sidebar` / `New Tab`)**: Added an **SFTP Open Mode** setting in Terminal Settings (`General`) allowing users to choose whether clicking SFTP (Activity Bar icon, `Ctrl+Shift+S`, or View menu) opens SFTP inside the docked sidebar/panel or directly in a dedicated top session tab.
- **Draggable Session Tab Reordering**: Added drag-and-drop tab reordering in the top tab strip (`TopBar`) with visual insertion markers so open tabs (both terminal and SFTP tabs) can be rearranged freely.

### Fixed
- **Periodic SSH Session Disconnections**:
  - Removed the hardcoded 300-second `inactivity_timeout` on `russh::client::Config` that forcibly terminated idle SSH sessions.
  - Increased SSH protocol keepalive resilience (`keepalive_interval: 30s`, `keepalive_max: 10`) and enabled OS-level TCP keepalive (`socket2`) plus `TCP_NODELAY` on the underlying `TcpStream`.
  - Fixed a `FlowController` byte-accounting leak in `run_output_pump` where raw byte counts were charged prior to UTF-8/encoding transcoding, preventing high-water credit stalls during continuous output (e.g., `top`), and flushed early buffered terminal ACKs once `sessionId` binds in `terminalRegistry.ts`.
  - Refreshed `last_activity_ms` on decoded output so streaming commands do not trigger idle `\r` keepalive writes, and emitted an EOF marker (`Bytes::new()`) when `run_output_pump` exits so closed sessions report cleanly in the UI.

## [0.6.0] - 2026-12-02

### Added
- **Obsidian-Style Two-Pane Settings & Session Modals**: Redesigned both Terminal Settings (`SettingsModal`) and Session Settings (`QuickConnectModal`) with a left navigation rail and grouped right-hand setting cards.
- **Searchable Terminal Settings**: Added live keyword search in Terminal Settings that filters settings across categories, highlights matching terms, and jumps directly to the selected option.
- **Standalone SFTP Explorer Window**: Added a **New Window** pop-out button to open SFTP in a dedicated Tauri window (`sftp-<sessionId>`) with synchronized theme/language and native file drag-and-drop support.
- **Per-Session SFTP Last-Path Memory**: `SftpClient` now remembers the last visited remote directory per SSH session for the lifetime of the app session, restoring it automatically when closing and reopening SFTP (falling back to detected CWD or `~` on first open).

### Fixed
- **Keep-Alive Priority & Default Inheritance**: Fixed Terminal Settings keep-alive interval not taking effect unless set on the session. Priority is now strictly `Session Setting -> Terminal Setting` (supporting live updates for inheriting sessions), and new sessions pre-fill the keep-alive input with the Terminal Settings default.
- **Bookmark Folder Max-Depth Warning Tooltip**: Replaced the clipped CSS tooltip with a viewport-aware portal tooltip (`z-index: 9999`) so the full warning renders cleanly above the main workspace without clipping, updated the message to *"더 이상 하위 폴더를 만들 수 없습니다."* / *"Cannot create any more subfolders."*, and suppressed native browser `title` popups when custom tooltips are shown.
- **Non-Blocking Streaming SFTP Uploads**: Eliminated UI freezes during SFTP file uploads by streaming local files and chunked drag-and-drop uploads directly from Rust over an isolated SFTP transfer channel (`open_sftp_transfer_session`) in 64KB–256KB chunks without blocking terminal I/O or directory browsing.

## [0.5.0] - 2026-12-01

### Added
- **Post-Connect Startup Command**: Added optional startup commands (e.g., `su - testuser`) in both New Connection / Bookmark editing and Quick SSH Connect so commands run automatically right after session establishment.
- **Session Keep-Alive Input**: Added configurable keep-alive interval (in seconds, sending periodic Enter/`\r` input when idle) globally in Terminal Settings and per bookmark/session.
- **In-App Updater (`Settings -> Updates`)**: Moved GitHub Releases update checking and self-updating from the external manager executable into Terminal Settings, automatically closing active sessions and the running app to replace files cleanly and relaunch.
- **SFTP Explorer Overhaul**:
  - Starts in the active terminal's current working directory (via OSC 7 / title detection) or falls back to the remote account's home directory (`canonicalize(".")`).
  - Added a **History** sub-tab tracking pending, failed, and succeeded uploads/downloads (automatically reset when closing SFTP or restarting the app, with right-click **Clear All**).
  - Added OS-adaptive file metadata columns (**Name**, **Size**, **Modified** on Windows; plus **Permissions** and **Owner/Group** on Linux/macOS/Unix).
  - Added column header sorting (ascending / descending / default), Size column unit switcher via right-click (**B / KB / MB / GB**), and entry right-click context menu (**Download** with save/folder dialog, **Rename**, **Change Permissions (`chmod`)**, and **Delete** with confirmation).

### Changed
- **Native Save Dialogs for Exports**: Exporting session bookmarks (JSON) and terminal output logs (`.log`) now opens a native OS Save File dialog so users can choose the destination path.
- **Compact Searchable Font & Font-Size Dropdowns**: Replaced the separate font filter input and size numeric/preset pair in Terminal Settings with compact searchable dropdown comboboxes (`SearchableComboBox`) supporting LIKE substring matching.
- **Dedicated `uninstaller` Binary (`apps/uninstaller`)**: Renamed `ptyloom-manager` to `uninstaller` (`ptyloom-uninstaller`) and stripped update logic so it solely handles safe application and data removal.
- **Bookmark Group Depth Limit (Max 3)**: Restricted nested bookmark folders to 3 depth levels (depth-3 folders can still contain sessions, disable nested folder creation, and show a hover constraint message).

### Fixed
- **SFTP Narrow Sidebar Clipping**: Added `min-width: 0` containment, flexible path input shrinking, responsive icon-only compact mode for **New Folder** and **Upload** buttons below 360px, and enforced a `240px` minimum width when SFTP Explorer is docked left or right.

## [0.4.0] - 2026-11-30

### Added
- **Session & Layout Persistence (`WorkspaceState`)**: Automatically persists open tabs, split-pane layouts, and Activity Bar dock positions/sizes (including SFTP explorer left/right/bottom placement) to SQLite and restores them on relaunch. Bookmark-backed sessions auto-reconnect; ad-hoc SSH password sessions prompt cleanly without storing plaintext credentials.
- **Locked Per-Bookmark Encoding**: Changing character encoding inside a bookmark-linked terminal pane automatically updates and persists that encoding onto the bookmark in SQLite.
- **File-Explorer Folder Picker (`FolderPicker`)**: Replaced the plain `<select>` dropdown in the New Connection / Bookmark modal with a searchable, collapsible nested folder tree picker.
- **Internationalization (`en` / `ko`)**: Standardized English as the default UI, native menu, manual, and README language while adding full Korean (`한국어`) switching in Terminal Settings (live-updating both the React UI and Tauri native OS menus).
- **Terminal Log Export**: Added an Export Log button to every terminal pane header to download scrollback contents as a timestamped `.log` file.
- **Mouse Interaction Settings**: Added ON/OFF toggles in Terminal Settings for **Auto-copy text on drag selection** and **Paste on right-click**.
- **OS System Font Discovery**: Added pure-Rust SFNT/TTC font parsing (`ptyloom_core::list_system_fonts`) to populate installed OS fonts in a searchable selector instead of manual text entry.
- **Custom Color Templates (Up to 4)**: Added a modal editor (`CustomThemeModal`) to create, edit, and delete up to 4 custom color templates with full UI and ANSI color customization.
- **Terminal Settings Tabs & Reset Defaults**: Organized Terminal Settings into **General**, **Colors**, and **Security** tabs and added a **Reset Defaults** button with confirmation.
- **App Exit Confirmation Guard**: Closing the main window while sessions are active displays an exit confirmation dialog (`Close All & Exit`) before shutting down.

### Changed
- **Terminology Standardization**: Renamed `터미널 커스터마이징 설정` -> `터미널 설정` (`Terminal Settings`), `컬러 스킴` -> `색깔 템플릿` (`Color Templates`), and `폰트 패밀리` -> `폰트` (`Font`).
- **Built-in Color Templates**: Streamlined built-in templates to 4 presets (**GitHub Light**, **Pure White**, **Tokyo Night** [new default], **Dracula**).
- **Color Template Apply Flow**: Selecting a template now updates the live preview only and applies globally when clicking **Save & Apply**.
- **Font Size Control**: Replaced the range slider with a numeric input paired with a preset size dropdown (`8px`–`32px`).
- **Project Rename (Conduit -> Ptyloom)**: Renamed the project, Rust workspace crates (`ptyloom-protocol`, `ptyloom-core`, `ptyloom-storage`), desktop & manager packages (`ptyloom-desktop`, `ptyloom-manager`), Tauri identifier (`dev.ptyloom.terminal`), SQLite DB (`ptyloom.db`), keyring service (`ptyloom-terminal`), master key fallback (`.ptyloom-master.key`), `ptyloom-manager` GitHub release endpoint (`Othkkartho/PtyloomProject`), frontend branding/manual, CI/CD release packaging, and documentation from Conduit to Ptyloom.

### Removed
- **Quick SSH Password Remembering**: Removed the `Remember` password checkbox and in-memory password retention from the Quick SSH Connect modal.

## [0.3.0] - 2026-11-26

### Added
- **Per-Session Character Encoding**: Added encoding selection (`utf-8`, `euc-kr`, `shift_jis`, `euc-jp`, `gbk`, `gb18030`, `big5`, `windows-1252`, `iso-8859-2`, `windows-1251`, `koi8-r`) per bookmark and live per-pane switching in `TerminalPane` backed by stateful `encoding_rs` transcoding in `conduit-core`.
- **Master Password Lock**: Added optional startup Master Password protection (default `false`) in `SettingsModal` using salted PBKDF2-HMAC-SHA256 (`100,000` iterations) and constant-time comparison, gating backend session/bookmark commands behind an unlock guard and a lock screen on startup.
- **Cross-Platform `conduit-manager` (`apps/manager`) & Session Reset**: Added `conduit-manager` bundled across Windows, macOS, and Linux release archives providing interactive **1. Update** (checks GitHub Releases `latest` via SemVer and replaces OS-matched files in-place) and **2. Uninstall** (confirms with `y`/`Y` and deletes OS keyring master key, app data SQLite DB, and installation folder); added a **저장된 세션 초기화** Danger Zone in `SettingsModal` requiring typing `초기화` to confirm.
- **Light Color Schemes**: Added 3 pure-white (`#ffffff`) Light themes (`GitHub Light`, `Pure White`, `Catppuccin Latte White`) alongside `Solarized Light`.
- **Bookmark Context Menu**: Right-clicking a saved session in `Sidebar` now opens a dedicated `세션 편집` / `세션 삭제` context menu.

### Changed
- **Bookmark Hover Tooltip**: Hovering over saved sessions/folders in the sidebar now displays the full session/folder name instead of static hint text.
- **Duplicate Session Name Guard & Connection Verification**: Rejects duplicate session names on save (both frontend and SQLite layer), tests real connectivity before saving, and when clicking `저장만 하기` asks *"연결되지 않습니다. 그래도 저장하시겠습니까?"* before allowing force-save on connection failure.

## [0.2.0] - 2026-11-26

### Added
- **Tab Cycling Shortcuts**: Added `Ctrl+Tab` (forward circular switching) and `Ctrl+Shift+Tab` (reverse circular switching) across open session tabs even when `xterm.js` is focused.

### Changed
- **Close Confirmation Default**: Changed `confirm_on_close` default from `false` to `true` across Rust settings defaults (`conduit-protocol`) and frontend store initialization.
- **CI & Release Workflows**:
  - Updated `.github/workflows/ci.yml` to run only on `pull_request` (and `workflow_dispatch`), avoiding duplicate test runs on `main` merges.
  - Updated `.github/workflows/release.yml` asset packaging per OS: Windows (`.zip`), macOS (`.tar.gz` & `.zip`), and Linux (`.tar.gz`).

### Fixed
- **Tauri v2 Desktop Drag-and-Drop**: Set `"dragDropEnabled": false` in `tauri.conf.json` (disabling WebView2 native file-drop interception that blocked HTML5 DnD), disabled pointer interception on `.pane-xterm` during active drags, and improved drop target calculation in `Sidebar` and `TerminalPane` for folder/bookmark moving, same-folder priority reordering, and automatic 2×2 drag-to-split.

## [0.1.0] - 2026-11-26

### Added
- **Rust Workspace Core (`crates/`)**:
  - `conduit-protocol`: Shared session, bookmark, SFTP, and settings DTOs.
  - `conduit-core`: `SessionManager` with Adaptive Output Coalescing (4ms/64KB), Watermark Flow Control (512KB/128KB), Zero-Copy Broadcast fan-out, and protocol backends for Local PTY (`portable-pty` on dedicated OS threads with `ChildKiller` cleanup), SSH/SFTP (`russh`, `russh-keys`, `russh-sftp`), Serial (`tokio-serial`), and Telnet (`tokio::net`).
  - `conduit-storage`: SQLite storage for nested folder trees, bookmarks, settings, `known_hosts` TOFU verification, JSON import/export, and Envelope Encryption (`keyring` master key + `AES-256-GCM`).
- **Tauri v2 Desktop Application (`apps/desktop`)**:
  - `conduit-desktop`: Standalone cross-platform desktop app with raw binary IPC channels and native menus (`보기`, `도움말`) loading built static assets from `frontend/dist`.
- **Frontend (`frontend/`)**:
  - React + TypeScript + Zustand + `xterm.js` (WebGL, Fit, Search, WebLinks addons).
  - VS Code-style Activity Bars (left/right/bottom icon rails with drag-and-drop relocation), layout toggles, and resizable panels.
  - Drag-to-split terminal panes (up to 2×2), Quick SSH connect (`Ctrl+Shift+E`) with dedicated password prompt, save-session-to-bookmark (`Ctrl+Shift+D`), bottom Broadcast input (`all` / `visible` / `selected`), SFTP drag-and-drop explorer, delete & close confirmations, bookmark tree drag-reorder & JSON import/export, 5 themes, and built-in User Manual (`F1`).
- **Documentation, CI & Automated Releases**:
  - Architecture, dataflow/streaming, storage/security, and user manual docs in `docs/`.
  - GitHub Actions CI (`actions/checkout@v6`, `actions/setup-node@v6`, `Swatinem/rust-cache@v2`) running cleanly on Node 24 without deprecation warnings.
  - Automated GitHub Release workflow building portable `.zip` and `.tar.gz` runnable archives for Windows, macOS, and Linux.

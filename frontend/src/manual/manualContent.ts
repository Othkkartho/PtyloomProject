import type { AppLanguage } from '../types';

export interface ManualSection {
  id: string;
  title: string;
  badge: string;
  summary: string;
  blocks: Array<{
    heading: string;
    body: string[];
    tips?: string[];
  }>;
}

export const EN_MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'getting-started',
    title: '1. Getting Started (Ptyloom Desktop)',
    badge: 'Overview',
    summary:
      'Ptyloom is a cross-platform multi-protocol desktop terminal built on a Rust core engine and Qt 6 (LGPLv3).',
    blocks: [
      {
        heading: 'Native Desktop Architecture & Session Restoration',
        body: [
          'The Qt 6 (LGPLv3) desktop host talks to the Rust engine directly through Rust FFI, while keeping your encryption master key safely in the OS keyring.',
          'Your workspace layout (SFTP/Bookmarks/Broadcast dock zones and sizes) and open tabs/split panes are automatically persisted and restored on restart. Saved bookmarks reconnect automatically; ad-hoc SSH password sessions prompt for your password without storing plaintext credentials.',
          'Open this manual anytime from Help -> User Manual or by pressing F1.',
        ],
        tips: [
          'English is the default language. Switch between English and Korean anytime in Terminal Settings (Ctrl+,) -> General -> Language.',
        ],
      },
    ],
  },
  {
    id: 'protocols',
    title: '2. Multi-Protocol & Quick SSH',
    badge: 'Protocols',
    summary:
      'Connect quickly using Quick Connect or create structured bookmarks across Local PTY, SSH/SFTP, FTP/FTPS/FTPES, and Telnet.',
    blocks: [
      {
        heading: 'Quick SSH Connect (user@host)',
        body: [
          'Press Ctrl+Shift+E or click [New Connection] in the top bar to open Quick SSH Connect.',
          'Enter `user@192.168.0.1` or `user@192.168.0.1:2222`, then enter your password (and optional startup command like `su - testuser`) on the next step to connect immediately without saving a bookmark.',
          'Use the Bookmark button in the pane header (Ctrl+Shift+D) to save an active session with an interactive file-explorer folder picker, startup command, and keep-alive interval.',
          'Changing character encoding (UTF-8, EUC-KR, Shift_JIS, etc.) in a bookmark-backed pane automatically updates and locks that encoding onto the bookmark.',
        ],
        tips: [
          'Exporting terminal logs (.log) or bookmarks (.json) opens a native Save dialog so you can choose any save path.',
        ],
      },
      {
        heading: 'Supported Protocols',
        body: [
          'Local PTY: Windows (PowerShell/CMD), macOS (Zsh), Linux (Bash) or custom shell and working directory.',
          'SSH: Supports None (no authentication), Password (prompts on connect if left blank and automatically saves the password to the bookmark once connected), and Private Key (optional passphrase) authentication with keepalive.',
          'Telnet: Supports RFC 854 IAC negotiation and NAWS window resizing.',
        ],
      },
    ],
  },
  {
    id: 'tabs-splits-broadcast',
    title: '3. Drag-to-Split, Mouse & Broadcast',
    badge: 'Workspace',
    summary:
      'Arrange unlimited recursive split panes per tab, configure mouse copy/paste, and broadcast commands across sessions.',
    blocks: [
      {
        heading: 'Unlimited Drag-to-Split, Tab Reordering & Mouse Interaction',
        body: [
          'Drag tabs directly along the top tab bar to reorder them, or drag any tab, terminal header, or bookmark onto another pane edge (left/right/top/bottom) to split recursively without pane limits (or center to swap). Drop a pane header onto the top tab bar to detach into a new tab.',
          'Switch focus freely between split panes using Ctrl+Up / Down / Left / Right (Cmd+Arrow on macOS).',
          'Mouse Interaction: Automatically copies selected terminal text on drag release, and right-clicking inside a terminal pastes from the clipboard. Turn off Settings -> Terminal -> Right-Click Paste to open the terminal menu on right-click instead.',
        ],
      },
      {
        heading: 'Bottom Broadcast Input (3 Modes)',
        body: [
          'Open Broadcast Input (Ctrl+Shift+M) from the Activity Bar:',
          '1) Broadcast All Sessions: Sends input to every connected pane across all tabs.',
          '2) Broadcast Visible Panes Only: Sends input only to panes in the active tab.',
          '3) Focused Session Only: Sends input strictly to the focused pane.',
        ],
      },
    ],
  },
  {
    id: 'bookmarks-vault',
    title: '4. Persistent Layout & Nested Bookmarks',
    badge: 'Layout/Security',
    summary:
      'Dock panels anywhere (left/right/bottom) with persistent layout state and organize nested bookmark folders.',
    blocks: [
      {
        heading: 'Persistent Activity Bar & Panel Positions',
        body: [
          'Toggle Left Sidebar (Ctrl+B), Bottom Panel (Ctrl+J), and Right Sidebar (Ctrl+Alt+B) from the top-right layout buttons.',
          'Drag any Activity Bar icon (e.g., SFTP Explorer) to the left, right, or bottom Activity Bar. Panel positions, widths, and open states are saved automatically.',
        ],
      },
      {
        heading: 'Folder Tree & Envelope Encryption',
        body: [
          'Right-click folders or empty space in Session Bookmarks to add nested folders (up to 3 depth levels) or sessions, drag to reorder, export/import JSON backups, or import existing Xshell (.xsh / Sessions folder) and PuTTY (.reg / Windows Registry) sessions.',
          'A single 256-bit master key resides in your OS keyring while saved passwords are encrypted with AES-256-GCM in SQLite.',
        ],
      },
    ],
  },
  {
    id: 'sftp-explorer',
    title: '5. SFTP File Explorer',
    badge: 'File Transfer',
    summary:
      'OS-adaptive SFTP explorer with pop-out window, session path memory, streaming uploads, sorting, unit switching, and transfer history.',
    blocks: [
      {
        heading: 'Pop-Out Window, Last-Path Memory & Non-Blocking Transfers',
        body: [
          'Opens at your last visited directory for the active SSH session (remembers location across SFTP close/reopen until app exit), or starts at the terminal working directory / remote home directory (~).',
          'Right-click any SSH session bookmark in Session Bookmarks and choose [Connect SFTP] to open a dedicated FileZilla-style dual-pane SFTP window (Local site tree & files on the left, Remote site tree & files on the right, sticky table headers, draggable column width dividers, and Queued/Failed/Successful transfer tabs at the bottom).',
          'Click [New Window] in the docked SFTP tab bar to pop the explorer out into a separate window with native OS drag-and-drop. Heavy file uploads stream in chunks over an isolated transfer channel so the terminal and file browser remain responsive.',
          'When uploading a file that already exists at the destination, Ptyloom prompts you to Overwrite, Save with a numbered suffix (-1, -2), or Skip, with an option to remember your choice for the active SFTP session.',
          'Click column headers to sort, right-click the Size header to switch units (B / KB / MB / GB), and right-click entries to Download, Rename, Change Permissions (chmod), or Delete.',
          'Use the History tab to inspect pending, failed, and succeeded transfers (resets on panel/app close, or right-click to Clear All).',
        ],
      },
    ],
  },
  {
    id: 'customization',
    title: '6. Terminal Settings, Templates & Updates',
    badge: 'Customization',
    summary:
      'Searchable Obsidian-style Terminal Settings for General, Appearance, Terminal, Security, and Updates.',
    blocks: [
      {
        heading: 'Searchable Categories (General · Appearance · Terminal · Security · Updates)',
        body: [
          'Use the top-left search box in Terminal Settings (Ctrl+,) to search across all categories and jump directly to any setting.',
          'General & Terminal: Choose UI Language (English / 한국어), Close Behavior, global Keep-Alive interval (inherited by sessions without an override), Cursor style/blink, and Scrollback.',
          'Appearance: Filter installed OS fonts (showing OS-registered localized names when available) and font size, choose from 6 built-in Color Templates (GitHub Light, Pure White, Catppuccin Latte, Tokyo Night, Dracula, Nord), or create up to 6 Custom Templates.',
          'Security & Updates: Ptyloom checks for updates automatically on startup and shows a clickable bottom-right badge when a new release is ready (click to confirm and install directly). You can also manage Master Password lock, reset sessions, or check updates manually in Settings.',
        ],
      },
    ],
  },
  {
    id: 'shortcuts-reference',
    title: '7. Shortcuts & Exit Protection',
    badge: 'Reference',
    summary:
      'Keyboard shortcut reference and active session exit confirmation.',
    blocks: [
      {
        heading: 'Keyboard Shortcuts & Safe Exit',
        body: [
          'F1 : Open User Manual',
          'Ctrl+W : Close Active Session (or SFTP Window)',
          'Ctrl+Tab / Ctrl+Shift+Tab : Next / Previous Tab',
          'Ctrl+Arrow Keys (Up/Down/Left/Right) : Move Focus Between Split Panes',
          'Ctrl+B / Ctrl+J / Ctrl+Alt+B : Toggle Left / Bottom / Right Panel',
          'Ctrl+Shift+B / M : Toggle Bookmarks / Broadcast Panel',
          'Alt+Enter / Alt+Shift+Enter : Terminal Fullscreen / Multi-Pane Fullscreen',
          'Ctrl+Shift+S : Open SFTP for Active SSH Session',
          'Ctrl+= / Ctrl+- / Ctrl+0 (or Ctrl+Wheel) : Increase / Decrease / Reset Font Size',
          'Ctrl+Shift+T : New Local Terminal Tab',
          'Ctrl+Shift+E : Quick SSH Connect',
          'Ctrl+Shift+D : Save Current Session to Bookmarks',
          'Ctrl+Shift+F : Search Terminal Output',
          'Ctrl+, : Open Terminal Settings',
        ],
        tips: [
          'On macOS, primary shortcuts automatically map Ctrl to Command (Cmd), while Ctrl+Tab remains available for tab cycling.',
          'Closing the application while sessions are connected displays a confirmation popup to prevent accidental disconnection.',
        ],
      },
    ],
  },
  {
    id: 'v0110-features',
    title: '6. Advanced Features (v0.11.0)',
    badge: 'New',
    summary:
      'Xshell-style menu bar & toolbar, Settings as a standalone window, Quick Commands folders, redesigned search bar, custom keybindings, IPv6, column selection, progress alerts, status bar, SCP auto-fallback, and adaptive delayed send.',
    blocks: [
      {
        heading: 'Terminal, Appearance & Productivity',
        body: [
          'Quick Commands Folder Tree (Ctrl+Shift+Q): Defaulted to the left sidebar alongside Session Bookmarks. Create nested folders, rename inline, drag-and-drop commands or folders, and execute snippets with one click.',
          'Xshell-Style Menu Bar & Standard Toolbar: Compact File/Edit/View/Tools/Help menus with a grouped toolbar for New Terminal, Sessions, Disconnect/Reconnect, SFTP, Search, Encoding, Font Size (Aa), and Color Theme.',
          'Standalone Settings Window: Settings opens in its own OS window like SFTP and Session Manager.',
          'Custom Keybindings: Customize or clear any shortcut in Settings -> Keybindings, including session, terminal, and pane focus actions. Duplicate bindings are prevented automatically.',
          'Custom Key-to-Sequence Mapping: In the same tab, bind a key combination to your own text or control sequence, such as \\e[A or ls -la\\r.',
          'Terminal Controls: Stretched search bar with up/down arrows and far-right Aa (Case) & .* (Regex) toggles; Alt+Drag (or context menu) for column selection; smart Ctrl+C/V copy & paste; always-on color emoji, right-click paste, and adaptive delayed send; ligatures; line height and padding.',
          'Appearance & Monitoring: Separate ASCII and non-ASCII fonts, custom cursor color, Fullscreen (Alt+Enter), Status Bar (lock + live Up/Down traffic, toggled in View > Status Bar), and tab-top task progress bars with completion alerts.',
        ],
      },
      {
        heading: 'Networking & File Transfer',
        body: [
          'IPv6: Connects cleanly to bare or bracketed IPv6 addresses across SSH, SFTP, SCP, FTP/FTPS/FTPES (automatic EPSV), and Telnet.',
          'SCP Auto-Fallback: If a server does not support the SFTP subsystem, file browser tabs automatically fall back to SCP mode.',
          'Delayed Send: Automatically throttles large pastes and broadcasts to avoid dropped characters.',
        ],
      },
    ],
  },
  {
    id: 'v0120-features',
    title: '8. Key Input Sync, File Transfer & Licenses (v0.12)',
    badge: 'New',
    summary:
      'Type into several sessions at once, transfer files inside the terminal with lrzsz, and view open source licenses.',
    blocks: [
      {
        heading: 'Key Input Sync',
        body: [
          'Click the keyboard icon in the toolbar (or use the Tools menu) to send every keystroke to multiple sessions live. Choose Current Session, Connected Sessions, or Current Session Group from the arrow next to it.',
          'Synced panes show a SYNC badge. Click the SYNC pill in the status bar to turn it off. Key Input Sync is always off when the app starts.',
        ],
      },
      {
        heading: 'Terminal File Transfer (drag and drop, rz, sz)',
        body: [
          'Upload: Drop files onto a connected SSH or Telnet terminal that is at a shell prompt. Ptyloom runs rz and uploads them to the current remote directory. You can also type rz and pick the files.',
          'Download: Type `sz filename` and choose the folder to save to.',
          'X/Y/ZMODEM menu: Right-click the session tab to send or receive with a specific protocol. When Right-Click Paste is off, the same menu is in the terminal right-click menu.',
        ],
        tips: [
          'The remote Linux host needs the lrzsz package (apt install lrzsz / dnf install lrzsz). Folders are not supported; use SFTP for them.',
        ],
      },
      {
        heading: 'Open Source Licenses',
        body: [
          'Help -> About -> Open Source Licenses lists all third-party components with their full license texts.',
          'Ptyloom uses Qt 6 under the GNU LGPL v3. Qt is linked dynamically, so you may replace the bundled Qt libraries with your own interface-compatible build.',
        ],
      },
    ],
  },
];

export const KO_MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'getting-started',
    title: '1. 시작하기 (Ptyloom Desktop)',
    badge: '개요',
    summary:
      'Ptyloom은 Rust 코어 엔진과 Qt 6 (LGPLv3) 기반으로 동작하는 크로스 플랫폼 멀티 프로토콜 데스크톱 터미널입니다.',
    blocks: [
      {
        heading: '네이티브 데스크톱 아키텍처 & 세션 복원',
        body: [
          'Qt 6 (LGPLv3) 데스크톱 호스트가 Rust FFI로 코어 엔진과 직접 통신하며, 자격 증명 마스터 키는 OS 키체인에 안전하게 보관됩니다.',
          '앱 종료 시 SFTP/북마크/Broadcast 패널 위치(좌/우/하단), 너비/높이 및 열려 있던 탭·분할 화면 상태가 자동 저장됩니다. 재시작 시 북마크 세션은 자동 재연결되며, 일반 간편 SSH 세션은 보안을 위해 평문 비밀번호 저장 없이 재입력 안내를 표시합니다.',
          '상단 메뉴 [도움말 → 사용자 매뉴얼] 또는 F1 키로 언제든 이 매뉴얼을 열 수 있습니다.',
        ],
        tips: [
          '기본 언어는 English입니다. 터미널 설정(Ctrl+,) → 일반 탭에서 English / 한국어로 즉시 전환할 수 있습니다.',
        ],
      },
    ],
  },
  {
    id: 'protocols',
    title: '2. 멀티 프로토콜 & 간편 SSH 연결',
    badge: '프로토콜',
    summary: '간편 SSH 입력창과 북마크 생성 창으로 모든 프로토콜에 빠르게 접속합니다.',
    blocks: [
      {
        heading: '간편 SSH 연결, 시작 명령어 & 인코딩 고정',
        body: [
          'Ctrl+Shift+E 또는 상단의 [새 연결] 버튼을 눌러 `user@host` 또는 `user@host:port` 형식으로 입력하고 비밀번호(선택적으로 `su - testuser` 같은 시작 명령어)를 입력하면 즉시 연결됩니다.',
          '연결 후 터미널 헤더의 북마크 저장 버튼(Ctrl+Shift+D)을 누르면 폴더 탐색기 UI, 시작 명령어, 세션 유지(Keep-Alive) 입력 주기를 함께 저장할 수 있습니다.',
          '북마크로 연 터미널 헤더에서 문자 인코딩(UTF-8, EUC-KR 등)을 변경하면 해당 북마크의 인코딩 설정도 자동으로 업데이트되어 고정됩니다.',
        ],
        tips: [
          '터미널 로그 내보내기(.log) 및 북마크 내보내기(.json) 시 네이티브 저장 위치 선택 창이 열립니다.',
        ],
      },
      {
        heading: '지원 프로토콜',
        body: [
          'Local PTY: Windows(PowerShell/CMD), macOS(Zsh), Linux(Bash) 기본 쉘 또는 사용자 지정 쉘/작업 폴더.',
          'SSH: 인증 방식 없음, 비밀번호(미입력 시 연결 시점 입력창 표시 후 연결 성공 시 북마크 자동 저장), 개인키(암호구문 입력 지원, 암호구문은 저장되지 않음) 인증과 Keepalive 지원.',
          'Telnet: RFC 854 IAC 협상 및 NAWS 창 크기 동기화 지원.',
        ],
      },
    ],
  },
  {
    id: 'tabs-splits-broadcast',
    title: '3. 화면 분할 · 마우스 인터랙션 · Broadcast',
    badge: '워크스페이스',
    summary: '제한 없는 다중 화면 분할, 드래그 자동 복사/우클릭 붙여넣기, 하단 Broadcast를 지원합니다.',
    blocks: [
      {
        heading: '드래그 탭 순서 변경 · 자유 화면 분할 · 마우스 인터랙션',
        body: [
          '상단 탭 바에서 탭을 드래그해 순서를 자유롭게 재배치할 수 있으며, 탭이나 터미널 헤더, 북마크를 다른 패인 가장자리에 놓으면 개수 제한 없이 계속 화면을 분할할 수 있습니다.',
          'Ctrl+방향키(상/하/좌/우, macOS: Cmd+방향키)로 분할된 세션 창 사이를 자유롭게 이동해 포커스를 전환할 수 있습니다.',
          '마우스 인터랙션: 터미널에서 텍스트를 드래그 선택하면 자동으로 클립보드에 복사되며, 우클릭 시 클립보드 내용을 즉시 붙여넣습니다. 설정 -> 터미널 -> 우클릭 붙여넣기를 끄면 우클릭할 때 터미널 메뉴가 열립니다.',
        ],
      },
      {
        heading: '하단 Broadcast 입력 창 (3가지 모드)',
        body: [
          '1) 전체 세션 Broadcast: 열려 있는 모든 탭의 연결된 세션에 전송',
          '2) 현재 화면 세션만 Broadcast: 현재 활성 탭에 보이는 분할 창들에만 전송',
          '3) 선택된 세션만 실행: 현재 포커스된 단일 세션에만 명령어 전송',
        ],
      },
    ],
  },
  {
    id: 'bookmarks-vault',
    title: '4. 레이아웃 유지 & 중첩 폴더 북마크',
    badge: '레이아웃/보안',
    summary: '좌/우/하단 패널 배치를 영구 유지하며 다단계 폴더 트리 북마크를 안전하게 관리합니다.',
    blocks: [
      {
        heading: '레이아웃 상태 유지',
        body: [
          'SFTP 탐색기 등 각 패널 아이콘을 좌/우/하단 Activity Bar로 드래그해 배치하면 위치, 크기, 열림 상태가 자동 저장되어 재실행 후에도 그대로 유지됩니다.',
        ],
      },
      {
        heading: '폴더 트리 & Envelope Encryption 보안',
        body: [
          '저장 폴더는 최대 3 depth까지 생성 가능하며(3 depth 폴더 아래에는 세션만 추가 가능), 파일 탐색기 형태의 검색 가능한 트리 UI로 빠르게 지정할 수 있습니다. JSON 백업 내보내기/가져오기뿐만 아니라 Xshell(.xsh / Sessions 폴더) 및 PuTTY(.reg / Windows 레지스트리) 세션 가져오기도 지원합니다.',
          'OS 기본 키체인에는 256-bit 마스터 키 단 1개만 보관되고, 저장된 비밀번호는 AES-256-GCM으로 암호화되어 SQLite에 저장됩니다.',
        ],
      },
    ],
  },
  {
    id: 'sftp-explorer',
    title: '5. SFTP 파일 탐색기',
    badge: '파일 전송',
    summary: '새 창 분리, 세션별 마지막 경로 기억, 스트리밍 업로드, OS별 컬럼, 정렬, 크기 단위 전환 및 히스토리를 지원합니다.',
    blocks: [
      {
        heading: '새 창 분리 · 마지막 위치 기억 · 비동기 스트리밍 전송',
        body: [
          'SFTP 탐색기(Ctrl+Shift+S)는 같은 SSH 세션에서 창을 닫았다 다시 열어도 앱이 종료될 때까지 마지막 탐색 경로를 기억하며, 최초 연결 시에는 터미널 현재 위치 또는 홈 디렉토리(~)에서 시작합니다.',
          '세션 북마크에서 SSH 항목을 우클릭하고 [SFTP 연결]을 누르면 새 창에서 FileZilla 스타일의 2단 SFTP 화면(좌측 로컬 사이트 트리/파일, 우측 원격 사이트 트리/파일, 스크롤 시 상단 헤더 고정 및 컬럼 비율 드래그 조절, 하단 대기/실패/완료 전송 큐)이 열립니다.',
          '사이드/하단 SFTP 패널 상단의 [새 창] 버튼으로 별도 독립 창을 띄워 사용할 수 있으며, 파일 업로드는 별도 SFTP 전송 채널에서 청크 단위로 스트리밍되어 업로드 중에도 터미널과 파일 탐색기가 멈추지 않습니다.',
          '업로드 대상 경로에 같은 이름의 파일이 있으면 덮어쓰기, 다른 이름으로 저장(-1, -2 등 자동 번호 부여), 건너뛰기 중 선택할 수 있으며, 체크박스로 현재 SFTP 세션 동안 해당 선택을 계속 적용할 수 있습니다.',
          '컬럼 헤더 클릭으로 정렬하고, 크기 헤더 우클릭으로 B/KB/MB/GB 단위를 변경할 수 있습니다. 항목 우클릭으로 다운로드, 이름 변경, 권한 변경(chmod), 삭제(확인창)가 가능합니다.',
          '히스토리 탭에서 대기/성공/실패 내역을 확인할 수 있으며 창·앱 종료 시 초기화되고 우클릭 [모두 삭제]로 비울 수 있습니다.',
        ],
      },
    ],
  },
  {
    id: 'customization',
    title: '6. 터미널 설정, 색깔 템플릿 & 업데이트',
    badge: '커스터마이징',
    summary: '설정 검색을 지원하는 2단 레이아웃의 터미널 설정에서 일반, 외형, 터미널, 보안, 업데이트를 관리합니다.',
    blocks: [
      {
        heading: '검색 지원 카테고리 (일반 · 외형 · 터미널 · 보안 · 업데이트)',
        body: [
          '터미널 설정(Ctrl+,) 좌측 상단 검색창에 키워드를 입력하면 일치하는 설정 항목으로 즉시 필터링되며, 클릭 시 해당 옵션으로 바로 이동합니다.',
          '일반 & 터미널: 언어(English / 한국어), 종료 확인, 전역 세션 유지(Keep-Alive) 주기(세션 설정 우선, 미지정 시 전역 설정 상속), 커서 스타일(미리보기 포함)/깜빡임, 스크롤백을 설정합니다.',
          '외형: OS 설치 폰트(시스템에 등록된 다국어 이름 우선 표시)·크기 검색 선택, 기본 6종 템플릿(GitHub Light 3종 + Dark 3종: GitHub Light, Pure White, Catppuccin Latte, Tokyo Night, Dracula, Nord) 및 최대 6개의 커스텀 색깔 템플릿을 관리합니다.',
          '보안 & 업데이트: 프로그램 시작 시 자동으로 새 버전을 확인하며, 업데이트가 있을 경우 우측 하단 알림을 클릭해 설정에 들어가지 않고 즉시 업데이트할 수 있습니다. 설정의 보안·업데이트 탭에서 마스터 패스워드·세션 초기화·수동 확인도 지원합니다 (앱 제거는 uninstaller 사용).',
        ],
      },
    ],
  },
  {
    id: 'shortcuts-reference',
    title: '7. 단축키 & 종료 방지 확인',
    badge: '레퍼런스',
    summary: '자주 쓰는 단축키와 세션 연결 상태 종료 확인 기능을 확인하세요.',
    blocks: [
      {
        heading: '기본 단축키 및 안전 종료',
        body: [
          'F1 : 사용자 매뉴얼 열기',
          'Ctrl+W : 현재 세션(또는 SFTP 창) 종료',
          'Ctrl+Tab / Ctrl+Shift+Tab : 다음 / 이전 세션 탭 순환 이동',
          'Ctrl+상/하/좌/우 방향키 : 분할된 세션 패인 간 포커스 이동',
          'Ctrl+B / Ctrl+J / Ctrl+Alt+B : 좌측 / 하단 / 우측 패널 토글',
          'Ctrl+Shift+B / M : 세션 북마크 / Broadcast 뷰 토글',
          'Alt+Enter / Alt+Shift+Enter : 터미널 전체 화면 / 다중 창 전체 화면',
          'Ctrl+Shift+S : 현재 활성 SSH 세션 SFTP 열기',
          'Ctrl+= / Ctrl+- / Ctrl+0 (또는 Ctrl+마우스 휠) : 글자 크기 확대 / 축소 / 초기화',
          'Ctrl+Shift+T : 새 로컬 터미널 탭',
          'Ctrl+Shift+E : 간편 SSH 연결 (user@host)',
          'Ctrl+Shift+D : 현재 세션을 북마크에 저장',
          'Ctrl+Shift+F : 터미널 내 검색 바 열기',
          'Ctrl+, : 터미널 설정 열기',
        ],
        tips: [
          'macOS에서는 기본 단축키의 Ctrl이 Command(Cmd) 키로 자동 매핑되며, 탭 순환(Ctrl+Tab)은 그대로 사용할 수 있습니다.',
          '세션이 연결된 상태에서 창 닫기(X)를 누르면 전체 세션을 닫고 종료할지 확인 팝업이 표시됩니다.',
        ],
      },
    ],
  },
  {
    id: 'v0110-features',
    title: '6. 고급 기능 (v0.11.0)',
    badge: 'New',
    summary:
      'Xshell 스타일 메뉴/표준 도구 모음, 독립 설정 창, 빠른 명령 폴더 트리, 검색 바 개편, 사용자 지정 키 매핑, IPv6, 컬럼 선택, 진행률 알림, 상태 표시줄, SCP 자동 전환 및 자동 지연 전송.',
    blocks: [
      {
        heading: '터미널, 모양 및 생산성',
        body: [
          '빠른 명령 폴더 트리 (Ctrl+Shift+Q): 기본적으로 좌측 사이드바에 세션 북마크와 함께 배치되며, 중첩 폴더 생성·이름 변경·드래그 이동 및 원클릭 실행을 지원합니다.',
          'Xshell 스타일 메뉴 바 & 표준 도구 모음: 파일/편집/보기/도구/도움말 메뉴와 새 터미널, 세션, 연결 끊기/다시 연결, SFTP, 검색, 인코딩, 글꼴 크기(Aa), 컬러 테마 아이콘 도구를 제공합니다.',
          '독립 설정 창: 설정이 SFTP·세션 관리와 동일하게 별도 OS 창으로 열립니다.',
          '사용자 지정 키 매핑: 설정 -> 단축키 탭에서 세션·터미널·창 이동을 포함한 모든 단축키를 변경하거나 지울 수 있으며 중복 지정은 자동으로 차단됩니다.',
          '사용자 지정 키 시퀀스 매핑: 같은 탭에서 키 조합에 원하는 문자열이나 제어 시퀀스(예: \\e[A, ls -la\\r)를 지정할 수 있습니다.',
          '터미널 기능: 넓어진 검색 바(위/아래 화살표 이동 및 우측 끝 Aa/.* 토글), Alt+드래그 컬럼 선택, 스마트 Ctrl+C/V 복사·붙여넣기, 기본 활성화된 컬러 이모지·우클릭 붙여넣기·자동 지연 전송, 합자, 줄 간격 및 여백 설정을 지원합니다.',
          '모양 및 모니터링: ASCII/비ASCII 별도 글꼴, 커서 색 변경, 전체 화면 보기(Alt+Enter), 상태 표시줄(보안 자물쇠·실시간 Up/Down 트래픽, [보기]>[상태 표시줄]), 탭 상단 작업 진행률 표시줄 및 완료 알림을 지원합니다.',
        ],
      },
      {
        heading: '네트워크 및 파일 전송',
        body: [
          'IPv6: SSH, SFTP, SCP, FTP/FTPS/FTPES(EPSV 자동 사용), Telnet에서 IPv6 주소를 지원합니다.',
          'SCP 자동 전환: SFTP를 지원하지 않는 서버 연결 시 자동으로 SCP 모드로 전환됩니다.',
          '자동 지연 전송: 대량 문자열 유실을 방지하기 위해 자동으로 페이싱 전송을 수행합니다.',
        ],
      },
    ],
  },
  {
    id: 'v0120-features',
    title: '8. 키 입력 동기화 · 파일 전송 · 라이선스 (v0.12)',
    badge: 'New',
    summary:
      '여러 세션에 동시에 입력하고, lrzsz로 터미널에서 바로 파일을 주고받으며, 오픈소스 라이선스를 확인합니다.',
    blocks: [
      {
        heading: '키 입력 동기화',
        body: [
          '도구 모음의 키보드 아이콘(또는 도구 메뉴)을 누르면 터미널에 입력하는 모든 키가 여러 세션에 실시간으로 전송됩니다. 옆의 화살표에서 현재 세션, 연결된 세션, 현재 세션 그룹 중 하나를 선택할 수 있습니다.',
          '동기화된 패인에는 SYNC 배지가 표시되며, 상태 표시줄의 동기화 표시를 클릭하면 꺼집니다. 앱을 시작할 때는 항상 꺼져 있습니다.',
        ],
      },
      {
        heading: '터미널 파일 전송 (드래그 앤 드롭, rz, sz)',
        body: [
          '업로드: 셸 프롬프트 상태의 SSH·Telnet 터미널에 파일을 놓으면 rz가 자동 실행되어 현재 원격 디렉터리로 업로드됩니다. 직접 rz를 입력하고 파일을 선택해도 됩니다.',
          '다운로드: `sz 파일명`을 입력하고 저장할 폴더를 선택합니다.',
          'X·Y·ZMODEM 메뉴: 세션 탭을 우클릭하면 프로토콜을 직접 골라 보내거나 받을 수 있습니다. 우클릭 붙여넣기를 끄면 터미널 우클릭 메뉴에 같은 메뉴가 표시됩니다.',
        ],
        tips: [
          '원격 Linux 서버에 lrzsz 패키지가 필요합니다(apt install lrzsz / dnf install lrzsz). 폴더는 지원하지 않으므로 SFTP를 사용하세요.',
        ],
      },
      {
        heading: '오픈소스 라이선스',
        body: [
          '도움말 → 소프트웨어 정보 → 오픈소스 라이선스에서 모든 서드파티 구성 요소와 라이선스 전문을 확인할 수 있습니다.',
          'Ptyloom은 Qt 6를 GNU LGPL v3 조건으로 사용합니다. Qt는 동적으로 링크되므로 포함된 Qt 라이브러리를 인터페이스가 호환되는 직접 빌드한 버전으로 교체할 수 있습니다.',
        ],
      },
    ],
  },
];

export function getManualSections(language: AppLanguage): ManualSection[] {
  return language === 'ko' ? KO_MANUAL_SECTIONS : EN_MANUAL_SECTIONS;
}

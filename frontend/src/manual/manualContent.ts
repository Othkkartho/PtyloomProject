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
      'Ptyloom is a cross-platform multi-protocol desktop terminal built on a Rust core engine and Tauri v2.',
    blocks: [
      {
        heading: 'Native Desktop Architecture & Session Restoration',
        body: [
          'Communicates directly with OS APIs over Tauri v2 Binary IPC Channels while keeping your encryption master key safely in the OS keyring.',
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
      'Connect quickly using Quick SSH or create structured bookmarks across Local PTY, SSH/SFTP, Serial, and Telnet.',
    blocks: [
      {
        heading: 'Quick SSH Connect (user@host)',
        body: [
          'Press Ctrl+Shift+E or click [New Connection] in the top bar to open Quick SSH Connect.',
          'Enter `user@192.168.0.1` or `user@192.168.0.1:2222`, then enter your password on the next step to connect immediately without saving a bookmark or remembering plaintext passwords.',
          'Use the Bookmark button in the pane header (Ctrl+Shift+D) to save an active session with an interactive file-explorer folder picker.',
          'Changing character encoding (UTF-8, EUC-KR, Shift_JIS, etc.) in a bookmark-backed pane automatically updates and locks that encoding onto the bookmark.',
        ],
        tips: [
          'Use the Export Log button in each terminal header to download the full scrollback output as a `.log` file.',
        ],
      },
      {
        heading: 'Supported Protocols',
        body: [
          'Local PTY: Windows (PowerShell/CMD), macOS (Zsh), Linux (Bash) or custom shell and working directory.',
          'SSH: Password and Private Key (optional passphrase) authentication with keepalive.',
          'Serial: Auto-enumerates COM / ttyUSB ports with configurable baud rate.',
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
      'Arrange up to 2×2 split panes per tab, configure mouse copy/paste, and broadcast commands across sessions.',
    blocks: [
      {
        heading: 'Drag-to-Split (Up to 2×2) & Mouse Interaction',
        body: [
          'Drag any tab, terminal header, or bookmark onto another pane edge (left/right/top/bottom) to split, or drop in the center to swap. Drop a pane header onto the top tab bar to detach into a new tab.',
          'Mouse Interaction (configurable in Terminal Settings -> General): Auto-copy selected text on drag release, and right-click to paste from the clipboard.',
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
          'Right-click folders or empty space in Session Bookmarks to add nested folders/sessions, drag to reorder, or export/import JSON backups.',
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
      'Browse, upload (drag & drop), download, create directories, and delete remote files over your active SSH session.',
    blocks: [
      {
        heading: 'Drag & Drop File Transfer',
        body: [
          'Focus any connected SSH pane and open the SFTP Explorer (Ctrl+Shift+S). Drag files into the explorer to upload directly to the current remote path.',
        ],
      },
    ],
  },
  {
    id: 'customization',
    title: '6. Terminal Settings & Templates',
    badge: 'Customization',
    summary:
      'Tabbed Terminal Settings for Language, OS System Fonts, Font Size, Mouse Interaction, Color Templates, and Security.',
    blocks: [
      {
        heading: 'General, Colors, and Security Tabs',
        body: [
          'General: Choose UI Language (English / 한국어), select from installed OS system fonts, enter or pick Font Size, toggle Ligatures/Cursor Blink, configure Mouse Interaction (Copy on Select / Right-Click Paste), and set Session Close behavior.',
          'Colors: Choose from 4 built-in Color Templates (GitHub Light, Pure White, Tokyo Night, Dracula) or create up to 4 Custom Templates. Preview changes live and click [Save & Apply] to commit.',
          'Security: Configure startup Master Password lock or reset saved sessions. Use [Reset Defaults] in the footer anytime to restore default terminal settings.',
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
          'Ctrl+Tab / Ctrl+Shift+Tab : Next / Previous Tab',
          'Ctrl+B / Ctrl+J / Ctrl+Alt+B : Toggle Left / Bottom / Right Panel',
          'Ctrl+Shift+B / M / S : Toggle Bookmarks / Broadcast / SFTP',
          'Ctrl+Shift+T : New Local Terminal Tab',
          'Ctrl+Shift+E : Quick SSH Connect',
          'Ctrl+Shift+D : Save Current Session to Bookmarks',
          'Ctrl+Shift+F : Search Terminal Output',
          'Ctrl+, : Open Terminal Settings',
        ],
        tips: [
          'Closing the application while sessions are connected displays a confirmation popup to prevent accidental disconnection.',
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
      'Ptyloom은 Rust 코어 엔진과 Tauri v2 기반으로 동작하는 크로스 플랫폼 멀티 프로토콜 데스크톱 터미널입니다.',
    blocks: [
      {
        heading: '네이티브 데스크톱 아키텍처 & 세션 복원',
        body: [
          'Tauri v2 Binary IPC Channel을 통해 OS와 직접 통신하며, 자격 증명 마스터 키는 OS 키체인에 안전하게 보관됩니다.',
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
        heading: '간편 SSH 연결 및 인코딩 고정',
        body: [
          'Ctrl+Shift+E 또는 상단의 [새 연결] 버튼을 눌러 `user@host` 또는 `user@host:port` 형식으로 입력하고 비밀번호를 입력하면 즉시 연결됩니다(보안을 위해 비밀번호 기억 옵션은 제공되지 않습니다).',
          '연결 후 터미널 헤더의 북마크 저장 버튼(Ctrl+Shift+D)을 누르면 폴더 탐색기 UI를 통해 원하는 폴더에 쉽게 저장할 수 있습니다.',
          '북마크로 연 터미널 헤더에서 문자 인코딩(UTF-8, EUC-KR 등)을 변경하면 해당 북마크의 인코딩 설정도 자동으로 업데이트되어 고정됩니다.',
        ],
        tips: [
          '각 터미널 헤더의 로그 내보내기 버튼을 클릭하면 현재 터미널 출력 내용을 `.log` 파일로 다운로드할 수 있습니다.',
        ],
      },
      {
        heading: '지원 프로토콜',
        body: [
          'Local PTY: Windows(PowerShell/CMD), macOS(Zsh), Linux(Bash) 기본 쉘 또는 사용자 지정 쉘/작업 폴더.',
          'SSH: 비밀번호 및 개인키(Passphrase 포함) 인증과 Keepalive 지원.',
          'Serial: 연결된 COM / ttyUSB 포트를 자동 열거하고 Baud Rate를 지정해 접속.',
          'Telnet: RFC 854 IAC 협상 및 NAWS 창 크기 동기화 지원.',
        ],
      },
    ],
  },
  {
    id: 'tabs-splits-broadcast',
    title: '3. 화면 분할 · 마우스 인터랙션 · Broadcast',
    badge: '워크스페이스',
    summary: '최대 2×2 화면 분할, 드래그 자동 복사/우클릭 붙여넣기, 하단 Broadcast를 지원합니다.',
    blocks: [
      {
        heading: '드래그 자동 분할 및 마우스 인터랙션',
        body: [
          '탭이나 터미널 헤더, 북마크를 드래그해 다른 패인 가장자리에 놓으면 최대 2×2로 분할됩니다.',
          '터미널 설정 → 일반 탭의 [마우스 인터랙션]에서 드래그 선택 시 자동 복사 및 우클릭 붙여넣기를 각각 ON/OFF 할 수 있습니다.',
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
          '저장 폴더 선택 시 파일 탐색기 형태의 검색 가능한 트리 UI를 통해 빠르게 폴더를 지정할 수 있습니다.',
          'OS 기본 키체인에는 256-bit 마스터 키 단 1개만 보관되고, 저장된 비밀번호는 AES-256-GCM으로 암호화되어 SQLite에 저장됩니다.',
        ],
      },
    ],
  },
  {
    id: 'sftp-explorer',
    title: '5. SFTP 파일 탐색기',
    badge: '파일 전송',
    summary: 'SSH 접속 중 재인증 없이 SFTP 탐색기를 열어 파일을 주고받을 수 있습니다.',
    blocks: [
      {
        heading: '드래그 앤 드롭 파일 전송',
        body: [
          'SSH 패인이 포커스된 상태에서 SFTP 탐색기(Ctrl+Shift+S)를 열고 로컬 PC의 파일을 드래그 앤 드롭하면 즉시 업로드됩니다.',
        ],
      },
    ],
  },
  {
    id: 'customization',
    title: '6. 터미널 설정 & 색깔 템플릿',
    badge: '커스터마이징',
    summary: '일반 / 색깔 / 보안 탭으로 구분된 터미널 설정에서 OS 폰트, 커스텀 템플릿, 초기화를 관리합니다.',
    blocks: [
      {
        heading: '일반 · 색깔 · 보안 탭 및 커스텀 템플릿',
        body: [
          '일반 탭: 언어(English / 한국어), OS 설치 폰트 목록 선택 및 검색, 폰트 크기 직접 입력/드롭다운 선택, 마우스 인터랙션(드래그 자동 복사/우클릭 붙여넣기), 세션 종료 동작을 설정합니다.',
          '색깔 탭: 기본 4종 템플릿(GitHub Light, Pure White, Tokyo Night, Dracula)과 최대 4개의 커스텀 색깔 템플릿을 관리합니다. 미리보기 화면으로 확인한 뒤 [저장 및 적용] 버튼을 눌러야 실제 화면에 반영됩니다.',
          '보안 탭 & 초기화: 마스터 패스워드 잠금 및 저장된 세션 초기화, 하단 [설정 초기화] 버튼으로 터미널 설정 기본값 복원을 지원합니다.',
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
          'Ctrl+Tab / Ctrl+Shift+Tab : 다음 / 이전 세션 탭 순환 이동',
          'Ctrl+B / Ctrl+J / Ctrl+Alt+B : 좌측 / 하단 / 우측 패널 토글',
          'Ctrl+Shift+B / M / S : 세션 북마크 / Broadcast / SFTP 탐색기 뷰 토글',
          'Ctrl+Shift+T : 새 로컬 터미널 탭',
          'Ctrl+Shift+E : 간편 SSH 연결 (user@host)',
          'Ctrl+Shift+D : 현재 세션을 북마크에 저장',
          'Ctrl+Shift+F : 터미널 내 검색 바 열기',
          'Ctrl+, : 터미널 설정 열기',
        ],
        tips: [
          '세션이 연결된 상태에서 창 닫기(X)를 누르면 전체 세션을 닫고 종료할지 확인 팝업이 표시됩니다.',
        ],
      },
    ],
  },
];

export function getManualSections(language: AppLanguage): ManualSection[] {
  return language === 'ko' ? KO_MANUAL_SECTIONS : EN_MANUAL_SECTIONS;
}

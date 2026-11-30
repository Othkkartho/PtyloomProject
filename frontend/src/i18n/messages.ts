import type { AppLanguage } from '../types';

export const EN_MESSAGES = {
  // Common
  cancel: 'Cancel',
  close: 'Close',
  confirm: 'Confirm',
  delete: 'Delete',
  save: 'Save',
  saveAndApply: 'Save & Apply',
  edit: 'Edit',
  back: 'Back',
  next: 'Next',
  ok: 'OK',
  on: 'ON',
  off: 'OFF',
  root: '(Root)',
  loading: 'Loading...',
  error: 'Error',
  connecting: 'Connecting...',
  closed: 'Closed',

  // TopBar
  newLocalTabTooltip: 'New Local Terminal Tab (Ctrl+Shift+T)',
  tabDragTooltip: 'Drag onto another terminal pane to split (up to 2×2)',
  closeTabTooltip: 'Close Tab',
  quickSshBtn: 'New Connection',
  quickSshTooltip: 'Quick SSH Connect (Ctrl+Shift+E)',
  layoutToggleAria: 'Toggle panel layout',
  toggleLeftSidebarTooltip: 'Toggle Left Sidebar (Ctrl+B)',
  toggleBottomPanelTooltip: 'Toggle Bottom Panel (Ctrl+J)',
  toggleRightSidebarTooltip: 'Toggle Right Sidebar (Ctrl+Alt+B)',
  settingsTooltip: 'Terminal Settings (Ctrl+,)',
  manualBtn: 'Manual',
  manualTooltip: 'User Manual (F1)',

  // App Empty State
  noOpenSessions: 'No open terminal sessions.',
  openNewLocalTerminal: 'New Local Terminal (Ctrl+Shift+T)',
  openQuickSsh: 'Quick SSH Connect (Ctrl+Shift+E)',
  openUserManualBtn: 'User Manual (F1)',

  // Activity Bar & Dock Views
  viewBookmarks: 'Session Bookmarks',
  viewBroadcast: 'Broadcast Input',
  viewSftp: 'SFTP Explorer',
  resizeSidePanelTooltip: 'Drag to resize panel width',
  resizeBottomPanelTooltip: 'Drag to resize bottom panel height',

  // Terminal Pane
  paneDragTooltip:
    'Drag header onto another pane to split (up to 2×2), or drop on tab bar to detach',
  paneEncodingTooltip: 'Session character encoding',
  saveBookmarkTooltip: 'Save current session to bookmarks (Ctrl+Shift+D)',
  exportLogTooltip: 'Export terminal output log (.log)',
  searchTooltip: 'Search (Ctrl+Shift+F)',
  closePaneTooltip: 'Close Pane',
  searchPlaceholder: 'Search terminal output...',
  searchPrev: 'Prev',
  searchNext: 'Next',
  zoneLeft: 'Split Left',
  zoneRight: 'Split Right',
  zoneTop: 'Split Top',
  zoneBottom: 'Split Bottom',
  zoneCenter: 'Swap Panes',
  splitNotAllowed: 'Cannot split here',
  maxSplitReason: 'Max 2×2 split limit',
  reconnectRequiredNotice:
    'Session restored. Enter password to reconnect to {target}.',
  reconnectBtn: 'Reconnect',

  // Sidebar (Bookmarks)
  exportBookmarksTooltip: 'Export Bookmarks',
  importBookmarksTooltip: 'Import Bookmarks',
  addRootFolderTooltip: 'Add folder at root',
  addNewBookmarkTooltip: 'New Bookmark / Connection',
  searchBookmarksPlaceholder: 'Search host or name...',
  noBookmarksHint:
    'No saved bookmarks yet. Use the toolbar buttons or right-click empty space to add folders or sessions.',
  promptSubfolderName: 'Enter subfolder name:',
  promptFolderName: 'Enter folder name:',
  addSubfolderTooltip: 'Add subfolder here',
  addSessionInFolderTooltip: 'Add session to this folder',
  deleteFolderTooltip: 'Delete Folder',
  contextFolderPrefix: 'Folder: {name}',
  contextSessionPrefix: 'Session: {name}',
  editSession: 'Edit Session',
  deleteSession: 'Delete Session',
  contextRootTitle: 'Root',
  addFolderAtRoot: 'Add Folder at Root',
  addSessionAtRoot: 'Add Session at Root',

  // Broadcast Drawer
  broadcastAll: 'Broadcast All Sessions',
  broadcastVisible: 'Broadcast Visible Panes Only',
  broadcastSelected: 'Focused Session Only',
  currentFocusLabel: 'Focused: {title}',
  none: 'None',
  broadcastTargetCount: 'Targets: {count}',
  broadcastPlaceholder:
    'Type command and press Enter to send to selected targets (Shift+Enter: newline, ↑/↓: history)',
  sendBtn: 'Send',
  ctrlCTooltip: 'Send Ctrl+C interrupt to target sessions',
  broadcastNoTarget: 'No target sessions available.',
  broadcastSentCount: 'Sent to {count} session(s)',
  broadcastCtrlCSentCount: 'Sent Ctrl+C to {count} session(s)',

  // SFTP Drawer
  sftpSelectSshHint: 'Select an active SSH session to open the SFTP explorer.',
  sftpParentTooltip: 'Parent Folder',
  sftpRefreshTooltip: 'Refresh',
  sftpNewFolderTooltip: 'New Folder',
  sftpUploadTooltip: 'Upload Files (or Drag & Drop)',
  sftpUploadBtn: 'Upload',
  sftpPromptMkdir: 'Enter new directory name:',
  sftpColName: 'Name',
  sftpColSize: 'Size',
  sftpColActions: 'Actions',
  sftpDownloadTooltip: 'Download',

  // Quick Connect / Bookmark Modal
  modalEditBookmark: 'Edit Bookmark',
  modalSaveCurrentSession: 'Save Current Session to Bookmarks',
  modalNewConnection: 'New Connection / Session',
  closeEscTooltip: 'Close (Esc)',
  fieldProtocol: 'Protocol',
  protoSshSftp: 'SSH / SFTP',
  protoLocalPty: 'Local PTY (Shell)',
  protoSerial: 'Serial (COM / ttyUSB)',
  protoTelnet: 'Telnet',
  fieldSessionName: 'Session Name',
  sessionNamePlaceholder: 'Auto-generated if empty (e.g. user@host)',
  fieldSaveFolder: 'Folder',
  searchFolderPlaceholder: 'Search folders...',
  noMatchingFolders: 'No matching folders',
  fieldEncoding: 'Encoding',
  fieldHost: 'Host (IP / Domain)',
  fieldPort: 'Port',
  fieldUsername: 'Username',
  fieldAuthMethod: 'Authentication',
  authPassword: 'Password',
  authPrivateKey: 'SSH Private Key',
  fieldPrivateKeyPath: 'Private Key Path',
  passwordLabelSaveFromPane: 'Password (re-enter to save securely)',
  passwordLabelEncrypted: 'Password (encrypted with AES-256-GCM)',
  passwordLabelPassphrase: 'Key Passphrase (optional)',
  passwordPlaceholderKeep: 'Leave blank to keep existing password',
  passwordPlaceholderReenter: 'Re-enter password',
  fieldShellPath: 'Shell Executable (optional)',
  shellPlaceholder: 'powershell.exe / /bin/zsh',
  fieldWorkingDir: 'Working Directory (optional)',
  cwdPlaceholder: 'e.g. D:\\workspace or /home/user',
  fieldSerialPort: 'Serial Port',
  serialPortPlaceholder: 'COM3 or /dev/ttyUSB0',
  fieldBaudRate: 'Baud Rate',
  saveToBookmarksCheckbox:
    'Save to Session Bookmarks (verifies connectivity before saving)',
  saveOnlyBtn: 'Save Only',
  connectBtn: 'Connect',
  checkingConnectionBtn: 'Checking...',
  errEnterHost: 'Please enter a host (IP or domain).',
  errEnterSerialPort: 'Please enter a serial port.',
  errDuplicateSessionName:
    'A session named "{name}" already exists. Please choose another name.',
  errConnectionFailed: 'Connection failed: {msg}',
  forceSaveTitle: 'Connection failed. Save anyway?',
  forceSaveBody:
    'Could not connect to session "{name}". Do you still want to save this bookmark?',
  forceSaveConfirmBtn: 'Save Anyway',

  // Quick SSH Password Modal
  quickSshTitle: 'Quick SSH Connect',
  quickSshPlaceholder: 'test@192.168.0.1 or test@192.168.0.1:2222',
  quickSshInvalidTarget:
    'Enter target in format: user@192.168.0.1 or user@192.168.0.1:2222',
  quickSshNoBookmarkHint: 'Connect immediately without saving a bookmark',
  passwordPromptPlaceholder: 'Password for {target}',

  // Confirm Close Modal
  confirmCloseTitle: 'Confirm Close',
  confirmCloseTabMsg:
    'Close tab "{title}" ({count} pane(s)) and terminate active sessions?',
  confirmClosePaneMsg: 'Close session "{title}"?',
  confirmCloseAppTitle: 'Confirm Exit',
  confirmCloseAppMsg:
    'There are {sessions} active session(s) across {tabs} tab(s). Close all sessions and exit Ptyloom?',
  confirmCloseAppBtn: 'Close All & Exit',

  // Confirm Delete Modal
  confirmDeleteTitle: 'Confirm Delete',
  confirmDeleteBookmarkMsg:
    'Delete bookmark "{name}"? Any stored password/credentials will also be permanently deleted.',
  confirmDeleteFolderMsg: 'Delete folder "{name}"?',
  confirmDeleteFolderChildrenHint:
    '{count} item(s) inside this folder will be moved to the parent folder (or root).',
  confirmDeleteSftpMsg: 'Delete remote {kind} "{name}"?',
  remoteFolder: 'folder',
  remoteFile: 'file',

  // Bookmark Transfer Modal
  transferModalTitle: 'Export / Import Session Bookmarks',
  exportTab: 'Export',
  importTab: 'Import',
  exportDesc: 'Back up your folder tree and session bookmarks to a JSON file.',
  includeSecretsLabel:
    'Include passwords / passphrases in export (local backup only)',
  includeSecretsWarning:
    'Passwords will be written in plaintext JSON. Store and share the exported file carefully.',
  importModeLabel: 'Import Mode',
  importModeMerge: 'Merge with existing bookmarks',
  importModeReplace: 'Replace all existing bookmarks',
  transferDropzoneHint: 'Click here or drag & drop a JSON file',
  transferParsedSummary:
    '{fileName} — {folders} folder(s), {bookmarks} bookmark(s)',
  exportDoneMsg:
    'Exported {folders} folder(s) and {bookmarks} bookmark(s).',
  importDoneMsg:
    'Imported {folders} folder(s) and {bookmarks} bookmark(s).',
  invalidBookmarkJsonErr: 'Not a valid Ptyloom bookmark JSON file.',
  exportDownloadBtn: 'Download JSON File',
  importExecuteBtn: 'Run Import',

  // Master Password Lock Screen
  lockScreenTitle: 'Ptyloom Locked',
  lockScreenDesc: 'Enter your master password to unlock the application.',
  lockScreenPlaceholder: 'Enter master password',
  lockScreenChecking: 'Verifying...',
  lockScreenUnlockBtn: 'Unlock',
  lockScreenWrongPw: 'Incorrect master password.',

  // Settings Modal (Tabbed + Standardized Terminology)
  settingsTitle: 'Terminal Settings',
  tabGeneral: 'General',
  tabColors: 'Colors',
  tabSecurity: 'Security',

  // Settings - General
  fieldLanguage: 'Language',
  langEn: 'English',
  langKo: '한국어 (Korean)',
  fieldFont: 'Font',
  fontSearchPlaceholder: 'Filter installed system fonts...',
  loadingFonts: 'Scanning OS system fonts...',
  noMatchingFonts: 'No matching system fonts found',
  fieldFontSize: 'Font Size (px)',
  fontSizePresetLabel: 'Preset',
  fieldCursorStyle: 'Cursor Style',
  fieldScrollback: 'Scrollback Buffer (Lines)',
  fieldCloseBehavior: 'Behavior on Session Close',
  closeBehaviorImmediate: 'Close immediately',
  closeBehaviorAsk: 'Ask before closing active session',
  optLigatures: 'Enable Font Ligatures',
  optCursorBlink: 'Cursor Blink',
  mouseInteractionTitle: 'Mouse Interaction',
  optCopyOnSelect: 'Auto-copy text on drag selection',
  optCopyOnSelectHint: 'Automatically copies selected terminal text to clipboard.',
  optRightClickPaste: 'Paste on right-click',
  optRightClickPasteHint:
    'Right-clicking inside a terminal pastes text from the clipboard.',

  // Settings - Colors
  fieldColorTemplates: 'Color Templates',
  builtInTemplatesLabel: 'Built-in Templates',
  customTemplatesLabel: 'Custom Templates ({count} / 4)',
  newCustomTemplateBtn: 'New Template',
  customTemplateLimitReached: 'Maximum 4 custom templates reached',
  previewLabel: 'Live Preview (click "Save & Apply" to apply)',
  previewPendingNotice: 'Previewing "{name}" — click "Save & Apply" to apply.',
  customTemplateEditTooltip: 'Edit template',
  customTemplateDeleteTooltip: 'Delete template',
  customTemplateModalNew: 'New Custom Color Template',
  customTemplateModalEdit: 'Edit Custom Color Template',
  customTemplateNameLabel: 'Template Name',
  customTemplateNamePlaceholder: 'e.g. My Midnight Blue',
  customTemplateBaseLabel: 'Start from Preset',
  customTemplateLightMode: 'Light UI Theme',
  customTemplateUiColors: 'Interface Colors',
  customTemplateTermColors: 'Terminal & ANSI Colors',
  colorBgBase: 'Base Background',
  colorBgSurface: 'Surface',
  colorBgElevated: 'Elevated / Panel',
  colorBorder: 'Border',
  colorTextPrimary: 'Primary Text',
  colorTextMuted: 'Muted Text',
  colorAccent: 'Accent',
  colorTermBg: 'Terminal Bg',
  colorTermFg: 'Terminal Fg',
  colorCursor: 'Cursor',
  colorSelection: 'Selection',
  colorRed: 'Red',
  colorGreen: 'Green',
  colorYellow: 'Yellow',
  colorBlue: 'Blue',
  colorMagenta: 'Magenta',
  colorCyan: 'Cyan',
  errTemplateNameRequired: 'Please enter a template name.',

  // Settings - Security
  masterPwLabel: 'Require Master Password on Startup',
  statusEnabled: 'Enabled',
  statusDisabledDefault: 'Disabled (Default)',
  changeMasterPwBtn: 'Change Password',
  currentMasterPwLabel: 'Current Master Password',
  newMasterPwLabel: 'New Master Password',
  confirmNewMasterPwLabel: 'Confirm New Master Password',
  applyMasterPwBtn: 'Apply Master Password',
  savingBtn: 'Saving...',
  processingBtn: 'Processing...',
  disableMasterPwHint: 'Enter your current master password to disable lock',
  disableMasterPwBtn: 'Disable Lock',
  errEnterNewMasterPw: 'Please enter a new master password.',
  errMasterPwMismatch: 'New master passwords do not match.',
  errEnterCurrentMasterPw: 'Please enter your current master password.',
  msgMasterPwChanged: 'Master password has been changed.',
  msgMasterPwEnabled:
    'Master password enabled. Lock screen will appear on next launch.',
  msgMasterPwDisabled: 'Master password lock has been disabled.',

  dangerResetTitle: 'Reset Saved Sessions',
  dangerResetDesc:
    'Permanently deletes all saved session bookmarks, folders, and encrypted credentials from SQLite.',
  dangerResetBtn: 'Reset Sessions',
  dangerResetConfirmTitle: 'Reset all saved sessions?',
  dangerResetConfirmBody:
    'All saved bookmarks, folders, and stored passwords will be permanently deleted. Type {word} below to confirm.',
  dangerResetKeyword: 'RESET',
  dangerResetDone:
    'All saved sessions (folders, bookmarks, credentials) have been reset.',
  resettingBtn: 'Resetting...',

  // Settings - Reset Defaults
  resetDefaultsBtn: 'Reset Defaults',
  resetDefaultsConfirmTitle: 'Reset terminal settings to defaults?',
  resetDefaultsConfirmBody:
    'Language, font, font size, cursor, mouse interaction, and color template selection will be restored to default values. Custom templates and master password settings are preserved.',
  resetDefaultsDoneMsg: 'Terminal settings have been restored to defaults.',

  // User Manual
  manualModalTitle: 'Ptyloom User Manual',
  manualSearchPlaceholder: 'Search manual...',
} as const;

export type MessageKey = keyof typeof EN_MESSAGES;

export const KO_MESSAGES: Record<MessageKey, string> = {
  // Common
  cancel: '취소',
  close: '닫기',
  confirm: '확인',
  delete: '삭제',
  save: '저장',
  saveAndApply: '저장 및 적용',
  edit: '편집',
  back: '뒤로',
  next: '다음',
  ok: '확인',
  on: 'ON',
  off: 'OFF',
  root: '(루트)',
  loading: '불러오는 중...',
  error: '오류',
  connecting: '연결 중...',
  closed: '종료됨',

  // TopBar
  newLocalTabTooltip: '새 로컬 터미널 탭 (Ctrl+Shift+T)',
  tabDragTooltip: '드래그하여 다른 창에 놓으면 2×2 분할됩니다',
  closeTabTooltip: '탭 닫기',
  quickSshBtn: '새 연결',
  quickSshTooltip: '간편 SSH 연결 (Ctrl+Shift+E)',
  layoutToggleAria: '패널 레이아웃 토글',
  toggleLeftSidebarTooltip: '좌측 사이드바 토글 (Ctrl+B)',
  toggleBottomPanelTooltip: '하단 패널 토글 (Ctrl+J)',
  toggleRightSidebarTooltip: '우측 사이드바 토글 (Ctrl+Alt+B)',
  settingsTooltip: '터미널 설정 (Ctrl+,)',
  manualBtn: '매뉴얼',
  manualTooltip: '사용자 매뉴얼 (F1)',

  // App Empty State
  noOpenSessions: '열려 있는 터미널 세션이 없습니다.',
  openNewLocalTerminal: '새 로컬 터미널 (Ctrl+Shift+T)',
  openQuickSsh: '간편 SSH 연결 (Ctrl+Shift+E)',
  openUserManualBtn: '사용자 매뉴얼 (F1)',

  // Activity Bar & Dock Views
  viewBookmarks: '세션 북마크',
  viewBroadcast: 'Broadcast 입력',
  viewSftp: 'SFTP 탐색기',
  resizeSidePanelTooltip: '드래그하여 패널 너비 조절',
  resizeBottomPanelTooltip: '드래그하여 하단 창 높이 조절',

  // Terminal Pane
  paneDragTooltip:
    '헤더를 드래그해 다른 쉘에 놓으면 자동 분할(최대 2×2), 탭 바에 놓으면 새 탭 분리',
  paneEncodingTooltip: '세션 문자 인코딩 (변경 시 북마크에도 자동 고정)',
  saveBookmarkTooltip: '현재 세션을 북마크에 저장 (Ctrl+Shift+D)',
  exportLogTooltip: '터미널 출력 로그 내보내기 (.log)',
  searchTooltip: '검색 (Ctrl+Shift+F)',
  closePaneTooltip: '패인 닫기',
  searchPlaceholder: '터미널 출력 검색...',
  searchPrev: '이전',
  searchNext: '다음',
  zoneLeft: '좌측 분할',
  zoneRight: '우측 분할',
  zoneTop: '상단 분할',
  zoneBottom: '하단 분할',
  zoneCenter: '위치 교환',
  splitNotAllowed: '분할 불가',
  maxSplitReason: '최대 2×2 분할 제한',
  reconnectRequiredNotice:
    '이전 세션이 복원되었습니다. {target} 연결을 위해 비밀번호를 입력하세요.',
  reconnectBtn: '다시 연결',

  // Sidebar (Bookmarks)
  exportBookmarksTooltip: '북마크 내보내기 (Export)',
  importBookmarksTooltip: '북마크 가져오기 (Import)',
  addRootFolderTooltip: '루트에 폴더 추가',
  addNewBookmarkTooltip: '새 북마크 / 연결',
  searchBookmarksPlaceholder: '호스트, 이름 검색...',
  noBookmarksHint:
    '저장된 북마크가 없습니다. 상단 버튼이나 빈 공간 우클릭으로 폴더·세션을 추가하세요.',
  promptSubfolderName: '하위 폴더 이름을 입력하세요:',
  promptFolderName: '새 폴더 이름을 입력하세요:',
  addSubfolderTooltip: '이 폴더에 하위 폴더 추가',
  addSessionInFolderTooltip: '이 폴더에 세션 추가',
  deleteFolderTooltip: '폴더 삭제',
  contextFolderPrefix: '폴더: {name}',
  contextSessionPrefix: '세션: {name}',
  editSession: '세션 편집',
  deleteSession: '세션 삭제',
  contextRootTitle: '루트 (Root)',
  addFolderAtRoot: '루트에 폴더 추가',
  addSessionAtRoot: '루트에 세션 추가',

  // Broadcast Drawer
  broadcastAll: '전체 세션 Broadcast',
  broadcastVisible: '현재 화면 세션만 Broadcast',
  broadcastSelected: '선택된 세션만 실행',
  currentFocusLabel: '현재 포커스: {title}',
  none: '없음',
  broadcastTargetCount: '전송 대상: {count}개',
  broadcastPlaceholder:
    '여기에 명령어를 입력하고 Enter를 누르면 선택한 방식대로 전송됩니다 (Shift+Enter: 줄바꿈, ↑/↓: 히스토리)',
  sendBtn: '전송',
  ctrlCTooltip: '대상 세션들에 Ctrl+C 인터럽트 전송',
  broadcastNoTarget: '전송할 대상 세션이 없습니다.',
  broadcastSentCount: '{count}개 세션에 전송됨',
  broadcastCtrlCSentCount: '{count}개 세션에 Ctrl+C 전송됨',

  // SFTP Drawer
  sftpSelectSshHint: 'SSH 세션을 선택하면 SFTP가 자동으로 연결됩니다.',
  sftpParentTooltip: '상위 폴더',
  sftpRefreshTooltip: '새로고침',
  sftpNewFolderTooltip: '새 폴더',
  sftpUploadTooltip: '파일 업로드 (또는 드래그 앤 드롭)',
  sftpUploadBtn: '업로드',
  sftpPromptMkdir: '생성할 디렉토리 이름:',
  sftpColName: '이름',
  sftpColSize: '크기',
  sftpColActions: '작업',
  sftpDownloadTooltip: '다운로드',

  // Quick Connect / Bookmark Modal
  modalEditBookmark: '북마크 편집',
  modalSaveCurrentSession: '현재 세션을 북마크에 저장',
  modalNewConnection: '새 연결 / 세션 생성',
  closeEscTooltip: '닫기 (Esc)',
  fieldProtocol: '프로토콜',
  protoSshSftp: 'SSH / SFTP',
  protoLocalPty: 'Local PTY (Shell)',
  protoSerial: 'Serial (COM / ttyUSB)',
  protoTelnet: 'Telnet',
  fieldSessionName: '세션 이름',
  sessionNamePlaceholder: '비우면 user@host 자동 지정',
  fieldSaveFolder: '저장 폴더',
  searchFolderPlaceholder: '폴더 검색...',
  noMatchingFolders: '일치하는 폴더가 없습니다',
  fieldEncoding: '인코딩 (Encoding)',
  fieldHost: '호스트 (IP / 도메인)',
  fieldPort: '포트',
  fieldUsername: '사용자명',
  fieldAuthMethod: '인증 방식',
  authPassword: '비밀번호',
  authPrivateKey: 'SSH 개인키',
  fieldPrivateKeyPath: '개인키 경로',
  passwordLabelSaveFromPane:
    '비밀번호 (저장을 위해 비밀번호를 다시 입력해 주세요)',
  passwordLabelEncrypted: '비밀번호 (AES-256-GCM 암호화 저장)',
  passwordLabelPassphrase: '개인키 Passphrase (선택)',
  passwordPlaceholderKeep: '변경 시에만 입력',
  passwordPlaceholderReenter: '비밀번호를 다시 입력하세요',
  fieldShellPath: '쉘 실행 경로 (비우면 기본 쉘)',
  shellPlaceholder: 'powershell.exe / /bin/zsh',
  fieldWorkingDir: '시작 디렉토리 (선택)',
  cwdPlaceholder: '예: D:\\workspace',
  fieldSerialPort: '시리얼 포트',
  serialPortPlaceholder: 'COM3 또는 /dev/ttyUSB0',
  fieldBaudRate: 'Baud Rate',
  saveToBookmarksCheckbox:
    '세션 북마크에 저장 (저장 전 연결 가능 여부를 확인합니다)',
  saveOnlyBtn: '저장만 하기',
  connectBtn: '연결',
  checkingConnectionBtn: '연결 확인 중...',
  errEnterHost: '호스트(IP 또는 도메인)를 입력해 주세요.',
  errEnterSerialPort: '시리얼 포트를 입력해 주세요.',
  errDuplicateSessionName:
    '이미 "{name}" 이름의 세션이 존재합니다. 다른 이름을 입력해 주세요.',
  errConnectionFailed: '연결되지 않습니다: {msg}',
  forceSaveTitle: '연결되지 않습니다. 그래도 저장하시겠습니까?',
  forceSaveBody:
    '세션 "{name}" 연결 확인 중 오류가 발생했습니다. 그래도 북마크에 저장하시겠습니까?',
  forceSaveConfirmBtn: '그래도 저장',

  // Quick SSH Password Modal
  quickSshTitle: '간편 SSH 연결',
  quickSshPlaceholder: 'test@192.168.0.1 또는 test@192.168.0.1:2222',
  quickSshInvalidTarget:
    '예: test@192.168.0.1 또는 test@192.168.0.1:2222 형식으로 입력하세요.',
  quickSshNoBookmarkHint: '북마크 저장 없이 즉시 연결',
  passwordPromptPlaceholder: 'Password for {target}',

  // Confirm Close Modal
  confirmCloseTitle: '세션 종료 확인',
  confirmCloseTabMsg:
    '"{title}" 탭({count}개 패인)의 연결을 종료하시겠습니까?',
  confirmClosePaneMsg: '"{title}" 세션을 종료하시겠습니까?',
  confirmCloseAppTitle: '프로그램 종료 확인',
  confirmCloseAppMsg:
    '현재 {tabs}개 탭에 {sessions}개의 연결된 세션이 있습니다. 전체 세션을 닫고 종료하시겠습니까?',
  confirmCloseAppBtn: '전체 세션 닫고 종료',

  // Confirm Delete Modal
  confirmDeleteTitle: '삭제 확인',
  confirmDeleteBookmarkMsg:
    '"{name}" 북마크를 정말 삭제하시겠습니까? 저장된 비밀번호·자격 증명도 함께 삭제됩니다.',
  confirmDeleteFolderMsg: '"{name}" 폴더를 정말 삭제하시겠습니까?',
  confirmDeleteFolderChildrenHint:
    '폴더 안의 {count}개 항목은 상위 폴더(또는 루트)로 이동됩니다.',
  confirmDeleteSftpMsg: '원격 {kind} "{name}"을(를) 정말 삭제하시겠습니까?',
  remoteFolder: '폴더',
  remoteFile: '파일',

  // Bookmark Transfer Modal
  transferModalTitle: '세션 북마크 가져오기 / 내보내기',
  exportTab: '내보내기 (Export)',
  importTab: '가져오기 (Import)',
  exportDesc: '폴더 구조와 세션 북마크 설정을 JSON 파일로 백업합니다.',
  includeSecretsLabel:
    '비밀번호 / 패스프레이즈 포함하여 내보내기 (로컬 백업 전용)',
  includeSecretsWarning:
    '비밀번호가 평문 JSON으로 포함되므로 파일 보관 및 공유에 주의하세요.',
  importModeLabel: '가져오기 방식',
  importModeMerge: '기존 북마크와 병합 (Merge)',
  importModeReplace: '기존 북마크 모두 덮어쓰기 (Replace)',
  transferDropzoneHint:
    '여기를 클릭하거나 JSON 파일을 드래그하여 놓으세요',
  transferParsedSummary:
    '{fileName} — 폴더 {folders}개, 북마크 {bookmarks}개',
  exportDoneMsg:
    '내보내기 완료: 폴더 {folders}개, 북마크 {bookmarks}개',
  importDoneMsg:
    '가져오기 완료: 폴더 {folders}개, 북마크 {bookmarks}개',
  invalidBookmarkJsonErr: '올바른 Ptyloom 북마크 JSON 형식이 아닙니다.',
  exportDownloadBtn: 'JSON 파일 다운로드',
  importExecuteBtn: '가져오기 실행',

  // Master Password Lock Screen
  lockScreenTitle: 'Ptyloom 잠금',
  lockScreenDesc: '프로그램을 사용하려면 마스터 패스워드를 입력해 주세요.',
  lockScreenPlaceholder: '마스터 패스워드 입력',
  lockScreenChecking: '확인 중...',
  lockScreenUnlockBtn: '잠금 해제',
  lockScreenWrongPw: '마스터 패스워드가 올바르지 않습니다.',

  // Settings Modal (Tabbed + Standardized Terminology)
  settingsTitle: '터미널 설정',
  tabGeneral: '일반',
  tabColors: '색깔',
  tabSecurity: '보안',

  // Settings - General
  fieldLanguage: '언어 (Language)',
  langEn: 'English',
  langKo: '한국어',
  fieldFont: '폰트 (OS 설치 폰트)',
  fontSearchPlaceholder: '시스템 폰트 검색...',
  loadingFonts: 'OS 설치 폰트 목록을 불러오는 중...',
  noMatchingFonts: '일치하는 시스템 폰트가 없습니다',
  fieldFontSize: '폰트 크기 (px)',
  fontSizePresetLabel: '프리셋 선택',
  fieldCursorStyle: '커서 스타일',
  fieldScrollback: '스크롤백 버퍼 (Lines)',
  fieldCloseBehavior: '세션 종료 시 동작',
  closeBehaviorImmediate: '바로 닫기',
  closeBehaviorAsk: '종료 전 한 번 물어보기',
  optLigatures: '폰트 합자(Ligatures) 사용',
  optCursorBlink: '커서 깜빡임',
  mouseInteractionTitle: '마우스 인터랙션',
  optCopyOnSelect: '드래그 선택 시 자동 복사',
  optCopyOnSelectHint: '터미널에서 텍스트를 드래그하면 자동으로 클립보드에 복사합니다.',
  optRightClickPaste: '우클릭 붙여넣기',
  optRightClickPasteHint: '터미널 창에서 마우스 우클릭 시 클립보드 내용을 붙여넣습니다.',

  // Settings - Colors
  fieldColorTemplates: '색깔 템플릿',
  builtInTemplatesLabel: '기본 템플릿',
  customTemplatesLabel: '커스텀 템플릿 ({count} / 4)',
  newCustomTemplateBtn: '새 템플릿',
  customTemplateLimitReached: '커스텀 템플릿은 최대 4개까지 저장 가능합니다',
  previewLabel: '미리보기 ("저장 및 적용" 클릭 시 실제 반영됩니다)',
  previewPendingNotice: '"{name}" 선택됨 — "저장 및 적용"을 누르면 적용됩니다.',
  customTemplateEditTooltip: '템플릿 편집',
  customTemplateDeleteTooltip: '템플릿 삭제',
  customTemplateModalNew: '새 커스텀 색깔 템플릿',
  customTemplateModalEdit: '커스텀 색깔 템플릿 편집',
  customTemplateNameLabel: '템플릿 이름',
  customTemplateNamePlaceholder: '예: 나의 미드나잇 블루',
  customTemplateBaseLabel: '기본 프리셋에서 복사',
  customTemplateLightMode: '밝은(Light) UI 모드',
  customTemplateUiColors: '인터페이스 색상',
  customTemplateTermColors: '터미널 및 ANSI 색상',
  colorBgBase: '기본 배경',
  colorBgSurface: '패널 배경',
  colorBgElevated: '강조 배경',
  colorBorder: '테두리',
  colorTextPrimary: '기본 텍스트',
  colorTextMuted: '보조 텍스트',
  colorAccent: '강조(Accent)',
  colorTermBg: '터미널 배경',
  colorTermFg: '터미널 글자',
  colorCursor: '커서',
  colorSelection: '선택 영역',
  colorRed: 'Red',
  colorGreen: 'Green',
  colorYellow: 'Yellow',
  colorBlue: 'Blue',
  colorMagenta: 'Magenta',
  colorCyan: 'Cyan',
  errTemplateNameRequired: '템플릿 이름을 입력해 주세요.',

  // Settings - Security
  masterPwLabel: '마스터 패스워드 사용 (프로그램 실행 시 입력 요구)',
  statusEnabled: '활성화됨',
  statusDisabledDefault: '비활성화 (기본값)',
  changeMasterPwBtn: '패스워드 변경',
  currentMasterPwLabel: '현재 마스터 패스워드',
  newMasterPwLabel: '새 마스터 패스워드',
  confirmNewMasterPwLabel: '새 마스터 패스워드 확인',
  applyMasterPwBtn: '마스터 패스워드 적용',
  savingBtn: '저장 중...',
  processingBtn: '처리 중...',
  disableMasterPwHint: '해제를 위해 현재 마스터 패스워드를 입력하세요',
  disableMasterPwBtn: '잠금 해제(비활성화)',
  errEnterNewMasterPw: '새 마스터 패스워드를 입력해 주세요.',
  errMasterPwMismatch: '새 마스터 패스워드가 서로 일치하지 않습니다.',
  errEnterCurrentMasterPw: '현재 마스터 패스워드를 입력해 주세요.',
  msgMasterPwChanged: '마스터 패스워드가 변경되었습니다.',
  msgMasterPwEnabled:
    '마스터 패스워드가 활성화되었습니다. 다음 실행부터 잠금 화면이 표시됩니다.',
  msgMasterPwDisabled: '마스터 패스워드 잠금이 해제되었습니다.',

  dangerResetTitle: '저장된 세션 초기화',
  dangerResetDesc:
    'SQLite에 저장된 모든 세션 북마크, 폴더 구조 및 암호화된 자격 증명을 삭제합니다.',
  dangerResetBtn: '세션 초기화',
  dangerResetConfirmTitle: '저장된 세션을 정말 초기화하시겠습니까?',
  dangerResetConfirmBody:
    '모든 세션 북마크, 폴더 및 저장된 비밀번호가 영구 삭제됩니다. 계속하려면 아래 입력창에 {word}를 입력한 뒤 확인을 누르세요.',
  dangerResetKeyword: '초기화',
  dangerResetDone:
    '저장된 모든 세션(폴더/북마크/자격 증명)이 초기화되었습니다.',
  resettingBtn: '초기화 중...',

  // Settings - Reset Defaults
  resetDefaultsBtn: '설정 초기화',
  resetDefaultsConfirmTitle: '터미널 설정을 기본값으로 되돌리시겠습니까?',
  resetDefaultsConfirmBody:
    '언어, 폰트, 폰트 크기, 커서, 마우스 인터랙션 및 색깔 템플릿 선택이 기본값으로 초기화됩니다. 커스텀 템플릿과 마스터 패스워드 설정은 유지됩니다.',
  resetDefaultsDoneMsg: '터미널 설정이 기본값으로 초기화되었습니다.',

  // User Manual
  manualModalTitle: 'Ptyloom 사용자 매뉴얼',
  manualSearchPlaceholder: '매뉴얼 검색...',
};

export function translate(
  language: AppLanguage,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  const dict = language === 'ko' ? KO_MESSAGES : EN_MESSAGES;
  let text: string = dict[key] ?? EN_MESSAGES[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

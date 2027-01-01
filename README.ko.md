# Ptyloom — 멀티 프로토콜 데스크톱 터미널 에뮬레이터 & 세션 매니저 (`v0.12.0`)

> 언어: [English (Default)](README.md) | **한국어 (Korean)**

Rust(`tokio` + `portable-pty` + `russh` + `russh-sftp` + `suppaftp`) 기반 고성능 코어 엔진을 **Rust FFI**로 **Qt 6 (LGPLv3)** 데스크톱 앱에 연결한 멀티 프로토콜 터미널 에뮬레이터 및 세션 매니저입니다.

![Ptyloom 분할 화면 워크스페이스 및 시작 시 자동 업데이트 알림](docs/images/01-workspace-split-update.png)

---

## 주요 기능 (`v0.12.0`)

### 1. 멀티 프로토콜 세션 관리 및 자격 증명 보안
- **Local PTY**: Windows PowerShell / CMD, macOS Zsh, Linux Bash 등 네이티브 쉘 (`portable-pty`).
- **SSH (`russh`, `russh-keys`)**:
  - **인증 방식 없음**, **비밀번호**, **개인키(Passphrase 지원)** 인증, 연결 후 자동 실행 명령어, 세션별/전역 Keepalive, WebGL 셀 메트릭 기반 초기 PTY 크기 동기화(`TIOCSWINSZ`), 포트 포워딩 지원.
  - **비밀번호 연결 시 입력 및 자동 저장**: 비밀번호 방식의 SSH·FTP/FTPS/FTPES 북마크에 비밀번호가 비어 있으면 연결 시 입력창을 띄우고, 접속에 성공하면 해당 비밀번호를 암호화해 북마크에 자동 저장합니다.
  - **간편 연결 (`Ctrl+Shift+E` / macOS `Cmd+Shift+E`)**: 북마크를 만들지 않고 **SSH / SFTP / FTP / FTPS / FTPES** 즉시 연결 (`user@host[:port]` 또는 `scheme://user@host:port`).
- **FTP / FTPS / FTPES 파일 전송**:
  - **FTP** 프로토콜 선택 후 세부 프로토콜(**FTP (일반)**, **FTPS (Implicit TLS)**, **FTPES (Explicit TLS)**)을 지정해 북마크 또는 간편 연결로 메인 탭(`SftpTabView`)에서 바로 열 수 있으며, 유휴 세션 유지(`NOOP` keepalive) 및 **Linux 기준 UTF-8 NFC 정규화**를 자동 적용합니다.
- **Telnet (`tokio::net`)**: RFC 854 IAC 협상 및 NAWS 창 크기 동기화.
- **동적 북마크 프로토콜 필터링**: 사이드바에 저장된 북마크에 실제 존재하는 프로토콜(예: **전체 / SSH / FTP**)만 필터로 표시해 상단 공간을 깔끔하게 유지합니다.

### 2. 무제한 화면 분할 · 방향키 포커스 이동 · Broadcast
- **무제한 재귀 화면 분할 & 탭 순서 변경**: 상단 탭 바에서 탭을 드래그해 순서를 바꾸고, 탭·패인 헤더·북마크를 다른 패인 가장자리(상/하/좌/우)에 놓아 제한 없이 화면을 분할하거나 중앙에 놓아 위치를 맞바꿀 수 있습니다.
- **방향키 분할 패인 이동**: Windows/Linux **`Ctrl + 상/하/좌/우 화살표`**, macOS **`Cmd + 상/하/좌/우 화살표`**로 분할된 세션 간 포커스를 자유롭게 전환합니다.
- **하단 Broadcast 입력 (`Ctrl+Shift+M` / `Cmd+Shift+M`)**: **전체 세션 / 현재 화면 세션 / 선택된 세션** 3가지 모드로 Zero-Copy(`Bytes::clone`) 전송.
- **입력 동기화 (Input Sync)**: 한 터미널에 입력하는 모든 키를 **현재 화면 세션** 또는 **전체 세션**에 실시간으로 함께 전송합니다. 도구 모음이나 도구 메뉴에서 켜고 끄며, 동기화된 패인에는 `SYNC` 배지가 표시되고 상태 표시줄의 표시를 클릭하면 바로 꺼집니다.
- **워크스페이스 & 인코딩 유지**: 탭, 분할 비율, 패널 배치, 북마크별 고정 인코딩(`UTF-8`, `EUC-KR` 등)이 재실행 후에도 유지되며, 활성 세션이 있을 때 창 종료 확인창을 표시합니다.

### 3. 듀얼 팬 SFTP / FTP 파일 관리자 & 다중 선택·드래그 전송
- **듀얼 팬 파일 관리자**: SSH 북마크 우클릭(**SFTP 연결**) 또는 **FTP/FTPS/FTPES** 연결 시 좌측 로컬·우측 원격·하단 전송 큐 창이 열리며, **드래그 영역 선택(Marquee)**, **`Shift+클릭` 범위 선택**, **`Ctrl/Cmd+클릭` 다중 선택**, 다중 항목 드래그 업로드/다운로드 및 우클릭 일괄 전송·삭제를 지원합니다.
- **FTP CHMOD 지원 자동 감지**: 서버 접속 시 `SITE CHMOD` 지원 여부를 자동 판별해 미지원 서버에서는 **권한 변경** 메뉴를 자동으로 숨깁니다.
- **터미널 파일 전송 (`lrzsz`)**: 연결된 SSH·Telnet 터미널에 파일을 드래그 앤 드롭하면 `rz`로 현재 원격 디렉터리에 업로드하고, 셸에서 `rz` / `sz <파일>`을 입력해 업로드·다운로드할 수 있습니다 (ZMODEM, `rx`/`rb`/`sx`/`sb`로 X/YMODEM 지원). 원격 Linux 서버에 `lrzsz` 패키지가 필요합니다.
- **고정 헤더 & 컬럼 비율 조절**: 스크롤 시 컬럼 헤더가 상단에 고정되며 구분선 드래그로 각 컬럼 너비를 자유롭게 조절할 수 있습니다.
- **업로드 중복 파일 확인 및 세션 기억**: 원격 경로에 같은 이름의 파일이 있으면 **덮어쓰기**, **다른 이름으로 저장(`-1`, `-2` 자동 부여)**, **건너뛰기**를 묻고, 아래 체크박스를 선택하면 현재 SFTP 세션 동안 동일 선택이 자동 적용됩니다.

![독립 듀얼 팬 SFTP 창](docs/images/03-dual-sftp-window.png)
![SFTP 중복 파일 업로드 확인 모달](docs/images/04-sftp-upload-conflict.png)

### 4. 중첩 폴더 북마크 & Xshell / PuTTY 가져오기
- **폴더 트리 & 보안 볼트**: 최대 3 depth 폴더 트리와 검색 가능한 파일 탐색기형 폴더 선택 UI를 제공하며, OS 키체인 256-bit 마스터 키 + SQLite `AES-256-GCM` 암호화 및 마스터 패스워드 잠금을 지원합니다.
- **Xshell & PuTTY 세션 Import**: **Xshell**(`.xsh` 파일 또는 하위 폴더 포함 `Sessions` 폴더, depth 3 자동 맞춤), **PuTTY**(`.reg` 내보내기 파일, Linux/macOS 세션 파일, Windows 레지스트리 `HKCU\Software\SimonTatham\PuTTY\Sessions` 직접 불러오기), **Ptyloom JSON** 백업 가져오기를 모두 지원합니다.

![세션 북마크 가져오기 모달 (Ptyloom JSON / Xshell / PuTTY)](docs/images/05-bookmark-import-modal.png)

### 5. 시작 시 자동 업데이트 알림 & 커스터마이징
- **자동 업데이트 알림 & 원클릭 확인**: 앱 시작(잠금 해제) 시 GitHub Releases에서 새 버전을 자동 확인해 우측 하단에 **`업데이트가 가능합니다`** 알림을 띄우고, 클릭 시 설정에 들어가지 않고 바로 **`업데이트 하시겠습니까?`** 확인창에서 업데이트를 실행할 수 있습니다.
- **터미널 설정 (`Ctrl+,` / `Cmd+,`)**: 검색 지원 **일반 / 외형 / 터미널 / 보안 / 업데이트** 탭, OS 시스템 폰트(등록된 다국어 폰트명 우선 표시) 및 폰트 크기 검색 콤보박스, 기본 6종(Light 3종 + Dark 3종) + 커스텀 6종 색깔 템플릿, 내장 사용자 매뉴얼(`F1`)을 제공합니다.
- **오픈소스 라이선스 보기**: **도움말 → 소프트웨어 정보 → 오픈소스 라이선스**에서 Qt, Chromium, Rust·프론트엔드 라이브러리의 라이선스 전문을 검색하고 확인할 수 있습니다.

| 시작 업데이트 확인창 | 외형 설정 및 폰트 크기 콤보박스 |
|---|---|
| ![업데이트 확인 모달](docs/images/02-update-confirm-modal.png) | ![설정 외형 탭](docs/images/06-settings-appearance.png) |

---

## 상세 설계 문서

- [01. 전체 시스템 아키텍처](docs/01-architecture.md)
- [02. 초저지연 스트리밍 및 백프레셔 데이터 흐름](docs/02-dataflow-and-streaming.md)
- [03. 데이터 저장소 및 Envelope Encryption 보안 설계](docs/03-storage-and-security.md)
- [04. Ptyloom 사용자 매뉴얼](docs/04-user-manual.md)

---

## 빠른 실행 (Releases)

- **Windows (`x86_64`)**: `.msi` 설치 파일(Microsoft Store용 MSIX 변환 지원)을 설치하거나 `.zip`을 모두 압축 해제한 뒤 해당 폴더의 `ptyloom.exe` 실행 (업데이트: 시작 알림 또는 설정 → 업데이트 / 제거: `uninstaller.exe` 또는 Windows 설정). `v0.12.0`부터 `arm64` 전용 패키지는 제공하지 않으며, Windows 11 on Arm에서는 `x86_64` 패키지를 에뮬레이션으로 사용할 수 있습니다.
- **macOS Universal (`arm64` + `x86_64`, macOS 13 이상)**: `ptyloom-v...-macos-universal.dmg`를 열어 `Ptyloom Terminal.app`을 Applications로 드래그 후 실행 (Ad-hoc 서명 적용 — 최초 실행 시 **시스템 설정 → 개인정보 보호 및 보안 → "확인 없이 열기"** 허용 / 제거: `./uninstaller`)
- **Linux**: 추후 릴리즈에서 바이너리 배포 예정 (소스 빌드는 [README.md](README.md) 참조)

---

## 라이선스

Ptyloom은 [MIT License](LICENSE)로 배포됩니다.

**Qt 6.10.3**을 **GNU LGPL v3** 조건으로 사용합니다. LGPLv3 Qt 모듈만 수정 없이 동적 링크하므로, 포함된 Qt 라이브러리를 인터페이스가 호환되는 직접 빌드한 버전으로 교체할 수 있습니다. 라이선스 전문은 [LGPL-3.0.txt](LGPL-3.0.txt), 전체 서드파티 고지와 교체 방법은 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt), Qt 소스 코드는 [download.qt.io](https://download.qt.io/official_releases/qt/6.10/6.10.3/)에서 확인할 수 있습니다.

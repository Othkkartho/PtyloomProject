# Ptyloom — 멀티 프로토콜 데스크톱 터미널 에뮬레이터 & 세션 매니저

> 언어: [English (Default)](README.md) | **한국어 (Korean)**

Rust(`tokio` + `portable-pty` + `russh` + `russh-sftp` + `tokio-serial`) 기반의 고성능 코어 엔진과 **Tauri v2 데스크톱 앱(Windows/macOS/Linux)** 으로 구동되는 멀티 프로토콜 터미널 에뮬레이터 및 세션 매니저입니다.

---

## 주요 기능

- **멀티 프로토콜 세션 관리**
  - **Local PTY**: Windows PowerShell / CMD, macOS Zsh, Linux Bash 등 네이티브 PTY (`portable-pty`)
  - **SSH**: 비밀번호 및 개인키(Passphrase 지원) 인증, 연결 직후 자동 실행 명령어, 세션 유지(Keepalive) 주기 입력, 포트 포워딩 인프라 (`russh`, `russh-keys`), 간편 SSH 연결(`Ctrl+Shift+E`, 보안을 위해 비밀번호 기억 기능 미사용)
  - **SFTP**: 동일 SSH 연결 위에서 멀티플렉싱되는 GUI 파일 탐색기 — 현재 위치/홈 디렉토리 시작, OS별 컬럼(권한·소유자/그룹), 컬럼 정렬, 크기 단위(`B/KB/MB/GB`) 전환, 우클릭 다운로드/이름 변경/권한 변경/삭제, 전송 히스토리 탭, 드래그 앤 드롭 업로드 (`russh-sftp`)
  - **Serial**: 로컬 시리얼 포트 자동 열거 및 Baud rate 설정 접속 (`tokio-serial`)
  - **Telnet**: RFC 854 IAC 협상 및 NAWS 창 크기 동기화 지원 (`tokio::net`)
- **화면·세션 유지 및 인코딩 고정**
  - **재연결 세션 복원**: 앱 종료 시 열려 있던 탭 및 분할 화면 상태를 저장해 재실행 시 자동 복원 (북마크 세션 자동 재연결, 일반 SSH 세션은 재입력 안내)
  - **레이아웃 상태 유지**: SFTP 탐색기 위치(좌/우/하단) 및 사이드바·하단 패널 크기와 열림 상태를 영구 유지
  - **인코딩 설정 고정**: 북마크로 연결된 터미널에서 문자 인코딩(`UTF-8`, `EUC-KR` 등)을 변경하면 해당 북마크의 인코딩도 자동 업데이트 및 고정
- **탭 & 최대 2×2 드래그 화면 분할 · Broadcast · 로그 내보내기**
  - 멀티 탭, 패인/탭/북마크 드래그 자동 분할(최대 2×2), 드래그 리사이즈 스플리터
  - **하단 Broadcast 입력 (`Ctrl+Shift+M`)**: 전체 세션 / 현재 화면 세션 / 선택된 세션 3가지 모드로 Zero-Copy(`Bytes::clone`) 명령 전송
  - **터미널 로그 & 북마크 내보내기**: 터미널 출력(`.log`) 및 북마크 백업(`.json`) 시 네이티브 파일 저장 다이얼로그로 원하는 위치에 저장
  - **종료 방지 확인창**: 연결된 세션이 있을 때 앱을 닫으면 전체 세션 닫기 확인 팝업 표시
- **VS Code 스타일 Activity Bar & 중첩 폴더 북마크**
  - 저장 폴더 선택 시 검색 가능한 **파일 탐색기 형태의 폴더 선택 UI** 제공 (폴더 중첩은 최대 3 depth까지 허용)
  - SQLite 기반 다단계 폴더 트리 북마크, JSON Import/Export, SSH `known_hosts` TOFU (`rusqlite`)
  - OS 기본 키체인(`keyring`) 256-bit 마스터 키 + `AES-256-GCM` **Envelope Encryption** 및 선택적 **마스터 패스워드** 실행 잠금
- **터미널 설정 (`Ctrl+,`) & 커스터마이징**
  - **일반 / 색깔 / 보안 / 업데이트** 탭 구조화, 앱 내 자동 업데이트 확인·설치 및 **설정 초기화** 버튼 제공
  - **다국어 지원**: 기본 언어 English 및 앱 내 한국어(`한국어`) 전환 지원 (UI 및 네이티브 메뉴 즉시 반영)
  - **색깔 템플릿**: 기본 4종(**GitHub Light**, **Pure White**, **Tokyo Night**, **Dracula**) + 최대 **4개 커스텀 색깔 템플릿** 편집, 미리보기 후 **저장 및 적용** 클릭 시 반영
  - **OS 시스템 폰트 & 마우스 인터랙션**: 드롭박스 내 검색 가능한 시스템 폰트 및 폰트 크기 콤보박스, 세션 유지 입력 주기, 드래그 자동 복사 및 우클릭 붙여넣기 ON/OFF 토글

---

## 상세 설계 문서

- [01. 전체 시스템 아키텍처](docs/01-architecture.md)
- [02. 초저지연 스트리밍 및 백프레셔 데이터 흐름](docs/02-dataflow-and-streaming.md)
- [03. 데이터 저장소 및 Envelope Encryption 보안 설계](docs/03-storage-and-security.md)
- [04. Ptyloom 사용자 매뉴얼](docs/04-user-manual.md)

---

## 라이선스

[MIT License](LICENSE)

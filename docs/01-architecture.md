# 01. 전체 시스템 아키텍처 설계서 (`v0.8.3`)

## 1. 설계 목표

Ptyloom은 **단일 Rust 코어 엔진(`ptyloom-core`)** 과 **React/TypeScript 프론트엔드(`frontend`)** 를 결합한 **Tauri v2 네이티브 데스크톱 터미널 에뮬레이터 & 세션 매니저**입니다. 멀티 창(메인 터미널 창 + 독립 SFTP 창), OS 키체인 기반 암호화 볼트, Zero-JSON 바이너리 IPC 채널, 인앱 자가 업데이터를 기본 제공합니다.

![Ptyloom 메인 워크스페이스](images/01-workspace-split-update.png)

---

## 2. 레이어드 데스크톱 아키텍처

```mermaid
flowchart TB
    subgraph UI["Presentation Layer (frontend/)"]
        ReactUI["React UI (TopBar / Recursive SplitLayout / SftpTabView / Settings / UpdateNotification)"]
        Zustand["Zustand Store (Split Tree, Dock Zones, Broadcast, Update State, Password Prompt)"]
        Xterm["xterm.js (WebGL-before-fit / Fit / Search / WebLinks)"]
        TauriTr["TauriTransport (IPC + Binary Channel)"]

        ReactUI --> Zustand
        ReactUI --> Xterm
        Xterm <--> Transport["AppTransport Interface"]
        Transport --> TauriTr
    end

    subgraph Hosts["Desktop Host Layer (apps/desktop/)"]
        TauriHost["ptyloom-desktop (Main Window + Dual/Single SFTP Windows + Localized Native Menu)"]
        Importer["External Session & Registry Bridge (read_import_folder_files / read_putty_registry_sessions)"]
    end

    subgraph Core["Domain & Engine Layer (crates/)"]
        Proto["ptyloom-protocol (DTO, WorkspaceState, BookmarkTree, SessionConfig)"]
        CoreEngine["ptyloom-core (SessionManager, Coalescer, System Fonts, Self-Updater, LocalFS)"]
        Storage["ptyloom-storage (SQLite + Keyring + AES-256-GCM Vault)"]

        subgraph Backends["Protocol Backends"]
            Pty["PtyBackend (portable-pty)"]
            Ssh["SshBackend (russh + russh-keys)"]
            Sftp["SftpClient (russh-sftp)"]
            Serial["SerialBackend (tokio-serial)"]
            Telnet["TelnetBackend (tokio::net)"]
        end

        CoreEngine --> Backends
        CoreEngine --> Proto
        Storage --> Proto
    end

    TauriTr <==>|"Tauri v2 Channel (Raw Bytes)"| TauriHost
    TauriHost --> Importer
    TauriHost --> CoreEngine
    TauriHost --> Storage
```

---

## 3. Cargo Workspace 크레이트 책임 분리

| 크레이트 | 역할 | 주요 의존성 |
|---|---|---|
| `ptyloom-protocol` | 전 계층 공용 DTO (`SessionConfig`, `SshAuth::{None, Password, PrivateKey}`, `Bookmark`, `AppSettings`, `WorkspaceState`, `SftpEntry`) | `serde` |
| `ptyloom-core` | `SessionManager`, `Adaptive Coalescer`, `FlowController`, `fonts` (OS 폰트 스캐너), `local_fs`, `updater` (GitHub Releases & 플랫폼 교체 스크립트), 5종 프로토콜 백엔드 | `tokio`, `portable-pty`, `russh`, `russh-sftp`, `tokio-serial`, `dashmap`, `encoding_rs` |
| `ptyloom-storage` | SQLite (`folders`, `bookmarks`, `secrets`, `known_hosts`, `settings`, `workspace_state`) + OS Keyring + AES-256-GCM 보안 볼트 + JSON Merge/Replace Import/Export | `rusqlite`, `keyring`, `aes-gcm`, `zeroize` |
| `ptyloom-desktop` | Tauri v2 멀티 윈도우(`main`, `sftp-*`, `sftp-dual-*`), 한/영 네이티브 메뉴, 스트리밍 SFTP 업로드 청크 핸들러, Xshell/PuTTY Import 브리지 | `tauri`, `ptyloom-core`, `ptyloom-storage` |
| `ptyloom-uninstaller` | Windows / macOS / Linux 안전 삭제 유틸리티 (`uninstaller`) | `ptyloom-storage` |

---

## 4. 프론트엔드 전송 추상화 및 멀티 윈도우 모델

프론트엔드 UI(`main.tsx`)는 URL 쿼리 파라미터(`mode=sftp`, `mode=sftp-dual`)에 따라 3가지 독립 윈도우 엔트리를 렌더링합니다.

- **메인 터미널 창 (`App.tsx`)**: 멀티 탭, 재귀 분할 패인, Activity Bar 독 패널, 설정, 사용자 매뉴얼, 시작 시 자동 업데이트 알림(`UpdateNotification`)을 호스팅합니다.
- **독립 듀얼 팬 SFTP 창 (`DualSftpWindowApp.tsx` + `SftpTabView.tsx`)**: 북마크 우클릭 **SFTP 연결** 시 별도 네이티브 창으로 생성되며(`dragDropEnabled: false`), 좌측 로컬 파일 시스템(`local_fs_*`)과 우측 원격 SFTP(`sftp_*`) 및 하단 전송 큐/중복 업로드 확인 모달(`SftpConflictModal`)을 제공합니다.
- **분리형 원격 SFTP 창 (`SftpWindowApp.tsx` + `SftpDrawer.tsx`)**: 도킹 SFTP 패널의 `[새 창]` 버튼으로 분리되며, 네이티브 OS 파일 드롭(`onDragDropEvent`)을 처리합니다.

---

## 5. 무제한 재귀 분할 트리 및 방향키 탐색 모델 (`splitTree.ts`)

Zustand 스토어는 각 터미널 탭의 레이아웃을 깊이 제한 없는 **재귀적 이진 트리(`SplitNode`)** 로 관리합니다.

```text
SplitNode =
  | { type: "pane"; id: string; sessionId: number | null; title: string; config: SessionConfig; ... }
  | { type: "split"; id: string; direction: "horizontal" | "vertical"; ratio: number; first: SplitNode; second: SplitNode }
```

- **무제한 분할**: 패인·탭·북마크 드래그로 2×2 이상 계속 분할할 수 있습니다 (`canSplitPaneAt`).
- **패인 분리 시 탭 이름 동기화 (`resolveTabTitle`)**: 활성 탭 이름을 소유한 패인이 닫히거나 새 탭으로 분리되면 남은 트리의 실제 패인 제목으로 탭 이름이 갱신됩니다.
- **기하학적 방향키 이동 (`Ctrl/Cmd + Arrow`)**: `computeSplitPaneRects()`가 트리를 `[0, 1] × [0, 1]` 정규화 사각형으로 분할하고, `findAdjacentPane()`가 겹치는 축(orthogonal overlap), 최단 거리, 중심 거리 순으로 인접 패인을 선택해 포커스를 이동합니다.

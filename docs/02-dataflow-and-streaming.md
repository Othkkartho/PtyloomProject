# 02. 초저지연 스트리밍, PTY 동기화 및 SFTP 전송 흐름 (`v0.12.0`)

## 1. 터미널 I/O의 핵심 과제

터미널 에뮬레이터는 서로 상충하는 두 가지 요구를 동시에 만족해야 합니다.

1. **초저지연 대화형 입력(Interactive Echo)**: 키 입력 후 1~2ms 이내에 화면에 반영되어야 하며, `Ctrl+Arrow` 같은 앱 단축키는 `xterm.js`에 전달되지 않고 창 포커스 전환으로 즉시 가로채야 합니다.
2. **대량 출력 폭주 제어 및 정확한 초기 줄바꿈**: 대규모 로그 출력 중에도 UI가 멈추지 않고(`FlowController`), 최초 SSH 연결 직후부터 원격 셸이 터미널 열 너비(`cols`/`rows`)를 정확히 인식해 줄바꿈(`TIOCSWINSZ`)을 수행해야 합니다.

---

## 2. End-to-End 데이터 파이프라인

```mermaid
sequenceDiagram
    participant Target as PTY / SSH / Serial / Telnet
    participant Pump as Backend Reader Task
    participant Coal as Adaptive Coalescer & FlowController
    participant Wire as ptyloom-bridge (Rust FFI) + QWebChannel
    participant Term as xterm.js (WebGL)

    Note over Term: 1. WebglAddon 로드 후 fitAddon.fit() 실행
    Term->>Target: createSession(effectiveConfig with WebGL cols/rows)
    Target-->>Term: sessionId 반환
    Term->>Target: fitAndResizeTerminal(paneId, force=true) + rAF/150ms/fonts.ready sync
    Target->>Pump: Raw bytes (4KB ~ 16KB)
    Pump->>Coal: Bounded mpsc::Sender<Bytes> (cap: 32)
    Note over Coal: Idle: 즉시 Flush (< 1ms) / Burst: 32KB or 4ms 병합 / >= 512KB 대기
    Coal->>Wire: FFI 스트림 콜백 (raw bytes) -> sessionStream 시그널 (Base64)
    Wire->>Term: Base64 디코딩 Uint8Array -> term.write(chunk, cb)
    Term-->>Wire: 누적 64KB 도달 시 ack(bytes)
    Wire-->>Coal: FlowController.ack() -> notify_waiters()
```

---

## 3. 핵심 최적화 및 동기화 기법

### 3.1 WebGL 기반 초기 PTY 크기 동기화 (`terminalRegistry.ts`, `terminalResize.ts`)
- 과거 `FitAddon.fit()` 이후 `WebglAddon`을 로드하면 셀 픽셀 너비가 미세하게 변하면서 초기 `cols`/`rows`와 실제 렌더링 열 수가 어긋나거나, SSH 비동기 핸드셰이크 완료 전 발생한 `ResizeObserver` 이벤트가 유실되어 긴 줄 입력 시 다음 줄로 내려가지 않고 줄 앞에 덮어써지는 현상이 있었습니다.
- **해결**:
  1. `term.open(hostEl)` 직후 `WebglAddon`을 먼저 로드한 뒤 `canFitContainer(hostEl)` 가드를 거쳐 `fitAddon.fit()`을 수행합니다.
  2. `createSession` 프로미스가 `sessionId`를 반환하는 즉시 `fitAndResizeTerminal(paneId, true)`로 `TIOCSWINSZ` / `window_change`를 강제 전송하고, `requestAnimationFrame` · `150ms` 타이머 · `document.fonts.ready` 시점에 후속 동기화를 수행합니다(`shouldSendTerminalResize`로 동일 크기 중복 RPC 억제).
  3. 설정(폰트/크기) 변경 시에도 `applySettingsToAllTerminals`가 `fitAndResizeTerminal(paneId)`를 호출해 백엔드 PTY 크기를 함께 갱신합니다.

### 3.2 블로킹 PTY I/O 격리 & 적응형 출력 병합
- `PtyBackend::spawn()`은 Reader/Writer를 전용 OS 스레드에 격리하고, `Adaptive Coalescer`는 Idle 첫 패킷을 즉시 flush하며 폭주 구간에서는 최대 `32KB` 또는 `4ms` 윈도우로 병합합니다.
- `FlowController`가 `in_flight` 미확인 바이트를 추적하여 `HIGH_WATERMARK (512KB)`에서 백프레셔를 걸고, 프론트엔드 `term.write` 콜백이 `LOW_WATERMARK (64KB)` 단위로 `ack()`를 돌려 파이프라인을 재개합니다.
- 입력/제어 루프(`tokio::select! { biased; ... }`)에서 `Write`/`Resize`/`Close`를 항상 출력 수신보다 우선 처리해 대량 출력 중에도 `Ctrl+C`와 리사이즈가 즉시 전달됩니다.

---

## 4. 비동기 청크 SFTP 업로드 & 중복 파일 확인 흐름 (`v0.8.3`)

![SFTP 중복 파일 확인 흐름](images/04-sftp-upload-conflict.png)

- **비차단 스트리밍 업로드**: 드래그 앤 드롭(`File` 객체) 업로드는 `256KB` 청크 단위로 `sftpUploadChunkBegin` → `sftpUploadChunkWrite` → `sftpUploadChunkFinish` 파이프라인을 통해 백그라운드에서 스트리밍되며, 로컬 파일 경로 기반 업로드는 `sftpUploadFromPath`로 직접 전송됩니다.
- **전송 직전 원격 중복 검사 (`sftpConflict.ts`, `SftpConflictModal.tsx`)**:
  - `SftpTabView` 순차 큐 워커와 `SftpDrawer` 업로드 루프가 각 파일 전송 직전 `sftpListDir(sid, targetDir)`로 원격 디렉터리 엔트리를 조회합니다.
  - 동일 이름이 존재하고 세션 기억 정책(`sessionConflictPolicyRef`)이 없으면 `SftpConflictModal`을 띄워 사용자 결정을 `await` 합니다:
    - **덮어쓰기 (`overwrite`)**: 기존 원격 경로에 덮어씁니다.
    - **다른 이름으로 저장 (`rename`)**: `generateUniqueFileName()`이 확장자 앞에 `-1`, `-2` 등을 붙여 충돌 없는 이름(예: `nginx.conf` → `nginx-1.conf`)을 생성합니다.
    - **건너뛰기 (`skip`)**: 해당 작업을 `skipped` 상태로 전환하고 다음 파일로 넘어갑니다.
  - 사용자가 *"현재 SFTP 세션 동안 이 선택을 유지"* 를 체크하면 해당 SFTP 세션이 열려 있는 동안 추가 확인창 없이 같은 동작을 자동 적용합니다.

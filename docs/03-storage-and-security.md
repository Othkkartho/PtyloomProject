# 03. 데이터 저장소, 보안 및 외부 세션 Import 설계 (`v0.8.3`)

## 1. Envelope Encryption 보안 아키텍처

데스크톱 터미널 매니저는 다수의 SSH 비밀번호와 개인키 패스프레이즈를 안전하게 보관해야 합니다. 항목마다 OS 키체인을 직접 호출하면 OS별 반복 권한 프롬프트가 발생하므로, Ptyloom은 **Envelope Encryption(봉투 암호화)** 구조를 사용합니다.

1. **Master Key (KEK)**: OS 기본 키체인(Windows Credential Manager / macOS Keychain / Linux Secret Service)에 **256-bit 마스터 키 단 1개**만 보관합니다.
2. **Data Encryption**: 모든 비밀번호·패스프레이즈는 고유 96-bit 랜덤 Nonce와 함께 `AES-256-GCM`으로 암호화하여 SQLite `secrets` 테이블에 저장합니다.
3. **Memory Hygiene**: 복호화된 평문 버퍼 및 키 데이터는 `zeroize::Zeroize`를 통해 스코프 종료 시 메모리에서 즉시 덮어씁니다.
4. **Master Password 실행 잠금**: 사용자가 마스터 패스워드를 설정하면 앱 시작 시 잠금 해제(`unlockWithMasterPassword`) 전까지 모든 세션·북마크·자동 업데이트 확인이 차단됩니다.

---

## 2. SSH 인증 방식 & 비밀번호 자동 저장 정책 (`v0.8.3`)

| 인증 방식 (`auth_type`) | 동작 방식 |
|---|---|
| `none` (인증 방식 없음) | 비밀번호·키 없이 SSH `userauth_none`으로 연결 |
| `password` (비밀번호 저장됨) | SQLite `secrets`에서 복호화해 즉시 인증 |
| `password` (비밀번호 미입력) | 북마크 실행 또는 SFTP 연결 시 비밀번호 입력 모달 표시 → **연결 성공 시 `shouldAutoSaveBookmarkPassword` 규칙에 따라 북마크에 암호화 자동 저장** (간편 SSH는 저장하지 않음) |
| `private_key` | 지정된 개인키 파일 및 선택적 Passphrase로 인증 |

---

## 3. SQLite 스키마 (`ptyloom-storage`)

```sql
-- 1. 계층형 폴더 트리 (최대 깊이 MAX_FOLDER_DEPTH = 3)
CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

-- 2. 멀티 프로토콜 세션 북마크 (유니크 이름 제약: TRIM(name))
CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    folder_id TEXT NULL,
    name TEXT NOT NULL,
    protocol TEXT NOT NULL,          -- local_pty | ssh | serial | telnet
    host TEXT NULL,
    port INTEGER NULL,
    username TEXT NULL,
    shell TEXT NULL,
    cwd TEXT NULL,
    serial_port TEXT NULL,
    baud_rate INTEGER NULL,
    auth_type TEXT NULL,             -- none | password | private_key
    key_path TEXT NULL,
    credential_id TEXT NULL,
    encoding TEXT NOT NULL DEFAULT 'utf-8',
    sort_order INTEGER NOT NULL DEFAULT 0,
    port_forwards_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    startup_command TEXT NULL,
    keepalive_interval_secs INTEGER NULL,
    updated_at INTEGER NOT NULL
);

-- 3. AES-256-GCM 암호화된 자격 증명
CREATE TABLE IF NOT EXISTS secrets (
    id TEXT PRIMARY KEY,
    ciphertext_b64 TEXT NOT NULL,    -- base64(12B nonce || AES-GCM ciphertext + tag)
    updated_at INTEGER NOT NULL
);

-- 4. SSH Host Key 검증 (TOFU: Trust On First Use)
CREATE TABLE IF NOT EXISTS known_hosts (
    host_port TEXT PRIMARY KEY,
    algorithm TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    first_seen_at INTEGER NOT NULL
);

-- 5. 사용자 설정 & 워크스페이스 상태
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
```

---

## 4. Xshell & PuTTY 외부 세션 가져오기 설계 (`v0.8.2+`)

![세션 북마크 가져오기 모달](images/05-bookmark-import-modal.png)

- **원본 지원**: Ptyloom JSON 백업(`.json`), **Xshell**(`.xsh` 단일/복수 파일 또는 `Sessions` 폴더 전체), **PuTTY**(`.reg` 레지스트리 내보내기, Unix/macOS 확장자 없는 세션 파일, Windows 레지스트리 직접 조회).
- **UTF-16LE / CP949 디코딩 (`decodeTextBytes`, `decode_reg_bytes`)**: Windows `reg.exe export`의 UTF-16LE BOM 결과와 레거시 Xshell `.xsh`의 CP949/EUC-KR 파일을 손실 없이 디코딩합니다.
- **SQLite 제약 준수 (`buildBookmarkBundleFromParsedSessions`)**:
  - Xshell 4단계 이상 중첩 폴더는 SQLite 3단계 깊이 제한에 맞춰 3단계 폴더명에 `' / '`로 평탄화(`clampFolderSegments`)합니다.
  - `Merge` 가져오기 시 기존 북마크와 이름이 겹치면 `(2)`, `(3)`을 붙여 `UNIQUE(TRIM(name))` 충돌을 방지합니다.

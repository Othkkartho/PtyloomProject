use std::fs;
use std::io::{self, Write};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

const APP_IDENTIFIER: &str = "dev.ptyloom.terminal";
const KEYRING_SERVICE: &str = "ptyloom-terminal";
const KEYRING_ACCOUNT: &str = "master-key";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn is_confirm_yes(input: &str) -> bool {
    matches!(input.trim(), "y" | "Y")
}

pub fn resolve_app_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        return std::env::var_os("APPDATA")
            .filter(|s| !s.is_empty())
            .map(|p| PathBuf::from(p).join(APP_IDENTIFIER));
    }
    #[cfg(target_os = "macos")]
    {
        return std::env::var_os("HOME")
            .filter(|s| !s.is_empty())
            .map(|p| {
                PathBuf::from(p)
                    .join("Library")
                    .join("Application Support")
                    .join(APP_IDENTIFIER)
            });
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|s| !s.is_empty()) {
            return Some(PathBuf::from(xdg).join(APP_IDENTIFIER));
        }
        std::env::var_os("HOME")
            .filter(|s| !s.is_empty())
            .map(|p| PathBuf::from(p).join(".local").join("share").join(APP_IDENTIFIER))
    }
}

pub fn remove_sqlite_and_data(app_data_dir: Option<&Path>, install_dir: Option<&Path>) -> Vec<String> {
    let mut errors = Vec::new();
    let db_files = [
        "ptyloom.db",
        "ptyloom.db-wal",
        "ptyloom.db-shm",
        ".ptyloom-master.key",
    ];

    if let Some(dir) = install_dir {
        for file in db_files {
            let candidate = dir.join(file);
            if candidate.exists() {
                if let Err(e) = fs::remove_file(&candidate) {
                    errors.push(format!("{}: {e}", candidate.display()));
                }
            }
        }
    }

    if let Some(data_dir) = app_data_dir {
        if data_dir.exists() {
            for file in db_files {
                let candidate = data_dir.join(file);
                if candidate.exists() {
                    if let Err(e) = fs::remove_file(&candidate) {
                        errors.push(format!("{}: {e}", candidate.display()));
                    }
                }
            }
            if let Err(e) = fs::remove_dir_all(data_dir) {
                errors.push(format!("{}: {e}", data_dir.display()));
            }
        }
    }

    errors
}

pub fn is_safe_install_dir(dir: &Path) -> bool {
    let normal_count = dir
        .components()
        .filter(|c| matches!(c, Component::Normal(_)))
        .count();
    if normal_count < 2 {
        return false;
    }

    let Some(name) = dir.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    let lower_name = name.to_ascii_lowercase();
    let blocked_names = [
        "windows",
        "system32",
        "program files",
        "program files (x86)",
        "users",
        "desktop",
        "downloads",
        "documents",
        "appdata",
        "roaming",
        "local",
        "temp",
        "applications",
        "home",
        "usr",
        "bin",
        "opt",
        "var",
        "etc",
        "tmp",
    ];
    if blocked_names.contains(&lower_name.as_str()) {
        return false;
    }

    for env_var in [
        "USERPROFILE",
        "HOME",
        "APPDATA",
        "LOCALAPPDATA",
        "XDG_DATA_HOME",
        "TEMP",
        "TMP",
        "WINDIR",
    ] {
        if let Some(val) = std::env::var_os(env_var) {
            if PathBuf::from(val) == dir {
                return false;
            }
        }
    }

    dir.join("ptyloom.exe").exists()
        || dir.join("ptyloom-desktop.exe").exists()
        || dir.join("ptyloom").exists()
        || dir.join("Ptyloom Terminal.app").exists()
        || lower_name.contains("ptyloom")
}

fn kill_running_ptyloom() {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        for exe in ["ptyloom.exe", "ptyloom-desktop.exe"] {
            let _ = Command::new("taskkill")
                .args(["/F", "/IM", exe])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        for name in ["ptyloom-desktop", "ptyloom"] {
            let _ = Command::new("pkill")
                .args(["-x", name])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

fn delete_keyring_master_key() {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        let _ = entry.delete_credential();
    }
}

fn spawn_self_delete_folder(install_dir: &Path) {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let escaped = install_dir.to_string_lossy().replace('"', "");
        let script = format!("timeout /t 2 /nobreak > NUL & rmdir /S /Q \"{escaped}\"");
        let _ = Command::new("cmd.exe")
            .args(["/C", &script])
            .current_dir(std::env::temp_dir())
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("sh")
            .args(["-c", "sleep 1; rm -rf \"$1\"", "_", &install_dir.to_string_lossy()])
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
}

fn spawn_self_delete_file(file_path: &Path) {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let escaped = file_path.to_string_lossy().replace('"', "");
        let script = format!("timeout /t 2 /nobreak > NUL & del /F /Q \"{escaped}\"");
        let _ = Command::new("cmd.exe")
            .args(["/C", &script])
            .current_dir(std::env::temp_dir())
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = fs::remove_file(file_path);
    }
}

fn read_line_trimmed(prompt: &str) -> io::Result<String> {
    print!("{prompt}");
    io::stdout().flush()?;
    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    Ok(input.trim().to_string())
}

fn wait_enter() {
    let _ = read_line_trimmed("\n종료하려면 Enter 키를 누르세요...");
}

fn run_uninstall(install_dir: &Path, exe_path: &Path, app_data_dir: Option<&Path>) -> Result<(), String> {
    let data_desc = app_data_dir
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "(사용자 앱 데이터 폴더)".into());

    println!("\n[삭제 경고]");
    println!("- SQLite DB 및 설정: {data_desc}");
    println!("- 설치 폴더: {}", install_dir.display());
    println!("실행 중인 Ptyloom이 강제 종료되며, 저장된 모든 북마크와 자격 증명이 영구 삭제됩니다.");

    let answer = read_line_trimmed("\n정말로 Ptyloom을 완전히 삭제하시겠습니까? (y/N): ")
        .map_err(|e| format!("입력 읽기 실패: {e}"))?;
    if !is_confirm_yes(&answer) {
        println!("삭제를 취소했습니다.");
        wait_enter();
        return Ok(());
    }

    println!("\nPtyloom 프로세스 종료 및 데이터를 삭제하는 중입니다...");
    kill_running_ptyloom();
    delete_keyring_master_key();

    let errors = remove_sqlite_and_data(app_data_dir, Some(install_dir));
    if !errors.is_empty() {
        for err in &errors {
            eprintln!("[경고] 일부 파일 삭제 실패: {err}");
        }
    }

    if is_safe_install_dir(install_dir) {
        println!("SQLite DB 및 사용자 데이터 삭제를 완료했습니다.");
        println!("설치 폴더({})를 정리한 뒤 종료합니다.", install_dir.display());
        wait_enter();
        spawn_self_delete_folder(install_dir);
    } else {
        for fname in [
            "ptyloom.exe",
            "ptyloom-desktop.exe",
            "ptyloom",
            "ptyloom-manager.exe",
            "ptyloom-manager",
            "uninstall.exe",
            "uninstaller.exe",
            "uninstaller",
            "README.md",
            "LICENSE",
        ] {
            let p = install_dir.join(fname);
            if p.exists() && p != exe_path {
                let _ = fs::remove_file(p);
            }
        }
        let app_bundle = install_dir.join("Ptyloom Terminal.app");
        if app_bundle.exists() {
            let _ = fs::remove_dir_all(app_bundle);
        }
        println!("SQLite DB 및 Ptyloom 실행 파일 삭제를 완료했습니다.");
        println!("현재 폴더는 공용 폴더일 수 있어 안전을 위해 유지하고 제거 프로그램만 삭제합니다.");
        wait_enter();
        spawn_self_delete_file(exe_path);
    }

    Ok(())
}

fn main() {
    let Ok(exe_path) = std::env::current_exe() else {
        eprintln!("실행 파일 경로를 확인할 수 없습니다.");
        std::process::exit(1);
    };
    let Some(install_dir) = exe_path.parent().map(Path::to_path_buf) else {
        eprintln!("설치 디렉토리를 확인할 수 없습니다.");
        std::process::exit(1);
    };
    let app_data_dir = resolve_app_data_dir();

    println!("========================================");
    println!("  Ptyloom Uninstaller (v{CURRENT_VERSION})");
    println!("========================================");
    println!("설치 폴더: {}", install_dir.display());
    if let Some(ref data_dir) = app_data_dir {
        println!("데이터 폴더: {}", data_dir.display());
    }

    if let Err(e) = run_uninstall(&install_dir, &exe_path, app_data_dir.as_deref()) {
        eprintln!("\n[삭제 실패] {e}");
        wait_enter();
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ptyloom_uninst_{label}_{}_{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn confirm_uninstall_accepts_only_y_or_upper_y() {
        assert!(is_confirm_yes("y"));
        assert!(is_confirm_yes("Y"));
        assert!(is_confirm_yes("  Y \n"));
        assert!(!is_confirm_yes(""));
        assert!(!is_confirm_yes("n"));
        assert!(!is_confirm_yes("yes"));
    }

    #[test]
    fn safe_install_dir_rejects_system_and_user_roots() {
        #[cfg(target_os = "windows")]
        let root_path = Path::new("C:\\");
        #[cfg(not(target_os = "windows"))]
        let root_path = Path::new("/");

        let desktop_dir = PathBuf::from("Users").join("Alice").join("Desktop");
        let program_files_dir = PathBuf::from("System").join("Program Files");
        let safe_install_dir = PathBuf::from("Apps").join("ptyloom-v0.5.0-windows-x86_64");

        assert!(!is_safe_install_dir(root_path));
        assert!(!is_safe_install_dir(Path::new("ptyloom")));
        assert!(!is_safe_install_dir(&desktop_dir));
        assert!(!is_safe_install_dir(&program_files_dir));
        assert!(is_safe_install_dir(&safe_install_dir));
    }

    #[test]
    fn remove_sqlite_and_data_cleans_all_db_artifacts() {
        let base = test_temp_dir("cleanup");
        let data_dir = base.join("appdata").join(APP_IDENTIFIER);
        let install_dir = base.join("ptyloom-v0.5.0-windows-x86_64");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&install_dir).unwrap();
        fs::write(data_dir.join("ptyloom.db"), b"db").unwrap();
        fs::write(data_dir.join("ptyloom.db-wal"), b"wal").unwrap();
        fs::write(data_dir.join(".ptyloom-master.key"), b"key").unwrap();
        fs::write(install_dir.join("ptyloom.db"), b"local").unwrap();

        let errs = remove_sqlite_and_data(Some(&data_dir), Some(&install_dir));
        assert!(errs.is_empty(), "Unexpected errors: {errs:?}");
        assert!(!data_dir.exists());
        assert!(!install_dir.join("ptyloom.db").exists());

        let _ = fs::remove_dir_all(&base);
    }
}

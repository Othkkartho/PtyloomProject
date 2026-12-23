use serde::{Deserialize, Serialize};
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub const RELEASES_LATEST_API: &str =
    "https://api.github.com/repos/Othkkartho/PtyloomProject/releases/latest";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GithubRelease {
    pub tag_name: String,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct StagedUpdate {
    pub temp_root: PathBuf,
    pub package_root: PathBuf,
}

pub fn parse_release_version(raw: &str) -> Result<semver::Version, String> {
    let trimmed = raw.trim();
    let normalized = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    semver::Version::parse(normalized)
        .map_err(|e| format!("Invalid version format ({raw}): {e}"))
}

pub fn is_newer_version(current: &str, latest_tag: &str) -> Result<bool, String> {
    let cur = parse_release_version(current)?;
    let latest = parse_release_version(latest_tag)?;
    Ok(latest > cur)
}

/// Classifies the Win32 `GetCurrentPackageFullName` return code into whether the process has MSIX package identity.
/// `0` (`ERROR_SUCCESS`) and `122` (`ERROR_INSUFFICIENT_BUFFER`) mean packaged; `15700` (`APPMODEL_ERROR_NO_PACKAGE`) means unpackaged.
pub fn classify_package_full_name_result(status: u32) -> bool {
    matches!(status, 0 | 122)
}

/// Returns true when the executable resides inside Windows' protected Store app directory (`WindowsApps`).
pub fn is_store_install_path(exe_path: &Path) -> bool {
    exe_path
        .to_string_lossy()
        .split(['/', '\\'])
        .any(|segment| segment.eq_ignore_ascii_case("windowsapps"))
}

pub fn is_store_managed_install_with(
    compile_time_store: bool,
    has_msix_identity: bool,
    exe_path: Option<&Path>,
) -> bool {
    compile_time_store || has_msix_identity || exe_path.is_some_and(is_store_install_path)
}

#[cfg(target_os = "windows")]
fn has_msix_package_identity() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFullName(
            package_full_name_length: *mut u32,
            package_full_name: *mut u16,
        ) -> u32;
    }

    let mut len: u32 = 0;
    // SAFETY: Passing NULL buffer with len=0 queries required buffer length safely via Win32 AppModel API.
    let status = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    classify_package_full_name_result(status)
}

#[cfg(not(target_os = "windows"))]
fn has_msix_package_identity() -> bool {
    false
}

/// Returns true when running inside an MSIX / Microsoft Store package or compiled with `store-build`.
pub fn is_store_managed_install() -> bool {
    let compile_time_store = cfg!(feature = "store-build")
        || matches!(option_env!("PTYLOOM_STORE_BUILD"), Some("1" | "true" | "TRUE"));
    let exe_path = std::env::current_exe().ok();
    is_store_managed_install_with(
        compile_time_store,
        has_msix_package_identity(),
        exe_path.as_deref(),
    )
}

fn arch_matches(asset_name_lower: &str, target_arch: &str) -> bool {
    if asset_name_lower.contains("universal") && (target_arch == "x86_64" || target_arch == "aarch64") {
        return true;
    }
    match target_arch {
        "x86_64" => asset_name_lower.contains("x86_64") || asset_name_lower.contains("amd64"),
        "aarch64" => asset_name_lower.contains("arm64") || asset_name_lower.contains("aarch64"),
        other => asset_name_lower.contains(other),
    }
}

pub fn select_release_asset<'a>(
    assets: &'a [GithubAsset],
    target_os: &str,
    target_arch: &str,
) -> Option<&'a GithubAsset> {
    match target_os {
        "windows" => {
            let candidates: Vec<&GithubAsset> = assets
                .iter()
                .filter(|a| {
                    let n = a.name.to_ascii_lowercase();
                    n.contains("windows") && n.ends_with(".zip")
                })
                .collect();
            candidates
                .iter()
                .copied()
                .find(|a| arch_matches(&a.name.to_ascii_lowercase(), target_arch))
                .or_else(|| candidates.first().copied())
        }
        "macos" => {
            let candidates: Vec<&GithubAsset> = assets
                .iter()
                .filter(|a| {
                    let n = a.name.to_ascii_lowercase();
                    n.contains("macos") || n.contains("darwin")
                })
                .collect();
            let tar_universal = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                (n.ends_with(".tar.gz") || n.ends_with(".tgz")) && n.contains("universal")
            });
            let tar_arch = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                (n.ends_with(".tar.gz") || n.ends_with(".tgz")) && arch_matches(&n, target_arch)
            });
            let tar_any = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with(".tar.gz") || n.ends_with(".tgz")
            });
            let zip_arch = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with(".zip") && arch_matches(&n, target_arch)
            });
            let zip_any = candidates
                .iter()
                .copied()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".zip"));
            let dmg_universal = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with(".dmg") && n.contains("universal")
            });
            let dmg_arch = candidates.iter().copied().find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with(".dmg") && arch_matches(&n, target_arch)
            });
            let dmg_any = candidates
                .iter()
                .copied()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".dmg"));
            tar_universal
                .or(tar_arch)
                .or(tar_any)
                .or(zip_arch)
                .or(zip_any)
                .or(dmg_universal)
                .or(dmg_arch)
                .or(dmg_any)
        }
        "linux" => {
            let candidates: Vec<&GithubAsset> = assets
                .iter()
                .filter(|a| {
                    let n = a.name.to_ascii_lowercase();
                    n.contains("linux") && (n.ends_with(".tar.gz") || n.ends_with(".tgz"))
                })
                .collect();
            candidates
                .iter()
                .copied()
                .find(|a| arch_matches(&a.name.to_ascii_lowercase(), target_arch))
                .or_else(|| candidates.first().copied())
        }
        _ => None,
    }
}

pub fn find_extracted_package_root(extract_dir: &Path) -> PathBuf {
    let Ok(entries) = fs::read_dir(extract_dir) else {
        return extract_dir.to_path_buf();
    };
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            dirs.push(p);
        } else {
            files.push(p);
        }
    }
    if dirs.len() == 1 && files.is_empty() {
        dirs.into_iter().next().unwrap()
    } else {
        extract_dir.to_path_buf()
    }
}

/// Resolves the portable install root directory from the running executable path.
/// Handles both flat binaries (`.../ptyloom.exe`) and macOS `.app` bundles
/// (`.../Ptyloom Terminal.app/Contents/MacOS/ptyloom-desktop`).
pub fn resolve_install_dir(current_exe: &Path) -> Option<PathBuf> {
    let exe_dir = current_exe.parent()?;
    if exe_dir
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|n| n == "MacOS")
    {
        if let Some(contents_dir) = exe_dir.parent() {
            if contents_dir
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(|n| n == "Contents")
            {
                if let Some(app_bundle) = contents_dir.parent() {
                    if app_bundle
                        .file_name()
                        .and_then(|s| s.to_str())
                        .is_some_and(|n| n.ends_with(".app"))
                    {
                        if let Some(bundle_parent) = app_bundle.parent() {
                            return Some(bundle_parent.to_path_buf());
                        }
                    }
                }
            }
        }
    }
    Some(exe_dir.to_path_buf())
}

fn configure_hidden_command(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn http_get_text(url: &str) -> Result<String, String> {
    let curl_bin = if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    };

    let mut curl_cmd = Command::new(curl_bin);
    configure_hidden_command(&mut curl_cmd);
    if let Ok(output) = curl_cmd
        .args([
            "-fsSL",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            "User-Agent: ptyloom-updater",
            url,
        ])
        .output()
    {
        if output.status.success() {
            return String::from_utf8(output.stdout)
                .map_err(|e| format!("Response encoding error: {e}"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let escaped = url.replace('\'', "''");
        let ps = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             (Invoke-RestMethod -Uri '{escaped}' -Headers @{{'User-Agent'='ptyloom-updater';'Accept'='application/vnd.github+json'}} | ConvertTo-Json -Depth 12)"
        );
        let mut cmd = Command::new("powershell.exe");
        configure_hidden_command(&mut cmd);
        let output = cmd
            .args(["-NoProfile", "-Command", &ps])
            .output()
            .map_err(|e| format!("Network request failed: {e}"))?;
        if output.status.success() {
            return String::from_utf8(output.stdout)
                .map_err(|e| format!("Response encoding error: {e}"));
        }
        return Err(format!(
            "Failed to query GitHub Releases: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let output = Command::new("wget")
            .args([
                "-qO-",
                "--header=Accept: application/vnd.github+json",
                "--header=User-Agent: ptyloom-updater",
                url,
            ])
            .output()
            .map_err(|e| format!("curl/wget failed: {e}"))?;
        if output.status.success() {
            return String::from_utf8(output.stdout)
                .map_err(|e| format!("Response encoding error: {e}"));
        }
        Err(format!(
            "Failed to query GitHub Releases: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

fn http_download_file(url: &str, dest: &Path) -> Result<(), String> {
    let curl_bin = if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    };

    let mut curl_cmd = Command::new(curl_bin);
    configure_hidden_command(&mut curl_cmd);
    if let Ok(output) = curl_cmd
        .args([
            "-fsSL",
            "-L",
            "-H",
            "User-Agent: ptyloom-updater",
            "-o",
            &dest.to_string_lossy(),
            url,
        ])
        .output()
    {
        if output.status.success() {
            return Ok(());
        }
    }

    #[cfg(target_os = "windows")]
    {
        let u = url.replace('\'', "''");
        let d = dest.to_string_lossy().replace('\'', "''");
        let ps = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             Invoke-WebRequest -Uri '{u}' -OutFile '{d}' -Headers @{{'User-Agent'='ptyloom-updater'}}"
        );
        let mut cmd = Command::new("powershell.exe");
        configure_hidden_command(&mut cmd);
        let output = cmd
            .args(["-NoProfile", "-Command", &ps])
            .output()
            .map_err(|e| format!("Download execution failed: {e}"))?;
        if output.status.success() {
            return Ok(());
        }
        return Err(format!(
            "File download failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let output = Command::new("wget")
            .args([
                "-q",
                "--user-agent=ptyloom-updater",
                "-O",
                &dest.to_string_lossy(),
                url,
            ])
            .output()
            .map_err(|e| format!("Download execution failed (curl/wget): {e}"))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(format!(
                "File download failed: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }
}

fn extract_archive(archive: &Path, dest: &Path) -> Result<(), String> {
    fs::create_dir_all(dest)
        .map_err(|e| format!("Failed to create temp extraction folder: {e}"))?;

    let lower = archive
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        let tar_bin = if cfg!(target_os = "windows") {
            "tar.exe"
        } else {
            "tar"
        };
        let mut cmd = Command::new(tar_bin);
        configure_hidden_command(&mut cmd);
        let output = cmd
            .args([
                "-xzf",
                &archive.to_string_lossy(),
                "-C",
                &dest.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("tar execution failed: {e}"))?;
        if output.status.success() {
            return Ok(());
        }
        return Err("Failed to extract tar.gz archive.".into());
    }

    if lower.ends_with(".zip") {
        #[cfg(target_os = "windows")]
        {
            let mut tar_cmd = Command::new("tar.exe");
            configure_hidden_command(&mut tar_cmd);
            if let Ok(output) = tar_cmd
                .args([
                    "-xf",
                    &archive.to_string_lossy(),
                    "-C",
                    &dest.to_string_lossy(),
                ])
                .output()
            {
                if output.status.success() {
                    return Ok(());
                }
            }
            let a = archive.to_string_lossy().replace('\'', "''");
            let d = dest.to_string_lossy().replace('\'', "''");
            let mut ps_cmd = Command::new("powershell.exe");
            configure_hidden_command(&mut ps_cmd);
            let output = ps_cmd
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!("Expand-Archive -LiteralPath '{a}' -DestinationPath '{d}' -Force"),
                ])
                .output()
                .map_err(|e| format!("PowerShell Expand-Archive failed: {e}"))?;
            if output.status.success() {
                return Ok(());
            }
            return Err("Failed to extract zip archive.".into());
        }

        #[cfg(not(target_os = "windows"))]
        {
            if let Ok(output) = Command::new("unzip")
                .args([
                    "-oq",
                    &archive.to_string_lossy(),
                    "-d",
                    &dest.to_string_lossy(),
                ])
                .output()
            {
                if output.status.success() {
                    return Ok(());
                }
            }
            let output = Command::new("tar")
                .args([
                    "-xf",
                    &archive.to_string_lossy(),
                    "-C",
                    &dest.to_string_lossy(),
                ])
                .output()
                .map_err(|e| format!("unzip/tar failed: {e}"))?;
            if output.status.success() {
                return Ok(());
            }
            return Err("Failed to extract zip archive.".into());
        }
    }

    #[cfg(target_os = "macos")]
    if lower.ends_with(".dmg") {
        let mount_dir = dest.parent().unwrap_or(dest).join("dmg_mount");
        let _ = fs::remove_dir_all(&mount_dir);
        fs::create_dir_all(&mount_dir)
            .map_err(|e| format!("Failed to create DMG mount point: {e}"))?;

        let attach_out = Command::new("hdiutil")
            .args([
                "attach",
                "-nobrowse",
                "-readonly",
                "-mountpoint",
                &mount_dir.to_string_lossy(),
                &archive.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("Failed to invoke hdiutil attach: {e}"))?;
        if !attach_out.status.success() {
            let _ = fs::remove_dir_all(&mount_dir);
            return Err("Failed to mount DMG update image.".into());
        }

        let copy_res = (|| -> Result<(), String> {
            let entries = fs::read_dir(&mount_dir)
                .map_err(|e| format!("Failed to read mounted DMG contents: {e}"))?;
            for entry in entries.flatten() {
                let name = entry.file_name();
                if name.to_string_lossy() == "Applications" {
                    continue;
                }
                let src = entry.path();
                let dst = dest.join(&name);
                let cp_out = Command::new("cp")
                    .args(["-Rf", &src.to_string_lossy(), &dst.to_string_lossy()])
                    .output()
                    .map_err(|e| format!("Failed to copy from DMG: {e}"))?;
                if !cp_out.status.success() {
                    return Err(format!("Failed to copy {} from DMG", src.display()));
                }
            }
            Ok(())
        })();

        let _ = Command::new("hdiutil")
            .args(["detach", &mount_dir.to_string_lossy(), "-force"])
            .output();
        let _ = fs::remove_dir_all(&mount_dir);
        return copy_res;
    }

    Err(format!("Unsupported archive format: {}", archive.display()))
}

pub fn check_for_updates(current_version: &str) -> Result<UpdateCheckResult, String> {
    let json = http_get_text(RELEASES_LATEST_API)?;
    let release: GithubRelease =
        serde_json::from_str(&json).map_err(|e| format!("Failed to parse release JSON: {e}"))?;

    let latest_ver = parse_release_version(&release.tag_name)?;
    let current_ver = parse_release_version(current_version)?;
    let has_update = latest_ver > current_ver;

    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let asset = select_release_asset(&release.assets, os, arch);

    Ok(UpdateCheckResult {
        current_version: current_ver.to_string(),
        latest_version: latest_ver.to_string(),
        has_update,
        release_url: release.html_url,
        release_notes: release.body,
        asset_name: asset.map(|a| a.name.clone()),
        download_url: asset.map(|a| a.browser_download_url.clone()),
    })
}

pub fn download_and_stage_update(
    download_url: &str,
    asset_name: &str,
) -> Result<StagedUpdate, String> {
    let sanitized_name = Path::new(asset_name)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("ptyloom-update.zip");
    let temp_root = std::env::temp_dir().join(format!("ptyloom_update_{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_root);
    fs::create_dir_all(&temp_root)
        .map_err(|e| format!("Failed to create temporary update directory: {e}"))?;

    let archive_path = temp_root.join(sanitized_name);
    let extract_dir = temp_root.join("extracted");

    if let Err(err) = (|| -> Result<(), String> {
        http_download_file(download_url, &archive_path)?;
        extract_archive(&archive_path, &extract_dir)?;
        let _ = fs::remove_file(&archive_path);
        Ok(())
    })() {
        let _ = fs::remove_dir_all(&temp_root);
        return Err(err);
    }

    let package_root = find_extracted_package_root(&extract_dir);
    Ok(StagedUpdate {
        temp_root,
        package_root,
    })
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn sh_quote(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\'', "'\"'\"'");
    format!("'{s}'")
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
pub(crate) fn build_unix_update_script(
    package_root: &Path,
    install_dir: &Path,
    current_exe: &Path,
    temp_root: &Path,
    current_pid: u32,
    is_macos: bool,
) -> String {
    let pkg_q = sh_quote(package_root);
    let dst_q = sh_quote(install_dir);
    let temp_q = sh_quote(temp_root);
    let app_bundle = install_dir.join("Ptyloom Terminal.app");
    let pkg_app_bundle = package_root.join("Ptyloom Terminal.app");
    let flat_bin = install_dir.join("ptyloom");

    let macos_cleanup = if is_macos {
        let app_q = sh_quote(&app_bundle);
        let pkg_app_q = sh_quote(&pkg_app_bundle);
        format!("if [ -d {pkg_app_q} ]; then rm -rf {app_q}; fi\n")
    } else {
        String::new()
    };

    let relaunch_cmd = if is_macos {
        let app_q = sh_quote(&app_bundle);
        let cur_q = sh_quote(current_exe);
        format!(
            "if [ -d {app_q} ]; then open {app_q}; else nohup {cur_q} >/dev/null 2>&1 & fi"
        )
    } else {
        let bin_q = sh_quote(&flat_bin);
        let cur_q = sh_quote(current_exe);
        format!(
            "if [ -x {bin_q} ]; then nohup {bin_q} >/dev/null 2>&1 & else nohup {cur_q} >/dev/null 2>&1 & fi"
        )
    };

    format!(
        "#!/bin/sh\n\
         PID={current_pid}\n\
         COUNT=0\n\
         while kill -0 \"$PID\" 2>/dev/null; do\n\
           sleep 0.3\n\
           COUNT=$((COUNT+1))\n\
           if [ \"$COUNT\" -ge 40 ]; then\n\
             kill -9 \"$PID\" 2>/dev/null || true\n\
             break\n\
           fi\n\
         done\n\
         sleep 0.3\n\
         {macos_cleanup}cp -Rf {pkg_q}/. {dst_q}/\n\
         rm -f {dst_q}/ptyloom-manager\n\
         {relaunch_cmd}\n\
         rm -rf {temp_q}\n"
    )
}

pub fn spawn_detached_update_applier(
    staged: &StagedUpdate,
    install_dir: &Path,
    current_exe: &Path,
    current_pid: u32,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let script_path = staged.temp_root.join("apply_update.ps1");
        let pkg = staged.package_root.to_string_lossy().replace('\'', "''");
        let dst = install_dir.to_string_lossy().replace('\'', "''");
        let temp = staged.temp_root.to_string_lossy().replace('\'', "''");
        let preferred_exe = install_dir.join("ptyloom.exe");
        let relaunch = if preferred_exe.exists() {
            preferred_exe.to_string_lossy().replace('\'', "''")
        } else {
            current_exe.to_string_lossy().replace('\'', "''")
        };

        let script = format!(
            "$ErrorActionPreference = 'SilentlyContinue'\r\n\
             $pidToWait = {current_pid}\r\n\
             $pkgRoot = '{pkg}'\r\n\
             $installDir = '{dst}'\r\n\
             $tempRoot = '{temp}'\r\n\
             $relaunchExe = '{relaunch}'\r\n\
             try {{ Wait-Process -Id $pidToWait -Timeout 10 -ErrorAction SilentlyContinue }} catch {{}}\r\n\
             $proc = Get-Process -Id $pidToWait -ErrorAction SilentlyContinue\r\n\
             if ($proc) {{ try {{ Stop-Process -Id $pidToWait -Force -ErrorAction SilentlyContinue }} catch {{}} }}\r\n\
             Start-Sleep -Milliseconds 500\r\n\
             for ($i = 0; $i -lt 5; $i++) {{\r\n\
               $ok = $true\r\n\
               try {{\r\n\
                 Get-ChildItem -LiteralPath $pkgRoot -Force | ForEach-Object {{\r\n\
                   $target = Join-Path $installDir $_.Name\r\n\
                   if ($_.PSIsContainer) {{\r\n\
                     Copy-Item -LiteralPath $_.FullName -Destination $installDir -Recurse -Force\r\n\
                   }} else {{\r\n\
                     Copy-Item -LiteralPath $_.FullName -Destination $target -Force\r\n\
                   }}\r\n\
                 }}\r\n\
               }} catch {{ $ok = $false }}\r\n\
               if ($ok) {{ break }}\r\n\
               Start-Sleep -Milliseconds 500\r\n\
             }}\r\n\
             $legacyMgr = Join-Path $installDir 'ptyloom-manager.exe'\r\n\
             if (Test-Path -LiteralPath $legacyMgr) {{ Remove-Item -LiteralPath $legacyMgr -Force -ErrorAction SilentlyContinue }}\r\n\
             if (Test-Path -LiteralPath $relaunchExe) {{ Start-Process -FilePath $relaunchExe -WorkingDirectory $installDir }}\r\n\
             Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue\r\n"
        );

        fs::write(&script_path, script)
            .map_err(|e| format!("Failed to write update script: {e}"))?;

        let mut cmd = Command::new("powershell.exe");
        configure_hidden_command(&mut cmd);
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn update helper: {e}"))?;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::os::unix::fs::PermissionsExt;

        let script_path = staged.temp_root.join("apply_update.sh");
        let script = build_unix_update_script(
            &staged.package_root,
            install_dir,
            current_exe,
            &staged.temp_root,
            current_pid,
            cfg!(target_os = "macos"),
        );

        fs::write(&script_path, script)
            .map_err(|e| format!("Failed to write update script: {e}"))?;
        let _ = fs::set_permissions(&script_path, fs::Permissions::from_mode(0o700));

        Command::new("sh")
            .arg(&script_path)
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to spawn update helper: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ptyloom_upd_{label}_{}_{:?}",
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
    fn version_comparison_detects_newer_release() {
        assert!(is_newer_version("0.4.0", "v0.5.0").unwrap());
        assert!(is_newer_version("0.4.0", "0.4.1").unwrap());
        assert!(!is_newer_version("0.5.0", "v0.5.0").unwrap());
        assert!(!is_newer_version("0.5.0", "v0.4.0").unwrap());
    }

    #[test]
    fn select_release_asset_matches_os_and_arch() {
        let assets = vec![
            GithubAsset {
                name: "ptyloom-v0.5.0-windows-x86_64.zip".into(),
                browser_download_url: "https://example.com/win.zip".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.5.0-macos-arm64.tar.gz".into(),
                browser_download_url: "https://example.com/mac-arm64.tar.gz".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.5.0-macos-arm64.zip".into(),
                browser_download_url: "https://example.com/mac-arm64.zip".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.5.0-macos-x86_64.tar.gz".into(),
                browser_download_url: "https://example.com/mac-x86_64.tar.gz".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.5.0-macos-x86_64.zip".into(),
                browser_download_url: "https://example.com/mac-x86_64.zip".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.5.0-linux-x86_64.tar.gz".into(),
                browser_download_url: "https://example.com/linux.tar.gz".into(),
            },
        ];

        assert_eq!(
            select_release_asset(&assets, "windows", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.5.0-windows-x86_64.zip"
        );
        assert_eq!(
            select_release_asset(&assets, "macos", "aarch64")
                .unwrap()
                .name,
            "ptyloom-v0.5.0-macos-arm64.tar.gz"
        );
        assert_eq!(
            select_release_asset(&assets, "macos", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.5.0-macos-x86_64.tar.gz"
        );
        assert_eq!(
            select_release_asset(&assets, "linux", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.5.0-linux-x86_64.tar.gz"
        );

        let v094_assets = vec![
            GithubAsset {
                name: "ptyloom-v0.9.4-windows-x86_64.msi".into(),
                browser_download_url: "https://example.com/win-x64.msi".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.9.4-windows-x86_64.zip".into(),
                browser_download_url: "https://example.com/win-x64.zip".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.9.4-windows-arm64.msi".into(),
                browser_download_url: "https://example.com/win-arm64.msi".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.9.4-windows-arm64.zip".into(),
                browser_download_url: "https://example.com/win-arm64.zip".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.9.4-macos-universal.dmg".into(),
                browser_download_url: "https://example.com/mac-universal.dmg".into(),
            },
        ];
        assert_eq!(
            select_release_asset(&v094_assets, "windows", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.9.4-windows-x86_64.zip"
        );
        assert_eq!(
            select_release_asset(&v094_assets, "windows", "aarch64")
                .unwrap()
                .name,
            "ptyloom-v0.9.4-windows-arm64.zip"
        );
        assert_eq!(
            select_release_asset(&v094_assets, "macos", "aarch64")
                .unwrap()
                .name,
            "ptyloom-v0.9.4-macos-universal.dmg"
        );
        assert_eq!(
            select_release_asset(&v094_assets, "macos", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.9.4-macos-universal.dmg"
        );

        let v0101_assets = vec![
            GithubAsset {
                name: "ptyloom-v0.10.1-macos-universal.dmg".into(),
                browser_download_url: "https://example.com/mac-universal.dmg".into(),
            },
            GithubAsset {
                name: "ptyloom-v0.10.1-macos-universal.tar.gz".into(),
                browser_download_url: "https://example.com/mac-universal.tar.gz".into(),
            },
        ];
        assert_eq!(
            select_release_asset(&v0101_assets, "macos", "aarch64")
                .unwrap()
                .name,
            "ptyloom-v0.10.1-macos-universal.tar.gz"
        );
        assert_eq!(
            select_release_asset(&v0101_assets, "macos", "x86_64")
                .unwrap()
                .name,
            "ptyloom-v0.10.1-macos-universal.tar.gz"
        );
    }

    #[test]
    fn find_extracted_package_root_unwraps_single_subdir() {
        let dir = test_temp_dir("unwrap");
        let nested = dir.join("ptyloom-v0.5.0-linux-x86_64");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("ptyloom"), b"bin").unwrap();

        assert_eq!(find_extracted_package_root(&dir), nested);

        fs::write(dir.join("extra.txt"), b"x").unwrap();
        assert_eq!(find_extracted_package_root(&dir), dir);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_install_dir_handles_macos_app_bundle_and_flat_dir() {
        let flat = PathBuf::from("/opt/ptyloom/ptyloom");
        assert_eq!(resolve_install_dir(&flat), Some(PathBuf::from("/opt/ptyloom")));

        let mac_bundle = PathBuf::from(
            "/Applications/Ptyloom/Ptyloom Terminal.app/Contents/MacOS/ptyloom-desktop",
        );
        assert_eq!(
            resolve_install_dir(&mac_bundle),
            Some(PathBuf::from("/Applications/Ptyloom"))
        );
    }

    #[test]
    fn unix_update_script_replaces_macos_app_bundle_cleanly() {
        let pkg_root = Path::new("/tmp/ptyloom_upd/extracted/ptyloom-v0.8.0-macos-arm64");
        let install_dir = Path::new("/Applications/Ptyloom");
        let current_exe = Path::new("/Applications/Ptyloom/Ptyloom Terminal.app/Contents/MacOS/ptyloom-desktop");
        let temp_root = Path::new("/tmp/ptyloom_upd");

        let expected_app = install_dir.join("Ptyloom Terminal.app");
        let expected_pkg_app = pkg_root.join("Ptyloom Terminal.app");
        let expected_app_q = sh_quote(&expected_app);
        let expected_pkg_app_q = sh_quote(&expected_pkg_app);

        let mac_script = build_unix_update_script(
            pkg_root,
            install_dir,
            current_exe,
            temp_root,
            1234,
            true,
        );
        let rm_pos = mac_script
            .find(&format!("rm -rf {expected_app_q}"))
            .unwrap();
        let cp_pos = mac_script.find("cp -Rf ").unwrap();
        assert!(rm_pos < cp_pos);
        assert!(mac_script.contains(&format!(
            "if [ -d {expected_pkg_app_q} ]; then rm -rf {expected_app_q}; fi"
        )));
        assert!(mac_script.contains(&format!("open {expected_app_q}")));

        let linux_install = Path::new("/opt/ptyloom");
        let linux_bin_q = sh_quote(&linux_install.join("ptyloom"));
        let linux_script = build_unix_update_script(
            Path::new("/tmp/ptyloom_upd/extracted/ptyloom-v0.8.0-linux"),
            linux_install,
            Path::new("/opt/ptyloom/ptyloom"),
            temp_root,
            5678,
            false,
        );
        assert!(!linux_script.contains("Ptyloom Terminal.app"));
        assert!(linux_script.contains(&format!("nohup {linux_bin_q}")));
    }

    #[test]
    fn store_managed_detection_handles_msix_codes_windowsapps_path_and_flags() {
        assert!(classify_package_full_name_result(0));
        assert!(classify_package_full_name_result(122));
        assert!(!classify_package_full_name_result(15700));
        assert!(!classify_package_full_name_result(5));

        assert!(is_store_install_path(Path::new(
            r"C:\Program Files\WindowsApps\Othkkartho.Ptyloom_0.9.4.0_x64__abc\ptyloom.exe"
        )));
        assert!(is_store_install_path(Path::new(
            "C:/Program Files/WindowsApps/Othkkartho.Ptyloom/ptyloom.exe"
        )));
        assert!(!is_store_install_path(Path::new(
            r"C:\Program Files\MyWindowsAppsTool\ptyloom.exe"
        )));
        assert!(!is_store_install_path(Path::new(
            r"C:\Program Files\Ptyloom\ptyloom.exe"
        )));
        assert!(!is_store_install_path(Path::new(
            "/Applications/Ptyloom.app/Contents/MacOS/ptyloom-desktop"
        )));

        assert!(is_store_managed_install_with(true, false, None));
        assert!(is_store_managed_install_with(false, true, None));
        assert!(is_store_managed_install_with(
            false,
            false,
            Some(Path::new(r"C:\Program Files\WindowsApps\App\ptyloom.exe"))
        ));
        assert!(!is_store_managed_install_with(
            false,
            false,
            Some(Path::new(r"C:\Program Files\Ptyloom\ptyloom.exe"))
        ));
    }
}

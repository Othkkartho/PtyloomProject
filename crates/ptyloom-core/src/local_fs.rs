use crate::backend::SessionError;
use ptyloom_protocol::{LocalFsEntry, LocalFsInfo};
use std::path::Path;
use std::time::UNIX_EPOCH;

pub fn get_local_fs_info() -> LocalFsInfo {
    #[cfg(windows)]
    let home_dir = std::env::var("USERPROFILE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "C:\\".to_string());

    #[cfg(not(windows))]
    let home_dir = std::env::var("HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "/".to_string());

    #[cfg(windows)]
    let roots = {
        let mut found = Vec::new();
        for letter in b'A'..=b'Z' {
            let root = format!("{}:\\", letter as char);
            if Path::new(&root).exists() {
                found.push(root);
            }
        }
        if found.is_empty() {
            found.push("C:\\".to_string());
        }
        found
    };

    #[cfg(not(windows))]
    let roots = vec!["/".to_string()];

    LocalFsInfo {
        home_dir,
        roots,
        separator: std::path::MAIN_SEPARATOR.to_string(),
    }
}

pub fn classify_local_file_type(name: &str, is_dir: bool) -> String {
    if is_dir {
        return "Folder".to_string();
    }
    if let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str()) {
        let upper = ext.trim().to_ascii_uppercase();
        if !upper.is_empty() {
            return format!("{upper} File");
        }
    }
    "File".to_string()
}

pub fn list_local_dir(path: &str) -> Result<Vec<LocalFsEntry>, SessionError> {
    let trimmed = path.trim();
    let target = if trimmed.is_empty() || trimmed == "." {
        get_local_fs_info().home_dir
    } else {
        trimmed.to_string()
    };

    let read_dir = std::fs::read_dir(&target)?;
    let mut entries = Vec::new();

    for item in read_dir {
        let Ok(entry) = item else { continue };
        let raw_name = entry.file_name().to_string_lossy().into_owned();
        if raw_name.is_empty() {
            continue;
        }
        let name = crate::filename_norm::normalize_nfc(&raw_name);
        let file_type_meta = entry.file_type().ok();
        let is_symlink = file_type_meta.is_some_and(|ft| ft.is_symlink());
        let entry_path = entry.path();
        let meta = if is_symlink {
            std::fs::metadata(&entry_path).ok()
        } else {
            entry.metadata().ok()
        };
        let Some(meta) = meta else { continue };
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        let file_type = classify_local_file_type(&name, is_dir);
        let full_path = entry_path.to_string_lossy().into_owned();

        entries.push(LocalFsEntry {
            name,
            path: full_path,
            is_dir,
            is_symlink,
            size,
            modified,
            file_type,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(entries)
}

pub fn local_mkdir(path: &str) -> Result<(), SessionError> {
    std::fs::create_dir(path)?;
    Ok(())
}

pub fn local_rename(from: &str, to: &str) -> Result<(), SessionError> {
    std::fs::rename(from, to)?;
    Ok(())
}

pub fn local_remove(path: &str, is_dir: bool) -> Result<(), SessionError> {
    if is_dir {
        if let Ok(meta) = std::fs::symlink_metadata(path) {
            if meta.file_type().is_symlink() {
                if std::fs::remove_file(path).is_ok() {
                    return Ok(());
                }
                std::fs::remove_dir(path)?;
                return Ok(());
            }
        }
        std::fs::remove_dir_all(path)?;
    } else {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn local_fs_info_returns_valid_home_and_roots() {
        let info = get_local_fs_info();
        assert!(!info.home_dir.is_empty());
        assert!(!info.roots.is_empty());
        assert!(!info.separator.is_empty());
    }

    #[test]
    fn classify_local_file_type_formats_dirs_extensions_and_plain_files() {
        assert_eq!(classify_local_file_type("docs", true), "Folder");
        assert_eq!(classify_local_file_type("archive.tar.gz", false), "GZ File");
        assert_eq!(classify_local_file_type("notes.txt", false), "TXT File");
        assert_eq!(classify_local_file_type("Makefile", false), "File");
    }

    #[test]
    fn local_fs_crud_list_mkdir_rename_remove_roundtrip() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("ptyloom-local-fs-test-{nanos}"));
        std::fs::create_dir_all(&root).unwrap();

        let sub = root.join("alpha");
        local_mkdir(sub.to_str().unwrap()).unwrap();
        let file = root.join("hello.txt");
        std::fs::write(&file, b"world").unwrap();

        let entries = list_local_dir(root.to_str().unwrap()).unwrap();
        assert_eq!(entries.len(), 2);
        assert!(entries[0].is_dir);
        assert_eq!(entries[0].name, "alpha");
        assert!(!entries[1].is_dir);
        assert_eq!(entries[1].name, "hello.txt");
        assert_eq!(entries[1].size, 5);
        assert_eq!(entries[1].file_type, "TXT File");

        let renamed = root.join("renamed.txt");
        local_rename(file.to_str().unwrap(), renamed.to_str().unwrap()).unwrap();
        assert!(renamed.exists());

        local_remove(renamed.to_str().unwrap(), false).unwrap();
        local_remove(sub.to_str().unwrap(), true).unwrap();
        assert!(list_local_dir(root.to_str().unwrap()).unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn list_local_dir_normalizes_nfd_hangul_names_to_nfc() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("ptyloom-local-fs-nfc-{nanos}"));
        std::fs::create_dir_all(&root).unwrap();

        let nfd_name = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt";
        let file = root.join(nfd_name);
        std::fs::write(&file, b"ok").unwrap();

        let entries = list_local_dir(root.to_str().unwrap()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "한글.txt");

        let _ = std::fs::remove_dir_all(&root);
    }
}

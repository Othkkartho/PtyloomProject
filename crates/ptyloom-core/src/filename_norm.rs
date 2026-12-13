use std::path::{Component, Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

/// Normalizes any Unicode string to Linux-standard NFC (Canonical Composition)
/// so macOS NFD Hangul Jamo filenames do not split when transferred to Windows/Linux.
pub fn normalize_nfc(input: &str) -> String {
    input.nfc().collect()
}

/// Normalizes each segment of a `/` separated remote path to NFC while preserving
/// leading `/` and trailing slash structure.
pub fn normalize_remote_path_nfc(path: &str) -> String {
    if path.is_empty() {
        return String::new();
    }
    let has_leading_slash = path.starts_with('/');
    let has_trailing_slash = path.len() > 1 && path.ends_with('/');
    let normalized_segments: Vec<String> = path
        .split('/')
        .filter(|seg| !seg.is_empty())
        .map(normalize_nfc)
        .collect();

    if normalized_segments.is_empty() {
        return if has_leading_slash {
            "/".to_string()
        } else {
            String::new()
        };
    }

    let mut out = String::new();
    if has_leading_slash {
        out.push('/');
    }
    out.push_str(&normalized_segments.join("/"));
    if has_trailing_slash {
        out.push('/');
    }
    out
}

/// Normalizes local filesystem path components to NFC while preserving drive prefixes
/// (`C:\`), root directories, `.` and `..`.
pub fn normalize_local_target_path<P: AsRef<Path>>(path: P) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.as_ref().components() {
        match comp {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(comp.as_os_str()),
            Component::CurDir => out.push("."),
            Component::ParentDir => out.push(".."),
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                out.push(normalize_nfc(&s));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nfd_hangul_converts_to_linux_nfc() {
        let nfd = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt";
        let nfc = "\u{D55C}\u{AE00}.txt"; // "한글.txt"
        assert_ne!(nfd, nfc);
        assert_eq!(normalize_nfc(nfd), nfc);
    }

    #[test]
    fn remote_path_normalizes_all_segments_to_nfc() {
        let nfd_dir = "\u{1106}\u{1162}\u{11A8}\u{1107}\u{116E}\u{11A8}"; // 맥북
        let nfd_file = "\u{1110}\u{1166}\u{1109}\u{1173}\u{1110}\u{1173}.log"; // 테스트.log
        let remote = format!("/home/user/{nfd_dir}/{nfd_file}");
        assert_eq!(normalize_remote_path_nfc(&remote), "/home/user/맥북/테스트.log");
        assert_eq!(normalize_remote_path_nfc("/"), "/");
    }

    #[test]
    fn local_target_path_preserves_root_and_normalizes_segments() {
        let nfd_name = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}_\u{110B}\u{116D}\u{11BC}\u{1106}\u{1167}\u{11BC}.txt";
        let input = PathBuf::from("downloads").join(nfd_name);
        let normalized = normalize_local_target_path(&input);
        assert_eq!(normalized, PathBuf::from("downloads").join("한글_용명.txt"));

        #[cfg(windows)]
        {
            let win_in = PathBuf::from(format!("C:\\Users\\test\\{nfd_name}"));
            let win_out = normalize_local_target_path(&win_in);
            assert_eq!(win_out, PathBuf::from("C:\\Users\\test\\한글_용명.txt"));
        }
    }
}

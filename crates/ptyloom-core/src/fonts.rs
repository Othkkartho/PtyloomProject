use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SystemFontInfo {
    pub family: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub localized_names: BTreeMap<String, String>,
}

const MAX_SCAN_DEPTH: usize = 4;
const MAX_NUM_TABLES: u16 = 256;
const MAX_TTC_FONTS: u32 = 512;
const MAX_NAME_TABLE_BYTES: u32 = 2 * 1024 * 1024;

const FALLBACK_FONTS: &[&str] = &[
    "Cascadia Code",
    "Consolas",
    "Courier New",
    "DejaVu Sans Mono",
    "Fira Code",
    "JetBrains Mono",
    "Menlo",
    "Monaco",
    "monospace",
];

fn read_u16_be<R: Read>(reader: &mut R) -> Option<u16> {
    let mut buf = [0u8; 2];
    reader.read_exact(&mut buf).ok()?;
    Some(u16::from_be_bytes(buf))
}

fn read_u32_be<R: Read>(reader: &mut R) -> Option<u32> {
    let mut buf = [0u8; 4];
    reader.read_exact(&mut buf).ok()?;
    Some(u32::from_be_bytes(buf))
}

fn decode_name_bytes(platform_id: u16, encoding_id: u16, bytes: &[u8]) -> Option<String> {
    let decoded = match platform_id {
        0 | 3 => {
            if bytes.len() < 2 || bytes.len() % 2 != 0 {
                return None;
            }
            let units: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                .collect();
            String::from_utf16_lossy(&units)
        }
        1 if encoding_id == 0 => bytes.iter().map(|&b| b as char).collect(),
        _ => return None,
    };

    let trimmed = decoded.trim().trim_matches('\0').trim();
    if trimmed.is_empty()
        || trimmed.starts_with('.')
        || trimmed.starts_with('@')
        || trimmed.chars().any(|c| c.is_control())
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn parse_name_table(data: &[u8]) -> Option<SystemFontInfo> {
    if data.len() < 6 {
        return None;
    }
    let count = u16::from_be_bytes([data[2], data[3]]) as usize;
    let string_offset = u16::from_be_bytes([data[4], data[5]]) as usize;
    if string_offset > data.len() || 6 + count * 12 > data.len() {
        return None;
    }

    let mut best_id16: Option<(u8, String)> = None;
    let mut best_id1: Option<(u8, String)> = None;
    let mut loc_id16: BTreeMap<&'static str, String> = BTreeMap::new();
    let mut loc_id1: BTreeMap<&'static str, String> = BTreeMap::new();

    for i in 0..count {
        let rec_start = 6 + i * 12;
        let rec = &data[rec_start..rec_start + 12];
        let platform_id = u16::from_be_bytes([rec[0], rec[1]]);
        let encoding_id = u16::from_be_bytes([rec[2], rec[3]]);
        let language_id = u16::from_be_bytes([rec[4], rec[5]]);
        let name_id = u16::from_be_bytes([rec[6], rec[7]]);
        let length = u16::from_be_bytes([rec[8], rec[9]]) as usize;
        let offset = u16::from_be_bytes([rec[10], rec[11]]) as usize;

        if name_id != 1 && name_id != 16 {
            continue;
        }
        let str_start = string_offset.saturating_add(offset);
        let str_end = str_start.saturating_add(length);
        if str_end > data.len() || length == 0 {
            continue;
        }
        let Some(text) = decode_name_bytes(platform_id, encoding_id, &data[str_start..str_end])
        else {
            continue;
        };

        // Higher priority score is better: Windows EN-US (3, 0x0409) > Windows any (3) > Unicode (0) > Mac EN (1, 0)
        let priority = match (platform_id, language_id) {
            (3, 0x0409) => 4,
            (3, _) => 3,
            (0, _) => 2,
            (1, 0) => 1,
            _ => 0,
        };

        let target = if name_id == 16 {
            &mut best_id16
        } else {
            &mut best_id1
        };
        if target.as_ref().is_none_or(|(p, _)| priority > *p) {
            *target = Some((priority, text.clone()));
        }

        if platform_id == 3 {
            let lang_code = match language_id {
                0x0412 => Some("ko"),
                0x0409 | 0x0809 => Some("en"),
                _ => None,
            };
            if let Some(code) = lang_code {
                let loc_map = if name_id == 16 {
                    &mut loc_id16
                } else {
                    &mut loc_id1
                };
                loc_map.entry(code).or_insert(text);
            }
        } else if platform_id == 0 || (platform_id == 1 && encoding_id == 0 && language_id == 0) {
            let loc_map = if name_id == 16 {
                &mut loc_id16
            } else {
                &mut loc_id1
            };
            loc_map.entry("en").or_insert(text);
        }
    }

    let family = best_id16.or(best_id1).map(|(_, name)| name)?;
    let mut localized_names = BTreeMap::new();
    for code in ["ko", "en"] {
        if let Some(name) = loc_id16.get(code).or_else(|| loc_id1.get(code)) {
            if !name.trim().is_empty() {
                localized_names.insert(code.to_string(), name.clone());
            }
        }
    }

    Some(SystemFontInfo {
        family,
        localized_names,
    })
}

fn parse_sfnt_face<R: Read + Seek>(reader: &mut R, offset: u64) -> Option<SystemFontInfo> {
    reader.seek(SeekFrom::Start(offset)).ok()?;
    let mut tag = [0u8; 4];
    reader.read_exact(&mut tag).ok()?;
    let valid_sfnt =
        tag == [0x00, 0x01, 0x00, 0x00] || &tag == b"OTTO" || &tag == b"true";
    if !valid_sfnt {
        return None;
    }

    let num_tables = read_u16_be(reader)?;
    if num_tables == 0 || num_tables > MAX_NUM_TABLES {
        return None;
    }
    // Skip searchRange, entrySelector, rangeShift (6 bytes)
    reader.seek(SeekFrom::Current(6)).ok()?;

    let mut name_table_loc: Option<(u32, u32)> = None;
    for _ in 0..num_tables {
        let mut table_tag = [0u8; 4];
        reader.read_exact(&mut table_tag).ok()?;
        let _checksum = read_u32_be(reader)?;
        let table_offset = read_u32_be(reader)?;
        let table_len = read_u32_be(reader)?;
        if &table_tag == b"name" {
            name_table_loc = Some((table_offset, table_len));
            break;
        }
    }

    let (table_offset, table_len) = name_table_loc?;
    if table_len < 6 || table_len > MAX_NAME_TABLE_BYTES {
        return None;
    }

    reader.seek(SeekFrom::Start(table_offset as u64)).ok()?;
    let mut buf = vec![0u8; table_len as usize];
    reader.read_exact(&mut buf).ok()?;
    parse_name_table(&buf)
}

/// Extracts font family metadata (canonical and localized names) from an OpenType/TrueType/TTC stream.
pub fn extract_font_infos_from_reader<R: Read + Seek>(reader: &mut R) -> Vec<SystemFontInfo> {
    if reader.seek(SeekFrom::Start(0)).is_err() {
        return Vec::new();
    }
    let mut header = [0u8; 4];
    if reader.read_exact(&mut header).is_err() {
        return Vec::new();
    }

    if &header == b"ttcf" {
        let Some(_version) = read_u32_be(reader) else {
            return Vec::new();
        };
        let Some(num_fonts) = read_u32_be(reader) else {
            return Vec::new();
        };
        let count = num_fonts.min(MAX_TTC_FONTS);
        let mut offsets = Vec::with_capacity(count as usize);
        for _ in 0..count {
            let Some(off) = read_u32_be(reader) else {
                break;
            };
            offsets.push(off as u64);
        }
        let mut infos = Vec::new();
        for off in offsets {
            if let Some(info) = parse_sfnt_face(reader, off) {
                infos.push(info);
            }
        }
        return infos;
    }

    parse_sfnt_face(reader, 0).into_iter().collect()
}

/// Extracts font family names from an OpenType/TrueType/TTC stream.
pub fn extract_font_families_from_reader<R: Read + Seek>(reader: &mut R) -> Vec<String> {
    extract_font_infos_from_reader(reader)
        .into_iter()
        .map(|f| f.family)
        .collect()
}

/// Extracts font family metadata from a font file path.
pub fn extract_font_infos_from_file(path: &Path) -> Vec<SystemFontInfo> {
    let Ok(file) = File::open(path) else {
        return Vec::new();
    };
    let mut reader = BufReader::new(file);
    extract_font_infos_from_reader(&mut reader)
}

/// Extracts font family names from a font file path.
pub fn extract_font_families_from_file(path: &Path) -> Vec<String> {
    extract_font_infos_from_file(path)
        .into_iter()
        .map(|f| f.family)
        .collect()
}

fn platform_font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let windir = std::env::var_os("WINDIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        dirs.push(windir.join("Fonts"));
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(
                PathBuf::from(local_app_data)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Fonts"),
            );
        }
    }

    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/System/Library/Fonts"));
        dirs.push(PathBuf::from("/System/Library/AssetsV2"));
        dirs.push(PathBuf::from("/Library/Fonts"));
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(home).join("Library").join("Fonts"));
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        dirs.push(PathBuf::from("/usr/share/fonts"));
        dirs.push(PathBuf::from("/usr/local/share/fonts"));
        if let Some(home) = std::env::var_os("HOME") {
            let home_dir = PathBuf::from(home);
            dirs.push(home_dir.join(".local/share/fonts"));
            dirs.push(home_dir.join(".fonts"));
        }
    }

    dirs
}

fn scan_font_dir(
    dir: &Path,
    depth: usize,
    visited_dirs: &mut HashSet<PathBuf>,
    out: &mut BTreeMap<String, SystemFontInfo>,
) {
    if depth > MAX_SCAN_DEPTH || !dir.is_dir() {
        return;
    }
    let canonical = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    if !visited_dirs.insert(canonical) {
        return;
    }

    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            scan_font_dir(&path, depth + 1, visited_dirs, out);
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let lower_ext = ext.to_ascii_lowercase();
        if matches!(lower_ext.as_str(), "ttf" | "otf" | "ttc") {
            for info in extract_font_infos_from_file(&path) {
                out.entry(info.family.to_lowercase())
                    .and_modify(|existing| {
                        for (lang, loc_name) in &info.localized_names {
                            existing
                                .localized_names
                                .entry(lang.clone())
                                .or_insert_with(|| loc_name.clone());
                        }
                    })
                    .or_insert(info);
            }
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux_fc_list_fallback(out: &mut BTreeMap<String, SystemFontInfo>) {
    let Ok(output) = std::process::Command::new("fc-list")
        .args([":", "family"])
        .output()
    else {
        return;
    };
    if !output.status.success() {
        return;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines() {
        for part in line.split(',') {
            let name = part.trim();
            if !name.is_empty() && !name.starts_with('.') && !name.starts_with('@') {
                out.entry(name.to_lowercase()).or_insert_with(|| SystemFontInfo {
                    family: name.to_string(),
                    localized_names: BTreeMap::new(),
                });
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_coretext_font_families() -> Vec<String> {
    use std::ffi::{c_char, c_void, CStr};

    #[link(name = "CoreText", kind = "framework")]
    extern "C" {
        fn CTFontManagerCopyAvailableFontFamilyNames() -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(the_array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(the_array: *const c_void, idx: isize) -> *const c_void;
        fn CFStringGetLength(the_string: *const c_void) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            the_string: *const c_void,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> u8;
        fn CFRelease(cf: *const c_void);
    }

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    let mut names = Vec::new();
    unsafe {
        let array = CTFontManagerCopyAvailableFontFamilyNames();
        if array.is_null() {
            return names;
        }
        let count = CFArrayGetCount(array);
        for i in 0..count {
            let cf_str = CFArrayGetValueAtIndex(array, i);
            if cf_str.is_null() {
                continue;
            }
            let len = CFStringGetLength(cf_str);
            let max_bytes = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 1;
            if max_bytes <= 0 {
                continue;
            }
            let mut buf = vec![0u8; max_bytes as usize];
            if CFStringGetCString(
                cf_str,
                buf.as_mut_ptr() as *mut c_char,
                max_bytes,
                K_CF_STRING_ENCODING_UTF8,
            ) != 0
            {
                if let Ok(s) = CStr::from_ptr(buf.as_ptr() as *const c_char).to_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() && !trimmed.starts_with('.') && !trimmed.starts_with('@')
                    {
                        names.push(trimmed.to_string());
                    }
                }
            }
        }
        CFRelease(array);
    }
    names
}

/// Discovers installed OS system font families with optional OS-registered localized names.
pub fn list_system_fonts() -> Vec<SystemFontInfo> {
    let mut found: BTreeMap<String, SystemFontInfo> = BTreeMap::new();
    let mut visited_dirs = HashSet::new();

    #[cfg(target_os = "macos")]
    {
        // Seed CoreText family names FIRST so macOS WKWebView CSS family names are authoritative,
        // then merge localized display names discovered from font files on disk.
        for family in macos_coretext_font_families() {
            found
                .entry(family.to_lowercase())
                .or_insert_with(|| SystemFontInfo {
                    family,
                    localized_names: BTreeMap::new(),
                });
        }
        for mac_default in ["SF Mono", "Menlo", "Monaco", "Apple SD Gothic Neo"] {
            found
                .entry(mac_default.to_lowercase())
                .or_insert_with(|| SystemFontInfo {
                    family: mac_default.to_string(),
                    localized_names: BTreeMap::new(),
                });
        }
        let mut disk_fonts: BTreeMap<String, SystemFontInfo> = BTreeMap::new();
        for dir in platform_font_dirs() {
            scan_font_dir(&dir, 0, &mut visited_dirs, &mut disk_fonts);
        }
        for (key, info) in disk_fonts {
            found
                .entry(key)
                .and_modify(|existing| {
                    for (lang, loc_name) in &info.localized_names {
                        existing
                            .localized_names
                            .entry(lang.clone())
                            .or_insert_with(|| loc_name.clone());
                    }
                })
                .or_insert(info);
        }
    }

    #[cfg(not(target_os = "macos"))]
    for dir in platform_font_dirs() {
        scan_font_dir(&dir, 0, &mut visited_dirs, &mut found);
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    if found.is_empty() {
        linux_fc_list_fallback(&mut found);
    }

    if found.is_empty() {
        return FALLBACK_FONTS
            .iter()
            .map(|s| SystemFontInfo {
                family: (*s).to_string(),
                localized_names: BTreeMap::new(),
            })
            .collect();
    }

    found.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn encode_utf16_be(s: &str) -> Vec<u8> {
        let mut out = Vec::new();
        for unit in s.encode_utf16() {
            out.extend_from_slice(&unit.to_be_bytes());
        }
        out
    }

    fn build_name_table(records: &[(u16, u16, u16, u16, Vec<u8>)]) -> Vec<u8> {
        let string_offset = (6 + records.len() * 12) as u16;
        let mut table = Vec::new();
        table.extend_from_slice(&0u16.to_be_bytes()); // format 0
        table.extend_from_slice(&(records.len() as u16).to_be_bytes());
        table.extend_from_slice(&string_offset.to_be_bytes());

        let mut string_buf = Vec::new();
        for (platform_id, encoding_id, language_id, name_id, bytes) in records {
            let offset = string_buf.len() as u16;
            let length = bytes.len() as u16;
            string_buf.extend_from_slice(bytes);

            table.extend_from_slice(&platform_id.to_be_bytes());
            table.extend_from_slice(&encoding_id.to_be_bytes());
            table.extend_from_slice(&language_id.to_be_bytes());
            table.extend_from_slice(&name_id.to_be_bytes());
            table.extend_from_slice(&length.to_be_bytes());
            table.extend_from_slice(&offset.to_be_bytes());
        }
        table.extend_from_slice(&string_buf);
        table
    }

    fn build_minimal_sfnt(name_table: &[u8], base_offset: u32) -> Vec<u8> {
        let header_size = 12 + 16; // 1 table record
        let name_offset = base_offset + header_size as u32;
        let mut out = Vec::new();
        out.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        out.extend_from_slice(&1u16.to_be_bytes()); // numTables = 1
        out.extend_from_slice(&[0u8; 6]); // searchRange, entrySelector, rangeShift
        out.extend_from_slice(b"name");
        out.extend_from_slice(&0u32.to_be_bytes()); // checksum
        out.extend_from_slice(&name_offset.to_be_bytes());
        out.extend_from_slice(&(name_table.len() as u32).to_be_bytes());
        out.extend_from_slice(name_table);
        out
    }

    #[test]
    fn prefers_typographic_family_name_id_16_over_name_id_1() {
        let name_table = build_name_table(&[
            (3, 1, 0x0409, 1, encode_utf16_be("Legacy Family Name")),
            (3, 1, 0x0409, 16, encode_utf16_be("JetBrains Mono")),
        ]);
        let sfnt = build_minimal_sfnt(&name_table, 0);
        let mut cursor = Cursor::new(sfnt);
        let families = extract_font_families_from_reader(&mut cursor);
        assert_eq!(families, vec!["JetBrains Mono"]);
    }

    #[test]
    fn parses_ttc_collection_and_filters_internal_names() {
        let nt1 = build_name_table(&[(3, 1, 0x0409, 1, encode_utf16_be("Cascadia Mono"))]);
        let nt2 = build_name_table(&[(1, 0, 0, 1, b".HiddenSystemFont".to_vec())]);
        let nt3 = build_name_table(&[(1, 0, 0, 1, b"Menlo".to_vec())]);

        let ttc_header_size = 12 + 3 * 4;
        let off1 = ttc_header_size as u32;
        let sfnt1 = build_minimal_sfnt(&nt1, off1);
        let off2 = off1 + sfnt1.len() as u32;
        let sfnt2 = build_minimal_sfnt(&nt2, off2);
        let off3 = off2 + sfnt2.len() as u32;
        let sfnt3 = build_minimal_sfnt(&nt3, off3);

        let mut ttc = Vec::new();
        ttc.extend_from_slice(b"ttcf");
        ttc.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        ttc.extend_from_slice(&3u32.to_be_bytes());
        ttc.extend_from_slice(&off1.to_be_bytes());
        ttc.extend_from_slice(&off2.to_be_bytes());
        ttc.extend_from_slice(&off3.to_be_bytes());
        ttc.extend_from_slice(&sfnt1);
        ttc.extend_from_slice(&sfnt2);
        ttc.extend_from_slice(&sfnt3);

        let mut cursor = Cursor::new(ttc);
        let families = extract_font_families_from_reader(&mut cursor);
        assert_eq!(families, vec!["Cascadia Mono", "Menlo"]);
    }

    #[test]
    fn localized_font_name_extracts_korean_when_registered() {
        let name_table = build_name_table(&[
            (3, 1, 0x0409, 1, encode_utf16_be("Malgun Gothic")),
            (3, 1, 0x0412, 1, encode_utf16_be("맑은 고딕")),
        ]);
        let sfnt = build_minimal_sfnt(&name_table, 0);
        let mut cursor = Cursor::new(sfnt);
        let infos = extract_font_infos_from_reader(&mut cursor);
        assert_eq!(infos.len(), 1);
        assert_eq!(infos[0].family, "Malgun Gothic");
        assert_eq!(
            infos[0].localized_names.get("ko").map(String::as_str),
            Some("맑은 고딕")
        );
        assert_eq!(
            infos[0].localized_names.get("en").map(String::as_str),
            Some("Malgun Gothic")
        );

        let en_only = build_name_table(&[(3, 1, 0x0409, 1, encode_utf16_be("Consolas"))]);
        let sfnt_en = build_minimal_sfnt(&en_only, 0);
        let mut cursor_en = Cursor::new(sfnt_en);
        let infos_en = extract_font_infos_from_reader(&mut cursor_en);
        assert_eq!(infos_en[0].family, "Consolas");
        assert!(infos_en[0].localized_names.get("ko").is_none());
    }
}

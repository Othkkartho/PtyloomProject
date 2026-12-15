const IMAGE_SUBSYSTEM_WINDOWS_GUI: u16 = 2;
#[cfg(test)]
const IMAGE_SUBSYSTEM_WINDOWS_CUI: u16 = 3;

/// Reads the PE `Subsystem` field from a Windows executable buffer.
pub fn read_pe_subsystem(bytes: &[u8]) -> Result<u16, String> {
    if bytes.len() < 0x40 {
        return Err("file too small to contain DOS header".into());
    }
    if &bytes[0..2] != b"MZ" {
        return Err("missing MZ DOS signature".into());
    }

    let pe_offset = u32::from_le_bytes(
        bytes[0x3C..0x40]
            .try_into()
            .map_err(|_| "invalid e_lfanew slice".to_string())?,
    ) as usize;
    let pe_header_end = pe_offset
        .checked_add(4 + 20)
        .ok_or_else(|| "PE offset overflow".to_string())?;
    if bytes.len() < pe_header_end {
        return Err("truncated PE COFF header".into());
    }
    if &bytes[pe_offset..pe_offset + 4] != b"PE\0\0" {
        return Err("missing PE\\0\\0 signature".into());
    }

    let opt_offset = pe_offset + 24;
    if bytes.len() < opt_offset + 70 {
        return Err("truncated PE Optional Header".into());
    }
    let opt_magic = u16::from_le_bytes([bytes[opt_offset], bytes[opt_offset + 1]]);
    if opt_magic != 0x010B && opt_magic != 0x020B {
        return Err(format!("unexpected Optional Header magic: 0x{opt_magic:04x}"));
    }

    Ok(u16::from_le_bytes([
        bytes[opt_offset + 68],
        bytes[opt_offset + 69],
    ]))
}

#[cfg(test)]
fn make_synthetic_pe(magic: u16, subsystem: u16) -> Vec<u8> {
    let pe_offset = 0x80usize;
    let opt_offset = pe_offset + 24;
    let mut buf = vec![0u8; opt_offset + 72];
    buf[0..2].copy_from_slice(b"MZ");
    buf[0x3C..0x40].copy_from_slice(&(pe_offset as u32).to_le_bytes());
    buf[pe_offset..pe_offset + 4].copy_from_slice(b"PE\0\0");
    buf[opt_offset..opt_offset + 2].copy_from_slice(&magic.to_le_bytes());
    buf[opt_offset + 68..opt_offset + 70].copy_from_slice(&subsystem.to_le_bytes());
    buf
}

#[test]
fn read_pe_subsystem_parses_gui_cui_and_rejects_invalid_headers() {
    let pe32_gui = make_synthetic_pe(0x010B, IMAGE_SUBSYSTEM_WINDOWS_GUI);
    assert_eq!(read_pe_subsystem(&pe32_gui), Ok(IMAGE_SUBSYSTEM_WINDOWS_GUI));

    let pe32plus_cui = make_synthetic_pe(0x020B, IMAGE_SUBSYSTEM_WINDOWS_CUI);
    assert_eq!(
        read_pe_subsystem(&pe32plus_cui),
        Ok(IMAGE_SUBSYSTEM_WINDOWS_CUI)
    );

    assert!(read_pe_subsystem(b"NOT_A_PE").is_err());
    let mut bad_sig = pe32plus_cui.clone();
    bad_sig[0x80] = b'X';
    assert!(read_pe_subsystem(&bad_sig).is_err());
}

#[cfg(target_os = "windows")]
#[test]
fn desktop_binary_uses_windows_gui_subsystem() {
    let exe_path = env!("CARGO_BIN_EXE_ptyloom-desktop");
    let bytes = std::fs::read(exe_path)
        .unwrap_or_else(|e| panic!("failed to read {exe_path}: {e}"));
    let subsystem = read_pe_subsystem(&bytes)
        .unwrap_or_else(|e| panic!("failed to parse PE header of {exe_path}: {e}"));
    assert_eq!(
        subsystem, IMAGE_SUBSYSTEM_WINDOWS_GUI,
        "ptyloom-desktop must use WINDOWS_GUI subsystem ({IMAGE_SUBSYSTEM_WINDOWS_GUI}) so launching does not open a cmd console window; got {subsystem}"
    );
}

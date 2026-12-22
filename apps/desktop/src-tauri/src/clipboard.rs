pub fn encode_utf16_nul(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn decode_utf16_nul(units: &[u16]) -> String {
    let end = units.iter().position(|&u| u == 0).unwrap_or(units.len());
    String::from_utf16_lossy(&units[..end])
}

#[cfg(target_os = "windows")]
mod imp {
    use super::{decode_utf16_nul, encode_utf16_nul};
    use std::ffi::c_void;
    use std::ptr;
    use std::time::Duration;

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;
    const OPEN_RETRY_COUNT: usize = 8;
    const OPEN_RETRY_DELAY_MS: u64 = 10;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, mem: *mut c_void) -> *mut c_void;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(mem: *mut c_void) -> i32;
        fn GlobalFree(mem: *mut c_void) -> *mut c_void;
    }

    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    fn open_clipboard_with_retry() -> Result<ClipboardGuard, String> {
        for attempt in 0..OPEN_RETRY_COUNT {
            let opened = unsafe { OpenClipboard(ptr::null_mut()) };
            if opened != 0 {
                return Ok(ClipboardGuard);
            }
            if attempt + 1 < OPEN_RETRY_COUNT {
                std::thread::sleep(Duration::from_millis(OPEN_RETRY_DELAY_MS));
            }
        }
        Err("Failed to open Windows clipboard.".into())
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let _guard = open_clipboard_with_retry()?;
        if unsafe { EmptyClipboard() } == 0 {
            return Err("Failed to empty Windows clipboard.".into());
        }

        let utf16 = encode_utf16_nul(text);
        let byte_len = utf16
            .len()
            .checked_mul(std::mem::size_of::<u16>())
            .ok_or_else(|| "Clipboard text size overflow.".to_string())?;

        let hmem = unsafe { GlobalAlloc(GMEM_MOVEABLE, byte_len) };
        if hmem.is_null() {
            return Err("Failed to allocate global memory for clipboard.".into());
        }

        let dst = unsafe { GlobalLock(hmem) } as *mut u16;
        if dst.is_null() {
            unsafe {
                let _ = GlobalFree(hmem);
            }
            return Err("Failed to lock global memory for clipboard.".into());
        }

        unsafe {
            ptr::copy_nonoverlapping(utf16.as_ptr(), dst, utf16.len());
            let _ = GlobalUnlock(hmem);
            let res = SetClipboardData(CF_UNICODETEXT, hmem);
            if res.is_null() {
                let _ = GlobalFree(hmem);
                return Err("Failed to set Windows clipboard data.".into());
            }
        }
        // On success, Windows owns hmem and must not be freed here.
        Ok(())
    }

    pub fn read_text() -> Result<String, String> {
        let _guard = open_clipboard_with_retry()?;
        if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT) } == 0 {
            return Ok(String::new());
        }

        let hmem = unsafe { GetClipboardData(CF_UNICODETEXT) };
        if hmem.is_null() {
            return Ok(String::new());
        }

        let src = unsafe { GlobalLock(hmem) } as *const u16;
        if src.is_null() {
            return Err("Failed to lock Windows clipboard data.".into());
        }

        let mut len = 0usize;
        unsafe {
            while *src.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(src, len);
            let decoded = decode_utf16_nul(slice);
            let _ = GlobalUnlock(hmem);
            Ok(decoded)
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn write_text(text: &str) -> Result<(), String> {
        let mut child = Command::new("/usr/bin/pbcopy")
            .env("LC_CTYPE", "UTF-8")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn pbcopy: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("Failed to write to pbcopy: {e}"))?;
        }
        let status = child
            .wait()
            .map_err(|e| format!("Failed to wait for pbcopy: {e}"))?;
        if !status.success() {
            return Err(format!("pbcopy exited with status {status}"));
        }
        Ok(())
    }

    pub fn read_text() -> Result<String, String> {
        let output = Command::new("/usr/bin/pbpaste")
            .env("LC_CTYPE", "UTF-8")
            .output()
            .map_err(|e| format!("Failed to run pbpaste: {e}"))?;
        if !output.status.success() {
            return Err(format!("pbpaste exited with status {}", output.status));
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod imp {
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn run_copy_cmd(cmd: &str, args: &[&str], text: &str) -> Result<(), String> {
        let mut child = Command::new(cmd)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to spawn {cmd}: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("Failed to write to {cmd}: {e}"))?;
        }
        let status = child
            .wait()
            .map_err(|e| format!("Failed to wait for {cmd}: {e}"))?;
        if !status.success() {
            return Err(format!("{cmd} exited with status {status}"));
        }
        Ok(())
    }

    fn run_paste_cmd(cmd: &str, args: &[&str]) -> Result<String, String> {
        let output = Command::new(cmd)
            .args(args)
            .output()
            .map_err(|e| format!("Failed to run {cmd}: {e}"))?;
        if !output.status.success() {
            return Err(format!("{cmd} exited with status {}", output.status));
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        run_copy_cmd("wl-copy", &[], text)
            .or_else(|_| run_copy_cmd("xclip", &["-selection", "clipboard"], text))
            .or_else(|_| run_copy_cmd("xsel", &["--clipboard", "--input"], text))
    }

    pub fn read_text() -> Result<String, String> {
        run_paste_cmd("wl-paste", &["--no-newline"])
            .or_else(|_| run_paste_cmd("xclip", &["-selection", "clipboard", "-o"]))
            .or_else(|_| run_paste_cmd("xsel", &["--clipboard", "--output"]))
    }
}

pub fn write_text(text: &str) -> Result<(), String> {
    imp::write_text(text)
}

pub fn read_text() -> Result<String, String> {
    imp::read_text()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_nul_roundtrip_handles_ascii_korean_emoji_and_empty() {
        for sample in ["", "hello world", "안녕하세요 Ptyloom", "clip 📋🚀 test"] {
            let encoded = encode_utf16_nul(sample);
            assert_eq!(encoded.last(), Some(&0));
            assert_eq!(decode_utf16_nul(&encoded), sample);
        }
    }

    #[test]
    fn decode_utf16_nul_stops_at_first_terminator() {
        let units: Vec<u16> = "first\0second".encode_utf16().collect();
        assert_eq!(decode_utf16_nul(&units), "first");
    }
}

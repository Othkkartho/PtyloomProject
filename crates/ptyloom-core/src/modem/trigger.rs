//! Recognizes `lrzsz` activity in terminal traffic: ZMODEM frames in the output and
//! X/YMODEM commands typed by the user.

use super::{ModemDirection, ModemProtocol};

pub(super) const SIGNATURE_LEN: usize = 6;
const SZ_SIGNATURE: &[u8; SIGNATURE_LEN] = b"**\x18B00";
const RZ_SIGNATURE: &[u8; SIGNATURE_LEN] = b"**\x18B01";
const MAX_LINE_BYTES: usize = 1024;

/// Returns the offset and local direction of the first ZMODEM start frame in `data`.
pub(super) fn find_zmodem_signature(data: &[u8]) -> Option<(usize, ModemDirection)> {
    data.windows(SIGNATURE_LEN)
        .enumerate()
        .find_map(|(at, w)| match w {
            w if w == SZ_SIGNATURE => Some((at, ModemDirection::Receive)),
            w if w == RZ_SIGNATURE => Some((at, ModemDirection::Send)),
            _ => None,
        })
}

/// Scans raw terminal output for ZMODEM auto-start signatures:
/// - `**\x18B00` (`ZRQINIT`: remote invoked `sz`, client should receive)
/// - `**\x18B01` (`ZRINIT`: remote invoked `rz`, client should send)
pub fn detect_zmodem_signature(chunk: &[u8]) -> Option<ModemDirection> {
    find_zmodem_signature(chunk).map(|(_, direction)| direction)
}

/// An X/YMODEM command the user just submitted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandHint {
    pub protocol: ModemProtocol,
    pub direction: ModemDirection,
    /// Base name given on the command line. XMODEM itself carries no file name.
    pub file_name: Option<String>,
    pub command_line: String,
}

/// Parses a submitted command line for `rx`/`rb` (send) and `sx`/`sb` (receive).
pub fn parse_command_hint(line: &str) -> Option<CommandHint> {
    let command = line
        .rsplit([';', '&', '|'])
        .find(|part| !part.trim().is_empty())?;
    let mut words = command
        .split_whitespace()
        .skip_while(|w| matches!(*w, "sudo" | "env" | "command" | "exec") || w.contains('='));
    let (protocol, direction) = match words.next()?.rsplit('/').next()? {
        "rx" | "lrx" => (ModemProtocol::Xmodem, ModemDirection::Send),
        "rb" | "lrb" => (ModemProtocol::Ymodem, ModemDirection::Send),
        "sx" | "lsx" => (ModemProtocol::Xmodem, ModemDirection::Receive),
        "sb" | "lsb" => (ModemProtocol::Ymodem, ModemDirection::Receive),
        _ => return None,
    };
    let file_name = words
        .filter(|w| !w.starts_with('-'))
        .last()
        .and_then(|w| w.trim_matches(['"', '\'']).rsplit('/').next())
        .filter(|w| !w.is_empty())
        .map(str::to_string);
    Some(CommandHint {
        protocol,
        direction,
        file_name,
        command_line: line.to_string(),
    })
}

#[derive(Default, Clone, Copy)]
enum EscapeState {
    #[default]
    None,
    Escape,
    Csi,
    Ss3,
}

pub(super) enum InputEvent {
    /// The user typed something visible.
    Typed,
    /// The user submitted a non-empty line.
    Submitted(Option<CommandHint>),
}

/// Rebuilds the line being typed from raw terminal keystrokes.
#[derive(Default)]
pub(super) struct InputLine {
    line: Vec<u8>,
    escape: EscapeState,
}

impl InputLine {
    pub(super) fn feed(&mut self, data: &[u8], mut on_event: impl FnMut(InputEvent)) {
        for &b in data {
            match self.escape {
                EscapeState::None => {}
                EscapeState::Escape => {
                    self.escape = match b {
                        b'[' => EscapeState::Csi,
                        b'O' => EscapeState::Ss3,
                        _ => EscapeState::None,
                    };
                    continue;
                }
                EscapeState::Csi => {
                    if (0x40..=0x7e).contains(&b) {
                        self.escape = EscapeState::None;
                    }
                    continue;
                }
                EscapeState::Ss3 => {
                    self.escape = EscapeState::None;
                    continue;
                }
            }
            match b {
                0x1b => self.escape = EscapeState::Escape,
                b'\r' | b'\n' => {
                    let line = std::mem::take(&mut self.line);
                    if !line.is_empty() {
                        let hint = parse_command_hint(&String::from_utf8_lossy(&line));
                        on_event(InputEvent::Submitted(hint));
                    }
                }
                0x08 | 0x7f => {
                    self.line.pop();
                }
                0x03 | 0x15 => self.line.clear(),
                b if b >= 0x20 => {
                    on_event(InputEvent::Typed);
                    if self.line.len() < MAX_LINE_BYTES {
                        self.line.push(b);
                    }
                }
                _ => {}
            }
        }
    }
}

/// Drops ANSI CSI sequences and surrounding whitespace.
pub(super) fn visible_text(data: &[u8]) -> String {
    let mut out = Vec::with_capacity(data.len());
    let mut bytes = data.iter().copied();
    while let Some(b) = bytes.next() {
        if b != 0x1b {
            out.push(b);
        } else if bytes.next() == Some(b'[') {
            bytes.by_ref().find(|b| (0x40..=0x7e).contains(b));
        }
    }
    String::from_utf8_lossy(&out).trim().to_string()
}

/// Whether the output since `command_line` was submitted is nothing but its own echo.
///
/// Everything up to the first newline is echo; a wrapped line may repeat its end after that.
pub(super) fn is_only_echo(output: &[u8], command_line: &str) -> bool {
    let Some(newline) = output.iter().position(|&b| b == b'\n') else {
        return false;
    };
    let compact = |text: &str| text.split_whitespace().collect::<String>();
    compact(command_line).ends_with(&compact(&visible_text(&output[newline..])))
}

/// Returns the length of the trailing `NAK`/`C` run if `output`, everything printed since an
/// `rx`/`rb` command was submitted, ends with a receiver start request.
pub(super) fn start_request_len(output: &[u8], command_line: &str) -> Option<usize> {
    let naks = output.iter().rev().take_while(|&&b| b == 0x15).count();
    if naks > 0 {
        return Some(naks);
    }
    let crcs = output.iter().rev().take_while(|&&b| b == b'C').count();
    if crcs == 0 {
        return None;
    }
    // `C` is also a plain letter: accept it only right after the lrzsz banner or on its own.
    let before = &output[..output.len() - crcs];
    (is_only_echo(before, command_line) || visible_text(before).ends_with("waiting to receive."))
        .then_some(crcs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hint(line: &str) -> Option<(ModemProtocol, ModemDirection)> {
        parse_command_hint(line).map(|h| (h.protocol, h.direction))
    }

    #[test]
    fn zmodem_signature_detection() {
        assert_eq!(
            detect_zmodem_signature(b"rz\r**\x18B00000000000000\r\x8a\x11"),
            Some(ModemDirection::Receive)
        );
        assert_eq!(
            detect_zmodem_signature(b"rz waiting to receive.**\x18B0100000023be50\r\x8a\x11"),
            Some(ModemDirection::Send)
        );
        for text in [&b"plain **B00 output"[..], b"**\x18B02", b"*\x18B01", b""] {
            assert_eq!(detect_zmodem_signature(text), None);
        }
    }

    #[test]
    fn command_hints_cover_lrzsz_x_and_ymodem_commands() {
        use ModemDirection::{Receive, Send};
        use ModemProtocol::{Xmodem, Ymodem};
        assert_eq!(hint("rx out.bin"), Some((Xmodem, Send)));
        assert_eq!(hint("rb"), Some((Ymodem, Send)));
        assert_eq!(hint("cd /tmp && sudo /usr/bin/sx -k a"), Some((Xmodem, Receive)));
        assert_eq!(hint("LANG=C lsb a b"), Some((Ymodem, Receive)));
        for line in ["rz", "sz a", "echo rb", "lsb_release -a", "rxvt", "", " ; "] {
            assert_eq!(hint(line), None, "{line}");
        }
        let name = parse_command_hint("sx -k 'dir/fw.bin'").unwrap().file_name;
        assert_eq!(name.as_deref(), Some("fw.bin"));
    }

    #[test]
    fn input_line_handles_keystrokes_and_escapes() {
        let mut line = InputLine::default();
        let mut hints = Vec::new();
        for key in [&b"r"[..], b"z", b"\x7f", b"\x1b[C", b"\x1bOD", b"b", b"\r", b"\n"] {
            line.feed(key, |ev| {
                if let InputEvent::Submitted(h) = ev {
                    hints.push(h.map(|h| h.protocol));
                }
            });
        }
        assert_eq!(hints, vec![Some(ModemProtocol::Ymodem)]);
    }

    #[test]
    fn start_requests_are_not_confused_with_text() {
        let len = |output: &[u8]| start_request_len(output, "rb -q");
        assert_eq!(len(b"\r\nrx: ready to receive q\r\n\x15"), Some(1));
        assert_eq!(len(b"\x1b[?2004l\r\nrb waiting to receive.C"), Some(1));
        assert_eq!(len(b"rb -q\r\nCC"), Some(2));
        assert_eq!(len(b"rb -q\r\nbash: rb: not found, see RFC"), None);
        assert_eq!(len(b"\r\nrb waiting to receive."), None);
    }

    #[test]
    fn echo_is_told_apart_from_program_output() {
        let line = "sb /data/a.txt";
        assert!(is_only_echo(b"\r\n", line));
        assert!(is_only_echo(b"sb /data/a.txt\r\n\x1b[?2004l\r", line));
        assert!(is_only_echo(b"sb /data/a.tx\r\n\rt\r\n", line));
        assert!(!is_only_echo(b"sb /data/a.t", line));
        assert!(!is_only_echo(b"\r\nsb: cannot open\r\n$ ", line));
    }
}

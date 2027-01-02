use super::crc::{crc16_xmodem, crc32_ieee};
use super::{
    numbered_file_name, resolve_save_path, wire_file_name, ModemChannel, ModemDirection,
    ModemProgress, ModemProtocol, CAN,
};
use crate::backend::SessionError;
use std::io::{Error, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::time::Instant;

const ZPAD: u8 = b'*';
const ZDLE: u8 = CAN;
const ZBIN: u8 = b'A';
const ZHEX: u8 = b'B';
const ZBIN32: u8 = b'C';

const ZRQINIT: u8 = 0;
const ZRINIT: u8 = 1;
const ZACK: u8 = 3;
const ZFILE: u8 = 4;
const ZSKIP: u8 = 5;
const ZFIN: u8 = 8;
const ZRPOS: u8 = 9;
const ZDATA: u8 = 10;
const ZEOF: u8 = 11;

const ZCRCE: u8 = b'h'; // CRC next, frame ends, header follows
const ZCRCG: u8 = b'i'; // CRC next, frame continues nonstop
const ZCRCQ: u8 = b'j'; // CRC next, frame continues, ZACK expected
const ZCRCW: u8 = b'k'; // CRC next, ZACK expected, end of frame
const ZRUB0: u8 = b'l'; // Escaped 0x7f
const ZRUB1: u8 = b'm'; // Escaped 0xff

const CANFC32: u8 = 0x20;
const CANFDX: u8 = 0x01;
const CANOVIO: u8 = 0x02;
/// The receiver (`rz -e`) drops every control character that is not ZDLE-escaped.
const ESCCTL: u8 = 0x40;

const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// The remote acknowledges EOF only after everything buffered on the way has been written.
const EOF_TIMEOUT: Duration = Duration::from_secs(120);
const TRAILER_TIMEOUT: Duration = Duration::from_secs(1);
const SUBPACKET_SIZE: usize = 1024;
const MAX_SUBPACKET_SIZE: usize = 64 * 1024;
const MAX_RECOVERIES: usize = 20;
const ABORT_CAN_COUNT: usize = 5;
/// Numbered names offered to a receiver that keeps skipping a file.
const MAX_RENAME_ATTEMPTS: usize = 999;

fn invalid(message: impl Into<String>) -> SessionError {
    Error::new(ErrorKind::InvalidData, message.into()).into()
}

fn aborted() -> SessionError {
    Error::new(ErrorKind::ConnectionAborted, "ZMODEM cancelled by remote").into()
}

fn has_kind(result: &SessionError, kind: ErrorKind) -> bool {
    matches!(result, SessionError::Io(e) if e.kind() == kind)
}

fn zdle_encode(data: &[u8], escape_ctl: bool, out: &mut Vec<u8>) {
    for &b in data {
        match b {
            // CR is escaped because Telnet and ttys may rewrite it.
            ZDLE | 0x10 | 0x11 | 0x13 | 0x0d | 0x90 | 0x91 | 0x93 | 0x8d => {
                out.extend_from_slice(&[ZDLE, b ^ 0x40]);
            }
            0x7f => out.extend_from_slice(&[ZDLE, ZRUB0]),
            0xff => out.extend_from_slice(&[ZDLE, ZRUB1]),
            _ if escape_ctl && b & 0x60 == 0 => out.extend_from_slice(&[ZDLE, b ^ 0x40]),
            _ => out.push(b),
        }
    }
}

fn build_zhex_header(frame_type: u8, flags: [u8; 4]) -> Vec<u8> {
    let header = [frame_type, flags[0], flags[1], flags[2], flags[3]];
    let crc = crc16_xmodem(&header);
    let mut out = Vec::with_capacity(24);
    out.extend_from_slice(&[ZPAD, ZPAD, ZDLE, ZHEX]);
    for &b in &header {
        out.extend_from_slice(format!("{b:02x}").as_bytes());
    }
    out.extend_from_slice(format!("{:02x}{:02x}", crc >> 8, crc & 0xFF).as_bytes());
    out.extend_from_slice(b"\r\n");
    if frame_type != ZFIN {
        out.push(0x11); // XON
    }
    out
}

fn build_zbin32_header(frame_type: u8, flags: [u8; 4], escape_ctl: bool) -> Vec<u8> {
    let header = [frame_type, flags[0], flags[1], flags[2], flags[3]];
    let crc = crc32_ieee(&header).to_le_bytes();
    let mut out = Vec::with_capacity(32);
    out.extend_from_slice(&[ZPAD, ZDLE, ZBIN32]);
    zdle_encode(&header, escape_ctl, &mut out);
    zdle_encode(&crc, escape_ctl, &mut out);
    out
}

fn build_zbin_header(frame_type: u8, flags: [u8; 4], escape_ctl: bool) -> Vec<u8> {
    let header = [frame_type, flags[0], flags[1], flags[2], flags[3]];
    let crc = crc16_xmodem(&header).to_be_bytes();
    let mut out = Vec::with_capacity(32);
    out.extend_from_slice(&[ZPAD, ZDLE, ZBIN]);
    zdle_encode(&header, escape_ctl, &mut out);
    zdle_encode(&crc, escape_ctl, &mut out);
    out
}

/// Encodes `data` and its frame end, followed by `crc(data + frame_end)`.
fn build_subpacket<const N: usize>(
    data: &[u8],
    frame_end: u8,
    escape_ctl: bool,
    crc: impl FnOnce(&[u8]) -> [u8; N],
) -> Vec<u8> {
    let mut crc_input = Vec::with_capacity(data.len() + 1);
    crc_input.extend_from_slice(data);
    crc_input.push(frame_end);
    let mut out = Vec::with_capacity(data.len() + data.len() / 4 + 16);
    zdle_encode(data, escape_ctl, &mut out);
    out.extend_from_slice(&[ZDLE, frame_end]);
    zdle_encode(&crc(&crc_input), escape_ctl, &mut out);
    out
}

fn build_zbin32_subpacket(data: &[u8], frame_end: u8, escape_ctl: bool) -> Vec<u8> {
    build_subpacket(data, frame_end, escape_ctl, |d| crc32_ieee(d).to_le_bytes())
}

fn build_zbin_subpacket(data: &[u8], frame_end: u8, escape_ctl: bool) -> Vec<u8> {
    build_subpacket(data, frame_end, escape_ctl, |d| crc16_xmodem(d).to_be_bytes())
}

/// Binary frame encoding the receiver asked for in its ZRINIT.
#[derive(Debug, Clone, Copy)]
struct WireFormat {
    use_crc32: bool,
    escape_ctl: bool,
}

impl WireFormat {
    fn from_zrinit(flags: [u8; 4]) -> Self {
        Self {
            use_crc32: flags[3] & CANFC32 != 0,
            escape_ctl: flags[3] & ESCCTL != 0,
        }
    }

    fn header(self, frame_type: u8, flags: [u8; 4]) -> Vec<u8> {
        if self.use_crc32 {
            build_zbin32_header(frame_type, flags, self.escape_ctl)
        } else {
            build_zbin_header(frame_type, flags, self.escape_ctl)
        }
    }

    fn subpacket(self, data: &[u8], frame_end: u8) -> Vec<u8> {
        if self.use_crc32 {
            build_zbin32_subpacket(data, frame_end, self.escape_ctl)
        } else {
            build_zbin_subpacket(data, frame_end, self.escape_ctl)
        }
    }
}

fn pos_to_flags(pos: u64) -> [u8; 4] {
    (pos as u32).to_le_bytes()
}

fn flags_to_pos(flags: [u8; 4]) -> u64 {
    u32::from_le_bytes(flags) as u64
}

#[derive(Debug, Clone, Copy)]
struct Header {
    kind: u8,
    flags: [u8; 4],
    /// Whether data subpackets following this header use CRC-32.
    crc32: bool,
}

enum Symbol {
    Data(u8),
    FrameEnd(u8),
}

/// Reads one ZDLE-decoded symbol, ignoring raw flow-control bytes like `lrzsz` does.
async fn read_symbol(ch: &mut ModemChannel) -> Result<Symbol, SessionError> {
    loop {
        match ch.read_byte(READ_TIMEOUT).await? {
            0x11 | 0x13 | 0x91 | 0x93 => continue,
            ZDLE => break,
            b => return Ok(Symbol::Data(b)),
        }
    }
    let mut can_count = 1;
    loop {
        match ch.read_byte(READ_TIMEOUT).await? {
            ZDLE => {
                can_count += 1;
                if can_count >= ABORT_CAN_COUNT {
                    return Err(aborted());
                }
            }
            0x11 | 0x13 | 0x91 | 0x93 => continue,
            end @ ZCRCE..=ZCRCW => return Ok(Symbol::FrameEnd(end)),
            ZRUB0 => return Ok(Symbol::Data(0x7f)),
            ZRUB1 => return Ok(Symbol::Data(0xff)),
            b if b & 0x60 == 0x40 => return Ok(Symbol::Data(b ^ 0x40)),
            b => return Err(invalid(format!("Invalid ZMODEM escape: {b:#04x}"))),
        }
    }
}

async fn read_bytes<const N: usize>(ch: &mut ModemChannel) -> Result<[u8; N], SessionError> {
    let mut out = [0u8; N];
    for slot in &mut out {
        *slot = match read_symbol(ch).await? {
            Symbol::Data(b) => b,
            Symbol::FrameEnd(_) => return Err(invalid("Unexpected ZMODEM frame end")),
        };
    }
    Ok(out)
}

async fn read_hex_byte(ch: &mut ModemChannel, timeout: Duration) -> Result<u8, SessionError> {
    let hi = ch.read_byte(timeout).await?;
    let lo = ch.read_byte(timeout).await?;
    let hex = [hi, lo];
    let s = std::str::from_utf8(&hex).map_err(|_| {
        SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Invalid ZMODEM hex header byte",
        ))
    })?;
    u8::from_str_radix(s, 16).map_err(|_| {
        SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("Invalid ZMODEM hex value: {s}"),
        ))
    })
}

/// Reads a header body after `ZPAD ZDLE <format>`.
async fn read_header_body(ch: &mut ModemChannel, format: u8) -> Result<Header, SessionError> {
    let (raw, valid): ([u8; 5], bool) = match format {
        ZHEX => {
            let mut body = [0u8; 7];
            for slot in &mut body {
                *slot = read_hex_byte(ch, READ_TIMEOUT).await?;
            }
            let [a, b, c, d, e, hi, lo] = body;
            let raw = [a, b, c, d, e];
            (raw, crc16_xmodem(&raw) == u16::from_be_bytes([hi, lo]))
        }
        ZBIN32 => {
            let raw = read_bytes::<5>(ch).await?;
            let crc = u32::from_le_bytes(read_bytes::<4>(ch).await?);
            (raw, crc32_ieee(&raw) == crc)
        }
        ZBIN => {
            let raw = read_bytes::<5>(ch).await?;
            let crc = u16::from_be_bytes(read_bytes::<2>(ch).await?);
            (raw, crc16_xmodem(&raw) == crc)
        }
        _ => return Err(invalid("Unknown ZMODEM header format")),
    };
    if !valid {
        return Err(invalid("ZMODEM header CRC mismatch"));
    }
    let [kind, flags @ ..] = raw;
    Ok(Header {
        kind,
        flags,
        crc32: format == ZBIN32,
    })
}

/// Scans for the next intact header, skipping line noise and damaged frames.
async fn read_zheader(ch: &mut ModemChannel, timeout: Duration) -> Result<Header, SessionError> {
    let deadline = Instant::now() + timeout;
    let mut can_count = 0usize;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let mut b = ch.read_byte(remaining).await?;
        if b == CAN {
            can_count += 1;
            if can_count >= ABORT_CAN_COUNT {
                return Err(aborted());
            }
            continue;
        }
        can_count = 0;
        if b != ZPAD {
            continue;
        }
        while b == ZPAD {
            b = ch.read_byte(remaining).await?;
        }
        if b != ZDLE {
            continue;
        }
        let format = ch.read_byte(remaining).await?;
        if format == CAN {
            can_count = 2;
            continue;
        }
        match read_header_body(ch, format).await {
            Err(e) if has_kind(&e, ErrorKind::InvalidData) => continue,
            other => return other,
        }
    }
}

/// Consumes the CR/LF that ends a hex header so it does not leak into the terminal.
async fn skip_header_eol(ch: &mut ModemChannel) {
    for eol in [b'\r', b'\n'] {
        match ch.read_byte(TRAILER_TIMEOUT).await {
            Ok(b) if b & 0x7f == eol => {}
            Ok(b) => return ch.unread(b),
            Err(_) => return,
        }
    }
}

async fn read_subpacket(
    ch: &mut ModemChannel,
    use_crc32: bool,
) -> Result<(Vec<u8>, u8), SessionError> {
    let mut data = Vec::with_capacity(SUBPACKET_SIZE);
    let frame_end = loop {
        match read_symbol(ch).await? {
            Symbol::Data(b) if data.len() < MAX_SUBPACKET_SIZE => data.push(b),
            Symbol::Data(_) => return Err(invalid("ZMODEM subpacket too long")),
            Symbol::FrameEnd(end) => break end,
        }
    };
    // The CRC also covers the frame end marker.
    data.push(frame_end);
    let valid = if use_crc32 {
        crc32_ieee(&data) == u32::from_le_bytes(read_bytes::<4>(ch).await?)
    } else {
        crc16_xmodem(&data) == u16::from_be_bytes(read_bytes::<2>(ch).await?)
    };
    if !valid {
        return Err(invalid("ZMODEM subpacket CRC mismatch"));
    }
    data.pop();
    Ok((data, frame_end))
}

fn progress(
    direction: ModemDirection,
    file_name: &str,
    transferred: u64,
    total: u64,
    status: &str,
) -> ModemProgress {
    ModemProgress {
        protocol: ModemProtocol::Zmodem,
        direction: direction.as_str().into(),
        file_name: file_name.into(),
        transferred,
        total,
        status: status.into(),
        error: None,
    }
}

/// Streams file data from `offset`. Returns the end offset, or `None` as soon as the receiver
/// interrupts with a header of its own.
async fn stream_file_data<F>(
    ch: &mut ModemChannel,
    wire: WireFormat,
    file: &mut tokio::fs::File,
    file_name: &str,
    mut offset: u64,
    total: u64,
    on_progress: &mut F,
) -> Result<Option<u64>, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    file.seek(std::io::SeekFrom::Start(offset)).await?;
    on_progress(progress(ModemDirection::Send, file_name, offset, total, "running"));
    ch.write_all(&wire.header(ZDATA, pos_to_flags(offset)))
        .await?;
    let mut buf = vec![0u8; SUBPACKET_SIZE];
    loop {
        // Also catches a remote abort; streaming on would type file data into its shell.
        if ch.poll_for(&[ZPAD, CAN]) {
            return Ok(None);
        }
        let n = file.read(&mut buf).await?;
        offset += n as u64;
        let is_last = n == 0 || offset >= total;
        let frame_end = if is_last { ZCRCE } else { ZCRCG };
        ch.write_all(&wire.subpacket(&buf[..n], frame_end)).await?;
        on_progress(progress(ModemDirection::Send, file_name, offset, total, "running"));
        if is_last {
            return Ok(Some(offset));
        }
    }
}

/// Offers a file to the receiver, which answers with ZRPOS or ZSKIP.
async fn send_file_offer(
    ch: &mut ModemChannel,
    wire: WireFormat,
    file_name: &str,
    total: u64,
) -> Result<(), SessionError> {
    ch.write_all(&wire.header(ZFILE, [0; 4])).await?;
    let meta = format!("{file_name}\0{total} 0 100644 0 1 {total}\0");
    ch.write_all(&wire.subpacket(meta.as_bytes(), ZCRCW)).await
}

/// Sends one file. Returns the bytes sent, or `None` if the receiver skipped it.
///
/// `rz` skips names that already exist, so a skipped file is offered again as `name (1)`,
/// `name (2)`, and so on.
async fn send_file<F>(
    ch: &mut ModemChannel,
    wire: WireFormat,
    path: &Path,
    on_progress: &mut F,
) -> Result<Option<u64>, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    let base_name = wire_file_name(path);
    let mut candidate_name = base_name.clone();
    let mut attempt = 0usize;
    let mut file = tokio::fs::File::open(path).await?;
    let total = file.metadata().await?.len();

    send_file_offer(ch, wire, &candidate_name, total).await?;

    let mut sent = None;
    let mut recoveries = 0;
    loop {
        let timeout = if sent.is_some() { EOF_TIMEOUT } else { READ_TIMEOUT };
        let header = read_zheader(ch, timeout).await?;
        match header.kind {
            ZRPOS => {
                recoveries += 1;
                if recoveries > MAX_RECOVERIES {
                    return Err(invalid("ZMODEM receiver requested too many retries"));
                }
                let offset = flags_to_pos(header.flags).min(total);
                sent = stream_file_data(
                    ch,
                    wire,
                    &mut file,
                    &candidate_name,
                    offset,
                    total,
                    on_progress,
                )
                .await?;
                if let Some(end) = sent {
                    ch.write_all(&build_zhex_header(ZEOF, pos_to_flags(end)))
                        .await?;
                }
            }
            ZRINIT => {
                // Before the data this is a repeat of the receiver's initial announcement.
                if let Some(end) = sent {
                    on_progress(progress(
                        ModemDirection::Send,
                        &candidate_name,
                        end,
                        total,
                        "completed",
                    ));
                    return Ok(Some(end));
                }
            }
            ZSKIP => {
                if sent.is_none() {
                    attempt += 1;
                    if attempt <= MAX_RENAME_ATTEMPTS {
                        candidate_name = numbered_file_name(&base_name, attempt);
                        send_file_offer(ch, wire, &candidate_name, total).await?;
                        continue;
                    }
                }
                on_progress(progress(ModemDirection::Send, &candidate_name, 0, total, "skipped"));
                return Ok(None);
            }
            ZACK => {}
            kind => return Err(invalid(format!("Unexpected ZMODEM frame {kind}"))),
        }
    }
}

pub async fn send_files<F>(
    ch: &mut ModemChannel,
    paths: &[PathBuf],
    mut on_progress: F,
) -> Result<u64, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    // A replayed ZRINIT means the receiver has already announced itself.
    if !ch.has_pending() {
        ch.write_all(&build_zhex_header(ZRQINIT, [0; 4])).await?;
    }
    let header = read_zheader(ch, READ_TIMEOUT).await?;
    if header.kind != ZRINIT {
        return Err(invalid(format!(
            "Expected ZMODEM ZRINIT, got frame {}",
            header.kind
        )));
    }

    let wire = WireFormat::from_zrinit(header.flags);
    let mut grand_total = 0u64;
    for path in paths {
        grand_total += send_file(ch, wire, path, &mut on_progress).await?.unwrap_or(0);
    }

    ch.write_all(&build_zhex_header(ZFIN, [0; 4])).await?;
    // All files are acknowledged by now, so a lost goodbye is not a failure.
    while let Ok(header) = read_zheader(ch, READ_TIMEOUT).await {
        if header.kind == ZFIN {
            skip_header_eol(ch).await;
            break;
        }
    }
    let _ = ch.write_all(b"OO").await;
    Ok(grand_total)
}

struct IncomingFile {
    file: tokio::fs::File,
    path: PathBuf,
    name: String,
    transferred: u64,
    total: u64,
}

impl IncomingFile {
    async fn create(target_dir: &Path, meta: &[u8]) -> Result<Self, SessionError> {
        let mut fields = meta.splitn(2, |&b| b == 0);
        let raw_name = String::from_utf8_lossy(fields.next().unwrap_or_default());
        let total = fields
            .next()
            .and_then(|rest| rest.split(|&b| b == 0 || b == b' ').next())
            .and_then(|size| std::str::from_utf8(size).ok()?.parse().ok())
            .unwrap_or(0);
        let (path, name) = resolve_save_path(target_dir, &raw_name);
        Ok(Self {
            file: tokio::fs::File::create(&path).await?,
            path,
            name,
            transferred: 0,
            total,
        })
    }

    fn progress(&self, status: &str) -> ModemProgress {
        let total = if status == "completed" {
            self.transferred
        } else {
            self.total
        };
        progress(ModemDirection::Receive, &self.name, self.transferred, total, status)
    }

    /// Receives the subpackets of one ZDATA frame.
    async fn receive_frame<F>(
        &mut self,
        ch: &mut ModemChannel,
        crc32: bool,
        on_progress: &mut F,
    ) -> Result<(), SessionError>
    where
        F: FnMut(ModemProgress) + Send,
    {
        loop {
            let (chunk, frame_end) = read_subpacket(ch, crc32).await?;
            self.file.write_all(&chunk).await?;
            self.transferred += chunk.len() as u64;
            on_progress(self.progress("running"));
            if matches!(frame_end, ZCRCQ | ZCRCW) {
                ch.write_all(&build_zhex_header(ZACK, pos_to_flags(self.transferred)))
                    .await?;
            }
            if matches!(frame_end, ZCRCE | ZCRCW) {
                return Ok(());
            }
        }
    }
}

pub async fn receive_files<F>(
    ch: &mut ModemChannel,
    target_dir: &Path,
    mut on_progress: F,
) -> Result<Vec<PathBuf>, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    tokio::fs::create_dir_all(target_dir).await?;
    let ready = build_zhex_header(ZRINIT, [0, 0, 0, CANFDX | CANOVIO | CANFC32]);
    // A replayed ZRQINIT is answered below; a second ZRINIT could make `sz` resend its header.
    if !ch.has_pending() {
        ch.write_all(&ready).await?;
    }

    let mut received = Vec::new();
    let mut current: Option<IncomingFile> = None;
    let mut recoveries = 0;
    loop {
        // `Ok(true)` asks the sender to (re)start at the current position.
        let step = match read_zheader(ch, READ_TIMEOUT).await {
            Err(e) => Err(e),
            Ok(header) => match (header.kind, current.as_mut()) {
                (ZRQINIT, _) => ch.write_all(&ready).await.map(|()| false),
                (ZFIN, _) => break,
                (ZFILE, incoming) => match read_subpacket(ch, header.crc32).await {
                    Ok((meta, _)) => {
                        // The sender repeats ZFILE if it missed our first ZRPOS.
                        if incoming.is_none() {
                            let file = IncomingFile::create(target_dir, &meta).await?;
                            on_progress(file.progress("running"));
                            current = Some(file);
                        }
                        Ok(true)
                    }
                    Err(e) => Err(e),
                },
                (ZDATA, Some(file)) if flags_to_pos(header.flags) == file.transferred => file
                    .receive_frame(ch, header.crc32, &mut on_progress)
                    .await
                    .map(|()| false),
                (ZEOF, Some(file)) if flags_to_pos(header.flags) == file.transferred => {
                    file.file.flush().await?;
                    on_progress(file.progress("completed"));
                    received.extend(current.take().map(|f| f.path));
                    recoveries = 0;
                    ch.write_all(&ready).await.map(|()| false)
                }
                (ZDATA | ZEOF, Some(_)) => Err(invalid("ZMODEM position mismatch")),
                _ => Ok(false),
            },
        };
        let restart = match step {
            Ok(restart) => restart,
            Err(e)
                if recoveries < MAX_RECOVERIES
                    && (has_kind(&e, ErrorKind::InvalidData)
                        || (has_kind(&e, ErrorKind::TimedOut) && recoveries < 3)) =>
            {
                recoveries += 1;
                if current.is_none() {
                    ch.write_all(&ready).await?;
                }
                true
            }
            Err(e) => return Err(e),
        };
        if let (true, Some(file)) = (restart, &current) {
            ch.write_all(&build_zhex_header(ZRPOS, pos_to_flags(file.transferred)))
                .await?;
        }
    }

    skip_header_eol(ch).await;
    ch.write_all(&build_zhex_header(ZFIN, [0; 4])).await?;
    // Swallow the sender's "OO" (over and out) so it does not show up in the terminal.
    for _ in 0..2 {
        match ch.read_byte(TRAILER_TIMEOUT).await {
            Ok(b'O') => {}
            Ok(b) => {
                ch.unread(b);
                break;
            }
            Err(_) => break,
        }
    }
    Ok(received)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytes::Bytes;
    use std::sync::{Arc, Mutex};
    use tokio::sync::mpsc;

    /// Channel whose peer already sent `input`; everything written is recorded.
    fn scripted(input: Vec<u8>) -> (ModemChannel, mpsc::Sender<Bytes>, Arc<Mutex<Vec<u8>>>) {
        let (tx, rx) = mpsc::channel(8);
        let written = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&written);
        let ch = ModemChannel::new(rx, Arc::default(), move |bytes| {
            sink.lock().unwrap().extend_from_slice(&bytes);
            Box::pin(async { Ok(()) })
        })
        .with_pending(&input);
        (ch, tx, written)
    }

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ptyloom-zmodem-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn zdata(pos: u64, data: &[u8]) -> Vec<u8> {
        let mut out = build_zbin32_header(ZDATA, pos_to_flags(pos), false);
        out.extend(build_zbin32_subpacket(data, ZCRCE, false));
        out
    }

    #[test]
    fn hex_headers_match_lrzsz_output() {
        assert_eq!(
            build_zhex_header(ZRINIT, [0, 0, 0, 0x23]),
            b"**\x18B0100000023be50\r\n\x11"
        );
        assert!(build_zhex_header(ZRQINIT, [0; 4]).starts_with(b"**\x18B00000000000000"));
    }

    #[test]
    fn zdle_escapes_are_valid_for_lrzsz() {
        let all: Vec<u8> = (0..=255).collect();
        let mut out = Vec::new();
        zdle_encode(&all, false, &mut out);
        let mut bytes = out.iter();
        while let Some(&b) = bytes.next() {
            if b == ZDLE {
                let c = *bytes.next().unwrap();
                assert!(c & 0x60 == 0x40 || c == ZRUB0 || c == ZRUB1, "bad escape {c:#x}");
            }
        }
        assert!(!out.contains(&0x7f) && !out.contains(&0xff));
    }

    #[tokio::test]
    async fn escape_ctl_escapes_every_control_byte_and_roundtrips() {
        let all: Vec<u8> = (0..=255).collect();
        let mut out = Vec::new();
        zdle_encode(&all, true, &mut out);
        // `rz -e` silently drops any raw control byte other than ZDLE itself.
        assert!(out
            .iter()
            .all(|&b| b == ZDLE || (b & 0x60 != 0 && b != 0x7f && b != 0xff)));
        for b in (0x00..=0x1f).chain(0x80..=0x9f) {
            assert!(out.windows(2).any(|w| w == [ZDLE, b ^ 0x40]), "{b:#x} not escaped");
        }

        let (mut ch, _tx, _written) = scripted(out);
        for expected in all {
            match read_symbol(&mut ch).await.unwrap() {
                Symbol::Data(b) => assert_eq!(b, expected),
                Symbol::FrameEnd(end) => panic!("unexpected frame end {end:#x}"),
            }
        }
        assert!(!ch.has_pending());
    }

    #[tokio::test]
    async fn sender_honours_zrinit_capabilities() {
        let dir = temp_dir();
        let path = dir.join("all.bin");
        let payload: Vec<u8> = (0..=255).collect();
        std::fs::write(&path, &payload).unwrap();
        for caps in [0, CANFC32, ESCCTL, CANFC32 | ESCCTL] {
            let wire = WireFormat::from_zrinit([0, 0, 0, caps]);
            // ZRINIT ends like real `rz` output, with CR, LF|0x80 and XON.
            let mut input = build_zhex_header(ZRINIT, [0, 0, 0, caps]);
            let lf = input.len() - 2;
            input[lf] = 0x8a;
            input.extend(build_zhex_header(ZRPOS, [0; 4]));
            let (mut ch, tx, written) = scripted(input);
            let sent = Arc::clone(&written);
            tokio::spawn(async move {
                let eof = build_zhex_header(ZEOF, pos_to_flags(256));
                while !sent.lock().unwrap().ends_with(&eof) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                for kind in [ZRINIT, ZFIN] {
                    tx.send(build_zhex_header(kind, [0; 4]).into()).await.unwrap();
                }
            });
            let total = send_files(&mut ch, std::slice::from_ref(&path), |_| {})
                .await
                .unwrap();
            assert_eq!(total, 256);

            // Decode what went over the wire with our own reader.
            let bytes = written.lock().unwrap().clone();
            let (mut peer, _tx, _) = scripted(bytes);
            let header = read_zheader(&mut peer, READ_TIMEOUT).await.unwrap();
            assert_eq!((header.kind, header.crc32), (ZFILE, wire.use_crc32));
            let (meta, _) = read_subpacket(&mut peer, header.crc32).await.unwrap();
            assert!(meta.starts_with(b"all.bin\0256 "));
            let header = read_zheader(&mut peer, READ_TIMEOUT).await.unwrap();
            assert_eq!((header.kind, header.crc32), (ZDATA, wire.use_crc32));
            let (data, end) = read_subpacket(&mut peer, header.crc32).await.unwrap();
            assert_eq!((data, end), (payload.clone(), ZCRCE));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn receiver_normalizes_name_and_recovers_from_corruption() {
        let dir = temp_dir();
        let nfd = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt\x006 0 0 0 1 6\x00";
        let mut input = build_zhex_header(ZRQINIT, [0; 4]);
        input.extend(build_zbin32_header(ZFILE, [0; 4], false));
        input.extend(build_zbin32_subpacket(nfd.as_bytes(), ZCRCW, false));
        input.extend(zdata(0, b"abc"));
        let mut damaged = zdata(3, b"def");
        let at = damaged.len() - 9;
        damaged[at] ^= 0x01;
        input.extend(damaged);
        input.extend(zdata(3, b"def"));
        input.extend(build_zhex_header(ZEOF, pos_to_flags(6)));
        input.extend(build_zhex_header(ZFIN, [0; 4]));
        input.extend(b"OO$ ");

        let (mut ch, _tx, written) = scripted(input);
        let files = receive_files(&mut ch, &dir, |_| {}).await.unwrap();
        assert_eq!(files, vec![dir.join("한글.txt")]);
        assert_eq!(std::fs::read(&files[0]).unwrap(), b"abcdef");
        let resume = build_zhex_header(ZRPOS, pos_to_flags(3));
        let written = written.lock().unwrap().clone();
        assert!(written.windows(resume.len()).any(|w| w == resume));
        // The shell prompt that followed the transfer is preserved.
        assert_eq!(ch.into_leftover().await, b"$ ");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn sender_handles_skip_and_reposition() {
        let dir = temp_dir();
        let (a, b) = (dir.join("a"), dir.join("b"));
        std::fs::write(&a, b"old").unwrap();
        std::fs::write(&b, b"0123456789").unwrap();
        let mut input = Vec::new();
        for _ in 0..2 {
            input.extend(build_zhex_header(ZRINIT, [0, 0, 0, CANFC32]));
        }
        // The receiver refuses the original name and every numbered one.
        for _ in 0..=MAX_RENAME_ATTEMPTS {
            input.extend(build_zhex_header(ZSKIP, [0; 4]));
        }
        for (kind, pos) in [(ZRPOS, 0), (ZRPOS, 4)] {
            input.extend(build_zhex_header(kind, pos_to_flags(pos)));
        }
        let (mut ch, tx, written) = scripted(input);
        // The receiver acknowledges the file only after seeing its end.
        let sent = Arc::clone(&written);
        tokio::spawn(async move {
            let eof = build_zhex_header(ZEOF, pos_to_flags(10));
            while !sent.lock().unwrap().ends_with(&eof) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            for kind in [ZRINIT, ZFIN] {
                tx.send(build_zhex_header(kind, [0; 4]).into()).await.unwrap();
            }
        });
        let mut statuses = Vec::new();
        let total = send_files(&mut ch, &[a, b], |p| {
            if p.status != "running" {
                statuses.push((p.file_name, p.status));
            }
        })
        .await
        .unwrap();
        assert_eq!(total, 10);
        assert_eq!(
            statuses,
            vec![("a (999)".into(), "skipped".into()), ("b".into(), "completed".into())]
        );
        let tail = zdata(4, b"456789");
        let written = written.lock().unwrap();
        assert!(written.windows(tail.len()).any(|w| w == tail));
        assert!(written.ends_with(b"OO"));
        drop(written);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn sender_numbers_names_the_receiver_skips() {
        let dir = temp_dir();
        let path = dir.join("foo.txt");
        std::fs::write(&path, b"hello").unwrap();
        let (mut ch, tx, written) = scripted(build_zhex_header(ZRINIT, [0, 0, 0, CANFC32]));

        // Replies only once the sender has written the frame being answered.
        let sent = Arc::clone(&written);
        let receiver = tokio::spawn(async move {
            let offer = |name: &str| {
                build_zbin32_subpacket(format!("{name}\x005 0 100644 0 1 5\0").as_bytes(), ZCRCW, false)
            };
            for (expected, reply) in [
                (offer("foo.txt"), ZSKIP),
                (offer("foo (1).txt"), ZSKIP),
                (offer("foo (2).txt"), ZRPOS),
                (build_zhex_header(ZEOF, pos_to_flags(5)), ZRINIT),
                (build_zhex_header(ZFIN, [0; 4]), ZFIN),
            ] {
                while !sent.lock().unwrap().ends_with(&expected) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                tx.send(build_zhex_header(reply, [0; 4]).into()).await.unwrap();
            }
        });
        let mut events = Vec::new();
        let total = tokio::time::timeout(
            Duration::from_secs(5),
            send_files(&mut ch, &[path], |p| events.push((p.file_name, p.status))),
        )
        .await
        .expect("sender must offer the expected names")
        .unwrap();
        receiver.await.unwrap();

        assert_eq!(total, 5);
        assert!(events.iter().all(|(name, _)| name == "foo (2).txt"));
        assert_eq!(events.last().unwrap().1, "completed");
        assert!(events.iter().all(|(_, status)| status != "skipped"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn remote_abort_ends_the_transfer() {
        let (mut ch, _tx, _written) = scripted([CAN; 10].to_vec());
        let err = receive_files(&mut ch, &std::env::temp_dir(), |_| {})
            .await
            .unwrap_err();
        assert!(has_kind(&err, ErrorKind::ConnectionAborted));
    }
}

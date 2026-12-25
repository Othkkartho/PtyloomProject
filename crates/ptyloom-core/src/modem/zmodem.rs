use super::crc::{crc16_xmodem, crc32_ieee};
use super::{ModemChannel, ModemDirection, ModemProgress, ModemProtocol};
use crate::backend::SessionError;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

const ZPAD: u8 = b'*';
const ZDLE: u8 = 0x18;
const ZBIN: u8 = b'A';
const ZHEX: u8 = b'B';
const ZBIN32: u8 = b'C';

const ZRQINIT: u8 = 0;
const ZRINIT: u8 = 1;
const ZFILE: u8 = 4;
const ZNAK: u8 = 6;
const ZFIN: u8 = 8;
const ZRPOS: u8 = 9;
const ZDATA: u8 = 10;
const ZEOF: u8 = 11;

const ZCRCE: u8 = b'h'; // CRC next, frame ends, header follows
const ZCRCG: u8 = b'i'; // CRC next, frame continues nonstop
const ZCRCW: u8 = b'k'; // CRC next, ZACK expected, end of frame

const CANFC32: u8 = 0x20;
const CANFDX: u8 = 0x01;
const CANOVIO: u8 = 0x02;

const READ_TIMEOUT: Duration = Duration::from_secs(10);
const SUBPACKET_SIZE: usize = 1024;
const ABORT_SEQ: [u8; 8] = [0x18, 0x18, 0x18, 0x18, 0x18, 0x08, 0x08, 0x08];

/// Scans raw terminal output for ZMODEM auto-start signatures:
/// - `**\x18B00` (remote invoked `sz`, client should receive)
/// - `**\x18B01` (remote invoked `rz`, client should send)
pub fn detect_zmodem_signature(chunk: &[u8]) -> Option<ModemDirection> {
    const SZ_SIG: &[u8] = b"**\x18B00";
    const RZ_SIG: &[u8] = b"**\x18B01";
    if chunk.windows(SZ_SIG.len()).any(|w| w == SZ_SIG) {
        return Some(ModemDirection::Receive);
    }
    if chunk.windows(RZ_SIG.len()).any(|w| w == RZ_SIG) {
        return Some(ModemDirection::Send);
    }
    None
}

fn zdle_encode(data: &[u8], out: &mut Vec<u8>) {
    for &b in data {
        match b {
            ZDLE | 0x10 | 0x11 | 0x13 | 0x90 | 0x91 | 0x93 => {
                out.push(ZDLE);
                out.push(b ^ 0x40);
            }
            b'@' => {
                // Escape CR-@ sequence defensively
                out.push(ZDLE);
                out.push(b ^ 0x40);
            }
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

fn build_zbin32_header(frame_type: u8, flags: [u8; 4]) -> Vec<u8> {
    let header = [frame_type, flags[0], flags[1], flags[2], flags[3]];
    let crc = crc32_ieee(&header).to_le_bytes();
    let mut out = Vec::with_capacity(32);
    out.extend_from_slice(&[ZPAD, ZDLE, ZBIN32]);
    zdle_encode(&header, &mut out);
    zdle_encode(&crc, &mut out);
    out
}

fn build_zbin32_subpacket(data: &[u8], frame_end: u8) -> Vec<u8> {
    let mut crc_input = Vec::with_capacity(data.len() + 1);
    crc_input.extend_from_slice(data);
    crc_input.push(frame_end);
    let crc = crc32_ieee(&crc_input).to_le_bytes();
    let mut out = Vec::with_capacity(data.len() + 16);
    zdle_encode(data, &mut out);
    out.push(ZDLE);
    out.push(frame_end);
    zdle_encode(&crc, &mut out);
    out
}

fn pos_to_flags(pos: u64) -> [u8; 4] {
    (pos as u32).to_le_bytes()
}

fn flags_to_pos(flags: [u8; 4]) -> u64 {
    u32::from_le_bytes(flags) as u64
}

async fn read_zdl_byte(ch: &mut ModemChannel, timeout: Duration) -> Result<u8, SessionError> {
    let b = ch.read_byte(timeout).await?;
    if b != ZDLE {
        return Ok(b);
    }
    let next = ch.read_byte(timeout).await?;
    if next == ZDLE {
        // Count consecutive CAN bytes to detect abort
        return Err(SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::ConnectionAborted,
            "ZMODEM aborted by remote",
        )));
    }
    Ok(next ^ 0x40)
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

async fn read_zheader(ch: &mut ModemChannel) -> Result<(u8, [u8; 4]), SessionError> {
    let mut can_count = 0usize;
    loop {
        ch.check_cancelled()?;
        let b = ch.read_byte(READ_TIMEOUT).await?;
        if b == ZDLE {
            can_count += 1;
            if can_count >= 5 {
                return Err(SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    "ZMODEM cancelled by remote",
                )));
            }
            let fmt = ch.read_byte(READ_TIMEOUT).await?;
            match fmt {
                ZHEX => {
                    let ft = read_hex_byte(ch, READ_TIMEOUT).await?;
                    let mut flags = [0u8; 4];
                    for slot in &mut flags {
                        *slot = read_hex_byte(ch, READ_TIMEOUT).await?;
                    }
                    let crc_hi = read_hex_byte(ch, READ_TIMEOUT).await?;
                    let crc_lo = read_hex_byte(ch, READ_TIMEOUT).await?;
                    let expected = ((crc_hi as u16) << 8) | (crc_lo as u16);
                    let raw = [ft, flags[0], flags[1], flags[2], flags[3]];
                    if crc16_xmodem(&raw) != expected {
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "ZMODEM hex header CRC mismatch",
                        )));
                    }
                    return Ok((ft, flags));
                }
                ZBIN32 => {
                    let ft = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    let mut flags = [0u8; 4];
                    for slot in &mut flags {
                        *slot = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    }
                    let mut crc_bytes = [0u8; 4];
                    for slot in &mut crc_bytes {
                        *slot = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    }
                    let expected = u32::from_le_bytes(crc_bytes);
                    let raw = [ft, flags[0], flags[1], flags[2], flags[3]];
                    if crc32_ieee(&raw) != expected {
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "ZMODEM bin32 header CRC mismatch",
                        )));
                    }
                    return Ok((ft, flags));
                }
                ZBIN => {
                    let ft = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    let mut flags = [0u8; 4];
                    for slot in &mut flags {
                        *slot = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    }
                    let crc_hi = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    let crc_lo = read_zdl_byte(ch, READ_TIMEOUT).await?;
                    let expected = ((crc_hi as u16) << 8) | (crc_lo as u16);
                    let raw = [ft, flags[0], flags[1], flags[2], flags[3]];
                    if crc16_xmodem(&raw) != expected {
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "ZMODEM bin16 header CRC mismatch",
                        )));
                    }
                    return Ok((ft, flags));
                }
                ZDLE => {
                    can_count += 1;
                    if can_count >= 5 {
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::ConnectionAborted,
                            "ZMODEM cancelled by remote",
                        )));
                    }
                }
                _ => can_count = 0,
            }
        } else {
            can_count = 0;
        }
    }
}

async fn read_zbin32_subpacket(ch: &mut ModemChannel) -> Result<(Vec<u8>, u8), SessionError> {
    let mut data = Vec::with_capacity(SUBPACKET_SIZE);
    let mut can_count = 0usize;
    let frame_end = loop {
        ch.check_cancelled()?;
        let b = ch.read_byte(READ_TIMEOUT).await?;
        if b != ZDLE {
            can_count = 0;
            data.push(b);
            continue;
        }
        let next = ch.read_byte(READ_TIMEOUT).await?;
        match next {
            ZCRCE | ZCRCG | ZCRCW | b'j' => break next,
            ZDLE => {
                can_count += 2;
                if can_count >= 5 {
                    return Err(SessionError::Io(std::io::Error::new(
                        std::io::ErrorKind::ConnectionAborted,
                        "ZMODEM cancelled mid-subpacket",
                    )));
                }
            }
            _ => {
                can_count = 0;
                data.push(next ^ 0x40);
            }
        }
    };

    let mut crc_bytes = [0u8; 4];
    for slot in &mut crc_bytes {
        *slot = read_zdl_byte(ch, READ_TIMEOUT).await?;
    }
    let expected = u32::from_le_bytes(crc_bytes);
    let mut crc_buf = Vec::with_capacity(data.len() + 1);
    crc_buf.extend_from_slice(&data);
    crc_buf.push(frame_end);
    if crc32_ieee(&crc_buf) != expected {
        return Err(SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "ZMODEM subpacket CRC-32 mismatch",
        )));
    }
    Ok((data, frame_end))
}

pub async fn send_files<F>(
    ch: &mut ModemChannel,
    paths: &[PathBuf],
    mut on_progress: F,
) -> Result<u64, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    // Announce ZRQINIT
    ch.write_all(&build_zhex_header(ZRQINIT, [0; 4])).await?;

    // Wait for ZRINIT
    let (ft, _) = read_zheader(ch).await?;
    if ft != ZRINIT {
        let _ = ch.write_all(&ABORT_SEQ).await;
        return Err(SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("Expected ZMODEM ZRINIT, got frame {ft}"),
        )));
    }

    let mut grand_total = 0u64;
    for path in paths {
        ch.check_cancelled()?;
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".into());
        let mut file = tokio::fs::File::open(path).await?;
        let total = file.metadata().await?.len();

        // Send ZFILE header + metadata subpacket
        ch.write_all(&build_zbin32_header(ZFILE, [0; 4])).await?;
        let meta = format!("{file_name}\0{total} 0 0 0 1 {total}\0");
        ch.write_all(&build_zbin32_subpacket(meta.as_bytes(), ZCRCW))
            .await?;

        // Wait for ZRPOS (skipping any duplicate ZRINIT emitted in response to ZRQINIT)
        let resp_flags = loop {
            let (resp_type, flags) = read_zheader(ch).await?;
            if resp_type == ZRINIT {
                continue;
            }
            if resp_type != ZRPOS {
                return Err(SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    format!("Expected ZMODEM ZRPOS, got frame {resp_type}"),
                )));
            }
            break flags;
        };
        let mut offset = flags_to_pos(resp_flags).min(total);
        file.seek(std::io::SeekFrom::Start(offset)).await?;

        on_progress(ModemProgress {
            protocol: ModemProtocol::Zmodem,
            direction: "send".into(),
            file_name: file_name.clone(),
            transferred: offset,
            total,
            status: "running".into(),
            error: None,
        });

        ch.write_all(&build_zbin32_header(ZDATA, pos_to_flags(offset)))
            .await?;

        let mut buf = vec![0u8; SUBPACKET_SIZE];
        loop {
            ch.check_cancelled()?;
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            offset += n as u64;
            let frame_end = if offset >= total { ZCRCE } else { ZCRCG };
            ch.write_all(&build_zbin32_subpacket(&buf[..n], frame_end))
                .await?;
            on_progress(ModemProgress {
                protocol: ModemProtocol::Zmodem,
                direction: "send".into(),
                file_name: file_name.clone(),
                transferred: offset,
                total,
                status: "running".into(),
                error: None,
            });
        }

        // Handle empty file case where no ZCRCE subpacket was emitted
        if total == 0 {
            ch.write_all(&build_zbin32_subpacket(&[], ZCRCE)).await?;
        }

        ch.write_all(&build_zhex_header(ZEOF, pos_to_flags(offset)))
            .await?;

        let (eof_resp, _) = read_zheader(ch).await?;
        if eof_resp != ZRINIT {
            return Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("Expected ZRINIT after ZEOF, got frame {eof_resp}"),
            )));
        }
        grand_total += offset;
        on_progress(ModemProgress {
            protocol: ModemProtocol::Zmodem,
            direction: "send".into(),
            file_name,
            transferred: offset,
            total,
            status: "completed".into(),
            error: None,
        });
    }

    ch.write_all(&build_zhex_header(ZFIN, [0; 4])).await?;
    let _ = read_zheader(ch).await;
    let _ = ch.write_all(b"OO").await;
    Ok(grand_total)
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
    let caps = [0, 0, 0, CANFDX | CANOVIO | CANFC32];
    ch.write_all(&build_zhex_header(ZRINIT, caps)).await?;

    let mut received = Vec::new();

    loop {
        ch.check_cancelled()?;
        let (ft, _flags) = read_zheader(ch).await?;
        match ft {
            ZRQINIT => {
                ch.write_all(&build_zhex_header(ZRINIT, caps)).await?;
            }
            ZFIN => {
                ch.write_all(&build_zhex_header(ZFIN, [0; 4])).await?;
                break;
            }
            ZFILE => {
                let (meta_bytes, _) = read_zbin32_subpacket(ch).await?;
                let nul_pos = meta_bytes
                    .iter()
                    .position(|&b| b == 0)
                    .unwrap_or(meta_bytes.len());
                let raw_name = String::from_utf8_lossy(&meta_bytes[..nul_pos]).to_string();
                let safe_name = Path::new(&raw_name)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "received.bin".into());
                let rest = if nul_pos < meta_bytes.len() {
                    &meta_bytes[nul_pos + 1..]
                } else {
                    &[]
                };
                let size_end = rest
                    .iter()
                    .position(|&b| b == 0 || b == b' ')
                    .unwrap_or(rest.len());
                let total = std::str::from_utf8(&rest[..size_end])
                    .ok()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);

                let out_path = target_dir.join(&safe_name);
                let mut file = tokio::fs::File::create(&out_path).await?;
                let mut transferred = 0u64;

                on_progress(ModemProgress {
                    protocol: ModemProtocol::Zmodem,
                    direction: "receive".into(),
                    file_name: safe_name.clone(),
                    transferred: 0,
                    total,
                    status: "running".into(),
                    error: None,
                });

                ch.write_all(&build_zhex_header(ZRPOS, pos_to_flags(0)))
                    .await?;

                let (data_ft, _) = read_zheader(ch).await?;
                if data_ft != ZDATA {
                    ch.write_all(&build_zhex_header(ZNAK, [0; 4])).await?;
                    continue;
                }

                loop {
                    ch.check_cancelled()?;
                    let (chunk, frame_end) = read_zbin32_subpacket(ch).await?;
                    if !chunk.is_empty() {
                        file.write_all(&chunk).await?;
                        transferred += chunk.len() as u64;
                        on_progress(ModemProgress {
                            protocol: ModemProtocol::Zmodem,
                            direction: "receive".into(),
                            file_name: safe_name.clone(),
                            transferred,
                            total,
                            status: "running".into(),
                            error: None,
                        });
                    }
                    if frame_end == ZCRCE {
                        break;
                    }
                }

                let (eof_ft, _) = read_zheader(ch).await?;
                if eof_ft == ZEOF {
                    file.flush().await?;
                    received.push(out_path);
                    on_progress(ModemProgress {
                        protocol: ModemProtocol::Zmodem,
                        direction: "receive".into(),
                        file_name: safe_name,
                        transferred,
                        total: total.max(transferred),
                        status: "completed".into(),
                        error: None,
                    });
                    ch.write_all(&build_zhex_header(ZRINIT, caps)).await?;
                }
            }
            _ => continue,
        }
    }
    Ok(received)
}

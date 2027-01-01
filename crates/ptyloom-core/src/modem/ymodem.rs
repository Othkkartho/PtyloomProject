use super::crc::crc16_xmodem;
use super::{resolve_save_path, wire_file_name, BlockReply, ModemChannel, ModemProgress, ModemProtocol};
use crate::backend::SessionError;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SOH: u8 = 0x01;
const STX: u8 = 0x02;
const EOT: u8 = 0x04;
const ACK: u8 = 0x06;
const NAK: u8 = 0x15;
const CAN: u8 = 0x18;
const CRC_REQ: u8 = b'C';

const MAX_RETRIES: usize = 10;
const READ_TIMEOUT: Duration = Duration::from_secs(5);
const START_TIMEOUT: Duration = Duration::from_secs(15);
const END_BLOCK_TIMEOUT: Duration = Duration::from_millis(500);

pub(super) fn build_crc_packet(header: u8, seq: u8, payload: &[u8]) -> Vec<u8> {
    let block_len = if header == STX { 1024 } else { 128 };
    let mut packet = Vec::with_capacity(3 + block_len + 2);
    packet.push(header);
    packet.push(seq);
    packet.push(!seq);
    let copy_len = payload.len().min(block_len);
    packet.extend_from_slice(&payload[..copy_len]);
    packet.resize(3 + block_len, 0);
    let crc = crc16_xmodem(&packet[3..3 + block_len]);
    packet.push((crc >> 8) as u8);
    packet.push((crc & 0xFF) as u8);
    packet
}

async fn send_packet_with_retry(ch: &mut ModemChannel, packet: &[u8]) -> Result<(), SessionError> {
    for _ in 0..MAX_RETRIES {
        ch.check_cancelled()?;
        ch.write_all(packet).await?;
        match ch.read_block_reply(READ_TIMEOUT).await {
            Ok(BlockReply::Ack) => return Ok(()),
            Ok(BlockReply::Cancel) => {
                return Err(SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    "YMODEM cancelled by remote",
                )));
            }
            Ok(BlockReply::Nak) | Err(_) => continue,
        }
    }
    let _ = ch.write_all(&[CAN, CAN]).await;
    Err(SessionError::Io(std::io::Error::new(
        std::io::ErrorKind::TimedOut,
        "YMODEM retry limit exceeded",
    )))
}

async fn wait_for_crc_request(ch: &mut ModemChannel) -> Result<(), SessionError> {
    loop {
        ch.check_cancelled()?;
        match ch.read_byte(START_TIMEOUT).await? {
            CRC_REQ => return Ok(()),
            CAN => {
                return Err(SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    "YMODEM cancelled by remote",
                )));
            }
            _ => continue,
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
    let mut grand_total = 0u64;

    for path in paths {
        wait_for_crc_request(ch).await?;
        let file_name = wire_file_name(path);
        let mut file = tokio::fs::File::open(path).await?;
        let size = file.metadata().await?.len();

        // Block 0: filename\0size\0
        let meta = format!("{file_name}\0{size} 0 100644\0");
        let hdr = if meta.len() > 128 { STX } else { SOH };
        let block0 = build_crc_packet(hdr, 0, meta.as_bytes());
        send_packet_with_retry(ch, &block0).await?;

        wait_for_crc_request(ch).await?;

        on_progress(ModemProgress {
            protocol: ModemProtocol::Ymodem,
            direction: "send".into(),
            file_name: file_name.clone(),
            transferred: 0,
            total: size,
            status: "running".into(),
            error: None,
        });

        let mut seq: u8 = 1;
        let mut transferred = 0u64;
        let mut buf = vec![0u8; 1024];

        loop {
            ch.check_cancelled()?;
            let mut filled = 0;
            while filled < buf.len() {
                let n = file.read(&mut buf[filled..]).await?;
                if n == 0 {
                    break;
                }
                filled += n;
            }
            if filled == 0 {
                break;
            }
            let block_hdr = if filled > 128 { STX } else { SOH };
            let pkt = build_crc_packet(block_hdr, seq, &buf[..filled]);
            send_packet_with_retry(ch, &pkt).await?;
            transferred += filled as u64;
            seq = seq.wrapping_add(1);
            on_progress(ModemProgress {
                protocol: ModemProtocol::Ymodem,
                direction: "send".into(),
                file_name: file_name.clone(),
                transferred,
                total: size,
                status: "running".into(),
                error: None,
            });
        }

        // End of file
        send_packet_with_retry(ch, &[EOT]).await?;
        grand_total += transferred;
        on_progress(ModemProgress {
            protocol: ModemProtocol::Ymodem,
            direction: "send".into(),
            file_name,
            transferred,
            total: size,
            status: "completed".into(),
            error: None,
        });
    }

    // Empty Block 0 terminates YMODEM batch
    wait_for_crc_request(ch).await?;
    let end_block = build_crc_packet(SOH, 0, &[]);
    for _ in 0..MAX_RETRIES {
        ch.write_all(&end_block).await?;
        // Every file is already acknowledged, so only an explicit NAK warrants a repeat.
        if !matches!(
            ch.read_final_reply(READ_TIMEOUT).await,
            Ok(BlockReply::Nak)
        ) {
            break;
        }
    }
    ch.check_cancelled()?;
    Ok(grand_total)
}

async fn recv_crc_block(
    ch: &mut ModemChannel,
    header: u8,
) -> Result<(u8, Vec<u8>, bool), SessionError> {
    let block_len = if header == STX { 1024 } else { 128 };
    let seq = ch.read_byte(READ_TIMEOUT).await?;
    let seq_comp = ch.read_byte(READ_TIMEOUT).await?;
    let data = ch.read_exact(block_len, READ_TIMEOUT).await?;
    let crc_bytes = ch.read_exact(2, READ_TIMEOUT).await?;
    let expected = ((crc_bytes[0] as u16) << 8) | (crc_bytes[1] as u16);
    let ok = seq == !seq_comp && crc16_xmodem(&data) == expected;
    Ok((seq, data, ok))
}

/// `sb` repeats its end block if it saw more than one start request. Acknowledge the repeats
/// so they do not show up in the terminal.
async fn absorb_repeated_end_block(ch: &mut ModemChannel) -> Result<(), SessionError> {
    while let Ok(b) = ch.read_byte(END_BLOCK_TIMEOUT).await {
        if b != SOH && b != STX {
            ch.unread(b);
            break;
        }
        recv_crc_block(ch, b).await?;
        ch.write_all(&[ACK]).await?;
    }
    Ok(())
}

fn parse_ymodem_header(data: &[u8]) -> Option<(String, u64)> {
    let nul_pos = data.iter().position(|&b| b == 0)?;
    if nul_pos == 0 {
        return None;
    }
    let name = String::from_utf8_lossy(&data[..nul_pos]).to_string();
    let rest = &data[nul_pos + 1..];
    let rest_end = rest.iter().position(|&b| b == 0 || b == b' ').unwrap_or(rest.len());
    let size = std::str::from_utf8(&rest[..rest_end])
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    Some((name, size))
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
    let mut received_paths = Vec::new();

    loop {
        ch.check_cancelled()?;
        // Request next file header block 0
        let mut header = None;
        for _ in 0..MAX_RETRIES {
            ch.check_cancelled()?;
            ch.write_all(&[CRC_REQ]).await?;
            match ch.read_byte(Duration::from_secs(2)).await {
                Ok(b @ (SOH | STX | CAN)) => {
                    header = Some(b);
                    break;
                }
                _ => continue,
            }
        }
        let Some(hdr) = header else {
            return Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "YMODEM sender did not respond",
            )));
        };
        if hdr == CAN {
            return Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::ConnectionAborted,
                "YMODEM cancelled by sender",
            )));
        }
        let (seq, data, ok) = recv_crc_block(ch, hdr).await?;
        if !ok || seq != 0 {
            ch.write_all(&[NAK]).await?;
            continue;
        }
        ch.write_all(&[ACK]).await?;

        let Some((raw_name, expected_size)) = parse_ymodem_header(&data) else {
            // Empty block 0 -> batch complete
            absorb_repeated_end_block(ch).await?;
            break;
        };

        let (out_path, safe_name) = resolve_save_path(target_dir, &raw_name);
        let mut file = tokio::fs::File::create(&out_path).await?;

        on_progress(ModemProgress {
            protocol: ModemProtocol::Ymodem,
            direction: "receive".into(),
            file_name: safe_name.clone(),
            transferred: 0,
            total: expected_size,
            status: "running".into(),
            error: None,
        });

        ch.write_all(&[CRC_REQ]).await?;

        let mut expected_seq: u8 = 1;
        let mut transferred: u64 = 0;

        loop {
            ch.check_cancelled()?;
            let b = ch.read_byte(READ_TIMEOUT).await?;
            match b {
                EOT => {
                    file.flush().await?;
                    ch.write_all(&[ACK]).await?;
                    received_paths.push(out_path);
                    on_progress(ModemProgress {
                        protocol: ModemProtocol::Ymodem,
                        direction: "receive".into(),
                        file_name: safe_name,
                        transferred,
                        total: expected_size.max(transferred),
                        status: "completed".into(),
                        error: None,
                    });
                    break;
                }
                CAN => {
                    return Err(SessionError::Io(std::io::Error::new(
                        std::io::ErrorKind::ConnectionAborted,
                        "YMODEM cancelled by sender",
                    )));
                }
                SOH | STX => {
                    let (bseq, payload, valid) = recv_crc_block(ch, b).await?;
                    if !valid {
                        ch.write_all(&[NAK]).await?;
                    } else if bseq == expected_seq {
                        let to_write = if expected_size > 0 {
                            let rem = expected_size.saturating_sub(transferred);
                            (payload.len() as u64).min(rem) as usize
                        } else {
                            payload.len()
                        };
                        if to_write > 0 {
                            file.write_all(&payload[..to_write]).await?;
                            transferred += to_write as u64;
                        }
                        expected_seq = expected_seq.wrapping_add(1);
                        ch.write_all(&[ACK]).await?;
                        on_progress(ModemProgress {
                            protocol: ModemProtocol::Ymodem,
                            direction: "receive".into(),
                            file_name: safe_name.clone(),
                            transferred,
                            total: expected_size,
                            status: "running".into(),
                            error: None,
                        });
                    } else if bseq == expected_seq.wrapping_sub(1) {
                        ch.write_all(&[ACK]).await?;
                    } else {
                        ch.write_all(&[NAK]).await?;
                    }
                }
                _ => {
                    ch.write_all(&[NAK]).await?;
                }
            }
        }
    }

    Ok(received_paths)
}

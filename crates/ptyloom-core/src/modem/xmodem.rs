use super::crc::{checksum8, crc16_xmodem};
use super::{ModemChannel, ModemProgress, ModemProtocol};
use crate::backend::SessionError;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SOH: u8 = 0x01; // 128-byte block
const STX: u8 = 0x02; // 1024-byte block (XMODEM-1K)
const EOT: u8 = 0x04;
const ACK: u8 = 0x06;
const NAK: u8 = 0x15;
const CAN: u8 = 0x18;
const SUB: u8 = 0x1A; // Padding byte
const CRC_REQ: u8 = b'C';

const MAX_RETRIES: usize = 10;
const READ_TIMEOUT: Duration = Duration::from_secs(5);
const START_TIMEOUT: Duration = Duration::from_secs(15);

pub async fn send_file<F>(
    ch: &mut ModemChannel,
    local_path: &Path,
    mut on_progress: F,
) -> Result<u64, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    let file_name = local_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let mut file = tokio::fs::File::open(local_path).await?;
    let total = file.metadata().await?.len();

    on_progress(ModemProgress {
        protocol: ModemProtocol::Xmodem,
        direction: "send".into(),
        file_name: file_name.clone(),
        transferred: 0,
        total,
        status: "running".into(),
        error: None,
    });

    // Wait for receiver 'C' (CRC) or NAK (checksum)
    let use_crc = loop {
        ch.check_cancelled()?;
        let b = ch.read_byte(START_TIMEOUT).await?;
        match b {
            CRC_REQ => break true,
            NAK => break false,
            CAN => return Err(SessionError::Io(std::io::Error::new(std::io::ErrorKind::ConnectionAborted, "Cancelled by remote"))),
            _ => continue,
        }
    };

    let mut seq: u8 = 1;
    let mut transferred: u64 = 0;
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

        let (header, block_len) = if use_crc && filled > 128 {
            (STX, 1024)
        } else {
            (SOH, 128)
        };
        let mut packet = Vec::with_capacity(3 + block_len + 2);
        packet.push(header);
        packet.push(seq);
        packet.push(!seq);
        let data_slice_len = filled.min(block_len);
        packet.extend_from_slice(&buf[..data_slice_len]);
        if data_slice_len < block_len {
            packet.resize(3 + block_len, SUB);
        }
        let payload = &packet[3..3 + block_len];
        if use_crc {
            let crc = crc16_xmodem(payload);
            packet.push((crc >> 8) as u8);
            packet.push((crc & 0xFF) as u8);
        } else {
            packet.push(checksum8(payload));
        }

        let mut retries = 0;
        loop {
            ch.check_cancelled()?;
            ch.write_all(&packet).await?;
            let resp = ch.read_byte(READ_TIMEOUT).await;
            match resp {
                Ok(ACK) => break,
                Ok(CAN) => {
                    return Err(SessionError::Io(std::io::Error::new(
                        std::io::ErrorKind::ConnectionAborted,
                        "Cancelled by remote",
                    )));
                }
                Ok(NAK) | Ok(_) | Err(_) => {
                    retries += 1;
                    if retries >= MAX_RETRIES {
                        let _ = ch.write_all(&[CAN, CAN]).await;
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::TimedOut,
                            "XMODEM send retry limit exceeded",
                        )));
                    }
                }
            }
        }

        // If we read 1024 bytes but only sent 128 (checksum fallback), re-seek unused bytes.
        if filled > data_slice_len {
            use tokio::io::AsyncSeekExt;
            let back = (filled - data_slice_len) as i64;
            file.seek(std::io::SeekFrom::Current(-back)).await?;
        }

        transferred += data_slice_len as u64;
        seq = seq.wrapping_add(1);
        on_progress(ModemProgress {
            protocol: ModemProtocol::Xmodem,
            direction: "send".into(),
            file_name: file_name.clone(),
            transferred,
            total,
            status: "running".into(),
            error: None,
        });
    }

    // Send EOT until ACKed
    for _ in 0..MAX_RETRIES {
        ch.check_cancelled()?;
        ch.write_all(&[EOT]).await?;
        if let Ok(ACK) = ch.read_byte(READ_TIMEOUT).await {
            on_progress(ModemProgress {
                protocol: ModemProtocol::Xmodem,
                direction: "send".into(),
                file_name,
                transferred,
                total,
                status: "completed".into(),
                error: None,
            });
            return Ok(transferred);
        }
    }

    Err(SessionError::Io(std::io::Error::new(
        std::io::ErrorKind::TimedOut,
        "XMODEM EOT not acknowledged",
    )))
}

pub async fn receive_file<F>(
    ch: &mut ModemChannel,
    target_path: &Path,
    mut on_progress: F,
) -> Result<u64, SessionError>
where
    F: FnMut(ModemProgress) + Send,
{
    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent).await?;
        }
    }
    let file_name = target_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "received.bin".into());
    let mut file = tokio::fs::File::create(target_path).await?;

    on_progress(ModemProgress {
        protocol: ModemProtocol::Xmodem,
        direction: "receive".into(),
        file_name: file_name.clone(),
        transferred: 0,
        total: 0,
        status: "running".into(),
        error: None,
    });

    // Initiate transfer with CRC ('C') first, then fall back to NAK checksum
    let mut use_crc = true;
    let mut first_byte = None;
    for attempt in 0..6 {
        ch.check_cancelled()?;
        let req = if attempt < 3 {
            use_crc = true;
            CRC_REQ
        } else {
            use_crc = false;
            NAK
        };
        ch.write_all(&[req]).await?;
        match ch.read_byte(Duration::from_secs(2)).await {
            Ok(b @ (SOH | STX | EOT | CAN)) => {
                first_byte = Some(b);
                break;
            }
            _ => continue,
        }
    }
    let Some(mut header) = first_byte else {
        return Err(SessionError::Io(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            "XMODEM sender did not respond",
        )));
    };

    let mut expected_seq: u8 = 1;
    let mut transferred: u64 = 0;
    let mut last_block_data: Vec<u8> = Vec::new();
    let mut retries = 0;

    loop {
        ch.check_cancelled()?;
        match header {
            EOT => {
                // Trim trailing XMODEM 0x1A padding from final block
                if !last_block_data.is_empty() {
                    let mut end = last_block_data.len();
                    while end > 0 && last_block_data[end - 1] == SUB {
                        end -= 1;
                    }
                    file.write_all(&last_block_data[..end]).await?;
                    transferred += end as u64;
                    last_block_data.clear();
                }
                file.flush().await?;
                ch.write_all(&[ACK]).await?;
                on_progress(ModemProgress {
                    protocol: ModemProtocol::Xmodem,
                    direction: "receive".into(),
                    file_name,
                    transferred,
                    total: transferred,
                    status: "completed".into(),
                    error: None,
                });
                return Ok(transferred);
            }
            CAN => {
                return Err(SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    "XMODEM cancelled by sender",
                )));
            }
            SOH | STX => {
                let block_len = if header == STX { 1024 } else { 128 };
                let seq = ch.read_byte(READ_TIMEOUT).await?;
                let seq_comp = ch.read_byte(READ_TIMEOUT).await?;
                let data = ch.read_exact(block_len, READ_TIMEOUT).await?;
                let valid = if use_crc {
                    let crc_bytes = ch.read_exact(2, READ_TIMEOUT).await?;
                    let expected = ((crc_bytes[0] as u16) << 8) | (crc_bytes[1] as u16);
                    crc16_xmodem(&data) == expected
                } else {
                    let csum = ch.read_byte(READ_TIMEOUT).await?;
                    checksum8(&data) == csum
                };

                if !valid || seq != !seq_comp {
                    retries += 1;
                    if retries >= MAX_RETRIES {
                        let _ = ch.write_all(&[CAN, CAN]).await;
                        return Err(SessionError::Io(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "XMODEM checksum/CRC failure limit exceeded",
                        )));
                    }
                    ch.write_all(&[NAK]).await?;
                } else if seq == expected_seq {
                    if !last_block_data.is_empty() {
                        file.write_all(&last_block_data).await?;
                        transferred += last_block_data.len() as u64;
                    }
                    last_block_data = data;
                    expected_seq = expected_seq.wrapping_add(1);
                    retries = 0;
                    ch.write_all(&[ACK]).await?;
                    on_progress(ModemProgress {
                        protocol: ModemProtocol::Xmodem,
                        direction: "receive".into(),
                        file_name: file_name.clone(),
                        transferred: transferred + last_block_data.len() as u64,
                        total: 0,
                        status: "running".into(),
                        error: None,
                    });
                } else if seq == expected_seq.wrapping_sub(1) {
                    // Duplicate packet ACK
                    ch.write_all(&[ACK]).await?;
                } else {
                    ch.write_all(&[NAK]).await?;
                }
            }
            _ => {
                ch.write_all(&[NAK]).await?;
            }
        }
        header = ch.read_byte(READ_TIMEOUT).await?;
    }
}

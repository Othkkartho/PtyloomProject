use crate::backend::SessionError;
use crate::filename_norm::{normalize_local_target_path, normalize_remote_path_nfc};
use ptyloom_protocol::{TftpConnectionConfig, TftpTransferMode, TftpTransferResult};
use std::net::SocketAddr;
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::UdpSocket;

const OP_RRQ: u16 = 1;
const OP_WRQ: u16 = 2;
const OP_DATA: u16 = 3;
const OP_ACK: u16 = 4;
const OP_ERROR: u16 = 5;
const OP_OACK: u16 = 6;

const DEFAULT_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_RETRIES: usize = 5;

fn build_request_packet(
    opcode: u16,
    filename: &str,
    mode: TftpTransferMode,
    options: &[(&str, String)],
) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(64);
    pkt.extend_from_slice(&opcode.to_be_bytes());
    pkt.extend_from_slice(filename.as_bytes());
    pkt.push(0);
    pkt.extend_from_slice(mode.as_protocol_str().as_bytes());
    pkt.push(0);
    for (k, v) in options {
        pkt.extend_from_slice(k.as_bytes());
        pkt.push(0);
        pkt.extend_from_slice(v.as_bytes());
        pkt.push(0);
    }
    pkt
}

fn build_ack_packet(block: u16) -> [u8; 4] {
    let mut pkt = [0u8; 4];
    pkt[0..2].copy_from_slice(&OP_ACK.to_be_bytes());
    pkt[2..4].copy_from_slice(&block.to_be_bytes());
    pkt
}

fn build_data_packet(block: u16, payload: &[u8]) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(4 + payload.len());
    pkt.extend_from_slice(&OP_DATA.to_be_bytes());
    pkt.extend_from_slice(&block.to_be_bytes());
    pkt.extend_from_slice(payload);
    pkt
}

fn parse_oack_blksize(payload: &[u8], fallback: usize) -> usize {
    let parts: Vec<&[u8]> = payload.split(|&b| b == 0).collect();
    let mut idx = 0;
    while idx + 1 < parts.len() {
        let key = String::from_utf8_lossy(parts[idx]);
        let val = String::from_utf8_lossy(parts[idx + 1]);
        if key.eq_ignore_ascii_case("blksize") {
            if let Ok(parsed) = val.trim().parse::<usize>() {
                return parsed.clamp(8, 65464);
            }
        }
        idx += 2;
    }
    fallback
}

fn parse_error_packet(pkt: &[u8]) -> String {
    if pkt.len() < 4 {
        return "Unknown TFTP server error".to_string();
    }
    let code = u16::from_be_bytes([pkt[2], pkt[3]]);
    let msg_bytes = pkt[4..].split(|&b| b == 0).next().unwrap_or(&[]);
    let msg = String::from_utf8_lossy(msg_bytes);
    if msg.is_empty() {
        format!("TFTP error code {code}")
    } else {
        format!("TFTP error ({code}): {msg}")
    }
}

pub struct TftpClient {
    target_addr: SocketAddr,
    mode: TftpTransferMode,
    block_size: u16,
}

impl TftpClient {
    pub async fn connect(cfg: &TftpConnectionConfig) -> Result<Self, SessionError> {
        let host = cfg.host.trim();
        if host.is_empty() {
            return Err(SessionError::Tftp("TFTP host is required".into()));
        }
        let target_addr = tokio::net::lookup_host((host, cfg.port))
            .await
            .map_err(|e| SessionError::Tftp(format!("Failed to resolve {host}:{}: {e}", cfg.port)))?
            .next()
            .ok_or_else(|| {
                SessionError::Tftp(format!("No IP address resolved for {host}:{}", cfg.port))
            })?;
        Ok(Self {
            target_addr,
            mode: cfg.mode,
            block_size: cfg.block_size.clamp(512, 65464),
        })
    }

    pub async fn download_file(
        &self,
        remote_name: &str,
        local_path: &Path,
    ) -> Result<TftpTransferResult, SessionError> {
        let clean_remote = remote_name.trim();
        if clean_remote.is_empty() {
            return Err(SessionError::Tftp("Remote filename cannot be empty".into()));
        }
        let target_local = normalize_local_target_path(local_path);
        if let Some(parent) = target_local.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }

        let bind_addr = if self.target_addr.is_ipv6() {
            "[::]:0"
        } else {
            "0.0.0.0:0"
        };
        let socket = UdpSocket::bind(bind_addr)
            .await
            .map_err(|e| SessionError::Tftp(e.to_string()))?;

        let mut options = Vec::new();
        if self.block_size != 512 {
            options.push(("blksize", self.block_size.to_string()));
            options.push(("timeout", "3".to_string()));
        }
        let rrq = build_request_packet(OP_RRQ, clean_remote, self.mode, &options);

        let started = Instant::now();
        let mut negotiated_blksize: usize = 512;
        let mut server_tid: Option<SocketAddr> = None;
        let mut buf = vec![0u8; 65536];
        let mut local_file = tokio::fs::File::create(&target_local).await?;
        let mut total_bytes = 0u64;
        let mut expected_block: u16 = 1;
        let mut last_packet = rrq;
        let mut send_dest = self.target_addr;
        let mut retries = 0usize;

        socket
            .send_to(&last_packet, send_dest)
            .await
            .map_err(|e| SessionError::Tftp(e.to_string()))?;

        loop {
            match tokio::time::timeout(DEFAULT_TIMEOUT, socket.recv_from(&mut buf)).await {
                Ok(Ok((len, peer))) => {
                    if len < 4 {
                        continue;
                    }
                    let opcode = u16::from_be_bytes([buf[0], buf[1]]);
                    match opcode {
                        OP_OACK => {
                            if server_tid.is_none() {
                                server_tid = Some(peer);
                                send_dest = peer;
                            }
                            negotiated_blksize = parse_oack_blksize(&buf[2..len], 512);
                            let ack0 = build_ack_packet(0);
                            last_packet = ack0.to_vec();
                            retries = 0;
                            socket
                                .send_to(&last_packet, send_dest)
                                .await
                                .map_err(|e| SessionError::Tftp(e.to_string()))?;
                        }
                        OP_DATA => {
                            if server_tid.is_none() {
                                server_tid = Some(peer);
                                send_dest = peer;
                            } else if server_tid != Some(peer) {
                                continue;
                            }
                            let block = u16::from_be_bytes([buf[2], buf[3]]);
                            let data = &buf[4..len];
                            if block == expected_block {
                                local_file.write_all(data).await?;
                                total_bytes += data.len() as u64;
                                let ack = build_ack_packet(block);
                                last_packet = ack.to_vec();
                                retries = 0;
                                socket
                                    .send_to(&last_packet, send_dest)
                                    .await
                                    .map_err(|e| SessionError::Tftp(e.to_string()))?;
                                expected_block = expected_block.wrapping_add(1);
                                if data.len() < negotiated_blksize {
                                    break;
                                }
                            } else if block == expected_block.wrapping_sub(1) {
                                // Re-ACK duplicate block
                                let ack = build_ack_packet(block);
                                socket
                                    .send_to(&ack, send_dest)
                                    .await
                                    .map_err(|e| SessionError::Tftp(e.to_string()))?;
                            }
                        }
                        OP_ERROR => {
                            let _ = tokio::fs::remove_file(&target_local).await;
                            return Err(SessionError::Tftp(parse_error_packet(&buf[..len])));
                        }
                        _ => {}
                    }
                }
                Ok(Err(e)) => return Err(SessionError::Tftp(e.to_string())),
                Err(_) => {
                    retries += 1;
                    if retries > MAX_RETRIES {
                        return Err(SessionError::Tftp(
                            "TFTP download timed out waiting for server response".into(),
                        ));
                    }
                    socket
                        .send_to(&last_packet, send_dest)
                        .await
                        .map_err(|e| SessionError::Tftp(e.to_string()))?;
                }
            }
        }

        local_file.flush().await?;
        Ok(TftpTransferResult {
            bytes: total_bytes,
            elapsed_ms: started.elapsed().as_millis() as u64,
            remote_name: clean_remote.to_string(),
            local_path: target_local.to_string_lossy().into_owned(),
        })
    }

    pub async fn upload_file(
        &self,
        local_path: &Path,
        remote_name: &str,
    ) -> Result<TftpTransferResult, SessionError> {
        let normalized_remote = normalize_remote_path_nfc(remote_name.trim());
        if normalized_remote.is_empty() {
            return Err(SessionError::Tftp("Remote filename cannot be empty".into()));
        }

        let mut local_file = tokio::fs::File::open(local_path).await?;
        let file_len = local_file.metadata().await?.len();

        let bind_addr = if self.target_addr.is_ipv6() {
            "[::]:0"
        } else {
            "0.0.0.0:0"
        };
        let socket = UdpSocket::bind(bind_addr)
            .await
            .map_err(|e| SessionError::Tftp(e.to_string()))?;

        let mut options = Vec::new();
        if self.block_size != 512 {
            options.push(("blksize", self.block_size.to_string()));
            options.push(("tsize", file_len.to_string()));
            options.push(("timeout", "3".to_string()));
        }
        let wrq = build_request_packet(OP_WRQ, &normalized_remote, self.mode, &options);

        let started = Instant::now();
        let negotiated_blksize: usize;
        let server_tid: Option<SocketAddr>;
        let mut send_dest = self.target_addr;
        let mut recv_buf = [0u8; 2048];
        let mut last_packet = wrq;
        let mut retries = 0usize;

        socket
            .send_to(&last_packet, send_dest)
            .await
            .map_err(|e| SessionError::Tftp(e.to_string()))?;

        // Wait for initial ACK(0) or OACK
        loop {
            match tokio::time::timeout(DEFAULT_TIMEOUT, socket.recv_from(&mut recv_buf)).await {
                Ok(Ok((len, peer))) => {
                    if len < 4 {
                        continue;
                    }
                    let opcode = u16::from_be_bytes([recv_buf[0], recv_buf[1]]);
                    match opcode {
                        OP_OACK => {
                            server_tid = Some(peer);
                            send_dest = peer;
                            negotiated_blksize = parse_oack_blksize(&recv_buf[2..len], 512);
                            break;
                        }
                        OP_ACK => {
                            let block = u16::from_be_bytes([recv_buf[2], recv_buf[3]]);
                            if block == 0 {
                                server_tid = Some(peer);
                                send_dest = peer;
                                negotiated_blksize = 512;
                                break;
                            }
                        }
                        OP_ERROR => {
                            return Err(SessionError::Tftp(parse_error_packet(&recv_buf[..len])));
                        }
                        _ => {}
                    }
                }
                Ok(Err(e)) => return Err(SessionError::Tftp(e.to_string())),
                Err(_) => {
                    retries += 1;
                    if retries > MAX_RETRIES {
                        return Err(SessionError::Tftp(
                            "TFTP upload timed out waiting for server handshake".into(),
                        ));
                    }
                    socket
                        .send_to(&last_packet, send_dest)
                        .await
                        .map_err(|e| SessionError::Tftp(e.to_string()))?;
                }
            }
        }

        let mut chunk_buf = vec![0u8; negotiated_blksize];
        let mut block: u16 = 1;
        let mut total_bytes = 0u64;

        loop {
            let mut filled = 0usize;
            while filled < negotiated_blksize {
                let n = local_file.read(&mut chunk_buf[filled..]).await?;
                if n == 0 {
                    break;
                }
                filled += n;
            }
            let is_final = filled < negotiated_blksize;
            total_bytes += filled as u64;
            last_packet = build_data_packet(block, &chunk_buf[..filled]);
            retries = 0;

            socket
                .send_to(&last_packet, send_dest)
                .await
                .map_err(|e| SessionError::Tftp(e.to_string()))?;

            loop {
                match tokio::time::timeout(DEFAULT_TIMEOUT, socket.recv_from(&mut recv_buf)).await {
                    Ok(Ok((len, peer))) => {
                        if len < 4 || server_tid != Some(peer) {
                            continue;
                        }
                        let opcode = u16::from_be_bytes([recv_buf[0], recv_buf[1]]);
                        match opcode {
                            OP_ACK => {
                                let ack_block = u16::from_be_bytes([recv_buf[2], recv_buf[3]]);
                                if ack_block == block {
                                    break;
                                }
                            }
                            OP_ERROR => {
                                return Err(SessionError::Tftp(parse_error_packet(&recv_buf[..len])));
                            }
                            _ => {}
                        }
                    }
                    Ok(Err(e)) => return Err(SessionError::Tftp(e.to_string())),
                    Err(_) => {
                        retries += 1;
                        if retries > MAX_RETRIES {
                            return Err(SessionError::Tftp(
                                "TFTP upload timed out waiting for ACK".into(),
                            ));
                        }
                        socket
                            .send_to(&last_packet, send_dest)
                            .await
                            .map_err(|e| SessionError::Tftp(e.to_string()))?;
                    }
                }
            }

            if is_final {
                break;
            }
            block = block.wrapping_add(1);
        }

        Ok(TftpTransferResult {
            bytes: total_bytes,
            elapsed_ms: started.elapsed().as_millis() as u64,
            remote_name: normalized_remote,
            local_path: local_path.to_string_lossy().into_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::sync::Mutex as AsyncMutex;

    #[tokio::test]
    async fn tftp_rrq_wrq_with_oack_and_korean_nfc_normalization() {
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();

        let stored_files = Arc::new(AsyncMutex::new(std::collections::HashMap::<String, Vec<u8>>::new()));
        let stored_clone = Arc::clone(&stored_files);

        let srv_handle = tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            // Handle 2 transfers: WRQ then RRQ
            for _ in 0..2 {
                let (len, client) = server.recv_from(&mut buf).await.unwrap();
                let op = u16::from_be_bytes([buf[0], buf[1]]);
                let mut fields = buf[2..len].split(|&b| b == 0);
                let filename = String::from_utf8_lossy(fields.next().unwrap()).to_string();
                let _mode = String::from_utf8_lossy(fields.next().unwrap()).to_string();

                let xfer_sock = UdpSocket::bind("127.0.0.1:0").await.unwrap();
                if op == OP_WRQ {
                    // Send OACK with blksize 1024
                    let mut oack = Vec::new();
                    oack.extend_from_slice(&OP_OACK.to_be_bytes());
                    oack.extend_from_slice(b"blksize\01024\0");
                    xfer_sock.send_to(&oack, client).await.unwrap();

                    let mut received = Vec::new();
                    loop {
                        let (dlen, _) = xfer_sock.recv_from(&mut buf).await.unwrap();
                        assert_eq!(u16::from_be_bytes([buf[0], buf[1]]), OP_DATA);
                        let blk = u16::from_be_bytes([buf[2], buf[3]]);
                        received.extend_from_slice(&buf[4..dlen]);
                        xfer_sock.send_to(&build_ack_packet(blk), client).await.unwrap();
                        if dlen - 4 < 1024 {
                            break;
                        }
                    }
                    stored_clone.lock().await.insert(filename, received);
                } else if op == OP_RRQ {
                    let payload = stored_clone
                        .lock()
                        .await
                        .get(&filename)
                        .cloned()
                        .unwrap();
                    let mut oack = Vec::new();
                    oack.extend_from_slice(&OP_OACK.to_be_bytes());
                    oack.extend_from_slice(b"blksize\01024\0");
                    xfer_sock.send_to(&oack, client).await.unwrap();
                    let (alen, _) = xfer_sock.recv_from(&mut buf).await.unwrap();
                    assert_eq!(u16::from_be_bytes([buf[0], buf[1]]), OP_ACK);
                    assert_eq!(u16::from_be_bytes([buf[2], buf[3]]), 0);
                    let _ = alen;

                    let mut blk = 1u16;
                    for chunk in payload.chunks(1024) {
                        let pkt = build_data_packet(blk, chunk);
                        xfer_sock.send_to(&pkt, client).await.unwrap();
                        let _ = xfer_sock.recv_from(&mut buf).await.unwrap();
                        blk = blk.wrapping_add(1);
                    }
                    if payload.len() % 1024 == 0 {
                        xfer_sock
                            .send_to(&build_data_packet(blk, &[]), client)
                            .await
                            .unwrap();
                        let _ = xfer_sock.recv_from(&mut buf).await.unwrap();
                    }
                }
            }
        });

        let client = TftpClient::connect(&TftpConnectionConfig {
            host: "127.0.0.1".into(),
            port,
            mode: TftpTransferMode::Octet,
            block_size: 1024,
        })
        .await
        .unwrap();

        let temp_dir = std::env::temp_dir().join(format!(
            "ptyloom_tftp_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let src_file = temp_dir.join("src.bin");
        let payload: Vec<u8> = (0..1500u32).map(|i| (i % 251) as u8).collect();
        tokio::fs::write(&src_file, &payload).await.unwrap();

        let nfd_name = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}_tftp.bin";
        let up_res = client.upload_file(&src_file, nfd_name).await.unwrap();
        assert_eq!(up_res.bytes, 1500);
        assert_eq!(up_res.remote_name, "한글_tftp.bin");

        let dl_target = temp_dir.join(nfd_name);
        let dl_res = client.download_file("한글_tftp.bin", &dl_target).await.unwrap();
        assert_eq!(dl_res.bytes, 1500);
        assert!(dl_res.local_path.ends_with("한글_tftp.bin"));
        let downloaded = tokio::fs::read(temp_dir.join("한글_tftp.bin")).await.unwrap();
        assert_eq!(downloaded, payload);

        srv_handle.await.unwrap();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn tftp_surfaces_server_error_packet() {
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut buf = [0u8; 512];
            let (_, client) = server.recv_from(&mut buf).await.unwrap();
            let mut err_pkt = Vec::new();
            err_pkt.extend_from_slice(&OP_ERROR.to_be_bytes());
            err_pkt.extend_from_slice(&1u16.to_be_bytes());
            err_pkt.extend_from_slice(b"File not found\0");
            server.send_to(&err_pkt, client).await.unwrap();
        });

        let client = TftpClient::connect(&TftpConnectionConfig {
            host: "127.0.0.1".into(),
            port,
            mode: TftpTransferMode::Octet,
            block_size: 512,
        })
        .await
        .unwrap();
        let dst = std::env::temp_dir().join("ptyloom_tftp_err.bin");
        let err = client.download_file("missing.bin", &dst).await.unwrap_err();
        assert!(err.to_string().contains("File not found"));
        let _ = std::fs::remove_file(&dst);
    }
}

pub mod crc;
pub mod xmodem;
pub mod ymodem;
pub mod zmodem;

use crate::backend::SessionError;
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

pub use zmodem::detect_zmodem_signature;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModemProtocol {
    Xmodem,
    Ymodem,
    Zmodem,
}

impl ModemProtocol {
    pub fn as_str(&self) -> &'static str {
        match self {
            ModemProtocol::Xmodem => "xmodem",
            ModemProtocol::Ymodem => "ymodem",
            ModemProtocol::Zmodem => "zmodem",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModemDirection {
    Send,
    Receive,
}

impl ModemDirection {
    pub fn as_str(&self) -> &'static str {
        match self {
            ModemDirection::Send => "send",
            ModemDirection::Receive => "receive",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ModemProgress {
    pub protocol: ModemProtocol,
    pub direction: String,
    pub file_name: String,
    pub transferred: u64,
    pub total: u64,
    pub status: String,
    pub error: Option<String>,
}

type WriteFn =
    Box<dyn FnMut(Bytes) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send>> + Send>;

pub struct ModemChannel {
    rx: mpsc::Receiver<Bytes>,
    pending: VecDeque<u8>,
    write_fn: WriteFn,
    cancel: Arc<AtomicBool>,
}

impl ModemChannel {
    pub fn new<F>(rx: mpsc::Receiver<Bytes>, cancel: Arc<AtomicBool>, write_fn: F) -> Self
    where
        F: FnMut(Bytes) -> Pin<Box<dyn Future<Output = Result<(), SessionError>> + Send>>
            + Send
            + 'static,
    {
        Self {
            rx,
            pending: VecDeque::new(),
            write_fn: Box::new(write_fn),
            cancel,
        }
    }

    pub fn check_cancelled(&self) -> Result<(), SessionError> {
        if self.cancel.load(Ordering::Acquire) {
            Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::ConnectionAborted,
                "Transfer cancelled by user",
            )))
        } else {
            Ok(())
        }
    }

    pub async fn write_all(&mut self, data: &[u8]) -> Result<(), SessionError> {
        self.check_cancelled()?;
        (self.write_fn)(Bytes::copy_from_slice(data)).await
    }

    pub async fn read_byte(&mut self, timeout: Duration) -> Result<u8, SessionError> {
        self.check_cancelled()?;
        if let Some(b) = self.pending.pop_front() {
            return Ok(b);
        }
        let chunk = tokio::time::timeout(timeout, self.rx.recv())
            .await
            .map_err(|_| {
                SessionError::Io(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "Modem read timed out",
                ))
            })?
            .ok_or(SessionError::Closed)?;
        self.pending.extend(chunk.iter().copied());
        self.pending.pop_front().ok_or(SessionError::Closed)
    }

    pub async fn read_exact(
        &mut self,
        len: usize,
        timeout: Duration,
    ) -> Result<Vec<u8>, SessionError> {
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            out.push(self.read_byte(timeout).await?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn make_loopback_pair() -> (ModemChannel, ModemChannel) {
        let (a_to_b_tx, a_to_b_rx) = mpsc::channel::<Bytes>(64);
        let (b_to_a_tx, b_to_a_rx) = mpsc::channel::<Bytes>(64);
        let cancel_a = Arc::new(AtomicBool::new(false));
        let cancel_b = Arc::new(AtomicBool::new(false));

        let ch_a = ModemChannel::new(b_to_a_rx, cancel_a, move |bytes| {
            let tx = a_to_b_tx.clone();
            Box::pin(async move { tx.send(bytes).await.map_err(|_| SessionError::Closed) })
        });
        let ch_b = ModemChannel::new(a_to_b_rx, cancel_b, move |bytes| {
            let tx = b_to_a_tx.clone();
            Box::pin(async move { tx.send(bytes).await.map_err(|_| SessionError::Closed) })
        });
        (ch_a, ch_b)
    }

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ptyloom-modem-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn xmodem_loopback_roundtrip_1k_and_small() {
        let dir = temp_dir("xmodem");
        let src = dir.join("input.bin");
        let dst = dir.join("output.bin");
        let payload: Vec<u8> = (0..1500).map(|i| (i % 251) as u8).collect();
        tokio::fs::write(&src, &payload).await.unwrap();

        let (mut sender_ch, mut recv_ch) = make_loopback_pair();
        let src_c = src.clone();
        let dst_c = dst.clone();
        let s_task = tokio::spawn(async move { xmodem::send_file(&mut sender_ch, &src_c, |_| {}).await });
        let r_task = tokio::spawn(async move { xmodem::receive_file(&mut recv_ch, &dst_c, |_| {}).await });

        let (s_res, r_res) = tokio::join!(s_task, r_task);
        assert_eq!(s_res.unwrap().unwrap(), payload.len() as u64);
        assert_eq!(r_res.unwrap().unwrap(), payload.len() as u64);
        assert_eq!(tokio::fs::read(&dst).await.unwrap(), payload);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn ymodem_loopback_batch_roundtrip() {
        let dir = temp_dir("ymodem");
        let recv_dir = dir.join("recv");
        let f1 = dir.join("alpha.txt");
        let f2 = dir.join("beta.bin");
        let p1 = b"Hello YMODEM batch world!".to_vec();
        let p2: Vec<u8> = (0..1200).map(|i| (i * 7 % 256) as u8).collect();
        tokio::fs::write(&f1, &p1).await.unwrap();
        tokio::fs::write(&f2, &p2).await.unwrap();

        let (mut sender_ch, mut recv_ch) = make_loopback_pair();
        let files = vec![f1, f2];
        let recv_dir_c = recv_dir.clone();
        let s_task = tokio::spawn(async move { ymodem::send_files(&mut sender_ch, &files, |_| {}).await });
        let r_task =
            tokio::spawn(async move { ymodem::receive_files(&mut recv_ch, &recv_dir_c, |_| {}).await });

        let (s_res, r_res) = tokio::join!(s_task, r_task);
        assert_eq!(s_res.unwrap().unwrap(), (p1.len() + p2.len()) as u64);
        let received = r_res.unwrap().unwrap();
        assert_eq!(received.len(), 2);
        assert_eq!(tokio::fs::read(recv_dir.join("alpha.txt")).await.unwrap(), p1);
        assert_eq!(tokio::fs::read(recv_dir.join("beta.bin")).await.unwrap(), p2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn zmodem_loopback_with_escaped_control_bytes() {
        let dir = temp_dir("zmodem");
        let recv_dir = dir.join("recv");
        let f1 = dir.join("tricky.bin");
        // Contains ZDLE (0x18), XON (0x11), XOFF (0x13), DLE (0x10), '@', and high bytes
        let mut payload = vec![0x18, 0x10, 0x11, 0x13, 0x90, 0x91, 0x93, b'@', 0x00, 0xFF];
        payload.extend((0..2048).map(|i| (i % 256) as u8));
        tokio::fs::write(&f1, &payload).await.unwrap();

        let (mut sender_ch, mut recv_ch) = make_loopback_pair();
        let files = vec![f1];
        let recv_dir_c = recv_dir.clone();
        let s_task = tokio::spawn(async move { zmodem::send_files(&mut sender_ch, &files, |_| {}).await });
        let r_task =
            tokio::spawn(async move { zmodem::receive_files(&mut recv_ch, &recv_dir_c, |_| {}).await });

        let (s_res, r_res) = tokio::join!(s_task, r_task);
        assert_eq!(s_res.unwrap().unwrap(), payload.len() as u64);
        let received = r_res.unwrap().unwrap();
        assert_eq!(received.len(), 1);
        assert_eq!(tokio::fs::read(recv_dir.join("tricky.bin")).await.unwrap(), payload);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn zmodem_signature_detection() {
        assert_eq!(
            detect_zmodem_signature(b"starting **\x18B00000000000000\r\n"),
            Some(ModemDirection::Receive)
        );
        assert_eq!(
            detect_zmodem_signature(b"waiting **\x18B0100000023be50\r\n"),
            Some(ModemDirection::Send)
        );
        assert_eq!(detect_zmodem_signature(b"plain terminal output"), None);
    }
}

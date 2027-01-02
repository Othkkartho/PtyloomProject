pub mod crc;
pub(crate) mod session;
pub mod trigger;
pub mod xmodem;
pub mod ymodem;
pub mod zmodem;

use crate::backend::SessionError;
use crate::filename_norm::normalize_nfc;
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

pub use trigger::{detect_zmodem_signature, parse_command_hint, CommandHint};

const ACK: u8 = 0x06;
const NAK: u8 = 0x15;
const CAN: u8 = 0x18;

/// Aborts any X/Y/ZMODEM peer; the backspaces erase leftovers from the shell prompt.
pub const ABORT_SEQUENCE: [u8; 16] = [
    0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08,
];

/// Returns the NFC name announced to the remote for a local file.
pub(crate) fn wire_file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| normalize_nfc(&n.to_string_lossy()))
        .unwrap_or_else(|| "file".into())
}

/// Reduces a remote-supplied name to a safe NFC base name.
pub(crate) fn safe_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let name: String = normalize_nfc(base)
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' if cfg!(windows) => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let name = if cfg!(windows) {
        name.trim_end_matches(['.', ' ']).to_string()
    } else {
        name
    };
    if name.is_empty() || name == "." || name == ".." {
        "received.bin".into()
    } else {
        name
    }
}

/// Inserts ` (index)` before the extension, e.g. `report (1).txt`.
pub(crate) fn numbered_file_name(name: &str, index: usize) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem} ({index}).{ext}"),
        _ => format!("{name} ({index})"),
    }
}

/// Picks a path in `dir` for a received file without overwriting an existing one.
pub(crate) fn resolve_save_path(dir: &Path, raw_name: &str) -> (PathBuf, String) {
    let name = safe_file_name(raw_name);
    let mut candidate = name.clone();
    let mut index = 1;
    while dir.join(&candidate).exists() {
        candidate = numbered_file_name(&name, index);
        index += 1;
    }
    (dir.join(&candidate), candidate)
}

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

/// Receiver response to an X/YMODEM block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BlockReply {
    Ack,
    Nak,
    Cancel,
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

    /// Queues bytes captured before the transfer started, such as the initial handshake frame.
    pub(crate) fn with_pending(mut self, initial: &[u8]) -> Self {
        self.pending.extend(initial);
        self
    }

    pub(crate) fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }

    pub(crate) fn unread(&mut self, byte: u8) {
        self.pending.push_front(byte);
    }

    /// Without waiting, reports whether the peer sent something starting with one of `markers`.
    /// Any bytes before the marker are discarded.
    pub(crate) fn poll_for(&mut self, markers: &[u8]) -> bool {
        while let Ok(chunk) = self.rx.try_recv() {
            self.pending.extend(chunk.iter());
        }
        while self.pending.front().is_some_and(|b| !markers.contains(b)) {
            self.pending.pop_front();
        }
        !self.pending.is_empty()
    }

    /// Ends the channel and returns bytes that arrived after the transfer's last frame.
    pub(crate) async fn into_leftover(mut self) -> Vec<u8> {
        self.rx.close();
        let mut out = Vec::from(std::mem::take(&mut self.pending));
        while let Some(chunk) = self.rx.recv().await {
            out.extend_from_slice(&chunk);
        }
        out
    }

    /// Waits for the reply to the last packet of a transfer.
    ///
    /// `rb`/`rx` reset the tty as they exit, which often discards their final ACK. Other output,
    /// such as the shell prompt, then proves that the receiver is done. Retransmitting at that
    /// point would type binary data into the shell.
    pub(crate) async fn read_final_reply(
        &mut self,
        timeout: Duration,
    ) -> Result<BlockReply, SessionError> {
        loop {
            match self.read_byte(timeout).await? {
                ACK => return Ok(BlockReply::Ack),
                NAK => return Ok(BlockReply::Nak),
                CAN => return Ok(BlockReply::Cancel),
                b'C' => continue,
                other => {
                    self.unread(other);
                    return Ok(BlockReply::Ack);
                }
            }
        }
    }

    /// Waits for a block reply, skipping stale start requests (`C`) queued by the receiver.
    pub(crate) async fn read_block_reply(
        &mut self,
        timeout: Duration,
    ) -> Result<BlockReply, SessionError> {
        loop {
            match self.read_byte(timeout).await? {
                ACK => return Ok(BlockReply::Ack),
                NAK => return Ok(BlockReply::Nak),
                CAN => return Ok(BlockReply::Cancel),
                _ => continue,
            }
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
        loop {
            self.check_cancelled()?;
            if let Some(b) = self.pending.pop_front() {
                return Ok(b);
            }
            let received = tokio::time::timeout(timeout, self.rx.recv())
                .await
                .map_err(|_| {
                    SessionError::Io(std::io::Error::new(
                        std::io::ErrorKind::TimedOut,
                        "Modem read timed out",
                    ))
                })?;
            match received {
                Some(chunk) => self.pending.extend(chunk.iter()),
                None => {
                    // Cancelling also drops the sender, so report that cause first.
                    self.check_cancelled()?;
                    return Err(SessionError::Closed);
                }
            }
        }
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
    fn received_names_are_nfc_base_names() {
        let nfd = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt";
        assert_eq!(safe_file_name(nfd), "한글.txt");
        assert_eq!(safe_file_name(&format!("/home/u/{nfd}")), "한글.txt");
        assert_eq!(safe_file_name("..\\..\\evil.exe"), "evil.exe");
        assert_eq!(safe_file_name("../.."), "received.bin");
        assert_eq!(safe_file_name(""), "received.bin");
        assert_eq!(wire_file_name(Path::new(nfd)), "한글.txt");
    }

    #[test]
    fn numbers_go_before_the_extension() {
        assert_eq!(numbered_file_name("a.txt", 1), "a (1).txt");
        assert_eq!(numbered_file_name("a.tar.gz", 2), "a.tar (2).gz");
        assert_eq!(numbered_file_name("Makefile", 3), "Makefile (3)");
        assert_eq!(numbered_file_name(".bashrc", 4), ".bashrc (4)");
    }

    #[test]
    fn save_path_never_overwrites_existing_files() {
        let dir = temp_dir("unique");
        std::fs::write(dir.join("a.txt"), b"keep").unwrap();
        assert_eq!(resolve_save_path(&dir, "a.txt").1, "a (1).txt");
        assert_eq!(resolve_save_path(&dir, "b.txt").1, "b.txt");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Feeds an NFD name straight onto the wire, bypassing the sender's own normalization.
    #[tokio::test]
    async fn ymodem_receiver_normalizes_nfd_names() {
        let dir = temp_dir("ymodem-nfd");
        let (mut peer, mut recv_ch) = make_loopback_pair();
        let recv_dir = dir.clone();
        let task =
            tokio::spawn(
                async move {
                    let files = ymodem::receive_files(&mut recv_ch, &recv_dir, |_| {}).await;
                    (files, recv_ch.into_leftover().await)
                },
            );
        let wait = Duration::from_secs(2);
        let name = "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}.txt\x000\x00";
        for (reply_to, packet) in [
            (1, ymodem::build_crc_packet(0x01, 0, name.as_bytes())),
            (2, vec![0x04]),
            (2, ymodem::build_crc_packet(0x01, 0, &[])),
            // A repeated end block must be absorbed, the prompt after it kept.
            (1, ymodem::build_crc_packet(0x01, 0, &[])),
            (1, b"$ ".to_vec()),
        ] {
            peer.read_exact(reply_to, wait).await.unwrap();
            peer.write_all(&packet).await.unwrap();
        }
        drop(peer);
        let (received, leftover) = task.await.unwrap();
        assert_eq!(received.unwrap(), vec![dir.join("한글.txt")]);
        assert_eq!(leftover, b"$ ");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn xmodem_sender_ignores_queued_start_requests() {
        let dir = temp_dir("xmodem-stale");
        let src = dir.join("in.bin");
        tokio::fs::write(&src, b"abc").await.unwrap();
        let (sender, mut peer) = make_loopback_pair();
        let mut sender = sender.with_pending(b"CCCCCCCCCCCCCCC");
        let task = tokio::spawn(async move { xmodem::send_file(&mut sender, &src, |_| {}).await });
        let wait = Duration::from_secs(2);
        peer.read_exact(133, wait).await.unwrap();
        peer.write_all(&[ACK]).await.unwrap();
        assert_eq!(peer.read_byte(wait).await.unwrap(), 0x04);
        peer.write_all(&[ACK]).await.unwrap();
        assert_eq!(task.await.unwrap().unwrap(), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn lost_final_ack_does_not_retransmit_into_the_shell() {
        let dir = temp_dir("lost-ack");
        let src = dir.join("in.bin");
        tokio::fs::write(&src, b"abc").await.unwrap();
        let wait = Duration::from_secs(2);

        let (mut sender, mut peer) = make_loopback_pair();
        let path = src.clone();
        let task = tokio::spawn(async move {
            let sent = xmodem::send_file(&mut sender, &path, |_| {}).await;
            (sent, sender.into_leftover().await)
        });
        peer.write_all(b"C").await.unwrap();
        peer.read_exact(133, wait).await.unwrap();
        peer.write_all(&[ACK]).await.unwrap();
        assert_eq!(peer.read_byte(wait).await.unwrap(), 0x04);
        peer.write_all(b"$ ").await.unwrap();
        assert!(peer.read_byte(wait).await.is_err(), "nothing may be resent");
        drop(peer);
        let (sent, leftover) = task.await.unwrap();
        assert_eq!((sent.unwrap(), &leftover[..]), (3, &b"$ "[..]));

        let (mut sender, mut peer) = make_loopback_pair();
        let task = tokio::spawn(async move {
            let sent = ymodem::send_files(&mut sender, &[src], |_| {}).await;
            (sent, sender.into_leftover().await)
        });
        for (reply, expected_len) in [
            (&b"C"[..], 133),
            (&[ACK, b'C'], 133),
            (&[ACK], 1),
            (&[ACK, b'C'], 133),
        ] {
            peer.write_all(reply).await.unwrap();
            peer.read_exact(expected_len, wait).await.unwrap();
        }
        peer.write_all(b"$ ").await.unwrap();
        assert!(peer.read_byte(wait).await.is_err(), "nothing may be resent");
        drop(peer);
        let (sent, leftover) = task.await.unwrap();
        assert_eq!((sent.unwrap(), &leftover[..]), (3, &b"$ "[..]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn cancel_is_reported_when_the_intercept_channel_drops() {
        let (tx, rx) = mpsc::channel::<Bytes>(1);
        let cancel = Arc::new(AtomicBool::new(false));
        let mut ch = ModemChannel::new(rx, Arc::clone(&cancel), |_| Box::pin(async { Ok(()) }));
        cancel.store(true, Ordering::Release);
        drop(tx);
        let err = ch.read_byte(Duration::from_secs(1)).await.unwrap_err();
        assert!(err.to_string().contains("cancelled"));
    }
}

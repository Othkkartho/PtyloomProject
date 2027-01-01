//! Per-session modem state and the task that routes backend output either to the terminal
//! or to a running transfer.

use super::trigger::{
    find_zmodem_signature, is_only_echo, start_request_len, visible_text, InputEvent, InputLine, SIGNATURE_LEN,
};
use super::{CommandHint, ModemDirection, ModemProtocol, CAN};
use crate::backend::SessionError;
use bytes::Bytes;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::{mpsc, Notify};
use tokio::time::Instant;

const INTERCEPT_CAPACITY: usize = 64;
const HELD_LIMIT: usize = 64 * 1024;
const HINT_OUTPUT_LIMIT: usize = 512;
const HINT_TTL: Duration = Duration::from_secs(60);
/// `sb` prints nothing while it waits, so silence after the echoed newline means "ready".
const SILENT_SENDER_DELAY: Duration = Duration::from_millis(700);
const DRAIN_LIMIT: Duration = Duration::from_secs(3);

pub(crate) type Trigger = (ModemProtocol, ModemDirection);

enum Phase {
    /// Output goes to the terminal and is scanned for transfer starts.
    Idle,
    /// An `sx`/`sb` is waiting for us. It stays silent, so output still reaches the terminal.
    SenderWaiting,
    /// A handshake was seen; its frames are kept until the transfer starts.
    Held { trigger: Trigger, frames: Vec<u8> },
    /// Output belongs to the running transfer.
    Active(mpsc::Sender<Bytes>),
    /// A transfer was aborted; in-flight frames are dropped until readable output returns.
    Draining { until: Instant },
}

struct PendingHint {
    hint: CommandHint,
    submitted: Instant,
    last_output: Option<Instant>,
    output: Vec<u8>,
}

struct Inner {
    phase: Phase,
    cancel: Option<Arc<AtomicBool>>,
    input: InputLine,
    hint: Option<PendingHint>,
    xmodem_name: Option<String>,
    /// Last bytes shown on the terminal, to match signatures split across chunks.
    tail: Vec<u8>,
    /// Terminal output that a finished transfer had already read.
    leftover: Vec<u8>,
}

/// Everything a transfer needs once it owns the session output.
pub(crate) struct Takeover {
    pub rx: mpsc::Receiver<Bytes>,
    pub initial: Vec<u8>,
    pub cancel: Arc<AtomicBool>,
    pub xmodem_name: Option<String>,
    pub guard: TransferGuard,
}

pub(crate) struct ModemSession {
    inner: Mutex<Inner>,
    changed: Notify,
}

enum Route {
    Terminal(Bytes, Option<Trigger>),
    Modem(mpsc::Sender<Bytes>, Bytes),
}

impl ModemSession {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(Self {
            inner: Mutex::new(Inner {
                phase: Phase::Idle,
                cancel: None,
                input: InputLine::default(),
                hint: None,
                xmodem_name: None,
                tail: Vec::new(),
                leftover: Vec::new(),
            }),
            changed: Notify::new(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Whether no transfer is running, waiting to start, or being cleaned up.
    pub(crate) fn is_idle(&self) -> bool {
        matches!(self.lock().phase, Phase::Idle)
    }

    /// Observes user input. Returns `false` if it must not be sent because it would corrupt a
    /// running transfer.
    pub(crate) fn accept_input(&self, data: &[u8]) -> bool {
        let mut guard = self.lock();
        let inner = &mut *guard;
        if matches!(inner.phase, Phase::Active(_)) {
            return false;
        }
        let Inner {
            phase, input, hint, ..
        } = inner;
        input.feed(data, |event| {
            if matches!(phase, Phase::SenderWaiting) {
                *phase = Phase::Idle;
            }
            *hint = match event {
                InputEvent::Typed | InputEvent::Submitted(None) => None,
                InputEvent::Submitted(Some(hint)) => Some(PendingHint {
                    hint,
                    submitted: Instant::now(),
                    last_output: None,
                    output: Vec::new(),
                }),
            };
        });
        true
    }

    /// Diverts session output to a new transfer, replaying any held handshake frame.
    pub(crate) fn begin(
        self: &Arc<Self>,
        protocol: ModemProtocol,
        direction: ModemDirection,
    ) -> Result<Takeover, SessionError> {
        let mut inner = self.lock();
        if inner.cancel.is_some() {
            return Err(SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::ResourceBusy,
                "A modem transfer is already running in this session",
            )));
        }
        let (tx, rx) = mpsc::channel(INTERCEPT_CAPACITY);
        let initial = match std::mem::replace(&mut inner.phase, Phase::Active(tx)) {
            Phase::Held { trigger, frames } if trigger == (protocol, direction) => {
                latest_handshake(protocol, frames)
            }
            _ => Vec::new(),
        };
        let cancel = Arc::new(AtomicBool::new(false));
        inner.cancel = Some(Arc::clone(&cancel));
        inner.hint = None;
        Ok(Takeover {
            rx,
            initial,
            cancel,
            xmodem_name: inner.xmodem_name.take(),
            guard: TransferGuard {
                session: Arc::clone(self),
                finished: false,
            },
        })
    }

    /// Cancels a running or pending transfer. Returns whether the remote must be aborted.
    pub(crate) fn cancel(&self) -> bool {
        let mut inner = self.lock();
        if let Some(flag) = &inner.cancel {
            flag.store(true, Ordering::Release);
        }
        let pending = matches!(
            inner.phase,
            Phase::Active(_) | Phase::Held { .. } | Phase::SenderWaiting
        );
        if pending {
            inner.start_draining();
        }
        drop(inner);
        self.changed.notify_one();
        pending
    }

    fn finish(&self, leftover: Vec<u8>, succeeded: bool) {
        let mut inner = self.lock();
        inner.cancel = None;
        if succeeded {
            inner.phase = Phase::Idle;
            inner.leftover = leftover;
        } else {
            if matches!(inner.phase, Phase::Active(_)) {
                inner.start_draining();
            }
            if let Some(text) = readable_output(&leftover).filter(|t| !t.is_empty()) {
                inner.leftover = text.to_vec();
                inner.phase = Phase::Idle;
            }
        }
        drop(inner);
        self.changed.notify_one();
    }

    fn take_leftover(&self) -> Vec<u8> {
        std::mem::take(&mut self.lock().leftover)
    }

    fn is_closed_transfer(&self) -> bool {
        matches!(&self.lock().phase, Phase::Active(tx) if tx.is_closed())
    }

    fn route(&self, chunk: Bytes) -> Route {
        let mut inner = self.lock();
        let chunk = match &mut inner.phase {
            Phase::Active(tx) => return Route::Modem(tx.clone(), chunk),
            Phase::Held { trigger, frames } => {
                if is_handshake_traffic(trigger.0, &chunk) && frames.len() < HELD_LIMIT {
                    frames.extend_from_slice(&chunk);
                    return Route::Terminal(Bytes::new(), None);
                }
                // The remote gave up or was interrupted: the terminal is in use again.
                inner.phase = Phase::Idle;
                match abort_end(&chunk) {
                    Some(end) => chunk.slice(end..),
                    None => chunk,
                }
            }
            Phase::Draining { until } => {
                let expired = Instant::now() >= *until;
                match readable_output(&chunk) {
                    Some(text) => {
                        let text = chunk.slice_ref(text);
                        inner.phase = Phase::Idle;
                        text
                    }
                    None if expired => {
                        inner.phase = Phase::Idle;
                        chunk
                    }
                    None => return Route::Terminal(Bytes::new(), None),
                }
            }
            Phase::Idle | Phase::SenderWaiting => chunk,
        };
        let (visible, trigger) = inner.scan(chunk);
        Route::Terminal(visible, trigger)
    }

    /// When a silent `sx`/`sb` should be considered ready, if one may be running.
    fn silent_sender_deadline(&self) -> Option<Instant> {
        let inner = self.lock();
        let pending = inner.hint.as_ref()?;
        (pending.hint.direction == ModemDirection::Receive
            && is_only_echo(&pending.output, &pending.hint.command_line))
        .then_some(pending.last_output? + SILENT_SENDER_DELAY)
    }

    fn silent_sender_ready(&self) -> Option<Trigger> {
        let mut inner = self.lock();
        let pending = inner.hint.take()?;
        Some(inner.sender_ready(pending.hint))
    }
}

impl Inner {
    fn start_draining(&mut self) {
        self.hint = None;
        self.phase = Phase::Draining {
            until: Instant::now() + DRAIN_LIMIT,
        };
    }

    fn sender_ready(&mut self, hint: CommandHint) -> Trigger {
        self.phase = Phase::SenderWaiting;
        self.xmodem_name = hint.file_name;
        (hint.protocol, hint.direction)
    }

    /// Looks for a transfer start; returns the part for the terminal and the trigger, if any.
    fn scan(&mut self, chunk: Bytes) -> (Bytes, Option<Trigger>) {
        let tail_len = self.tail.len();
        let mut window = std::mem::take(&mut self.tail);
        window.extend_from_slice(&chunk);
        if let Some((at, direction)) = find_zmodem_signature(&window) {
            let trigger = (ModemProtocol::Zmodem, direction);
            self.hint = None;
            self.phase = Phase::Held {
                trigger,
                frames: window.split_off(at),
            };
            return (chunk.slice(..at.saturating_sub(tail_len)), Some(trigger));
        }
        self.tail = window.split_off(window.len().saturating_sub(SIGNATURE_LEN - 1));
        self.scan_hint(chunk)
    }

    fn scan_hint(&mut self, chunk: Bytes) -> (Bytes, Option<Trigger>) {
        let Some(mut pending) = self.hint.take() else {
            return (chunk, None);
        };
        if pending.submitted.elapsed() > HINT_TTL {
            return (chunk, None);
        }
        pending.last_output = Some(Instant::now());
        pending.output.extend_from_slice(&chunk);
        let excess = pending.output.len().saturating_sub(HINT_OUTPUT_LIMIT);
        pending.output.drain(..excess);

        match pending.hint.direction {
            ModemDirection::Send => {
                if let Some(len) = start_request_len(&pending.output, &pending.hint.command_line) {
                    let trigger = (pending.hint.protocol, ModemDirection::Send);
                    self.phase = Phase::Held {
                        trigger,
                        frames: pending.output.split_off(pending.output.len() - len),
                    };
                    return (chunk.slice(..chunk.len().saturating_sub(len)), Some(trigger));
                }
            }
            ModemDirection::Receive => {
                if visible_text(&pending.output).contains("receive command now") {
                    return (chunk, Some(self.sender_ready(pending.hint)));
                }
            }
        }
        self.hint = Some(pending);
        (chunk, None)
    }
}

/// Returns the session output to the terminal when a transfer ends, even if it is dropped.
pub(crate) struct TransferGuard {
    session: Arc<ModemSession>,
    finished: bool,
}

impl TransferGuard {
    pub(crate) fn finish(mut self, leftover: Vec<u8>, succeeded: bool) {
        self.finished = true;
        self.session.finish(leftover, succeeded);
    }
}

impl Drop for TransferGuard {
    fn drop(&mut self) {
        if !self.finished {
            self.session.finish(Vec::new(), false);
        }
    }
}

/// Keeps only the newest handshake: the remote repeats it while the user picks files.
fn latest_handshake(protocol: ModemProtocol, mut frames: Vec<u8>) -> Vec<u8> {
    let start = match protocol {
        ModemProtocol::Zmodem => frames
            .windows(SIGNATURE_LEN)
            .rposition(|w| find_zmodem_signature(w).is_some())
            .unwrap_or(0),
        ModemProtocol::Xmodem | ModemProtocol::Ymodem => frames.len().saturating_sub(1),
    };
    frames.split_off(start)
}

/// Whether `chunk` can only be a repeated handshake rather than terminal output.
fn is_handshake_traffic(protocol: ModemProtocol, chunk: &[u8]) -> bool {
    if abort_end(chunk).is_some() {
        return false;
    }
    match protocol {
        ModemProtocol::Zmodem => chunk.iter().all(|b| {
            matches!(b, b'0'..=b'9' | b'a'..=b'f' | b'*' | b'B' | &CAN | b'\r' | b'\n')
                || matches!(b, 0x8a | 0x8d | 0x11 | 0x91)
        }),
        ModemProtocol::Xmodem | ModemProtocol::Ymodem => {
            chunk.iter().all(|b| matches!(b, b'C' | 0x15))
        }
    }
}

/// Offset just past the last abort sequence (five or more `CAN`s plus backspaces).
fn abort_end(data: &[u8]) -> Option<usize> {
    let run = data.windows(5).rposition(|w| w == [CAN; 5])?;
    let rest = data[run..]
        .iter()
        .take_while(|&&b| b == CAN || b == 0x08)
        .count();
    Some(run + rest)
}

/// Extracts terminal output following an aborted transfer, or `None` for leftover frame data.
fn readable_output(data: &[u8]) -> Option<&[u8]> {
    if let Some(end) = abort_end(data) {
        return Some(&data[end..]);
    }
    data.iter()
        .all(|&b| b >= 0x20 || matches!(b, 0x07..=0x0a | 0x0d | 0x1b))
        .then_some(data)
}

/// Forwards backend output to the terminal pump, diverting modem traffic.
///
/// Awaiting a full transfer channel pushes back on the backend, so no frame is ever dropped.
pub(crate) async fn run_modem_tap(
    session: Arc<ModemSession>,
    mut raw_rx: mpsc::Receiver<Bytes>,
    terminal_tx: mpsc::Sender<Bytes>,
    mut on_received: impl FnMut(usize) + Send,
    mut on_trigger: impl FnMut(Trigger) + Send,
) {
    loop {
        let silent_deadline = session.silent_sender_deadline();
        let received = tokio::select! {
            biased;
            _ = session.changed.notified() => None,
            chunk = raw_rx.recv() => match chunk {
                Some(chunk) => Some(chunk),
                None => break,
            },
            _ = tokio::time::sleep_until(silent_deadline.unwrap_or_else(Instant::now)),
                if silent_deadline.is_some() =>
            {
                if let Some(trigger) = session.silent_sender_ready() {
                    on_trigger(trigger);
                }
                None
            }
        };
        if let Some(chunk) = &received {
            on_received(chunk.len());
        }
        let mut next = received;
        loop {
            let leftover = session.take_leftover();
            if !leftover.is_empty() && terminal_tx.send(leftover.into()).await.is_err() {
                return;
            }
            let Some(chunk) = next.take() else { break };
            match session.route(chunk) {
                Route::Terminal(chunk, trigger) => {
                    if !chunk.is_empty() && terminal_tx.send(chunk).await.is_err() {
                        return;
                    }
                    if let Some(trigger) = trigger {
                        on_trigger(trigger);
                    }
                }
                Route::Modem(tx, chunk) => {
                    if let Err(mpsc::error::SendError(chunk)) = tx.send(chunk).await {
                        // The transfer just ended: reroute once it has handed back its leftovers.
                        while session.is_closed_transfer() {
                            session.changed.notified().await;
                        }
                        next = Some(chunk);
                    }
                }
            }
        }
    }
    // The connection is gone: fail a running transfer instead of letting it time out.
    session.lock().phase = Phase::Idle;
    let leftover = session.take_leftover();
    if !leftover.is_empty() {
        let _ = terminal_tx.send(leftover.into()).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ModemDirection::{Receive, Send};
    use ModemProtocol::{Xmodem, Ymodem, Zmodem};

    const ZRINIT: &[u8] = b"**\x18B0100000023be50\r\x8a\x11";

    struct Harness {
        session: Arc<ModemSession>,
        raw_tx: mpsc::Sender<Bytes>,
        terminal_rx: mpsc::Receiver<Bytes>,
        trigger_rx: mpsc::UnboundedReceiver<Trigger>,
    }

    impl Harness {
        fn new() -> Self {
            let session = ModemSession::new();
            let (raw_tx, raw_rx) = mpsc::channel(32);
            let (terminal_tx, terminal_rx) = mpsc::channel(32);
            let (trigger_tx, trigger_rx) = mpsc::unbounded_channel();
            tokio::spawn(run_modem_tap(
                Arc::clone(&session),
                raw_rx,
                terminal_tx,
                |_| {},
                move |t| trigger_tx.send(t).unwrap(),
            ));
            Self {
                session,
                raw_tx,
                terminal_rx,
                trigger_rx,
            }
        }

        async fn output(&self, data: &[u8]) {
            self.raw_tx.send(Bytes::copy_from_slice(data)).await.unwrap();
        }

        async fn terminal(&mut self) -> Bytes {
            tokio::time::timeout(Duration::from_secs(2), self.terminal_rx.recv())
                .await
                .expect("terminal output expected")
                .unwrap()
        }

        async fn trigger(&mut self) -> Trigger {
            tokio::time::timeout(Duration::from_secs(2), self.trigger_rx.recv())
                .await
                .expect("trigger expected")
                .unwrap()
        }

        /// Asserts that nothing but `marker` reaches the terminal.
        async fn expect_only(&mut self, marker: &'static [u8]) {
            self.output(marker).await;
            assert_eq!(self.terminal().await, marker);
            assert!(self.trigger_rx.try_recv().is_err());
        }
    }

    #[tokio::test]
    async fn held_handshake_is_replayed_and_output_returns_after_transfer() {
        let mut h = Harness::new();
        h.output(&[b"rz waiting to receive.", ZRINIT].concat()).await;
        assert_eq!(h.terminal().await, &b"rz waiting to receive."[..]);
        assert_eq!(h.trigger().await, (Zmodem, Send));
        // rz repeats its announcement while the user picks files.
        h.output(ZRINIT).await;
        tokio::time::sleep(Duration::from_millis(50)).await;

        let mut transfer = h.session.begin(Zmodem, Send).unwrap();
        assert_eq!(transfer.initial, ZRINIT);
        assert!(h.session.begin(Zmodem, Send).is_err());
        assert!(!h.session.accept_input(b"x"));
        h.output(b"\x18frame").await;
        assert_eq!(transfer.rx.recv().await.unwrap(), &b"\x18frame"[..]);

        drop(transfer.rx);
        h.output(b"ls\r\n").await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        transfer.guard.finish(b"$ ".to_vec(), true);
        assert_eq!(h.terminal().await, &b"$ "[..]);
        assert_eq!(h.terminal().await, &b"ls\r\n"[..]);
        assert!(h.session.accept_input(b"x"));
        assert!(h.trigger_rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn signature_split_across_chunks_triggers() {
        let mut h = Harness::new();
        h.output(b"rz\r**\x18B0").await;
        h.output(b"0000000").await;
        assert_eq!(h.trigger().await, (Zmodem, Receive));
        let transfer = h.session.begin(Zmodem, Receive).unwrap();
        assert_eq!(transfer.initial, b"**\x18B00000000");
    }

    #[tokio::test]
    async fn interrupted_handshake_releases_the_terminal() {
        let mut h = Harness::new();
        h.output(ZRINIT).await;
        h.trigger().await;
        let abort = [&[CAN; 10][..], &[8; 10], b"$ "].concat();
        h.output(&abort).await;
        assert_eq!(h.terminal().await, &b"$ "[..]);
    }

    #[tokio::test]
    async fn cancel_drops_frames_until_the_prompt_returns() {
        let mut h = Harness::new();
        assert!(!h.session.cancel());
        h.output(ZRINIT).await;
        h.trigger().await;
        let mut transfer = h.session.begin(Zmodem, Send).unwrap();
        assert!(h.session.cancel());
        assert!(transfer.cancel.load(Ordering::Acquire));
        assert!(transfer.rx.recv().await.is_none());
        transfer.guard.finish(Vec::new(), false);
        h.output(b"\x00\x18Cbinary\x01").await;
        h.expect_only(b"\r\n$ ").await;
    }

    #[tokio::test]
    async fn dropped_transfer_frees_the_session() {
        let h = Harness::new();
        drop(h.session.begin(Zmodem, Send).unwrap());
        assert!(h.session.begin(Zmodem, Send).is_ok());
    }

    #[tokio::test]
    async fn disconnect_closes_a_running_transfer() {
        let h = Harness::new();
        let mut transfer = h.session.begin(Zmodem, Send).unwrap();
        drop(h.raw_tx);
        let end = tokio::time::timeout(Duration::from_secs(2), transfer.rx.recv()).await;
        assert!(end.unwrap().is_none());
    }

    #[tokio::test]
    async fn receiver_commands_trigger_send() {
        for (command, banner, request, protocol) in [
            (&b"rx f\r"[..], &b"\r\nrx: ready to receive f\r\n"[..], 0x15, Xmodem),
            (b"rb\r", b"\r\nrb waiting to receive.", b'C', Ymodem),
        ] {
            let mut h = Harness::new();
            h.session.accept_input(command);
            h.output(&[banner, &[request]].concat()).await;
            assert_eq!(h.terminal().await, banner);
            assert_eq!(h.trigger().await, (protocol, Send));
            h.output(&[request]).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let transfer = h.session.begin(protocol, Send).unwrap();
            assert_eq!(transfer.initial, [request]);
        }
    }

    #[tokio::test]
    async fn sender_commands_trigger_receive() {
        let mut h = Harness::new();
        h.session.accept_input(b"sx dir/fw.bin\r");
        h.output(b"\r\nGive your local XMODEM receive command now.\r\n").await;
        assert_eq!(h.trigger().await, (Xmodem, Receive));
        let transfer = h.session.begin(Xmodem, Receive).unwrap();
        assert_eq!(transfer.xmodem_name.as_deref(), Some("fw.bin"));

        // sb stays silent after the echoed newline.
        let mut h = Harness::new();
        h.session.accept_input(b"sb a b\r");
        h.output(b"sb a b\r\n\x1b[?2004l\r").await;
        assert_eq!(h.trigger().await, (Ymodem, Receive));
    }

    #[tokio::test]
    async fn plain_text_never_triggers() {
        let mut h = Harness::new();
        h.expect_only(b"C").await;
        h.expect_only(b"\x15").await;
        h.session.accept_input(b"sb nofile\r");
        h.expect_only(b"\r\nbash: sb: command not found\r\n$ ").await;
        tokio::time::sleep(SILENT_SENDER_DELAY + Duration::from_millis(100)).await;
        // Typing again means the earlier command is over.
        h.session.accept_input(b"rb\r");
        h.expect_only(b"\r\nrb: not found\r\n$ ").await;
        h.session.accept_input(b"C");
        h.expect_only(b"C").await;
    }
}

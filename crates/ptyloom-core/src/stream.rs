use bytes::{Bytes, BytesMut};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Notify};

pub const MAX_BATCH_BYTES: usize = 32 * 1024;
pub const INITIAL_BATCH_BYTES: usize = 8 * 1024;
pub const COALESCE_WINDOW: Duration = Duration::from_millis(4);
pub const HIGH_WATERMARK: usize = 512 * 1024;

/// Tracks unacknowledged bytes in flight to `xterm.js` and pauses the
/// backend output pump once `HIGH_WATERMARK` is reached.
#[derive(Default)]
pub struct FlowController {
    in_flight: AtomicUsize,
    notify: Notify,
}

impl FlowController {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn in_flight(&self) -> usize {
        self.in_flight.load(Ordering::Acquire)
    }

    pub async fn wait_for_credit(&self) {
        while self.in_flight.load(Ordering::Acquire) >= HIGH_WATERMARK {
            self.notify.notified().await;
        }
    }

    pub fn consume(&self, len: usize) {
        self.in_flight.fetch_add(len, Ordering::Release);
    }

    pub fn ack(&self, len: usize) {
        let mut cur = self.in_flight.load(Ordering::Acquire);
        loop {
            let next = cur.saturating_sub(len);
            match self.in_flight.compare_exchange_weak(
                cur,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(prev) => {
                    if prev >= HIGH_WATERMARK && next < HIGH_WATERMARK {
                        self.notify.notify_waiters();
                    }
                    break;
                }
                Err(actual) => cur = actual,
            }
        }
    }
}

/// Coalescing buffer that gives burst-sized allocations back once the stream goes idle.
struct BatchBuffer {
    buf: BytesMut,
    /// Set once the backing allocation outgrew the idle size. Tracked explicitly because
    /// `BytesMut::capacity` only reports the unused tail after a `split`.
    grown: bool,
}

impl BatchBuffer {
    fn new() -> Self {
        Self {
            buf: BytesMut::with_capacity(INITIAL_BATCH_BYTES),
            grown: false,
        }
    }

    fn len(&self) -> usize {
        self.buf.len()
    }

    fn push(&mut self, chunk: &[u8]) {
        self.buf.extend_from_slice(chunk);
        self.grown |= self.buf.capacity() > INITIAL_BATCH_BYTES * 2;
    }

    fn take(&mut self) -> Bytes {
        self.buf.split().freeze()
    }

    fn compact(&mut self) {
        if self.grown {
            *self = Self::new();
        }
    }
}

/// Adaptive output coalescer:
/// - In idle/interactive typing mode, flushes immediately (<1ms latency).
/// - In burst flood mode, coalesces up to `MAX_BATCH_BYTES` or `COALESCE_WINDOW`.
///
/// `on_chunk` returns `Some(forwarded_bytes)` to credit flow control with the
/// exact byte count delivered to the frontend (matching `ack` calls), or `None`
/// to stop the pump.
pub async fn run_output_pump<F>(
    mut raw_rx: mpsc::Receiver<Bytes>,
    flow: Arc<FlowController>,
    mut on_chunk: F,
) where
    F: FnMut(Bytes) -> Option<usize> + Send + 'static,
{
    let mut buf = BatchBuffer::new();
    let mut last_flush = Instant::now() - COALESCE_WINDOW;

    while let Some(first) = raw_rx.recv().await {
        flow.wait_for_credit().await;
        buf.push(&first);

        while buf.len() < MAX_BATCH_BYTES {
            match raw_rx.try_recv() {
                Ok(chunk) => buf.push(&chunk),
                Err(_) => break,
            }
        }

        if last_flush.elapsed() < COALESCE_WINDOW && buf.len() < MAX_BATCH_BYTES {
            let deadline = tokio::time::Instant::now() + COALESCE_WINDOW;
            while buf.len() < MAX_BATCH_BYTES {
                match tokio::time::timeout_at(deadline, raw_rx.recv()).await {
                    Ok(Some(chunk)) => buf.push(&chunk),
                    Ok(None) | Err(_) => break,
                }
            }
        }

        let payload = buf.take();
        if raw_rx.is_empty() {
            buf.compact();
        }
        last_flush = Instant::now();

        match on_chunk(payload) {
            Some(sent_bytes) => {
                if sent_bytes > 0 {
                    flow.consume(sent_bytes);
                }
            }
            None => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[tokio::test]
    async fn idle_single_chunk_flushes_immediately() {
        let (tx, rx) = mpsc::channel(16);
        let flow = FlowController::new();
        let received = Arc::new(Mutex::new(Vec::<Bytes>::new()));
        let rec_clone = Arc::clone(&received);

        let handle = tokio::spawn(run_output_pump(rx, flow, move |chunk| {
            let len = chunk.len();
            rec_clone.lock().unwrap().push(chunk);
            Some(len)
        }));

        let start = Instant::now();
        tx.send(Bytes::from_static(b"a")).await.unwrap();
        drop(tx);
        handle.await.unwrap();

        assert!(start.elapsed() < Duration::from_millis(100));
        let chunks = received.lock().unwrap();
        assert_eq!(chunks.len(), 1);
        assert_eq!(&chunks[0][..], b"a");
    }

    #[tokio::test]
    async fn burst_chunks_coalesce() {
        let (tx, rx) = mpsc::channel(128);
        let flow = FlowController::new();
        let received = Arc::new(Mutex::new(Vec::<Bytes>::new()));
        let rec_clone = Arc::clone(&received);

        for i in 0..20 {
            tx.send(Bytes::from(format!("line-{i}\n"))).await.unwrap();
        }
        drop(tx);

        run_output_pump(rx, flow, move |chunk| {
            let len = chunk.len();
            rec_clone.lock().unwrap().push(chunk);
            Some(len)
        })
        .await;

        let chunks = received.lock().unwrap();
        assert_eq!(chunks.len(), 1);
        assert!(chunks[0].len() > 100);
    }

    #[test]
    fn batch_buffer_returns_to_initial_capacity_after_burst() {
        assert_eq!(MAX_BATCH_BYTES, 32 * 1024);
        assert_eq!(INITIAL_BATCH_BYTES, 8 * 1024);

        let mut buf = BatchBuffer::new();
        assert!(buf.buf.capacity() < MAX_BATCH_BYTES);
        buf.push(&[b'x'; MAX_BATCH_BYTES]);
        assert!(buf.grown);

        let payload = buf.take();
        buf.compact();
        assert_eq!(payload.len(), MAX_BATCH_BYTES);
        assert!(!buf.grown);
        assert_eq!(buf.len(), 0);
        assert!(buf.buf.capacity() <= INITIAL_BATCH_BYTES * 2);
    }

    #[test]
    fn batch_buffer_keeps_small_allocation() {
        let mut buf = BatchBuffer::new();
        let ptr = buf.buf.as_ptr();
        buf.push(b"prompt$ ");
        assert!(!buf.grown);
        drop(buf.take());
        buf.compact();
        buf.push(b"x");
        assert_eq!(buf.buf.as_ptr(), ptr.wrapping_add(8));
    }

    #[tokio::test]
    async fn bursts_flush_in_bounded_batches_without_losing_bytes() {
        let (tx, rx) = mpsc::channel(128);
        let received = Arc::new(Mutex::new(Vec::<Bytes>::new()));
        let rec_clone = Arc::clone(&received);
        const CHUNK: usize = 4096;
        for i in 0..40u8 {
            tx.send(Bytes::from(vec![i; CHUNK])).await.unwrap();
        }
        drop(tx);

        run_output_pump(rx, FlowController::new(), move |chunk| {
            rec_clone.lock().unwrap().push(chunk);
            Some(0)
        })
        .await;

        let chunks = received.lock().unwrap();
        assert!(chunks.iter().all(|c| c.len() < MAX_BATCH_BYTES + CHUNK));
        let joined = chunks.concat();
        let expected: Vec<u8> = (0..40u8).flat_map(|i| vec![i; CHUNK]).collect();
        assert_eq!(joined, expected);
    }

    #[tokio::test]
    async fn flow_controller_blocks_and_resumes_on_ack() {
        let flow = FlowController::new();
        flow.consume(HIGH_WATERMARK);
        assert_eq!(flow.in_flight(), HIGH_WATERMARK);

        let flow2 = Arc::clone(&flow);
        let waiter = tokio::spawn(async move {
            flow2.wait_for_credit().await;
        });

        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!waiter.is_finished());

        flow.ack(HIGH_WATERMARK / 2);
        tokio::time::timeout(Duration::from_millis(200), waiter)
            .await
            .expect("waiter should resume after ack")
            .unwrap();
    }

    #[tokio::test]
    async fn skipped_or_shrunk_decoded_chunks_do_not_leak_flow_credits() {
        let (tx, rx) = mpsc::channel(16);
        let flow = FlowController::new();
        let flushed = Arc::new(Notify::new());
        let flushed_cb = Arc::clone(&flushed);

        let mut call_idx = 0usize;
        let handle = tokio::spawn(run_output_pump(rx, Arc::clone(&flow), move |chunk| {
            call_idx += 1;
            assert!(!chunk.is_empty());
            let res = if call_idx == 1 { Some(0) } else { Some(5) };
            flushed_cb.notify_one();
            res
        }));

        tx.send(Bytes::from_static(b"partial-utf8-only")).await.unwrap();
        flushed.notified().await;
        assert_eq!(flow.in_flight(), 0);

        tx.send(Bytes::from_static(b"shrunk-bytes")).await.unwrap();
        flushed.notified().await;
        drop(tx);
        handle.await.unwrap();

        assert_eq!(flow.in_flight(), 5);
        flow.ack(5);
        assert_eq!(flow.in_flight(), 0);
    }
}

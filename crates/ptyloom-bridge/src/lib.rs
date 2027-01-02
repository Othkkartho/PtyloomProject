//! C ABI between the Qt desktop host and the Rust backend.
//!
//! `include/ptyloom_bridge.h` documents the contract for callers.

mod commands;

use bytes::Bytes;
use commands::AppState;
use ptyloom_protocol::SessionId;
use serde::Serialize;
use serde_json::Value;
use std::ffi::{c_char, c_void, CStr, CString};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::runtime::{Handle, Runtime};
use tokio::sync::mpsc;

const WORKER_STACK_BYTES: usize = 512 * 1024;
const CLOSE_SESSIONS_TIMEOUT: Duration = Duration::from_secs(3);
const RUNTIME_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);

pub type PtyloomEventCallback =
    Option<unsafe extern "C" fn(*const c_char, *const c_char, *mut c_void)>;
pub type PtyloomStreamCallback =
    Option<unsafe extern "C" fn(u32, *const u8, usize, *mut c_void)>;
pub type PtyloomResponseCallback =
    Option<unsafe extern "C" fn(u64, i32, *const c_char, *mut c_void)>;

/// Host callbacks. `user_data` is kept as an address so the struct is `Send + Sync`; the header
/// requires the host to make the callbacks and their data thread-safe.
pub(crate) struct HostCallbacks {
    event_cb: PtyloomEventCallback,
    stream_cb: PtyloomStreamCallback,
    user_data: usize,
    /// Held for reading during each callback, so setting it waits for running callbacks.
    closed: RwLock<bool>,
}

impl HostCallbacks {
    fn new(
        event_cb: PtyloomEventCallback,
        stream_cb: PtyloomStreamCallback,
        user_data: *mut c_void,
    ) -> Self {
        Self {
            event_cb,
            stream_cb,
            user_data: user_data as usize,
            closed: RwLock::new(false),
        }
    }

    /// Runs `f` unless the bridge is shutting down. Returns whether it ran.
    fn while_open(&self, f: impl FnOnce()) -> bool {
        let closed = self.closed.read().unwrap_or_else(|e| e.into_inner());
        if !*closed {
            f();
        }
        !*closed
    }

    fn close(&self) {
        *self.closed.write().unwrap_or_else(|e| e.into_inner()) = true;
    }

    pub(crate) fn emit<T: Serialize + ?Sized>(&self, event: &str, payload: &T) {
        let Some(cb) = self.event_cb else { return };
        let json = match serde_json::to_string(payload) {
            Ok(json) => json,
            Err(err) => {
                tracing::error!("failed to serialize event {event}: {err}");
                return;
            }
        };
        let (event, json) = (to_cstring(event), to_cstring(&json));
        self.while_open(|| {
            // SAFETY: both strings outlive the call and the host guarantees `user_data`.
            unsafe { cb(event.as_ptr(), json.as_ptr(), self.user_data as *mut c_void) }
        });
    }

    /// Returns `false` once the host no longer accepts output.
    pub(crate) fn stream(&self, session_id: SessionId, data: &[u8]) -> bool {
        self.while_open(|| {
            if let Some(cb) = self.stream_cb {
                // SAFETY: `data` outlives the call and the host guarantees `user_data`.
                unsafe {
                    cb(
                        session_id,
                        data.as_ptr(),
                        data.len(),
                        self.user_data as *mut c_void,
                    )
                }
            }
        })
    }
}

/// JSON output never contains raw NUL bytes, so the fallback is unreachable in practice.
fn to_cstring(text: &str) -> CString {
    CString::new(text).unwrap_or_default()
}

struct Responder {
    req_id: u64,
    callback: PtyloomResponseCallback,
    user_data: usize,
}

impl Responder {
    fn send(self, host: &HostCallbacks, result: Result<Value, String>) {
        let Some(cb) = self.callback else { return };
        let (ok, value) = match result {
            Ok(value) => (1, value),
            Err(message) => (0, Value::String(message)),
        };
        let json = to_cstring(&value.to_string());
        host.while_open(|| {
            // SAFETY: `json` outlives the call and the host guarantees `user_data`.
            unsafe { cb(self.req_id, ok, json.as_ptr(), self.user_data as *mut c_void) }
        });
    }
}

struct Request {
    method: String,
    params: Result<Value, String>,
    responder: Responder,
}

/// Takes requests in call order: runs storage methods inline and spawns the asynchronous ones.
fn run_requests(state: Arc<AppState>, mut requests: mpsc::UnboundedReceiver<Request>) {
    while let Some(Request {
        method,
        params,
        responder,
    }) = requests.blocking_recv()
    {
        let params = match params {
            Ok(params) => params,
            Err(message) => {
                responder.send(&state.host, Err(message));
                continue;
            }
        };
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            commands::dispatch_ordered(&state, &method, params)
        }));
        match outcome {
            Ok(Ok(result)) => responder.send(&state.host, result),
            Ok(Err(params)) => {
                tokio::spawn(run_async_request(
                    Arc::clone(&state),
                    method,
                    params,
                    responder,
                ));
            }
            Err(_) => responder.send(&state.host, Err(format!("Internal error in {method}"))),
        }
    }
}

async fn run_async_request(
    state: Arc<AppState>,
    method: String,
    params: Value,
    responder: Responder,
) {
    let creates_session = method == "create_session";
    // A separate task turns a panic into an error response.
    let result = tokio::spawn(commands::dispatch_async(
        Arc::clone(&state),
        method,
        params,
    ))
    .await
    .unwrap_or_else(|err| Err(format!("Internal error: {err}")));
    let session_id = match &result {
        Ok(value) if creates_session => value.as_u64(),
        _ => None,
    };
    responder.send(&state.host, result);
    if let Some(id) = session_id {
        state.open_stream(id as SessionId);
    }
}

/// Opaque handle owned by the host.
pub struct PtyloomBridge {
    runtime: Runtime,
    state: Arc<AppState>,
    requests: mpsc::UnboundedSender<Request>,
}

impl PtyloomBridge {
    #[allow(deprecated)] // The workspace deliberately uses the plain `ring` provider.
    fn start(app_data_dir: &Path, host: HostCallbacks) -> Result<Self, String> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let _ = tracing_subscriber::fmt()
            .with_env_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| "ptyloom_bridge=info".into()),
            )
            .try_init();

        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(
                std::thread::available_parallelism()
                    .map(|n| n.get().min(4))
                    .unwrap_or(2),
            )
            .thread_stack_size(WORKER_STACK_BYTES)
            .thread_name("ptyloom-bridge")
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        let state = Arc::new(AppState::open(app_data_dir, Arc::new(host))?);
        let (requests, request_rx) = mpsc::unbounded_channel();
        let request_state = Arc::clone(&state);
        runtime.spawn_blocking(move || run_requests(request_state, request_rx));
        Ok(Self {
            runtime,
            state,
            requests,
        })
    }

    fn handle(&self) -> &Handle {
        self.runtime.handle()
    }

    fn shutdown(self) {
        self.state.host.close();
        drop(self.requests);
        let sessions = Arc::clone(&self.state.sessions);
        let closed = self.runtime.block_on(async move {
            tokio::time::timeout(CLOSE_SESSIONS_TIMEOUT, sessions.close_all()).await
        });
        if closed.is_err() {
            tracing::warn!("timed out closing sessions during shutdown");
        }
        self.runtime.shutdown_timeout(RUNTIME_SHUTDOWN_TIMEOUT);
    }
}

/// # Safety
/// `ptr` must be null or a valid NUL-terminated string.
unsafe fn read_str(ptr: *const c_char) -> Option<Result<String, String>> {
    if ptr.is_null() {
        return None;
    }
    Some(
        CStr::from_ptr(ptr)
            .to_str()
            .map(str::to_string)
            .map_err(|e| format!("Invalid UTF-8 argument: {e}")),
    )
}

/// # Safety
/// `data` must be null or point to `len` readable elements.
unsafe fn read_slice<'a, T>(data: *const T, len: usize) -> &'a [T] {
    if data.is_null() || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(data, len)
    }
}

/// # Safety
/// See `ptyloom_bridge.h`.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_init(
    app_data_dir: *const c_char,
    event_cb: PtyloomEventCallback,
    stream_cb: PtyloomStreamCallback,
    user_data: *mut c_void,
) -> *mut PtyloomBridge {
    let host = HostCallbacks::new(event_cb, stream_cb, user_data);
    let dir = match read_str(app_data_dir) {
        Some(Ok(dir)) if !dir.is_empty() => dir,
        _ => return std::ptr::null_mut(),
    };
    match catch_unwind(AssertUnwindSafe(|| {
        PtyloomBridge::start(Path::new(&dir), host)
    })) {
        Ok(Ok(bridge)) => Box::into_raw(Box::new(bridge)),
        Ok(Err(err)) => {
            tracing::error!("failed to start the bridge: {err}");
            std::ptr::null_mut()
        }
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// See `ptyloom_bridge.h`. `bridge` must not be used afterwards.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_shutdown(bridge: *mut PtyloomBridge) {
    if !bridge.is_null() {
        let bridge = Box::from_raw(bridge);
        let _ = catch_unwind(AssertUnwindSafe(|| bridge.shutdown()));
    }
}

/// # Safety
/// See `ptyloom_bridge.h`.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_invoke_async(
    bridge: *mut PtyloomBridge,
    req_id: u64,
    method: *const c_char,
    params_json: *const c_char,
    response_cb: PtyloomResponseCallback,
    user_data: *mut c_void,
) {
    let Some(bridge) = bridge.as_ref() else { return };
    let method = read_str(method).unwrap_or_else(|| Err("Missing method name".into()));
    let params = match read_str(params_json) {
        None => Ok(Value::Null),
        Some(Ok(json)) if json.trim().is_empty() => Ok(Value::Null),
        Some(Ok(json)) => {
            serde_json::from_str(&json).map_err(|e| format!("Invalid params JSON: {e}"))
        }
        Some(Err(err)) => Err(err),
    };
    let (method, params) = match method {
        Ok(method) => (method, params),
        Err(err) => (String::new(), Err(err)),
    };
    let _ = bridge.requests.send(Request {
        method,
        params,
        responder: Responder {
            req_id,
            callback: response_cb,
            user_data: user_data as usize,
        },
    });
}

/// # Safety
/// See `ptyloom_bridge.h`.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_write_session(
    bridge: *mut PtyloomBridge,
    session_id: u32,
    data: *const u8,
    len: usize,
) {
    ptyloom_bridge_broadcast_sessions(bridge, &session_id, 1, data, len);
}

/// # Safety
/// See `ptyloom_bridge.h`.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_broadcast_sessions(
    bridge: *mut PtyloomBridge,
    session_ids: *const u32,
    count: usize,
    data: *const u8,
    len: usize,
) {
    let Some(bridge) = bridge.as_ref() else { return };
    let data = read_slice(data, len);
    if data.is_empty() {
        return;
    }
    let data = Bytes::copy_from_slice(data);
    for &id in read_slice(session_ids, count) {
        bridge.state.queue_input(bridge.handle(), id, data.clone());
    }
}

/// # Safety
/// See `ptyloom_bridge.h`.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_ack_session(
    bridge: *mut PtyloomBridge,
    session_id: u32,
    bytes: usize,
) {
    if let Some(bridge) = bridge.as_ref() {
        bridge.state.sessions.ack(session_id, bytes);
    }
}

/// # Safety
/// `ptr` must be null or a string whose ownership this library gave to the caller.
#[no_mangle]
pub unsafe extern "C" fn ptyloom_bridge_free_string(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(CString::from_raw(ptr));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::TempDataDir;
    use serde_json::json;
    use std::sync::Mutex;
    use std::time::Instant;

    #[derive(Debug, Clone, PartialEq)]
    enum Call {
        Event(String, Value),
        Stream(u32, Vec<u8>),
        Response(u64, bool, Value),
    }

    #[derive(Default)]
    struct Recorder(Mutex<Vec<Call>>);

    impl Recorder {
        fn wait_for(&self, what: &str, pred: impl Fn(&Call) -> bool) -> (usize, Call) {
            let deadline = Instant::now() + Duration::from_secs(20);
            while Instant::now() < deadline {
                let calls = self.0.lock().unwrap();
                if let Some(idx) = calls.iter().position(&pred) {
                    return (idx, calls[idx].clone());
                }
                drop(calls);
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("timed out waiting for {what}: {:?}", self.0.lock().unwrap());
        }

        fn response(&self, id: u64) -> (bool, Value) {
            match self.wait_for("response", |c| matches!(c, Call::Response(r, ..) if *r == id)) {
                (_, Call::Response(_, ok, value)) => (ok, value),
                _ => unreachable!(),
            }
        }
    }

    unsafe fn record(user_data: *mut c_void, call: Call) {
        (*(user_data as *const Recorder)).0.lock().unwrap().push(call);
    }

    unsafe fn json_arg(ptr: *const c_char) -> Value {
        serde_json::from_str(CStr::from_ptr(ptr).to_str().unwrap()).unwrap()
    }

    unsafe extern "C" fn on_event(name: *const c_char, payload: *const c_char, ud: *mut c_void) {
        let name = CStr::from_ptr(name).to_str().unwrap().to_string();
        record(ud, Call::Event(name, json_arg(payload)));
    }

    unsafe extern "C" fn on_stream(id: u32, data: *const u8, len: usize, ud: *mut c_void) {
        record(ud, Call::Stream(id, read_slice(data, len).to_vec()));
    }

    unsafe extern "C" fn on_response(id: u64, ok: i32, json: *const c_char, ud: *mut c_void) {
        record(ud, Call::Response(id, ok == 1, json_arg(json)));
    }

    /// Bridge driven through the C ABI; the recorder is leaked so callbacks can never dangle.
    struct TestBridge {
        raw: *mut PtyloomBridge,
        recorder: &'static Recorder,
        _dir: TempDataDir,
    }

    impl TestBridge {
        fn start() -> Self {
            let dir = TempDataDir::new();
            let recorder: &'static Recorder = Box::leak(Box::default());
            let path = CString::new(dir.path().to_str().unwrap()).unwrap();
            let raw = unsafe {
                ptyloom_bridge_init(
                    path.as_ptr(),
                    Some(on_event),
                    Some(on_stream),
                    recorder as *const Recorder as *mut c_void,
                )
            };
            assert!(!raw.is_null());
            Self {
                raw,
                recorder,
                _dir: dir,
            }
        }

        fn invoke_raw(&self, id: u64, method: &str, params: Option<&str>) {
            let method = CString::new(method).unwrap();
            let params = params.map(|p| CString::new(p).unwrap());
            unsafe {
                ptyloom_bridge_invoke_async(
                    self.raw,
                    id,
                    method.as_ptr(),
                    params.as_ref().map_or(std::ptr::null(), |p| p.as_ptr()),
                    Some(on_response),
                    self.recorder as *const Recorder as *mut c_void,
                )
            }
        }
    }

    impl Drop for TestBridge {
        fn drop(&mut self) {
            unsafe { ptyloom_bridge_shutdown(self.raw) };
        }
    }

    #[test]
    fn null_arguments_are_ignored() {
        unsafe {
            assert!(
                ptyloom_bridge_init(std::ptr::null(), None, None, std::ptr::null_mut()).is_null()
            );
            let null = std::ptr::null_mut();
            ptyloom_bridge_write_session(null, 1, std::ptr::null(), 0);
            ptyloom_bridge_ack_session(null, 1, 1);
            ptyloom_bridge_free_string(std::ptr::null_mut());
            ptyloom_bridge_free_string(CString::new("x").unwrap().into_raw());
            ptyloom_bridge_shutdown(null);
        }
    }

    #[test]
    fn invoke_async_reports_results_and_errors() {
        let bridge = TestBridge::start();
        bridge.invoke_raw(1, "get_app_version", None);
        bridge.invoke_raw(2, "no_such_method", Some("{}"));
        bridge.invoke_raw(3, "get_settings", Some("{not json"));
        bridge.invoke_raw(4, "modem_cancel", Some(r#"{"sessionId":99}"#));

        let rec = bridge.recorder;
        assert_eq!(rec.response(1), (true, json!(env!("CARGO_PKG_VERSION"))));
        let (ok, message) = rec.response(2);
        assert!(!ok && message.as_str().unwrap().contains("no_such_method"));
        let (ok, message) = rec.response(3);
        assert!(!ok && message.as_str().unwrap().contains("Invalid params JSON"));
        assert!(!rec.response(4).0);
    }

    #[test]
    fn local_session_streams_only_after_its_create_response() {
        let bridge = TestBridge::start();
        let shell = if cfg!(windows) { "cmd.exe" } else { "/bin/sh" };
        let params = json!({"config": {
            "protocol": "local_pty", "shell": shell, "cwd": null,
            "size": {"cols": 80, "rows": 24},
        }});
        bridge.invoke_raw(1, "create_session", Some(&params.to_string()));
        let (ok, id) = bridge.recorder.response(1);
        assert!(ok, "{id}");
        let id = id.as_u64().unwrap() as u32;

        let input = b"echo bridge-ok\r";
        unsafe { ptyloom_bridge_write_session(bridge.raw, id, input.as_ptr(), input.len()) };
        let (first_output, _) = bridge
            .recorder
            .wait_for("output", |c| matches!(c, Call::Stream(s, d) if *s == id && !d.is_empty()));
        let (response, _) = bridge
            .recorder
            .wait_for("response", |c| matches!(c, Call::Response(1, ..)));
        assert!(response < first_output);

        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let output: Vec<u8> = (bridge.recorder.0.lock().unwrap().iter())
                .filter_map(|c| match c {
                    Call::Stream(_, d) => Some(d.clone()),
                    _ => None,
                })
                .flatten()
                .collect();
            if String::from_utf8_lossy(&output).contains("bridge-ok") {
                break;
            }
            assert!(Instant::now() < deadline, "input was not echoed");
            std::thread::sleep(Duration::from_millis(10));
        }

        bridge.invoke_raw(2, "close_session", Some(&json!({"sessionId": id}).to_string()));
        assert!(bridge.recorder.response(2).0);
        bridge.recorder.wait_for("close event", |c| {
            *c == Call::Event("sftp-session-closed".into(), json!(id))
        });
    }
}

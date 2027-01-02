/*
 * C ABI of the Ptyloom Rust backend. Keep in sync with crates/ptyloom-bridge/src/lib.rs.
 *
 * Threading
 *  - Every function except ptyloom_bridge_shutdown may be called from any thread, including from
 *    inside a callback, and returns without waiting for I/O.
 *  - Callbacks run on backend threads, possibly several at once, so the callbacks and whatever
 *    user_data points to must be thread-safe. Qt hosts should copy the arguments and forward them
 *    to the GUI thread with a queued (never blocking) connection.
 *  - Pointers passed to a callback are only valid until that callback returns.
 *  - user_data must stay valid until ptyloom_bridge_shutdown returns.
 *
 * Ordering
 *  - Output of one session arrives in order, and never before the response of its create_session.
 *  - Input passed to write_session / broadcast_sessions is sent in call order per session.
 *  - Storage and settings methods run one at a time in call order. Network and file methods run
 *    concurrently; wait for a response before issuing a call that depends on it.
 */
#ifndef PTYLOOM_BRIDGE_H
#define PTYLOOM_BRIDGE_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct PtyloomBridge PtyloomBridge;

/* payload_json is a UTF-8 JSON document ("null" for events without data). */
typedef void (*PtyloomEventCallback)(const char* event_name, const char* payload_json, void* user_data);

/* Terminal output as UTF-8 bytes. len == 0 means the session reached end of stream. */
typedef void (*PtyloomStreamCallback)(uint32_t session_id, const uint8_t* data, size_t len, void* user_data);

/* ok is 1 on success. Otherwise it is 0 and result_json is a JSON string with the error message. */
typedef void (*PtyloomResponseCallback)(uint64_t req_id, int32_t ok, const char* result_json, void* user_data);

/*
 * Opens <app_data_dir>/ptyloom.db (UTF-8 path) and starts the backend. Returns NULL on failure.
 * Callbacks may be NULL.
 */
PtyloomBridge* ptyloom_bridge_init(
    const char* app_data_dir,
    PtyloomEventCallback event_cb,
    PtyloomStreamCallback stream_cb,
    void* user_data
);

/*
 * Closes all sessions and frees the bridge. No callback runs after this returns, and responses
 * still pending are dropped. Must not be called from a callback, nor while another thread is
 * using the bridge.
 */
void ptyloom_bridge_shutdown(PtyloomBridge* bridge);

/*
 * Runs a backend method. params_json is a JSON object (or NULL) whose top-level keys may be
 * snake_case or camelCase. response_cb is called exactly once, unless the bridge shuts down first.
 */
void ptyloom_bridge_invoke_async(
    PtyloomBridge* bridge,
    uint64_t req_id,
    const char* method,
    const char* params_json,
    PtyloomResponseCallback response_cb,
    void* user_data
);

/* Queues a copy of data as session input. */
void ptyloom_bridge_write_session(PtyloomBridge* bridge, uint32_t session_id, const uint8_t* data, size_t len);
void ptyloom_bridge_broadcast_sessions(PtyloomBridge* bridge, const uint32_t* session_ids, size_t count, const uint8_t* data, size_t len);

/*
 * Returns flow-control credit for bytes the terminal has processed; output pauses when too much
 * is unacknowledged. Call it after the stream callback that delivered the bytes has returned,
 * not from inside it, or the credit is lost.
 */
void ptyloom_bridge_ack_session(PtyloomBridge* bridge, uint32_t session_id, size_t bytes);

/* Frees a string whose ownership the bridge handed to the caller. Never use it on callback arguments. */
void ptyloom_bridge_free_string(char* ptr);
#ifdef __cplusplus
}
#endif
#endif

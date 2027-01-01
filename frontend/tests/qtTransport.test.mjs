import assert from 'node:assert/strict';
import test from 'node:test';
import { QtTransport, base64ToBytes, bytesToBase64 } from '../src/transport/qt.ts';

function signal() {
  const handlers = [];
  return {
    connect: (handler) => handlers.push(handler),
    emit: (...args) => handlers.forEach((handler) => handler(...args)),
  };
}

/** `respond` returns the result of a method, or throws the error message. */
function setup(respond = () => null) {
  const calls = [];
  const qt = {
    invokeResponse: signal(),
    backendEvent: signal(),
    sessionStream: signal(),
    nativeFileDrop: signal(),
    clipboardShortcut: signal(),
    invoke(reqId, method, paramsJson) {
      const params = JSON.parse(paramsJson);
      calls.push([method, params]);
      queueMicrotask(() => {
        try {
          const result = respond(method, params);
          qt.invokeResponse.emit(reqId, true, JSON.stringify(result));
          // The host sends output immediately after the response.
          if (method === 'create_session') {
            qt.sessionStream.emit(result, bytesToBase64(new Uint8Array([104, 105])));
          }
        } catch (message) {
          qt.invokeResponse.emit(reqId, false, JSON.stringify(message));
        }
      });
    },
    writeSession: (...args) => calls.push(['writeSession', ...args]),
    broadcastSessions: (...args) => calls.push(['broadcastSessions', ...args]),
    ackSession: (...args) => calls.push(['ackSession', ...args]),
  };
  globalThis.window = { __ptyloomQtReady: Promise.resolve(qt) };
  const transport = new QtTransport();
  delete globalThis.window;
  return { qt, calls, transport };
}

test('Base64 helpers round-trip content larger than one chunk', () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7) % 256);
  const encoded = bytesToBase64(bytes);
  assert.equal(encoded, Buffer.from(bytes).toString('base64'));
  assert.deepEqual(base64ToBytes(encoded), bytes);
  assert.equal(bytesToBase64(new Uint8Array()), '');
});

test('a session receives output sent right after its response, then one exit', async () => {
  const { qt, transport } = setup(() => 7);
  const output = [];
  const id = await transport.createSession({}, (c) => output.push([...c]), () => output.push('exit'));
  assert.equal(id, 7);
  qt.sessionStream.emit(8, 'AAAA');
  qt.sessionStream.emit(7, '');
  qt.sessionStream.emit(7, '');
  assert.deepEqual(output, [[104, 105], 'exit']);
});

test('session I/O uses the fast-path slots in order', async () => {
  const { calls, transport } = setup();
  const first = transport.write(3, new Uint8Array([97]));
  transport.ack(3, 65536);
  await first;
  await transport.broadcast([3, 4], new Uint8Array([98]));
  assert.deepEqual(calls, [
    ['writeSession', 3, 'YQ=='],
    ['ackSession', 3, 65536],
    ['broadcastSessions', [3, 4], 'Yg=='],
  ]);
});

test('file content is sent as Base64 in the parameters the host expects', async () => {
  const { calls, transport } = setup((method) =>
    method === 'sftp_upload_chunk_begin' ? 'tx' : method === 'sftp_download' ? [0, 255] : null
  );
  const data = new Uint8Array([0, 255]);
  await transport.saveFileWithDialog('a.log', [], data);
  await transport.sftpUpload(1, '/a', data);
  assert.deepEqual(await transport.sftpDownload(1, '/a'), data);
  assert.deepEqual(calls, [
    ['save_file_with_dialog', { defaultFileName: 'a.log', filters: [], contentBase64: 'AP8=' }],
    ['sftp_upload_chunk_begin', { sessionId: 1, remotePath: '/a' }],
    ['sftp_upload_chunk_write', { transferId: 'tx', chunkB64: 'AP8=' }],
    ['sftp_upload_chunk_finish', { transferId: 'tx' }],
    ['sftp_download', { sessionId: 1, path: '/a' }],
  ]);
});

test('signals reach their handlers until unsubscribed', async () => {
  const { qt, transport } = setup();
  await transport.modemCancel(1);
  const seen = [];
  const unlisten = [
    await transport.onHostMenuEvent((event) => seen.push(event)),
    await transport.onModemTrigger((event) => seen.push(event)),
    await transport.onNativeFileDrop((...args) => seen.push(args)),
    await transport.onClipboardShortcut((action) => seen.push(action)),
  ];
  const trigger = { session_id: 1, protocol: 'zmodem', direction: 'send' };
  const emitAll = () => {
    qt.backendEvent.emit('app-close-requested', 'null');
    qt.backendEvent.emit('modem-trigger', JSON.stringify(trigger));
    qt.nativeFileDrop.emit('["C:/a"]', 1.5, 2);
    qt.clipboardShortcut.emit('paste');
  };
  emitAll();
  unlisten.forEach((fn) => fn());
  emitAll();
  assert.deepEqual(seen, ['app-close-requested', trigger, [['C:/a'], 1.5, 2], 'paste']);
});

test('host errors and a missing bridge reject with a readable message', async () => {
  const { transport } = setup(() => {
    throw 'boom';
  });
  await assert.rejects(transport.getSettings(), { message: 'boom' });
  await assert.rejects(new QtTransport().getSettings(), /Qt bridge is not available/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getQuickConnectDefaults,
  parseQuickConnectTarget,
  parseSshTarget,
} from '../src/utils/sshParser.ts';

test('parseQuickConnectTarget parses URL schemes and protocol defaults for SSH/SFTP/FTP/FTPS/FTPES', () => {
  assert.deepEqual(parseQuickConnectTarget('ftp://ftptest@127.0.0.1:2121/files'), {
    protocol: 'ftp',
    explicitProtocol: true,
    username: 'ftptest',
    host: '127.0.0.1',
    port: 2121,
  });
  assert.deepEqual(parseQuickConnectTarget('ftpes://user@10.0.0.2'), {
    protocol: 'ftpes',
    explicitProtocol: true,
    username: 'user',
    host: '10.0.0.2',
    port: undefined,
  });
  assert.deepEqual(parseQuickConnectTarget('ftps://[::1]:990', 'ssh'), {
    protocol: 'ftps',
    explicitProtocol: true,
    username: undefined,
    host: '::1',
    port: 990,
  });
  assert.deepEqual(parseQuickConnectTarget('sftp alice@example.com -p 2222'), {
    protocol: 'sftp',
    explicitProtocol: true,
    username: 'alice',
    host: 'example.com',
    port: 2222,
  });
  assert.deepEqual(parseQuickConnectTarget('192.168.0.50:2190', 'ftps'), {
    protocol: 'ftps',
    explicitProtocol: false,
    username: undefined,
    host: '192.168.0.50',
    port: 2190,
  });

  assert.deepEqual(getQuickConnectDefaults('ftps'), {
    port: 990,
    username: 'anonymous',
  });
  assert.deepEqual(getQuickConnectDefaults('ftpes'), {
    port: 21,
    username: 'anonymous',
  });
  assert.deepEqual(getQuickConnectDefaults('sftp'), {
    port: 22,
    username: 'root',
  });
});

test('parseSshTarget preserves legacy SSH parsing behavior', () => {
  assert.deepEqual(parseSshTarget('ssh test@192.168.0.1 -p 2222'), {
    username: 'test',
    host: '192.168.0.1',
    port: 2222,
  });
  assert.equal(parseSshTarget('   '), null);
});

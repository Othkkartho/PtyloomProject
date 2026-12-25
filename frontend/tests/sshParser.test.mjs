import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatHostPort,
  getQuickConnectDefaults,
  isIpv6Literal,
  parseQuickConnectTarget,
  parseSshTarget,
  stripIpv6Brackets,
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

test('IPv6 bare literals, bracketed hosts, zone IDs, and formatHostPort', () => {
  assert.deepEqual(parseQuickConnectTarget('ssh root@::1 -p 2222'), {
    protocol: 'ssh',
    explicitProtocol: true,
    username: 'root',
    host: '::1',
    port: 2222,
  });
  assert.deepEqual(parseQuickConnectTarget('user@2001:db8::1', 'ssh'), {
    protocol: 'ssh',
    explicitProtocol: false,
    username: 'user',
    host: '2001:db8::1',
    port: undefined,
  });
  assert.deepEqual(parseQuickConnectTarget('[fe80::1%eth0]:2200', 'ssh'), {
    protocol: 'ssh',
    explicitProtocol: false,
    username: undefined,
    host: 'fe80::1%eth0',
    port: 2200,
  });
  assert.equal(stripIpv6Brackets('[::1]'), '::1');
  assert.equal(isIpv6Literal('::1'), true);
  assert.equal(isIpv6Literal('127.0.0.1'), false);
  assert.equal(formatHostPort('::1', 22), '[::1]:22');
  assert.equal(formatHostPort('127.0.0.1', 22), '127.0.0.1:22');
});

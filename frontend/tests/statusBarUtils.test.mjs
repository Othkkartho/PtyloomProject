import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTrafficBytes,
  formatTrafficRate,
  resolveSessionSecurityStatus,
} from '../src/utils/statusBarUtils.ts';

test('resolveSessionSecurityStatus classifies encrypted, insecure, local, and disconnected tabs', () => {
  const ssh = resolveSessionSecurityStatus({
    id: '1',
    title: 'web',
    root: { type: 'pane', id: 'p1', protocol: 'ssh', status: 'connected' },
  });
  assert.equal(ssh.level, 'encrypted');

  const telnet = resolveSessionSecurityStatus({
    id: '2',
    title: 'legacy',
    root: { type: 'pane', id: 'p2', protocol: 'telnet', status: 'connected' },
  });
  assert.equal(telnet.level, 'unencrypted');

  const local = resolveSessionSecurityStatus({
    id: '3',
    title: 'local',
    root: { type: 'pane', id: 'p3', protocol: 'local_pty', status: 'connected' },
  });
  assert.equal(local.level, 'local');

  const ftp = resolveSessionSecurityStatus({
    kind: 'sftp',
    id: '4',
    title: 'ftp',
    transferProtocol: 'ftp',
    status: 'connected',
    hostLabel: 'example.com:21',
  });
  assert.equal(ftp.level, 'unencrypted');

  const closed = resolveSessionSecurityStatus({
    id: '5',
    title: 'down',
    root: { type: 'pane', id: 'p5', protocol: 'ssh', status: 'closed' },
  });
  assert.equal(closed.level, 'disconnected');

  const settingsTab = resolveSessionSecurityStatus({
    kind: 'settings',
    id: 'tab-settings',
    title: 'Settings',
  });
  assert.equal(settingsTab.level, 'local');
  assert.equal(settingsTab.detail, 'Settings');
});

test('traffic formatters render readable units', () => {
  assert.equal(formatTrafficBytes(512), '512 B');
  assert.equal(formatTrafficBytes(2048), '2.0 KB');
  assert.equal(formatTrafficRate(1024 * 1024), '1.00 MB/s');
});

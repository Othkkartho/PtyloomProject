import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandRemoteInitialCwd,
  extractCwdFromPromptLine,
  resolveInitialRemoteDir,
} from '../src/utils/sftpInitialPath.ts';

test('expandRemoteInitialCwd expands tilde, keeps absolute paths, and rejects relative names', () => {
  assert.equal(expandRemoteInitialCwd('~', '/home/ubuntu'), '/home/ubuntu');
  assert.equal(expandRemoteInitialCwd('~/projects/app', '/home/ubuntu'), '/home/ubuntu/projects/app');
  assert.equal(expandRemoteInitialCwd('~/app', '/'), '/app');
  assert.equal(expandRemoteInitialCwd('/var/log/nginx', '/home/ubuntu'), '/var/log/nginx');
  assert.equal(expandRemoteInitialCwd('C:\\Users\\dev', '/home/ubuntu'), 'C:\\Users\\dev');
  assert.equal(expandRemoteInitialCwd('relative/dir', '/home/ubuntu'), null);
  assert.equal(expandRemoteInitialCwd('   ', '/home/ubuntu'), null);
});

test('resolveInitialRemoteDir prioritizes initialRemotePath over lastPath and homeDir', () => {
  assert.equal(
    resolveInitialRemoteDir('~/src', '/var/www', '/home/ubuntu'),
    '/home/ubuntu/src'
  );
  assert.equal(
    resolveInitialRemoteDir('/opt/app', '/var/www', '/home/ubuntu'),
    '/opt/app'
  );
  assert.equal(
    resolveInitialRemoteDir(null, '/var/www', '/home/ubuntu'),
    '/var/www'
  );
  assert.equal(
    resolveInitialRemoteDir(undefined, '', '/home/ubuntu'),
    '/home/ubuntu'
  );
  assert.equal(resolveInitialRemoteDir('', '', ''), '/');
});

test('extractCwdFromPromptLine parses common SSH prompt styles', () => {
  assert.equal(
    extractCwdFromPromptLine('ubuntu@prod-api-01:/var/www/app$ '),
    '/var/www/app'
  );
  assert.equal(
    extractCwdFromPromptLine('root@db-01:~/backups#'),
    '~/backups'
  );
  assert.equal(
    extractCwdFromPromptLine('[deploy@web-01 /etc/nginx]$'),
    '/etc/nginx'
  );
  assert.equal(
    extractCwdFromPromptLine('admin@host /opt/service >'),
    '/opt/service'
  );
  assert.equal(extractCwdFromPromptLine('[deploy@web-01 ~]$'), '~');
  assert.equal(extractCwdFromPromptLine('plain output line'), null);
  assert.equal(extractCwdFromPromptLine('[user@host relative]$'), null);
});

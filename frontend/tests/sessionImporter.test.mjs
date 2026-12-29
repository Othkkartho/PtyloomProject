import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBookmarkBundleFromParsedSessions,
  clampFolderSegments,
  decodeTextBytes,
  getDefaultImportFolderName,
  isBundleWrappedInSingleRootFolder,
  normalizeEncodingName,
  parseExternalImportFiles,
  parsePuttyRegExport,
  parsePuttySessionFile,
  parseXshellSession,
  wrapBundleInImportFolder,
} from '../src/utils/sessionImporter.ts';

function toUtf8Bytes(text) {
  return new TextEncoder().encode(text);
}

function toUtf16LeWithBom(text) {
  const buf = new Uint8Array(2 + text.length * 2);
  buf[0] = 0xff;
  buf[1] = 0xfe;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    buf[2 + i * 2] = code & 0xff;
    buf[2 + i * 2 + 1] = code >> 8;
  }
  return buf;
}

test('decodeTextBytes handles UTF-16LE BOM and UTF-8', () => {
  const sample = 'Windows Registry Editor Version 5.00\r\n"HostName"="10.0.0.5"';
  assert.equal(decodeTextBytes(toUtf16LeWithBom(sample)), sample);
  assert.equal(decodeTextBytes(toUtf8Bytes('Host=example.com')), 'Host=example.com');
});

test('normalizeEncodingName maps client encodings to Ptyloom options', () => {
  assert.equal(normalizeEncodingName('CP949'), 'euc-kr');
  assert.equal(normalizeEncodingName('UTF-8'), 'utf-8');
  assert.equal(normalizeEncodingName('Shift-JIS'), 'shift_jis');
  assert.equal(normalizeEncodingName('unknown-enc'), 'utf-8');
});

test('parseXshellSession parses SSH, Telnet, folders, tunneling, and skips unsupported Serial', () => {
  const sshXsh = `
[SessionInfo]
Description=Production web server
[CONNECTION]
Protocol=SSH
Host=192.168.10.50
Port=2222
KeepAliveInterval=30
[CONNECTION:AUTHENTICATION]
UserName=deploy
Method=Public Key
UserKey=C:\\keys\\prod_ed25519
[CONNECTION:SSH:TUNNELING]
Tunnel0=0,127.0.0.1,8080,10.0.0.10,80
[TERMINAL]
Encoding=EUC-KR
`;
  const parsed = parseXshellSession(sshXsh, 'Prod/APAC/Korea/Seoul/web01.xsh');
  assert.ok(parsed);
  assert.deepEqual(parsed.folderSegments, ['Prod', 'APAC', 'Korea', 'Seoul']);
  assert.equal(parsed.name, 'web01');
  assert.equal(parsed.protocol, 'ssh');
  assert.equal(parsed.host, '192.168.10.50');
  assert.equal(parsed.port, 2222);
  assert.equal(parsed.username, 'deploy');
  assert.equal(parsed.auth_type, 'private_key');
  assert.equal(parsed.key_path, 'C:\\keys\\prod_ed25519');
  assert.equal(parsed.encoding, 'euc-kr');
  assert.equal(parsed.keepalive_interval_secs, 30);
  assert.equal(parsed.notes, 'Production web server');
  assert.equal(parsed.port_forwards.length, 1);
  assert.equal(parsed.port_forwards[0].kind, 'local');
  assert.equal(parsed.port_forwards[0].bind_port, 8080);

  const serialXsh = `
[CONNECTION]
Protocol=SERIAL
[CONNECTION:SERIAL]
Port=COM4
BaudRate=9600
`;
  const serialParsed = parseXshellSession(serialXsh, 'switch.xsh');
  assert.equal(serialParsed, null);
});

test('parsePuttyRegExport handles UTF-16 reg text, URL-encoded names, user@host, and port forwards', () => {
  const regText = `Windows Registry Editor Version 5.00

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]
"HostName"=""
"PortNumber"=dword:00000016

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Dev%20Bastion]
"Protocol"="ssh"
"HostName"="ops@bastion.internal"
"PortNumber"=dword:000008ae
"PublicKeyFile"="C:\\\\Users\\\\dev\\\\.ssh\\\\id_ed25519.ppk"
"LineCodePage"="UTF-8"
"PingIntervalSecs"=dword:0000001e
"PortForwardings"="L8443=10.1.0.5:443,D1080="

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Serial%20Console]
"Protocol"="serial"
"SerialLine"="COM5"
"SerialSpeed"=dword:0001c200
`;
  const sessions = parsePuttyRegExport(regText);
  assert.equal(sessions.length, 1);

  assert.equal(sessions[0].name, 'Dev Bastion');
  assert.equal(sessions[0].username, 'ops');
  assert.equal(sessions[0].host, 'bastion.internal');
  assert.equal(sessions[0].port, 2222);
  assert.equal(sessions[0].auth_type, 'private_key');
  assert.equal(sessions[0].key_path, 'C:\\Users\\dev\\.ssh\\id_ed25519.ppk');
  assert.equal(sessions[0].keepalive_interval_secs, 30);
  assert.equal(sessions[0].port_forwards.length, 2);
  assert.equal(sessions[0].port_forwards[0].kind, 'local');
  assert.equal(sessions[0].port_forwards[1].kind, 'dynamic');
});

test('parsePuttySessionFile parses extensionless Linux/macOS PuTTY session files', () => {
  const sessionText = `Protocol=ssh
HostName=10.20.30.40
PortNumber=22
UserName=ubuntu
LineCodePage=CP949
`;
  const parsed = parsePuttySessionFile(sessionText, 'Linux/staging%20api');
  assert.ok(parsed);
  assert.deepEqual(parsed.folderSegments, ['Linux']);
  assert.equal(parsed.name, 'staging api');
  assert.equal(parsed.host, '10.20.30.40');
  assert.equal(parsed.username, 'ubuntu');
  assert.equal(parsed.encoding, 'euc-kr');
});

test('buildBookmarkBundleFromParsedSessions preserves unlimited folder depth and disambiguates duplicate names', () => {
  assert.deepEqual(clampFolderSegments(['L1', 'L2', 'L3', 'L4', 'L5']), ['L1', 'L2', 'L3', 'L4', 'L5']);

  const bundle = buildBookmarkBundleFromParsedSessions(
    [
      {
        folderSegments: ['L1', 'L2', 'L3', 'L4'],
        name: 'web01',
        protocol: 'ssh',
        host: '10.0.0.1',
        port: 22,
        port_forwards: [],
        notes: '',
      },
      {
        folderSegments: [],
        name: 'web01',
        protocol: 'ssh',
        host: '10.0.0.2',
        port: 22,
        port_forwards: [],
        notes: '',
      },
    ],
    {
      mode: 'merge',
      existingBookmarks: [
        {
          id: 'existing-1',
          folder_id: null,
          name: 'web01',
          protocol: 'ssh',
          port_forwards: [],
          notes: '',
        },
      ],
    },
  );

  assert.equal(bundle.folders.length, 4);
  assert.equal(bundle.folders[3].name, 'L4');
  // Per-folder duplicate checks: web01 in L4 keeps its name; root web01 collides with existing root web01
  assert.deepEqual(
    bundle.bookmarks.map((b) => b.name),
    ['web01', 'web01 (2)'],
  );
});

test('parseExternalImportFiles auto-detects Ptyloom JSON, Xshell .xsh, and UTF-16LE PuTTY .reg', () => {
  const regText = `Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\MyBox]\r\n"HostName"="1.2.3.4"\r\n"Protocol"="ssh"\r\n`;
  const res = parseExternalImportFiles(
    [{ relativePath: 'putty.reg', bytes: toUtf16LeWithBom(regText) }],
    { sourceFormat: 'auto', existingBookmarks: [], mode: 'merge' },
  );
  assert.equal(res.detectedSource, 'putty');
  assert.equal(res.bundle.bookmarks.length, 1);
  assert.equal(res.bundle.bookmarks[0].name, 'MyBox');
});

test('parseXshellSession handles BOM, mixed-case [Connection], SFTP, and FTP', () => {
  const sftpXsh = `\uFEFF[Connection]\r\nProtocol=SFTP\r\nHost=sftp.example.com\r\n[Connection:Authentication]\r\nUserName=alice\r\n`;
  const parsedSftp = parseXshellSession(sftpXsh, 'Files/sftp-box.xsh');
  assert.ok(parsedSftp);
  assert.equal(parsedSftp.protocol, 'ssh');
  assert.equal(parsedSftp.port, 22);
  assert.equal(parsedSftp.username, 'alice');

  const ftpXsh = `[connection]\nprotocol=FTP\nhost=ftp.example.com\n`;
  const parsedFtp = parseXshellSession(ftpXsh, 'ftp-box.xsh');
  assert.ok(parsedFtp);
  assert.equal(parsedFtp.protocol, 'ftp');
  assert.equal(parsedFtp.port, 21);

  const res = parseExternalImportFiles(
    [{ relativePath: 'mixed.txt', bytes: toUtf8Bytes(sftpXsh) }],
    { sourceFormat: 'xshell', existingBookmarks: [], mode: 'new_folder' },
  );
  assert.equal(res.detectedSource, 'xshell');
  assert.equal(res.bundle.bookmarks.length, 1);
});

test('getDefaultImportFolderName and wrapBundleInImportFolder clamp depth and disambiguate names', () => {
  assert.equal(getDefaultImportFolderName('xshell'), 'xshell_import');
  assert.equal(getDefaultImportFolderName('putty'), 'putty_import');
  assert.equal(getDefaultImportFolderName('ptyloom'), 'ptyloom_import');

  const baseBundle = {
    version: 1,
    exported_at: '2026-12-23T00:00:00Z',
    folders: [
      { id: 'f1', parent_id: null, name: 'L1', sort_order: 0 },
      { id: 'f2', parent_id: 'f1', name: 'L2', sort_order: 0 },
      { id: 'f3', parent_id: 'f2', name: 'L3', sort_order: 0 },
    ],
    bookmarks: [
      {
        id: 'b1',
        folder_id: 'f3',
        name: 'web01',
        protocol: 'ssh',
        host: '10.0.0.1',
        port: 22,
        port_forwards: [],
        notes: '',
      },
      {
        id: 'b2',
        folder_id: null,
        name: 'root-box',
        protocol: 'ssh',
        host: '10.0.0.2',
        port: 22,
        port_forwards: [],
        notes: '',
      },
    ],
  };

  const wrapped = wrapBundleInImportFolder(
    baseBundle,
    'xshell_import',
    [{ id: 'existing-root', parent_id: null, name: 'xshell_import', sort_order: 0 }],
    [
      {
        id: 'existing-bm',
        folder_id: null,
        name: 'web01',
        protocol: 'ssh',
        port_forwards: [],
        notes: '',
      },
    ],
  );

  const newRoot = wrapped.folders.find((f) => f.parent_id === null);
  assert.ok(newRoot);
  assert.equal(newRoot.name, 'xshell_import (2)');
  assert.equal(wrapped.folders.length, 4);
  assert.equal(wrapped.folders[1].name, 'L1');
  assert.equal(wrapped.folders[1].parent_id, newRoot.id);
  assert.equal(wrapped.folders[2].name, 'L2');
  assert.equal(wrapped.folders[2].parent_id, wrapped.folders[1].id);
  assert.equal(wrapped.folders[3].name, 'L3');
  assert.equal(wrapped.folders[3].parent_id, wrapped.folders[2].id);
  assert.notEqual(wrapped.bookmarks[0].id, 'b1');
  // Wrapped bookmark lives inside L3 (distinct from existing root bookmark)
  assert.equal(wrapped.bookmarks[0].name, 'web01');
  assert.equal(wrapped.bookmarks[0].folder_id, wrapped.folders[3].id);
  assert.equal(wrapped.bookmarks[1].folder_id, newRoot.id);

  // Vault metadata & encrypted_secret are preserved when wrapping
  const vaultMeta = {
    kdf: 'pbkdf2-sha512',
    cipher: 'aes-256-cbc',
    iterations: 200000,
    salt_b64: 'c2FsdA==',
    verifier_b64: 'dmVy',
  };
  const encPayload = { iv_b64: 'aXY=', ciphertext_b64: 'Y3Q=', mac_b64: 'bWFj' };
  const vaultWrapped = wrapBundleInImportFolder(
    {
      ...baseBundle,
      vault: vaultMeta,
      bookmarks: [{ ...baseBundle.bookmarks[0], encrypted_secret: encPayload }],
    },
    'vault_import',
    [],
    [],
  );
  assert.deepEqual(vaultWrapped.vault, vaultMeta);
  assert.deepEqual(vaultWrapped.bookmarks[0].encrypted_secret, encPayload);
});

test('isBundleWrappedInSingleRootFolder skips extra wrapper folder when already single-rooted', () => {
  const singleRootBundle = {
    version: 1,
    exported_at: '2026-12-23T00:00:00Z',
    folders: [
      { id: 'r1', parent_id: null, name: 'MyServers', sort_order: 0 },
      { id: 'c1', parent_id: 'r1', name: 'Prod', sort_order: 0 },
      { id: 'g1', parent_id: 'c1', name: 'Seoul', sort_order: 0 },
    ],
    bookmarks: [
      {
        id: 'b1',
        folder_id: 'g1',
        name: 'web-a',
        protocol: 'ssh',
        host: '10.0.0.10',
        port: 22,
        port_forwards: [],
        notes: '',
      },
    ],
  };

  assert.equal(isBundleWrappedInSingleRootFolder(singleRootBundle), true);

  const unwrapped = wrapBundleInImportFolder(singleRootBundle, 'xshell_import', [], []);
  const root = unwrapped.folders.find((f) => !f.parent_id);
  assert.ok(root);
  assert.equal(root.name, 'MyServers');
  assert.equal(unwrapped.folders.length, 3);
  assert.equal(unwrapped.folders[1].name, 'Prod');
  assert.equal(unwrapped.folders[2].name, 'Seoul');
  assert.equal(unwrapped.folders[2].parent_id, unwrapped.folders[1].id);
  assert.equal(unwrapped.bookmarks[0].folder_id, unwrapped.folders[2].id);

  // Conflict disambiguates single root name
  const disambiguated = wrapBundleInImportFolder(
    singleRootBundle,
    'xshell_import',
    [{ id: 'existing', parent_id: null, name: 'MyServers', sort_order: 0 }],
    [],
  );
  assert.equal(disambiguated.folders.find((f) => !f.parent_id)?.name, 'MyServers (2)');

  // Multi-root or root-level bookmark returns false
  assert.equal(
    isBundleWrappedInSingleRootFolder({
      ...singleRootBundle,
      bookmarks: [{ ...singleRootBundle.bookmarks[0], folder_id: null }],
    }),
    false,
  );
});

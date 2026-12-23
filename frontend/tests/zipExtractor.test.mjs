import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
  expandArchiveImportFiles,
  extractZipEntries,
  isZipBytes,
} from '../src/utils/zipExtractor.ts';

function buildTestZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = entry.nameBytes ?? Buffer.from(entry.name, 'utf8');
    const rawData = Buffer.from(entry.data ?? '', 'utf8');
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0;
    const compressed =
      method === 8 ? deflateRawSync(rawData) : rawData;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    localParts.push(lfh, nameBytes, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(rawData.length, 24);
    cdh.writeUInt16LE(nameBytes.length, 28);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBytes);

    offset += lfh.length + nameBytes.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt16LE(entries.length, 12);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

test('isZipBytes detects ZIP magic headers', () => {
  assert.equal(isZipBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), true);
  assert.equal(isZipBytes(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), true);
  assert.equal(isZipBytes(new Uint8Array([0x5b, 0x43, 0x4f, 0x4e])), false);
});

test('extractZipEntries handles stored and deflated entries and skips metadata', async () => {
  const zip = buildTestZip([
    { name: 'Sessions/', data: '', method: 0 },
    { name: 'Sessions/Prod/web01.xsh', data: '[Connection]\nHost=10.0.0.1\n', method: 0 },
    { name: 'Sessions/Dev/app01.xsh', data: '[Connection]\nHost=10.0.0.2\n', method: 8 },
    { name: '__MACOSX/._web01.xsh', data: 'junk', method: 0 },
    { name: 'Sessions/desktop.ini', data: 'junk', method: 0 },
  ]);

  const expanded = await expandArchiveImportFiles([
    { relativePath: 'backup.xts', bytes: zip },
  ]);
  assert.equal(expanded.length, 2);
  assert.equal(expanded[0].relativePath, 'Prod/web01.xsh');
  assert.equal(expanded[1].relativePath, 'Dev/app01.xsh');
  const dec = new TextDecoder();
  assert.equal(dec.decode(expanded[0].bytes), '[Connection]\nHost=10.0.0.1\n');
  assert.equal(dec.decode(expanded[1].bytes), '[Connection]\nHost=10.0.0.2\n');
});

test('extractZipEntries falls back to EUC-KR for non-UTF8 filenames', async () => {
  // EUC-KR bytes for "서버.xsh" -> 서 (0xBC 0xAD), 버 (0xB9 0xF6)
  const eucKrName = Buffer.from([0xbc, 0xad, 0xb9, 0xf6, 0x2e, 0x78, 0x73, 0x68]);
  const zip = buildTestZip([
    { name: '', nameBytes: eucKrName, data: '[Connection]\nHost=1.2.3.4\n', method: 0 },
  ]);
  const entries = await extractZipEntries(zip);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].relativePath, '서버.xsh');
});

test('extractZipEntries throws ENCRYPTED_ARCHIVE when encrypted flag is set', async () => {
  const zip = buildTestZip([
    { name: 'secret.xsh', data: 'encrypted', method: 0, flags: 0x0001 },
  ]);
  await assert.rejects(() => extractZipEntries(zip), /ENCRYPTED_ARCHIVE/);
});

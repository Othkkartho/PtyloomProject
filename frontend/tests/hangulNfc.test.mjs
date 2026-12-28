import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHangulNfcStream,
  normalizeInputNfc,
} from '../src/utils/hangulNfc.ts';

test('normalizeInputNfc composes NFD Hangul and fast-paths ASCII', () => {
  assert.equal(normalizeInputNfc('ls -la'), 'ls -la');
  const nfd = '\u1112\u1161\u11AB\u1100\u1173\u11AF'; // ㅎㅏㄴㄱㅡㄹ
  assert.equal(normalizeInputNfc(nfd), '한글');
});

test('createHangulNfcStream composes NFD Hangul across jamo and UTF-8 byte chunk boundaries', () => {
  const encoder = new TextEncoder();
  const stream = createHangulNfcStream();

  // Split "한" (\u1112 + \u1161 + \u11AB) across separate chunks
  const c1 = stream.push(encoder.encode('\u1112'));
  assert.equal(c1, '');
  assert.equal(stream.hasPending(), true);

  const c2 = stream.push(encoder.encode('\u1161'));
  assert.equal(c2, '');
  assert.equal(stream.hasPending(), true);

  const c3 = stream.push(encoder.encode('\u11AB '));
  assert.equal(c3, '한 ');
  assert.equal(stream.hasPending(), false);

  // Split multi-byte UTF-8 sequence for "글" (NFD) mid-byte
  const gulBytes = encoder.encode('\u1100\u1173\u11AF!');
  let out = '';
  for (let i = 0; i < gulBytes.length; i += 1) {
    out += stream.push(gulBytes.subarray(i, i + 1));
  }
  out += stream.flush();
  assert.equal(out, '글!');
});

test('createHangulNfcStream flushes standalone trailing Hangul jamo and passes ASCII through', () => {
  const encoder = new TextEncoder();
  const stream = createHangulNfcStream();

  assert.equal(stream.push(encoder.encode('echo ok\r\n')), 'echo ok\r\n');
  assert.equal(stream.hasPending(), false);

  assert.equal(stream.push(encoder.encode('\u1112\u1161')), '');
  assert.equal(stream.hasPending(), true);
  assert.equal(stream.flush(), '하');
  assert.equal(stream.hasPending(), false);
});

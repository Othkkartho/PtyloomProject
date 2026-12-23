import assert from 'node:assert/strict';
import test from 'node:test';
import { createCursorBlinkFilter } from '../src/utils/cursorBlinkFilter.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

test('strips standalone DECRST 12 and keeps other modes in combined sequences', () => {
  const filter = createCursorBlinkFilter();
  assert.equal(dec.decode(filter.process(enc.encode('A\x1b[?12lB'), true)), 'AB');
  assert.equal(
    dec.decode(filter.process(enc.encode('\x1b[?12;25l'), true)),
    '\x1b[?25l'
  );
  assert.equal(
    dec.decode(filter.process(enc.encode('\x1b[?25;12;1049l'), true)),
    '\x1b[?25;1049l'
  );
  assert.equal(
    dec.decode(filter.process(enc.encode('\x1b[?25l'), true)),
    '\x1b[?25l'
  );
  assert.equal(
    dec.decode(filter.process(enc.encode('\x1b[?12h'), true)),
    '\x1b[?12h'
  );
});

test('maps steady DECSCUSR styles to blinking equivalents', () => {
  const filter = createCursorBlinkFilter();
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[2 q'), true)), '\x1b[1 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[4 q'), true)), '\x1b[3 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[6 q'), true)), '\x1b[5 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[0 q'), true)), '\x1b[0 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[1 q'), true)), '\x1b[1 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[3 q'), true)), '\x1b[3 q');
  assert.equal(dec.decode(filter.process(enc.encode('\x1b[5 q'), true)), '\x1b[5 q');
});

test('handles sequences split across chunk boundaries', () => {
  const filter = createCursorBlinkFilter();
  const out1 = dec.decode(filter.process(enc.encode('hi\x1b[?1'), true));
  const out2 = dec.decode(filter.process(enc.encode('2l!\x1b['), true));
  const out3 = dec.decode(filter.process(enc.encode('6 qok'), true));
  assert.equal(out1 + out2 + out3, 'hi!\x1b[5 qok');
  assert.equal(filter.flush().byteLength, 0);
});

test('passes sequences unchanged when keepBlink is false', () => {
  const filter = createCursorBlinkFilter();
  assert.equal(
    dec.decode(filter.process(enc.encode('\x1b[?12l\x1b[2 q'), false)),
    '\x1b[?12l\x1b[2 q'
  );
});

test('caps pending buffer for malformed or oversized CSI sequences', () => {
  const filter = createCursorBlinkFilter();
  const huge = '\x1b[' + '1;'.repeat(40);
  const out = dec.decode(filter.process(enc.encode(huge), true));
  assert.ok(out.length > 0);
  assert.equal(filter.flush().byteLength, 0);
});

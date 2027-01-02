import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMacWebKitImeEngine,
  isHangulText,
} from '../src/utils/macWebKitIme.ts';
import { isMacWebKit } from '../src/utils/platform.ts';

test('isHangulText matches syllables, jamo, and compatibility jamo', () => {
  assert.equal(isHangulText('한'), true);
  assert.equal(isHangulText('ㄴ'), true);
  assert.equal(isHangulText('ㅓ'), true);
  assert.equal(isHangulText('\u1100'), true);
  assert.equal(isHangulText('abc'), false);
  assert.equal(isHangulText(''), false);
});

test('WebKit insertText + insertReplacementText composes full 안녕하세요 including consonant shift', () => {
  const committed = [];
  const preedits = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: (p) => preedits.push(p),
  });

  // ㅇ -> 아 -> 안 -> 안ㄴ -> 안녀 -> 안녕 -> 안녕ㅎ -> 안녕하 -> 안녕핫 -> 안녕하세 -> 안녕하셏 -> 안녕하세요
  const steps = [
    ['insertText', 'ㅇ', 'ㅇ'],
    ['insertReplacementText', '아', '아'],
    ['insertReplacementText', '안', '안'],
    ['insertText', 'ㄴ', '안ㄴ'],
    ['insertReplacementText', '녀', '안녀'],
    ['insertReplacementText', '녕', '안녕'],
    ['insertText', 'ㅎ', '안녕ㅎ'],
    ['insertReplacementText', '하', '안녕하'],
    ['insertReplacementText', '핫', '안녕핫'],
    ['insertReplacementText', '하세', '안녕하세'],
    ['insertReplacementText', '요', '안녕하세'],
  ];
  // Replace last step with full realistic buffer
  steps[steps.length - 1] = ['insertText', '요', '안녕하세요'];

  for (const [inputType, data, value] of steps) {
    assert.equal(
      engine.handleKeyDown({
        key: 'Process',
        keyCode: 229,
        isComposing: true,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      }),
      'swallow-for-ime'
    );
    const res = engine.handleBeforeOrInput(inputType, data, value);
    assert.equal(res.handled, true);
  }

  assert.equal(engine.getPending(), '요');
  assert.equal(
    engine.handleKeyDown({
      key: 'Enter',
      keyCode: 13,
      isComposing: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    }),
    'flushed-passthrough'
  );
  assert.equal(committed.join(''), '안녕하세요');
  assert.equal(engine.getPending(), '');
  assert.equal(preedits.at(-1), '');
});

test('fast 2-bulsik 넝마너뱌어뱌 sequence does not drop vowels or emit split jamo', () => {
  const committed = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: () => {},
  });

  const sequence = [
    ['insertText', 'ㄴ', 'ㄴ'],
    ['insertReplacementText', '너', '너'],
    ['insertReplacementText', '넝', '넝'],
    ['insertText', 'ㅁ', '넝ㅁ'],
    ['insertReplacementText', '마', '넝마'],
    ['insertText', 'ㄴ', '넝마ㄴ'],
    ['insertReplacementText', '너', '넝마너'],
    ['insertText', 'ㅂ', '넝마너ㅂ'],
    ['insertReplacementText', '뱌', '넝마너뱌'],
    ['insertText', 'ㅇ', '넝마너뱌ㅇ'],
    ['insertReplacementText', '어', '넝마너뱌어'],
    ['insertText', 'ㅂ', '넝마너뱌어ㅂ'],
    ['insertReplacementText', '뱌', '넝마너뱌어뱌'],
  ];

  for (const [inputType, data, value] of sequence) {
    engine.handleBeforeOrInput(inputType, data, value);
  }
  engine.flush();
  assert.equal(committed.join(''), '넝마너뱌어뱌');
});

test('mid-syllable Backspace clears pending without spurious delete and preserves prior commits', () => {
  const committed = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: () => {},
  });

  engine.handleBeforeOrInput('insertText', 'ㅎ', 'ㅎ');
  engine.handleBeforeOrInput('insertReplacementText', '하', '하');
  engine.handleBeforeOrInput('insertReplacementText', '한', '한');
  const back1 = engine.handleBeforeOrInput('deleteContentBackward', null, '하');
  assert.equal(back1.handled, true);
  assert.equal(engine.getPending(), '하');

  const back2 = engine.handleBeforeOrInput('deleteContentBackward', null, '');
  assert.equal(back2.handled, true);
  assert.equal(back2.shouldClearTextarea, true);
  assert.equal(engine.getPending(), '');
  assert.equal(committed.length, 0);
});

test('Space, punctuation, ASCII switch, and blur flush pending Hangul in order', () => {
  const committed = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: () => {},
  });

  engine.handleBeforeOrInput('insertText', '가', '가');
  const sp = engine.handleBeforeOrInput('insertText', ' ', '가 ');
  assert.equal(sp.handled, true);
  assert.equal(sp.shouldClearTextarea, true);
  assert.equal(committed.join(''), '가 ');

  engine.handleBeforeOrInput('insertText', '나', '나');
  const ascii = engine.handleBeforeOrInput('insertText', 'a', '나a');
  assert.equal(ascii.handled, true);
  assert.equal(committed.join(''), '가 나a');

  engine.handleBeforeOrInput('insertText', '다', '다');
  engine.flush();
  assert.equal(committed.join(''), '가 나a다');
});

test('native composition lifecycle swallows isComposing keydown and commits NFC synchronously', () => {
  const committed = [];
  const preedits = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: (p) => preedits.push(p),
  });

  engine.handleCompositionStart();
  assert.equal(engine.isInNativeComposition(), true);
  assert.equal(
    engine.handleKeyDown({
      key: 'a',
      keyCode: 65,
      isComposing: true,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    }),
    'swallow-for-ime'
  );
  engine.handleCompositionUpdate('한');
  assert.equal(preedits.at(-1), '한');

  // NFD input normalized to NFC on commit
  const nfdHan = '한'.normalize('NFD');
  engine.handleCompositionEnd(nfdHan);
  assert.equal(engine.isInNativeComposition(), false);
  assert.equal(committed.length, 1);
  assert.equal(committed[0], '한');
  assert.equal(preedits.at(-1), '');
});

test('NFD textarea values compose into whole syllables instead of loose jamo', () => {
  const committed = [];
  const preedits = [];
  const engine = createMacWebKitImeEngine({
    onCommit: (t) => committed.push(t),
    onPreeditChange: (p) => preedits.push(p),
  });
  const steps = [
    ['insertText', 'ㅎ', 'ㅎ'],
    ['insertReplacementText', '하', '하'],
    ['insertReplacementText', '한', '한'],
    ['insertText', 'ㄱ', '한ㄱ'],
    ['insertReplacementText', '그', '한그'],
    ['insertReplacementText', '글', '한글'],
  ];
  for (const [inputType, data, value] of steps) {
    engine.handleBeforeOrInput(inputType, data.normalize('NFD'), value.normalize('NFD'));
  }
  assert.deepEqual(committed, ['한']);
  assert.equal(engine.getPending(), '글');

  engine.handleBeforeOrInput('deleteContentBackward', null, '한그'.normalize('NFD'));
  assert.equal(engine.getPending(), '그');
  engine.flush();
  assert.deepEqual(committed, ['한', '그']);
  assert.deepEqual(preedits, ['ㅎ', '하', '한', 'ㄱ', '그', '글', '그', '']);
});

test('isMacWebKit accepts only WebKit engines on macOS', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  assert.equal(isMacWebKit(mac), true);
  assert.equal(isMacWebKit(`${mac} Version/17.4 Safari/605.1.15`), true);
  assert.equal(isMacWebKit(`${mac} Chrome/126.0.0.0 Safari/537.36`), false);
  assert.equal(isMacWebKit(`${mac} QtWebEngine/6.8.0 Chrome/122.0.0.0 Safari/537.36`), false);
  assert.equal(isMacWebKit(`${mac} Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0`), false);
  assert.equal(
    isMacWebKit('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0'),
    false
  );
  assert.equal(
    isMacWebKit('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'),
    false
  );
});

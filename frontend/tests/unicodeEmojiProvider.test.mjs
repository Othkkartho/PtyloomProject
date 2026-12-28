import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emojiCharProperties,
  emojiWcwidth,
} from '../src/utils/unicodeEmojiProvider.ts';

test('emojiWcwidth reports width 2 for color emoji and CJK, 0 for ZWJ/VS16/skin tones', () => {
  assert.equal(emojiWcwidth(0x1f680), 2); // rocket
  assert.equal(emojiWcwidth(0xac00), 2); // 가
  assert.equal(emojiWcwidth(0x200d), 0); // ZWJ
  assert.equal(emojiWcwidth(0xfe0f), 0); // VS16
  assert.equal(emojiWcwidth(0x1f3fd), 0); // medium skin tone
  assert.equal(emojiWcwidth(0x41), 1); // 'A'
});

test('emojiCharProperties packs join bits for ZWJ sequences and flag pairs', () => {
  const prevMan = emojiCharProperties(0x1f468, 0);
  assert.equal((prevMan >> 1) & 3, 2);
  const zwj = emojiCharProperties(0x200d, prevMan);
  assert.equal(zwj & 1, 1); // shouldJoin
  const joinedTech = emojiCharProperties(0x1f4bb, zwj);
  assert.equal(joinedTech & 1, 1); // joins into preceding emoji

  const riK = emojiCharProperties(0x1f1f0, 0);
  const riR = emojiCharProperties(0x1f1f7, riK);
  assert.equal(riK & 1, 0);
  assert.equal(riR & 1, 1); // flag pair joins
});

test('NFD Hangul jungseong and jongseong join into choseong as zero-width combining marks', () => {
  assert.equal(emojiWcwidth(0x1112), 2); // ᄒ (choseong)
  assert.equal(emojiWcwidth(0x1161), 0); // ᅡ (jungseong)
  assert.equal(emojiWcwidth(0x11ab), 0); // ᆫ (jongseong)

  const cho = emojiCharProperties(0x1112, 0);
  const jung = emojiCharProperties(0x1161, cho);
  const jong = emojiCharProperties(0x11ab, jung);
  assert.equal(cho & 1, 0);
  assert.equal(jung & 1, 1);
  assert.equal(jong & 1, 1);
});

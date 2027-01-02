import test from 'node:test';
import assert from 'node:assert/strict';
import { ENCODING_OPTIONS, splitEncodingOptions } from '../src/constants/encodings.ts';

const values = (options) => options.map((opt) => opt.value);

test('primary encodings are UTF-8 and the language default', () => {
  assert.deepEqual(values(splitEncodingOptions('ko').primary), ['utf-8', 'euc-kr']);
  assert.deepEqual(values(splitEncodingOptions('en').primary), ['utf-8', 'windows-1252']);
});

test('the active encoding is promoted to primary once', () => {
  assert.deepEqual(values(splitEncodingOptions('ko', 'gbk').primary), ['utf-8', 'euc-kr', 'gbk']);
  assert.deepEqual(values(splitEncodingOptions('ko', 'euc-kr').primary), ['utf-8', 'euc-kr']);
});

test('primary and more cover every encoding without overlap', () => {
  for (const current of [undefined, 'utf-8', 'big5']) {
    const { primary, more } = splitEncodingOptions('en', current);
    assert.deepEqual(
      [...values(primary), ...values(more)].sort(),
      values(ENCODING_OPTIONS).sort()
    );
  }
});

test('an unknown active encoding stays selectable', () => {
  const { primary, more } = splitEncodingOptions('en', 'utf-16le');
  assert.equal(primary.at(-1).labelEn, 'UTF-16LE');
  assert.equal(more.length, ENCODING_OPTIONS.length - 2);
});

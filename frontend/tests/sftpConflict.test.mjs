import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateUniqueFileName,
  hasDuplicateEntryName,
} from '../src/utils/sftpConflict.ts';

test('hasDuplicateEntryName checks exact entry name presence', () => {
  const existing = new Set(['report.txt', '.env', 'README']);
  assert.equal(hasDuplicateEntryName('report.txt', existing), true);
  assert.equal(hasDuplicateEntryName('other.txt', existing), false);
});

test('generateUniqueFileName appends (1), (2), ... before extension or at end for extensionless/dotfiles', () => {
  assert.equal(
    generateUniqueFileName('report.txt', new Set(['report.txt'])),
    'report (1).txt'
  );
  assert.equal(
    generateUniqueFileName(
      'report.txt',
      new Set(['report.txt', 'report (1).txt', 'report (2).txt'])
    ),
    'report (3).txt'
  );
  assert.equal(
    generateUniqueFileName('README', new Set(['README', 'README (1)'])),
    'README (2)'
  );
  assert.equal(
    generateUniqueFileName('.env', new Set(['.env'])),
    '.env (1)'
  );
  assert.equal(
    generateUniqueFileName('archive.tar.gz', new Set(['archive.tar.gz'])),
    'archive.tar (1).gz'
  );
});

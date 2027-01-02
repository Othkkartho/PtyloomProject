import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatReleaseNotes } from '../src/utils/releaseNotesFormatter.ts';

test('localizes section names in both directions and merges equal sections', () => {
  const english = '## [0.12.1] - 2027-01-02\n### Added\n- A\n### Features\n- B\n### Fixed\n- C';
  assert.deepEqual(formatReleaseNotes(english, 'ko').sections, [
    { title: '기능 추가', items: ['A', 'B'] },
    { title: '버그 수정', items: ['C'] },
  ]);
  const korean = '### 기능 추가\n- 가\n### 🚀 기능 개선\n- 나\n### 버그 수정\n- 다';
  assert.deepEqual(
    formatReleaseNotes(korean, 'en').sections.map((s) => s.title),
    ['New Features', 'Improvements', 'Bug Fixes']
  );
  assert.equal(formatReleaseNotes('### Known Issues\n- X', 'ko').sections[0].title, 'Known Issues');
});

test('picks the language block from comment markers or headings', () => {
  const markers =
    'intro\n<!-- lang:ko -->\n### Added\n- 한글\n<!-- lang:en -->\n### Added\n- English\n<!-- /lang -->\n- outside';
  assert.deepEqual(formatReleaseNotes(markers, 'ko').sections, [{ title: '기능 추가', items: ['한글'] }]);
  assert.deepEqual(formatReleaseNotes(markers, 'en').sections, [
    { title: 'New Features', items: ['English'] },
  ]);

  const headings = '## 한국어\r\n### Fixed\r\n- 수정함\r\n## English\r\n### Fixed\r\n- Repaired\r\n';
  assert.deepEqual(formatReleaseNotes(headings, 'ko').sections[0].items, ['수정함']);
  assert.deepEqual(formatReleaseNotes(headings, 'en').sections[0].items, ['Repaired']);

  const koreanOnly = '<!-- lang:ko -->\n- 한글';
  assert.deepEqual(formatReleaseNotes(koreanOnly, 'en').sections[0].items, ['한글']);
});

test('strips boilerplate, links, commit hashes, comments and code blocks', () => {
  const raw = [
    '<!-- generated -->',
    '### Added',
    '- **Sync (`inputSync.ts`, `ptyloom-core/src`)**: sends [all keys](https://example.com) (`Ctrl+C`)',
    '  - nested detail',
    '- Fix paste ([1a2b3c4](https://github.com/o/r/commit/1a2b3c4)) 51cf2325',
    '- Handle 1234567 items by @someone in https://github.com/o/r/pull/3',
    '- Wrapped',
    '  line',
    '```',
    '- code',
    '```',
    '---',
    '## 실행 방법',
    '- **Windows**: run it',
    '### macOS',
    '- drag it',
    '## How to Run',
    '- run',
    '**Full Changelog**: https://github.com/o/r/compare/a...b',
  ].join('\n');
  const result = formatReleaseNotes(raw, 'en');
  assert.deepEqual(result.sections, [
    {
      title: 'New Features',
      items: [
        'Sync: sends all keys (Ctrl+C)',
        'Fix paste',
        'Handle 1234567 items',
        'Wrapped line',
      ],
    },
  ]);
  assert.equal(result.raw, raw);
});

test('handles plain text, empty notes and overlong items', () => {
  assert.deepEqual(formatReleaseNotes('Ptyloom v1 release.', 'ko').sections, [
    { title: '변경 사항', items: ['Ptyloom v1 release.'] },
  ]);
  assert.deepEqual(formatReleaseNotes('', 'en').sections, []);
  const [item] = formatReleaseNotes(`- ${'word '.repeat(100)}`, 'en').sections[0].items;
  assert.ok(item.length <= 221 && item.endsWith('word…'));
});

test('the 0.12.1 changelog has matching Korean and English notes', () => {
  const changelog = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
  const section = changelog.split(/^## \[/m).find((part) => part.startsWith('0.12.1]'));
  const ko = formatReleaseNotes(section, 'ko').sections;
  const en = formatReleaseNotes(section, 'en').sections;
  assert.deepEqual(ko.map((s) => s.title), ['기능 추가', '기능 개선', '버그 수정', '제거']);
  assert.deepEqual(en.map((s) => s.title), ['New Features', 'Improvements', 'Bug Fixes', 'Removed']);
  assert.deepEqual(ko.map((s) => s.items.length), en.map((s) => s.items.length));
  assert.ok(en.every((s) => s.items.every((i) => !/[가-힣`]|\*\*/.test(i))));
});

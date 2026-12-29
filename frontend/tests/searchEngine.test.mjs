import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchEngineUrl } from '../src/utils/searchEngine.ts';

test('buildSearchEngineUrl encodes query and rejects unsafe schemes', () => {
  assert.equal(
    buildSearchEngineUrl('https://www.google.com/search?q={query}', 'rust tokio & ssh'),
    'https://www.google.com/search?q=rust%20tokio%20%26%20ssh'
  );
  assert.equal(
    buildSearchEngineUrl('https://duckduckgo.com/?q=%s', 'ipv6 ::1'),
    'https://duckduckgo.com/?q=ipv6%20%3A%3A1'
  );
  assert.equal(buildSearchEngineUrl('javascript:alert({query})', 'x'), null);
  assert.equal(buildSearchEngineUrl('https://example.com/?q={query}', '   '), null);
});

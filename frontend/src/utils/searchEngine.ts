export interface SearchEnginePreset {
  id: string;
  label: string;
  template: string;
}

export const SEARCH_ENGINE_PRESETS: SearchEnginePreset[] = [
  { id: 'google', label: 'Google', template: 'https://www.google.com/search?q={query}' },
  { id: 'bing', label: 'Bing', template: 'https://www.bing.com/search?q={query}' },
  { id: 'duckduckgo', label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={query}' },
  { id: 'naver', label: 'Naver', template: 'https://search.naver.com/search.naver?query={query}' },
  { id: 'github', label: 'GitHub', template: 'https://github.com/search?q={query}' },
  { id: 'stackoverflow', label: 'Stack Overflow', template: 'https://stackoverflow.com/search?q={query}' },
];

export const DEFAULT_SEARCH_ENGINE_URL = SEARCH_ENGINE_PRESETS[0].template;

export function buildSearchEngineUrl(
  template: string | undefined,
  selectedText: string
): string | null {
  const query = selectedText.trim();
  if (!query) return null;
  const rawTemplate = (template ?? '').trim() || DEFAULT_SEARCH_ENGINE_URL;
  const encoded = encodeURIComponent(query);

  let resolved: string;
  if (rawTemplate.includes('{query}')) {
    resolved = rawTemplate.replaceAll('{query}', encoded);
  } else if (rawTemplate.includes('%s')) {
    resolved = rawTemplate.replaceAll('%s', encoded);
  } else {
    resolved = `${rawTemplate}${encoded}`;
  }

  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

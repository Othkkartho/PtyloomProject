import type { AppLanguage } from '../types';

export interface ReleaseNotesSection {
  title: string;
  items: string[];
}

export interface FormattedReleaseNotes {
  sections: ReleaseNotesSection[];
  raw: string;
}

const MAX_ITEM_LENGTH = 220;

const SECTION_TITLES: ReadonlyArray<{
  en: string;
  ko: string;
  aliases: readonly string[];
}> = [
  {
    en: 'New Features',
    ko: '기능 추가',
    aliases: ['added', 'features', 'feature', 'new', '추가', '새 기능', '새로운 기능', '신규 기능'],
  },
  {
    en: 'Improvements',
    ko: '기능 개선',
    aliases: ['changed', 'improved', 'improvement', 'enhancements', 'performance', '변경', '개선'],
  },
  {
    en: 'Bug Fixes',
    ko: '버그 수정',
    aliases: ['fixed', 'fixes', 'bug fix', 'bugfixes', '수정', '오류 수정', '문제 해결'],
  },
  { en: 'Removed', ko: '제거', aliases: ['제거된 기능', '삭제'] },
  { en: 'Deprecated', ko: '지원 중단 예정', aliases: ['지원 중단'] },
  { en: 'Security', ko: '보안', aliases: ['보안 수정'] },
  {
    en: 'Changes',
    ko: '변경 사항',
    aliases: ["what's changed", 'whats changed', 'highlights', 'release highlights', '주요 변경 사항'],
  },
];

const BOILERPLATE_HEADING =
  /^(실행 방법|설치 방법|오픈소스 라이선스|how to (run|install)|installation|open[- ]source licen[sc]es|full changelog|new contributors)/i;
const VERSION_HEADING = /^(ptyloom\s+)?\[?v?\d+\.\d+\.\d+/i;
const LANGUAGE_MARKER = /<!--\s*(\/?)lang(?::\s*(ko|en))?\s*-->/gi;
const LANGUAGE_HEADING = /^#{1,3}[ \t]+(한국어|korean|english|영어)[ \t]*$/gim;
/** Requires a letter and a digit, so plain words and numbers are kept. */
const COMMIT_HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g;

/** Returns the block written in `lang`, the other language if only that exists, or all text. */
function selectLanguageBlock(text: string, lang: AppLanguage): string {
  const blocks = new Map<AppLanguage, string>();
  const collect = (
    matches: RegExpMatchArray[],
    getLanguage: (match: RegExpMatchArray) => AppLanguage | null
  ) => {
    matches.forEach((match, i) => {
      const blockLang = getLanguage(match);
      if (!blockLang) return;
      const block = text.slice(match.index! + match[0].length, matches[i + 1]?.index);
      blocks.set(blockLang, `${blocks.get(blockLang) ?? ''}\n${block}`);
    });
  };

  collect([...text.matchAll(LANGUAGE_MARKER)], (m) =>
    m[1] || !m[2] ? null : (m[2].toLowerCase() as AppLanguage)
  );
  if (blocks.size === 0) {
    collect([...text.matchAll(LANGUAGE_HEADING)], (m) =>
      /^(한국어|korean)$/i.test(m[1]) ? 'ko' : 'en'
    );
  }
  return blocks.get(lang) ?? [...blocks.values()][0] ?? text;
}

function isFileReference(code: string): boolean {
  return /\.[a-z]{1,5}$/i.test(code) || /\w\/\w/.test(code);
}

function cleanInline(text: string): string {
  return (
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
      .replace(/\s+by @[\w-]+(\[bot\])?\s+in\s+\S+/gi, '')
      .replace(/<?https?:\/\/[^\s)>]+>?/g, '')
      // Source file lists such as (`ssh.rs`, `App.tsx`); key names in parentheses are kept.
      .replace(/\s*\(((?:\s*`[^`]+`\s*,?)+)\)/g, (match, list: string) =>
        [...list.matchAll(/`([^`]+)`/g)].some((m) => isFileReference(m[1])) ? '' : match
      )
      .replace(COMMIT_HASH, '')
      .replace(/\(\s*[,;]*\s*\)|\[\s*\]/g, '')
      .replace(/\*\*|__(?=\S)|(?<=\S)__|`/g, '')
      .replace(/\s+([.,:;])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s:\-–]+|[\s:\-–]+$/g, '')
  );
}

function shorten(text: string): string {
  if (text.length <= MAX_ITEM_LENGTH) return text;
  const head = text.slice(0, MAX_ITEM_LENGTH);
  const sentenceEnd = head.lastIndexOf('. ');
  if (sentenceEnd > MAX_ITEM_LENGTH / 3) return head.slice(0, sentenceEnd + 1);
  const wordEnd = head.lastIndexOf(' ');
  return `${head.slice(0, wordEnd > 0 ? wordEnd : undefined).trimEnd()}…`;
}

function localizeTitle(title: string, lang: AppLanguage): string {
  const key = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]/gu, '')
    .trim();
  const known = SECTION_TITLES.find(
    (s) => s.en.toLowerCase() === key || s.ko === key || s.aliases.includes(key)
  );
  return known ? known[lang] : title;
}

/** Turns the Markdown body of a GitHub release into short localized bullet lists. */
export function formatReleaseNotes(raw: string, lang: AppLanguage): FormattedReleaseNotes {
  const text = selectLanguageBlock(raw.replace(/\r\n?/g, '\n'), lang)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[^\n]*$/gm, '');

  const defaultTitle = localizeTitle('Changes', lang);
  const collected = new Map<string, string[]>();
  const paragraphs: string[] = [];
  let title = defaultTitle;
  let skipLevel = 0;
  let openItems: string[] | null = null;

  for (const line of text.split('\n')) {
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      openItems = null;
      const level = heading[1].length;
      if (skipLevel > 0 && level > skipLevel) continue;
      const name = cleanInline(heading[2]);
      skipLevel = BOILERPLATE_HEADING.test(name) ? level : 0;
      title =
        !name || VERSION_HEADING.test(heading[2]) ? defaultTitle : localizeTitle(name, lang);
      continue;
    }
    if (skipLevel > 0) continue;
    if (!line.trim() || /^ {0,3}([-*_])( *\1){2,} *$/.test(line)) {
      openItems = null;
      continue;
    }

    const bullet = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      // Nested bullets are details, which stay available in the original notes.
      openItems = null;
      if (bullet[1].length >= 2) continue;
      openItems = collected.get(title) ?? [];
      collected.set(title, openItems);
      openItems.push(bullet[2]);
    } else if (openItems && /^\s/.test(line)) {
      openItems[openItems.length - 1] += ` ${line.trim()}`;
    } else {
      openItems = null;
      if (!/full changelog/i.test(line)) paragraphs.push(line);
    }
  }

  const toItems = (lines: string[]) => lines.map(cleanInline).filter(Boolean).map(shorten);
  const sections = [...collected]
    .map(([name, lines]) => ({ title: name, items: toItems(lines) }))
    .filter((section) => section.items.length > 0);
  if (sections.length === 0) {
    const items = toItems(paragraphs);
    if (items.length > 0) sections.push({ title: defaultTitle, items });
  }
  return { sections, raw };
}

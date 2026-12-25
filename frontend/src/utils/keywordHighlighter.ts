import type { HighlightRule } from '../types/index.ts';

export interface CompiledHighlightRule {
  id: string;
  regex: RegExp;
  foreground?: string;
  background?: string;
}

export interface KeywordMatchRange {
  ruleId: string;
  startCol: number;
  width: number;
  foreground?: string;
  background?: string;
}

export function normalizeHexColor(raw: string | undefined): string | undefined {
  const s = (raw ?? '').trim();
  if (!s) return undefined;
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return undefined;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compileHighlightRules(rules: HighlightRule[] | undefined): CompiledHighlightRule[] {
  if (!rules || rules.length === 0) return [];
  const compiled: CompiledHighlightRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const kw = rule.keyword.trim();
    if (!kw) continue;
    const fg = normalizeHexColor(rule.foreground);
    const bg = normalizeHexColor(rule.background);
    if (!fg && !bg) continue;
    const flags = rule.case_sensitive ? 'g' : 'gi';
    const source = rule.is_regex ? kw : escapeRegExp(kw);
    try {
      const regex = new RegExp(source, flags);
      compiled.push({ id: rule.id, regex, foreground: fg, background: bg });
    } catch {
      // Ignore invalid regex patterns safely
    }
  }
  return compiled;
}

function isWideCharCode(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33bf) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  );
}

function stringIndexToColumn(text: string, targetIdx: number): number {
  let col = 0;
  for (let i = 0; i < targetIdx && i < text.length; ) {
    const cp = text.codePointAt(i) ?? 0;
    col += isWideCharCode(cp) ? 2 : 1;
    i += cp > 0xffff ? 2 : 1;
  }
  return col;
}

function sliceCellWidth(text: string, startIdx: number, endIdx: number): number {
  let width = 0;
  for (let i = startIdx; i < endIdx && i < text.length; ) {
    const cp = text.codePointAt(i) ?? 0;
    width += isWideCharCode(cp) ? 2 : 1;
    i += cp > 0xffff ? 2 : 1;
  }
  return width;
}

export function findKeywordMatchesInLine(
  lineText: string,
  compiledRules: CompiledHighlightRule[],
  maxMatches = 64
): KeywordMatchRange[] {
  if (!lineText || compiledRules.length === 0) return [];
  const candidates: KeywordMatchRange[] = [];
  for (const rule of compiledRules) {
    rule.regex.lastIndex = 0;
    let guard = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(lineText)) !== null && guard < maxMatches) {
      guard += 1;
      const text = match[0];
      if (!text) {
        rule.regex.lastIndex += 1;
        continue;
      }
      const startCol = stringIndexToColumn(lineText, match.index);
      const width = sliceCellWidth(lineText, match.index, match.index + text.length);
      if (width > 0) {
        candidates.push({
          ruleId: rule.id,
          startCol,
          width,
          foreground: rule.foreground,
          background: rule.background,
        });
      }
      if (candidates.length >= maxMatches * 2) break;
    }
  }
  if (candidates.length <= 1) return candidates;
  candidates.sort((a, b) => a.startCol - b.startCol || b.width - a.width);
  const nonOverlapping: KeywordMatchRange[] = [];
  let cursorEnd = -1;
  for (const item of candidates) {
    if (item.startCol >= cursorEnd) {
      nonOverlapping.push(item);
      cursorEnd = item.startCol + item.width;
      if (nonOverlapping.length >= maxMatches) break;
    }
  }
  return nonOverlapping;
}

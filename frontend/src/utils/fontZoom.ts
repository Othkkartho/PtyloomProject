export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 48;
export const DEFAULT_FONT_SIZE = 14;

export type FontZoomAction = 'increase' | 'decrease' | 'reset';

export function computeNextFontSize(
  current: number,
  action: FontZoomAction
): number {
  const safe = Number.isFinite(current) ? Math.round(current) : DEFAULT_FONT_SIZE;
  if (action === 'reset') return DEFAULT_FONT_SIZE;
  if (action === 'increase') return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, safe + 1));
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, safe - 1));
}

export function classifyFontZoomKeyEvent(
  e: {
    key: string;
    code?: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
  },
  isMac = false
): FontZoomAction | null {
  if (e.altKey) return null;
  const primary = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!primary) return null;

  const key = e.key;
  const code = e.code ?? '';

  if (key === '+' || key === '=' || code === 'NumpadAdd') {
    return 'increase';
  }
  if (key === '-' || key === '_' || code === 'NumpadSubtract') {
    return 'decrease';
  }
  if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
    return 'reset';
  }
  return null;
}

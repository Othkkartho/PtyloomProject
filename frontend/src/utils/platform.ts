export function isMacPlatform(platformStr?: string): boolean {
  const raw =
    platformStr ??
    (typeof navigator !== 'undefined'
      ? `${navigator.platform || ''} ${navigator.userAgent || ''}`
      : '');
  return /mac|iphone|ipad|ipod/i.test(raw);
}

export function isPrimaryModifier(
  e: { ctrlKey: boolean; metaKey: boolean },
  isMac = isMacPlatform()
): boolean {
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

export function formatShortcutLabel(
  shortcut: string,
  isMac = isMacPlatform()
): string {
  if (!isMac) return shortcut;
  return shortcut.replace(/\bCtrl\+(?!Tab\b|Shift\+Tab\b|C\b)/gi, 'Cmd+');
}

export function isAppShortcutEvent(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  },
  isMac = isMacPlatform()
): boolean {
  if (e.key === 'F1') return true;
  if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') return true;
  if (!isPrimaryModifier(e, isMac)) return false;

  const upper = e.key.toUpperCase();
  if (e.altKey && !e.shiftKey && upper === 'B') return true;
  if (!e.altKey && !e.shiftKey) {
    if (
      e.key === ',' ||
      e.key === '0' ||
      e.key === '-' ||
      e.key === '=' ||
      e.key === '+' ||
      e.key === '_' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      upper === 'O' ||
      upper === 'W' ||
      upper === 'B' ||
      upper === 'J'
    ) {
      return true;
    }
  }
  if (!e.altKey && e.shiftKey) {
    if (
      e.key === '+' ||
      e.key === '_' ||
      upper === 'T' ||
      upper === 'E' ||
      upper === 'D' ||
      upper === 'B' ||
      upper === 'M' ||
      upper === 'S' ||
      upper === 'F'
    ) {
      return true;
    }
  }
  return false;
}

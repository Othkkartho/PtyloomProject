import type { FullscreenMode } from '../types';
import { DEFAULT_SHORTCUTS_MAP, matchesShortcut } from './keybindings.ts';

/** Toggling the active mode leaves fullscreen; any other target switches to it directly. */
export function resolveFullscreenMode(
  current: FullscreenMode,
  target: Exclude<FullscreenMode, 'none'>
): FullscreenMode {
  return current === target ? 'none' : target;
}

export function isMacPlatform(platformStr?: string): boolean {
  const raw =
    platformStr ??
    (typeof navigator !== 'undefined'
      ? `${navigator.platform || ''} ${navigator.userAgent || ''}`
      : '');
  return /mac|iphone|ipad|ipod/i.test(raw);
}

/** True only for WebKit on macOS (Safari, WKWebView), not for Blink such as Qt WebEngine. */
export function isMacWebKit(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  return (
    /Macintosh/.test(ua) &&
    /AppleWebKit/.test(ua) &&
    !/Chrome|Chromium|CriOS|Edg|OPR|QtWebEngine/.test(ua)
  );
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

/** Font zoom and split navigation keys, which work regardless of the shortcut settings. */
function isFixedAppKey(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  },
  isMac: boolean
): boolean {
  if (e.altKey || !isPrimaryModifier(e, isMac)) return false;
  if (e.key === '+' || e.key === '_') return true;
  return !e.shiftKey && (['0', '-', '='].includes(e.key) || e.key.startsWith('Arrow'));
}

/**
 * True for keys the app handles itself, which the terminal must not send to the shell.
 * Without `shortcuts` the default bindings apply. With them, a cleared or changed default
 * binding goes to the shell again.
 */
export function isAppShortcutEvent(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  },
  isMacOrShortcuts?: boolean | Record<string, string>,
  maybeIsMac?: boolean
): boolean {
  const shortcuts =
    typeof isMacOrShortcuts === 'object' && isMacOrShortcuts !== null
      ? isMacOrShortcuts
      : undefined;
  const isMac =
    typeof isMacOrShortcuts === 'boolean'
      ? isMacOrShortcuts
      : maybeIsMac ?? isMacPlatform();

  if (shortcuts) {
    for (const [id, binding] of Object.entries({ ...DEFAULT_SHORTCUTS_MAP, ...shortcuts })) {
      // With nothing selected, copy does nothing and its keys (e.g. Ctrl+C) belong to the shell.
      if (id !== 'terminal_copy' && matchesShortcut(e, binding, isMac)) {
        return true;
      }
    }
    return isFixedAppKey(e, isMac);
  }

  if (e.key === 'F1') return true;
  if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') return true;
  // Alt+Enter and Alt+Shift+Enter toggle the two fullscreen modes.
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter') return true;
  if (isFixedAppKey(e, isMac)) return true;
  if (!isPrimaryModifier(e, isMac)) return false;

  const upper = e.key.toUpperCase();
  if (e.altKey && !e.shiftKey && upper === 'B') return true;
  if (!e.altKey && !e.shiftKey) {
    if (
      e.key === ',' ||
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
      upper === 'T' ||
      upper === 'E' ||
      upper === 'D' ||
      upper === 'B' ||
      upper === 'M' ||
      upper === 'S' ||
      upper === 'F' ||
      upper === 'Q'
    ) {
      return true;
    }
  }
  return false;
}

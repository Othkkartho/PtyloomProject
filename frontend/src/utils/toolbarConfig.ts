export interface ToolbarButtonMeta {
  id: string;
  labelKey: string;
}

export const TOOLBAR_BUTTON_CATALOG: ToolbarButtonMeta[] = [
  { id: 'new_local', labelKey: 'toolbarBtnNewLocal' },
  { id: 'session_manager', labelKey: 'toolbarBtnSessionManager' },
  { id: 'quick_connect', labelKey: 'toolbarBtnQuickConnect' },
  { id: 'disconnect', labelKey: 'toolbarBtnDisconnect' },
  { id: 'reconnect', labelKey: 'toolbarBtnReconnect' },
  { id: 'open_sftp', labelKey: 'toolbarBtnOpenSftp' },
  { id: 'search', labelKey: 'toolbarBtnSearch' },
  { id: 'encoding', labelKey: 'toolbarBtnEncoding' },
  { id: 'appearance', labelKey: 'toolbarBtnAppearance' },
  { id: 'layout_toggles', labelKey: 'toolbarBtnLayoutToggles' },
  { id: 'fullscreen', labelKey: 'toolbarBtnFullscreen' },
  { id: 'settings', labelKey: 'toolbarBtnSettings' },
  { id: 'manual', labelKey: 'toolbarBtnManual' },
  { id: 'about', labelKey: 'toolbarBtnAbout' },
];

export const LEGACY_V0110_DEFAULT_TOOLBAR_BUTTONS: string[] = [
  'session_manager',
  'quick_connect',
  'new_local',
  'open_sftp',
  'layout_toggles',
  'fullscreen',
  'settings',
  'manual',
  'about',
];

export const DEFAULT_TOOLBAR_BUTTONS: string[] = [
  'new_local',
  'session_manager',
  'quick_connect',
  'disconnect',
  'reconnect',
  'open_sftp',
  'search',
  'encoding',
  'appearance',
  'layout_toggles',
  'fullscreen',
  'settings',
];

const VALID_IDS = new Set(TOOLBAR_BUTTON_CATALOG.map((b) => b.id));

export function resolveVisibleToolbarButtons(configured: string[] | undefined): string[] {
  if (!configured) return [...DEFAULT_TOOLBAR_BUTTONS];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of configured) {
    if (VALID_IDS.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function isLegacyDefaultToolbar(configured: string[] | undefined): boolean {
  if (!configured || configured.length !== LEGACY_V0110_DEFAULT_TOOLBAR_BUTTONS.length) {
    return false;
  }
  return configured.every((id, idx) => id === LEGACY_V0110_DEFAULT_TOOLBAR_BUTTONS[idx]);
}

export function toggleToolbarButton(
  configured: string[] | undefined,
  buttonId: string
): string[] {
  const current = resolveVisibleToolbarButtons(configured);
  if (!VALID_IDS.has(buttonId)) return current;
  if (current.includes(buttonId)) {
    return current.filter((id) => id !== buttonId);
  }
  return [...current, buttonId];
}

export function moveToolbarButton(
  configured: string[] | undefined,
  buttonId: string,
  direction: -1 | 1
): string[] {
  const current = resolveVisibleToolbarButtons(configured);
  const idx = current.indexOf(buttonId);
  if (idx === -1) return current;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= current.length) return current;
  const next = [...current];
  const [item] = next.splice(idx, 1);
  next.splice(targetIdx, 0, item);
  return next;
}

export interface ToolbarButtonMeta {
  id: string;
  labelKey: string;
}

export const TOOLBAR_BUTTON_CATALOG: ToolbarButtonMeta[] = [
  { id: 'session_manager', labelKey: 'toolbarBtnSessionManager' },
  { id: 'quick_connect', labelKey: 'toolbarBtnQuickConnect' },
  { id: 'new_local', labelKey: 'toolbarBtnNewLocal' },
  { id: 'open_sftp', labelKey: 'toolbarBtnOpenSftp' },
  { id: 'quick_commands', labelKey: 'toolbarBtnQuickCommands' },
  { id: 'layout_toggles', labelKey: 'toolbarBtnLayoutToggles' },
  { id: 'fullscreen', labelKey: 'toolbarBtnFullscreen' },
  { id: 'settings', labelKey: 'toolbarBtnSettings' },
  { id: 'manual', labelKey: 'toolbarBtnManual' },
  { id: 'about', labelKey: 'toolbarBtnAbout' },
];

export const DEFAULT_TOOLBAR_BUTTONS: string[] = TOOLBAR_BUTTON_CATALOG.map((b) => b.id);

const VALID_IDS = new Set(DEFAULT_TOOLBAR_BUTTONS);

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

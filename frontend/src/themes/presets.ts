import type { ITheme } from '@xterm/xterm';
import type { CustomThemeTemplate } from '../types';

export interface ThemePreset {
  id: string;
  name: string;
  isLight?: boolean;
  ui: {
    bgBase: string;
    bgSurface: string;
    bgElevated: string;
    border: string;
    textPrimary: string;
    textMuted: string;
    accent: string;
    accentText: string;
    broadcast: string;
    danger: string;
  };
  xterm: ITheme;
}

export const MAX_CUSTOM_TEMPLATES = 6;

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'github-light',
    name: 'GitHub Light',
    isLight: true,
    ui: {
      bgBase: '#f6f8fa',
      bgSurface: '#ffffff',
      bgElevated: '#ffffff',
      border: '#d0d7de',
      textPrimary: '#1f2328',
      textMuted: '#656d76',
      accent: '#0969da',
      accentText: '#ffffff',
      broadcast: '#bc4c00',
      danger: '#cf222e',
    },
    xterm: {
      background: '#ffffff',
      foreground: '#1f2328',
      cursor: '#0969da',
      selectionBackground: '#ddf4ff',
      black: '#24292f',
      red: '#cf222e',
      green: '#116329',
      yellow: '#4d2d00',
      blue: '#0969da',
      magenta: '#8250df',
      cyan: '#1b7c83',
      white: '#6e7781',
      brightBlack: '#57606a',
      brightRed: '#a40e26',
      brightGreen: '#1a7f37',
      brightYellow: '#633c01',
      brightBlue: '#218bff',
      brightMagenta: '#a475f9',
      brightCyan: '#3192aa',
      brightWhite: '#8c959f',
    },
  },
  {
    id: 'pure-white',
    name: 'Pure White',
    isLight: true,
    ui: {
      bgBase: '#f8fafc',
      bgSurface: '#ffffff',
      bgElevated: '#ffffff',
      border: '#e2e8f0',
      textPrimary: '#111827',
      textMuted: '#64748b',
      accent: '#2563eb',
      accentText: '#ffffff',
      broadcast: '#d97706',
      danger: '#dc2626',
    },
    xterm: {
      background: '#ffffff',
      foreground: '#111827',
      cursor: '#111827',
      selectionBackground: '#dbeafe',
      black: '#1e293b',
      red: '#dc2626',
      green: '#16a34a',
      yellow: '#ca8a04',
      blue: '#2563eb',
      magenta: '#9333ea',
      cyan: '#0891b2',
      white: '#64748b',
      brightBlack: '#475569',
      brightRed: '#ef4444',
      brightGreen: '#22c55e',
      brightYellow: '#eab308',
      brightBlue: '#3b82f6',
      brightMagenta: '#a855f7',
      brightCyan: '#06b6d4',
      brightWhite: '#94a3b8',
    },
  },
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    isLight: true,
    ui: {
      bgBase: '#eff1f5',
      bgSurface: '#e6e9ef',
      bgElevated: '#ffffff',
      border: '#ccd0da',
      textPrimary: '#4c4f69',
      textMuted: '#6c6f85',
      accent: '#1e66f5',
      accentText: '#ffffff',
      broadcast: '#fe640b',
      danger: '#d20f39',
    },
    xterm: {
      background: '#eff1f5',
      foreground: '#4c4f69',
      cursor: '#dc8a78',
      selectionBackground: '#acb0be',
      black: '#5c5f77',
      red: '#d20f39',
      green: '#40a02b',
      yellow: '#df8e1d',
      blue: '#1e66f5',
      magenta: '#8839ef',
      cyan: '#179299',
      white: '#acb0be',
      brightBlack: '#6c6f85',
      brightRed: '#d20f39',
      brightGreen: '#40a02b',
      brightYellow: '#df8e1d',
      brightBlue: '#1e66f5',
      brightMagenta: '#8839ef',
      brightCyan: '#179299',
      brightWhite: '#bcc0cc',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    ui: {
      bgBase: '#16161e',
      bgSurface: '#1a1b26',
      bgElevated: '#1f2335',
      border: '#292e42',
      textPrimary: '#c0caf5',
      textMuted: '#7aa2f7',
      accent: '#7aa2f7',
      accentText: '#15161e',
      broadcast: '#ff9e64',
      danger: '#f7768e',
    },
    xterm: {
      background: '#1a1b26',
      foreground: '#c0caf5',
      cursor: '#c0caf5',
      selectionBackground: '#33467c',
      black: '#15161e',
      red: '#f7768e',
      green: '#9ece6a',
      yellow: '#e0af68',
      blue: '#7aa2f7',
      magenta: '#bb9af7',
      cyan: '#7dcfff',
      white: '#a9b1d6',
      brightBlack: '#414868',
      brightRed: '#f7768e',
      brightGreen: '#9ece6a',
      brightYellow: '#e0af68',
      brightBlue: '#7aa2f7',
      brightMagenta: '#bb9af7',
      brightCyan: '#7dcfff',
      brightWhite: '#c0caf5',
    },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    ui: {
      bgBase: '#191a21',
      bgSurface: '#21222c',
      bgElevated: '#282a36',
      border: '#44475a',
      textPrimary: '#f8f8f2',
      textMuted: '#bd93f9',
      accent: '#bd93f9',
      accentText: '#191a21',
      broadcast: '#ffb86c',
      danger: '#ff5555',
    },
    xterm: {
      background: '#282a36',
      foreground: '#f8f8f2',
      cursor: '#f8f8f2',
      selectionBackground: '#44475a',
      black: '#21222c',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#bd93f9',
      magenta: '#ff79c6',
      cyan: '#8be9fd',
      white: '#f8f8f2',
      brightBlack: '#6272a4',
      brightRed: '#ff6e6e',
      brightGreen: '#69ff94',
      brightYellow: '#ffffa5',
      brightBlue: '#d6acff',
      brightMagenta: '#ff92df',
      brightCyan: '#a4ffff',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    ui: {
      bgBase: '#242933',
      bgSurface: '#2e3440',
      bgElevated: '#3b4252',
      border: '#4c566a',
      textPrimary: '#eceff4',
      textMuted: '#88c0d0',
      accent: '#88c0d0',
      accentText: '#2e3440',
      broadcast: '#d08770',
      danger: '#bf616a',
    },
    xterm: {
      background: '#2e3440',
      foreground: '#d8dee9',
      cursor: '#eceff4',
      selectionBackground: '#4c566a',
      black: '#3b4252',
      red: '#bf616a',
      green: '#a3be8c',
      yellow: '#ebcb8b',
      blue: '#81a1c1',
      magenta: '#b48ead',
      cyan: '#88c0d0',
      white: '#e5e9f0',
      brightBlack: '#4c566a',
      brightRed: '#bf616a',
      brightGreen: '#a3be8c',
      brightYellow: '#ebcb8b',
      brightBlue: '#81a1c1',
      brightMagenta: '#b48ead',
      brightCyan: '#8fbcbb',
      brightWhite: '#eceff4',
    },
  },
];

export function customTemplateToPreset(tpl: CustomThemeTemplate): ThemePreset {
  return {
    id: tpl.id,
    name: tpl.name,
    isLight: tpl.is_light,
    ui: {
      bgBase: tpl.bg_base,
      bgSurface: tpl.bg_surface,
      bgElevated: tpl.bg_elevated,
      border: tpl.border,
      textPrimary: tpl.text_primary,
      textMuted: tpl.text_muted,
      accent: tpl.accent,
      accentText: tpl.is_light ? '#ffffff' : '#11111b',
      broadcast: tpl.is_light ? '#bc4c00' : '#ff9e64',
      danger: tpl.red,
    },
    xterm: {
      background: tpl.background,
      foreground: tpl.foreground,
      cursor: tpl.cursor,
      selectionBackground: tpl.selection_background,
      black: tpl.is_light ? '#24292f' : '#1f2335',
      red: tpl.red,
      green: tpl.green,
      yellow: tpl.yellow,
      blue: tpl.blue,
      magenta: tpl.magenta,
      cyan: tpl.cyan,
      white: tpl.foreground,
      brightBlack: tpl.text_muted,
      brightRed: tpl.red,
      brightGreen: tpl.green,
      brightYellow: tpl.yellow,
      brightBlue: tpl.blue,
      brightMagenta: tpl.magenta,
      brightCyan: tpl.cyan,
      brightWhite: tpl.is_light ? '#1f2328' : '#ffffff',
    },
  };
}

export function presetToCustomTemplate(
  preset: ThemePreset,
  id: string,
  name: string
): CustomThemeTemplate {
  return {
    id,
    name,
    is_light: Boolean(preset.isLight),
    bg_base: preset.ui.bgBase,
    bg_surface: preset.ui.bgSurface,
    bg_elevated: preset.ui.bgElevated,
    border: preset.ui.border,
    text_primary: preset.ui.textPrimary,
    text_muted: preset.ui.textMuted,
    accent: preset.ui.accent,
    background: preset.xterm.background ?? preset.ui.bgElevated,
    foreground: preset.xterm.foreground ?? preset.ui.textPrimary,
    cursor: preset.xterm.cursor ?? preset.ui.accent,
    selection_background:
      preset.xterm.selectionBackground ?? preset.ui.border,
    red: preset.xterm.red ?? '#f7768e',
    green: preset.xterm.green ?? '#9ece6a',
    yellow: preset.xterm.yellow ?? '#e0af68',
    blue: preset.xterm.blue ?? '#7aa2f7',
    magenta: preset.xterm.magenta ?? '#bb9af7',
    cyan: preset.xterm.cyan ?? '#7dcfff',
  };
}

export function getThemePreset(
  themeId: string,
  customThemes: CustomThemeTemplate[] = []
): ThemePreset {
  const custom = customThemes.find((t) => t.id === themeId);
  if (custom) return customTemplateToPreset(custom);

  const builtIn = THEME_PRESETS.find((t) => t.id === themeId);
  if (builtIn) return builtIn;

  // Map legacy v0.3.0 light themes to built-in light presets, others to Tokyo Night
  if (themeId === 'catppuccin-latte-white') {
    return (
      THEME_PRESETS.find((t) => t.id === 'catppuccin-latte') ?? THEME_PRESETS[0]
    );
  }
  if (themeId === 'solarized-light') {
    return THEME_PRESETS[0];
  }
  return THEME_PRESETS.find((t) => t.id === 'tokyo-night') ?? THEME_PRESETS[0];
}

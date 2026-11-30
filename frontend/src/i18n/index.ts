import { useCallback } from 'react';
import { useAppStore } from '../store/useAppStore';
import { translate, type MessageKey } from './messages';

export { translate, type MessageKey };

export function useI18n() {
  const language = useAppStore((s) => s.settings.language);
  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(language, key, params),
    [language]
  );
  return { language, t };
}

/// <reference types="vite/client" />
import type { AppTransport } from './index';
import { TauriTransport } from './tauri';
import { DemoPreviewTransport } from './demoPreview';

export type { AppTransport } from './index';

let cachedTransport: AppTransport | null = null;

export function getTransport(): AppTransport {
  if (cachedTransport) return cachedTransport;
  if (
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'demo'
  ) {
    cachedTransport = new DemoPreviewTransport();
    return cachedTransport;
  }
  cachedTransport = new TauriTransport();
  return cachedTransport;
}

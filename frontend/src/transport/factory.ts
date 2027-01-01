/// <reference types="vite/client" />
import type { AppTransport } from './index';
import { QtTransport } from './qt';
import { DemoPreviewTransport } from './demoPreview';

export type { AppTransport } from './index';

/**
 * The Qt host defines `__ptyloomQtReady` at DocumentCreation, so production builds can only
 * enter the demo preview in a plain browser (e.g. the Playwright E2E suite).
 */
function isDemoPreview(): boolean {
  return (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'demo' &&
    (import.meta.env.DEV || !('__ptyloomQtReady' in window))
  );
}

let cachedTransport: AppTransport | null = null;

export function getTransport(): AppTransport {
  if (cachedTransport) return cachedTransport;
  if (isDemoPreview()) {
    cachedTransport = new DemoPreviewTransport();
    return cachedTransport;
  }
  cachedTransport = new QtTransport();
  return cachedTransport;
}

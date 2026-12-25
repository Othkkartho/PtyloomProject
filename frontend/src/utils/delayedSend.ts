export interface DelayedSendConfigLike {
  paste_delay_enabled?: boolean;
  paste_delay_threshold_bytes?: number;
}

export function measureUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function shouldUseDelayedSend(
  text: string,
  settings: DelayedSendConfigLike
): boolean {
  if (!text) return false;
  if (settings.paste_delay_enabled === false) return false;
  const threshold = Math.max(1, settings.paste_delay_threshold_bytes ?? 256);
  return measureUtf8Bytes(text) >= threshold;
}

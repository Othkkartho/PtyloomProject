export interface AdaptiveSendPlan {
  useDelayed: boolean;
  byteLength: number;
  lineCount: number;
  chunkSize: number;
  chunkDelayMs: number;
  lineDelayMs: number;
}

export function measureUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

/**
 * Automatically selects chunk size and pacing delays based on payload byte size and line count
 * so large or multi-line pastes/broadcasts never drop characters.
 */
export function computeAdaptiveSendPlan(text: string): AdaptiveSendPlan {
  const byteLength = measureUtf8Bytes(text);
  const lineCount = countLines(text);

  if (!text || (byteLength < 256 && lineCount <= 3)) {
    return {
      useDelayed: false,
      byteLength,
      lineCount,
      chunkSize: 0,
      chunkDelayMs: 0,
      lineDelayMs: 0,
    };
  }

  if (byteLength > 32 * 1024) {
    return {
      useDelayed: true,
      byteLength,
      lineCount,
      chunkSize: 512,
      chunkDelayMs: 15,
      lineDelayMs: 20,
    };
  }

  if (byteLength > 4 * 1024) {
    return {
      useDelayed: true,
      byteLength,
      lineCount,
      chunkSize: 256,
      chunkDelayMs: 12,
      lineDelayMs: 15,
    };
  }

  return {
    useDelayed: true,
    byteLength,
    lineCount,
    chunkSize: 128,
    chunkDelayMs: 8,
    lineDelayMs: 12,
  };
}

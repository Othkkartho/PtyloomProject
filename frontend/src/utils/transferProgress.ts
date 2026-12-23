export interface TransferProgressState {
  transferred: number;
  total: number;
  startedAtMs: number;
  updatedAtMs: number;
  bytesPerSec: number;
}

export function createInitialProgress(
  total: number,
  nowMs: number
): TransferProgressState {
  return {
    transferred: 0,
    total: Math.max(0, total),
    startedAtMs: nowMs,
    updatedAtMs: nowMs,
    bytesPerSec: 0,
  };
}

/**
 * Updates transfer progress and calculates smoothed bytes/sec speed.
 */
export function updateTransferProgress(
  prev: TransferProgressState | undefined,
  transferred: number,
  total: number,
  nowMs: number
): TransferProgressState {
  const safeTransferred = Math.max(0, transferred);
  const safeTotal = Math.max(safeTransferred, total);
  if (!prev) {
    return {
      transferred: safeTransferred,
      total: safeTotal,
      startedAtMs: nowMs,
      updatedAtMs: nowMs,
      bytesPerSec: 0,
    };
  }
  const elapsedSec = Math.max(0.001, (nowMs - prev.startedAtMs) / 1000);
  const deltaSec = (nowMs - prev.updatedAtMs) / 1000;
  const deltaBytes = safeTransferred - prev.transferred;
  const avgRate = safeTransferred / elapsedSec;
  let bytesPerSec = avgRate;
  if (deltaSec >= 0.08 && deltaBytes >= 0 && prev.bytesPerSec > 0) {
    const instRate = deltaBytes / deltaSec;
    bytesPerSec = prev.bytesPerSec * 0.45 + instRate * 0.55;
  }
  return {
    transferred: safeTransferred,
    total: safeTotal,
    startedAtMs: prev.startedAtMs,
    updatedAtMs: nowMs,
    bytesPerSec: Number.isFinite(bytesPerSec) ? Math.max(0, bytesPerSec) : 0,
  };
}

export function getProgressPercent(transferred: number, total: number): number {
  if (total <= 0) return transferred > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, (transferred / total) * 100));
}

export function formatTransferBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTransferSpeed(bytesPerSec: number): string {
  return `${formatTransferBytes(bytesPerSec)}/s`;
}

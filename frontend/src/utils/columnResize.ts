export function resizeAdjacentColumns(
  ratios: number[],
  index: number,
  deltaPx: number,
  tableWidthPx: number,
  minPct = 6
): number[] {
  if (index < 0 || index >= ratios.length - 1) return ratios;
  const width = Math.max(1, tableWidthPx);
  const deltaPct = (deltaPx / width) * 100;
  const combined = ratios[index] + ratios[index + 1];
  const effectiveMin = Math.min(minPct, combined / 2);

  const nextLeft = Math.min(
    combined - effectiveMin,
    Math.max(effectiveMin, ratios[index] + deltaPct)
  );
  const nextRight = combined - nextLeft;

  const next = [...ratios];
  next[index] = nextLeft;
  next[index + 1] = nextRight;
  return next;
}

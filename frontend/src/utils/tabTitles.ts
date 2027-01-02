/**
 * Maps tab ids to display titles. The first tab with a title keeps it; later ones get
 * " (1)", " (2)", ... in tab order, skipping numbers that another tab already has as its title.
 */
export function computeDisplayTabTitles(
  tabs: ReadonlyArray<{ id: string; title: string }>
): Map<string, string> {
  const baseTitles = new Set(tabs.map((tab) => tab.title.trim()));
  const lastNumber = new Map<string, number>();
  const result = new Map<string, string>();
  for (const { id, title } of tabs) {
    const base = title.trim();
    const last = lastNumber.get(base);
    if (last === undefined) {
      lastNumber.set(base, 0);
      result.set(id, base);
      continue;
    }
    let number = last + 1;
    while (baseTitles.has(`${base} (${number})`)) number += 1;
    lastNumber.set(base, number);
    result.set(id, `${base} (${number})`);
  }
  return result;
}

export function reorderTabsList<T extends { id: string }>(
  tabs: T[],
  sourceTabId: string,
  targetTabId: string,
  position: 'before' | 'after'
): T[] {
  if (sourceTabId === targetTabId) return tabs;
  const sourceIndex = tabs.findIndex((t) => t.id === sourceTabId);
  const targetIndex = tabs.findIndex((t) => t.id === targetTabId);
  if (sourceIndex === -1 || targetIndex === -1) return tabs;

  const sourceTab = tabs[sourceIndex];
  const remaining = tabs.filter((t) => t.id !== sourceTabId);
  const nextTargetIndex = remaining.findIndex((t) => t.id === targetTabId);
  if (nextTargetIndex === -1) return tabs;

  const insertIndex = position === 'before' ? nextTargetIndex : nextTargetIndex + 1;
  const reordered = [
    ...remaining.slice(0, insertIndex),
    sourceTab,
    ...remaining.slice(insertIndex),
  ];

  const unchanged = reordered.every((tab, idx) => tab.id === tabs[idx]?.id);
  return unchanged ? tabs : reordered;
}

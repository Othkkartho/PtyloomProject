export interface SelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ClickSelectionResult {
  selected: Set<string>;
  anchor: string | null;
}

/**
 * Computes the next multi-selection set and anchor path on a file/folder row click.
 */
export function computeClickSelection(
  orderedPaths: readonly string[],
  currentSelected: ReadonlySet<string>,
  anchorPath: string | null,
  clickedPath: string,
  modifiers: { shiftKey?: boolean; ctrlOrMetaKey?: boolean }
): ClickSelectionResult {
  const { shiftKey = false, ctrlOrMetaKey = false } = modifiers;

  if (shiftKey && anchorPath) {
    const anchorIdx = orderedPaths.indexOf(anchorPath);
    const clickedIdx = orderedPaths.indexOf(clickedPath);
    if (anchorIdx !== -1 && clickedIdx !== -1) {
      const start = Math.min(anchorIdx, clickedIdx);
      const end = Math.max(anchorIdx, clickedIdx);
      const rangePaths = orderedPaths.slice(start, end + 1);
      const next = ctrlOrMetaKey
        ? new Set(currentSelected)
        : new Set<string>();
      for (const p of rangePaths) {
        next.add(p);
      }
      return { selected: next, anchor: anchorPath };
    }
  }

  if (ctrlOrMetaKey) {
    const next = new Set(currentSelected);
    if (next.has(clickedPath)) {
      next.delete(clickedPath);
    } else {
      next.add(clickedPath);
    }
    return { selected: next, anchor: clickedPath };
  }

  return { selected: new Set([clickedPath]), anchor: clickedPath };
}

/**
 * Resolves the active target entries when right-clicking a row:
 * keeps the current multi-selection if the clicked item is already selected,
 * otherwise collapses selection to just the clicked entry.
 */
export function resolveContextMenuTargets<T extends { path: string }>(
  orderedEntries: readonly T[],
  selectedPaths: ReadonlySet<string>,
  clickedEntry: T
): { targets: T[]; nextSelected: Set<string>; nextAnchor: string } {
  if (selectedPaths.has(clickedEntry.path) && selectedPaths.size > 1) {
    const targets = orderedEntries.filter((entry) =>
      selectedPaths.has(entry.path)
    );
    return {
      targets: targets.length > 0 ? targets : [clickedEntry],
      nextSelected: new Set(selectedPaths),
      nextAnchor: clickedEntry.path,
    };
  }
  return {
    targets: [clickedEntry],
    nextSelected: new Set([clickedEntry.path]),
    nextAnchor: clickedEntry.path,
  };
}

/** Returns true if two axis-aligned rectangles overlap with positive area. */
export function rectsIntersect(a: SelectionRect, b: SelectionRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Computes selected paths from marquee drag box intersection, optionally adding
 * to an existing selection when Ctrl/Cmd or Shift is held.
 */
export function computeMarqueeSelection(
  items: ReadonlyArray<{ path: string; rect: SelectionRect }>,
  marqueeRect: SelectionRect,
  additive: boolean,
  baseSelection: ReadonlySet<string>
): Set<string> {
  const next = additive ? new Set(baseSelection) : new Set<string>();
  for (const item of items) {
    if (rectsIntersect(item.rect, marqueeRect)) {
      next.add(item.path);
    }
  }
  return next;
}

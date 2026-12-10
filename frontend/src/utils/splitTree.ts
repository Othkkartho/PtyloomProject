import type { SplitDirection } from '../types';

export interface SplitTreePane {
  type: 'pane';
  id: string;
  title: string;
}

export interface SplitTreeContainer<P extends SplitTreePane = SplitTreePane> {
  type: 'split';
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: SplitTreeNode<P>;
  second: SplitTreeNode<P>;
}

export type SplitTreeNode<P extends SplitTreePane = SplitTreePane> =
  | P
  | SplitTreeContainer<P>;

export function findPane<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  paneId: string
): P | null {
  if (node.type === 'pane') {
    return node.id === paneId ? node : null;
  }
  return findPane(node.first, paneId) ?? findPane(node.second, paneId);
}

export function firstPane<P extends SplitTreePane>(node: SplitTreeNode<P>): P {
  return node.type === 'pane' ? node : firstPane(node.first);
}

export function collectPanes<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  out: P[] = []
): P[] {
  if (node.type === 'pane') {
    out.push(node);
  } else {
    collectPanes(node.first, out);
    collectPanes(node.second, out);
  }
  return out;
}

export function countPanes<P extends SplitTreePane>(
  node: SplitTreeNode<P>
): number {
  if (node.type === 'pane') return 1;
  return countPanes(node.first) + countPanes(node.second);
}

export function canSplitPaneAt<P extends SplitTreePane>(
  root: SplitTreeNode<P>,
  targetPaneId: string
): boolean {
  return findPane(root, targetPaneId) !== null;
}

export function insertSplitAtPane<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  targetPaneId: string,
  direction: SplitDirection,
  incoming: SplitTreeNode<P>,
  placeFirst: boolean,
  makeSplitId: () => string
): SplitTreeNode<P> {
  if (node.type === 'pane') {
    if (node.id !== targetPaneId) return node;
    return {
      type: 'split',
      id: makeSplitId(),
      direction,
      ratio: 0.5,
      first: placeFirst ? incoming : node,
      second: placeFirst ? node : incoming,
    };
  }
  return {
    ...node,
    first: insertSplitAtPane(
      node.first,
      targetPaneId,
      direction,
      incoming,
      placeFirst,
      makeSplitId
    ),
    second: insertSplitAtPane(
      node.second,
      targetPaneId,
      direction,
      incoming,
      placeFirst,
      makeSplitId
    ),
  };
}

export function removePaneFromTree<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  paneId: string
): SplitTreeNode<P> | null {
  if (node.type === 'pane') {
    return node.id === paneId ? null : node;
  }
  const nextFirst = removePaneFromTree(node.first, paneId);
  const nextSecond = removePaneFromTree(node.second, paneId);
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function swapPanesInTree<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  paneIdA: string,
  paneIdB: string
): SplitTreeNode<P> {
  const paneA = findPane(node, paneIdA);
  const paneB = findPane(node, paneIdB);
  if (!paneA || !paneB) return node;

  const replace = (n: SplitTreeNode<P>): SplitTreeNode<P> => {
    if (n.type === 'pane') {
      if (n.id === paneIdA) return paneB;
      if (n.id === paneIdB) return paneA;
      return n;
    }
    return { ...n, first: replace(n.first), second: replace(n.second) };
  };
  return replace(node);
}

export function updateSplitRatioInTree<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  splitId: string,
  ratio: number
): SplitTreeNode<P> {
  if (node.type === 'pane') return node;
  if (node.id === splitId) {
    return { ...node, ratio: Math.min(0.85, Math.max(0.15, ratio)) };
  }
  return {
    ...node,
    first: updateSplitRatioInTree(node.first, splitId, ratio),
    second: updateSplitRatioInTree(node.second, splitId, ratio),
  };
}

export function resolveTabTitle<P extends SplitTreePane>(
  currentTitle: string,
  nextRoot: SplitTreeNode<P>
): string {
  const panes = collectPanes(nextRoot);
  if (panes.some((p) => p.title === currentTitle)) {
    return currentTitle;
  }
  return firstPane(nextRoot).title;
}

export type PaneNavigationDirection = 'up' | 'down' | 'left' | 'right';

export interface PaneRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Recursively partitions normalized [0, 1] x [0, 1] layout bounds into per-pane rectangles.
 */
export function computeSplitPaneRects<P extends SplitTreePane>(
  node: SplitTreeNode<P>,
  rect: Omit<PaneRect, 'id'> = { x: 0, y: 0, width: 1, height: 1 },
  out: PaneRect[] = []
): PaneRect[] {
  if (node.type === 'pane') {
    out.push({ id: node.id, ...rect });
    return out;
  }
  const r = Math.min(0.85, Math.max(0.15, node.ratio));
  if (node.direction === 'horizontal') {
    const firstW = rect.width * r;
    computeSplitPaneRects(
      node.first,
      { x: rect.x, y: rect.y, width: firstW, height: rect.height },
      out
    );
    computeSplitPaneRects(
      node.second,
      { x: rect.x + firstW, y: rect.y, width: rect.width - firstW, height: rect.height },
      out
    );
  } else {
    const firstH = rect.height * r;
    computeSplitPaneRects(
      node.first,
      { x: rect.x, y: rect.y, width: rect.width, height: firstH },
      out
    );
    computeSplitPaneRects(
      node.second,
      { x: rect.x, y: rect.y + firstH, width: rect.width, height: rect.height - firstH },
      out
    );
  }
  return out;
}

/**
 * Finds the best adjacent pane strictly in `direction` from `currentPaneId`.
 * Candidates with orthogonal overlap are prioritized, ordered by smallest primary-axis gap,
 * largest orthogonal overlap, and shortest orthogonal center distance.
 */
export function findAdjacentPane<P extends SplitTreePane>(
  root: SplitTreeNode<P>,
  currentPaneId: string,
  direction: PaneNavigationDirection
): string | null {
  const rects = computeSplitPaneRects(root);
  const cur = rects.find((r) => r.id === currentPaneId);
  if (!cur || rects.length < 2) return null;

  const eps = 1e-6;
  const curCx = cur.x + cur.width / 2;
  const curCy = cur.y + cur.height / 2;
  const curRight = cur.x + cur.width;
  const curBottom = cur.y + cur.height;

  let best: {
    id: string;
    hasOverlap: boolean;
    gap: number;
    overlap: number;
    orthoDist: number;
  } | null = null;

  for (const cand of rects) {
    if (cand.id === cur.id) continue;
    const candCx = cand.x + cand.width / 2;
    const candCy = cand.y + cand.height / 2;
    const candRight = cand.x + cand.width;
    const candBottom = cand.y + cand.height;

    let gap = 0;
    let overlap = 0;
    let orthoDist = 0;

    if (direction === 'left') {
      if (candRight > cur.x + eps && candCx >= curCx - eps) continue;
      gap = Math.max(0, cur.x - candRight);
      overlap = Math.max(0, Math.min(curBottom, candBottom) - Math.max(cur.y, cand.y));
      orthoDist = Math.abs(candCy - curCy);
    } else if (direction === 'right') {
      if (cand.x < curRight - eps && candCx <= curCx + eps) continue;
      gap = Math.max(0, cand.x - curRight);
      overlap = Math.max(0, Math.min(curBottom, candBottom) - Math.max(cur.y, cand.y));
      orthoDist = Math.abs(candCy - curCy);
    } else if (direction === 'up') {
      if (candBottom > cur.y + eps && candCy >= curCy - eps) continue;
      gap = Math.max(0, cur.y - candBottom);
      overlap = Math.max(0, Math.min(curRight, candRight) - Math.max(cur.x, cand.x));
      orthoDist = Math.abs(candCx - curCx);
    } else {
      if (cand.y < curBottom - eps && candCy <= curCy + eps) continue;
      gap = Math.max(0, cand.y - curBottom);
      overlap = Math.max(0, Math.min(curRight, candRight) - Math.max(cur.x, cand.x));
      orthoDist = Math.abs(candCx - curCx);
    }

    const hasOverlap = overlap > eps;
    const entry = { id: cand.id, hasOverlap, gap, overlap, orthoDist };

    if (!best) {
      best = entry;
      continue;
    }
    if (entry.hasOverlap !== best.hasOverlap) {
      if (entry.hasOverlap) best = entry;
      continue;
    }
    if (Math.abs(entry.gap - best.gap) > eps) {
      if (entry.gap < best.gap) best = entry;
      continue;
    }
    if (Math.abs(entry.orthoDist - best.orthoDist) > eps) {
      if (entry.orthoDist < best.orthoDist) best = entry;
      continue;
    }
    if (entry.overlap > best.overlap + eps) {
      best = entry;
    }
  }

  return best?.id ?? null;
}

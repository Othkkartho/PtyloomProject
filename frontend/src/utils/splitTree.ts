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

import type { SplitDirection } from '../types';
import {
  computeSplitPaneRects,
  type PaneNavigationDirection,
  type SplitTreeNode,
} from './splitTree.ts';

export interface WorkspaceTabLike {
  id: string;
  title: string;
}

export interface WorkspaceGroupNode<T extends WorkspaceTabLike = WorkspaceTabLike> {
  type: 'group';
  id: string;
  tabs: T[];
  activeTabId: string | null;
}

export interface WorkspaceSplitContainer<T extends WorkspaceTabLike = WorkspaceTabLike> {
  type: 'split';
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: WorkspaceSplitTree<T>;
  second: WorkspaceSplitTree<T>;
}

export type WorkspaceSplitTree<T extends WorkspaceTabLike = WorkspaceTabLike> =
  | WorkspaceGroupNode<T>
  | WorkspaceSplitContainer<T>;

export type WorkspaceDropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export function collectGroups<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T> | null,
  out: WorkspaceGroupNode<T>[] = []
): WorkspaceGroupNode<T>[] {
  if (!node) return out;
  if (node.type === 'group') {
    out.push(node);
  } else {
    collectGroups(node.first, out);
    collectGroups(node.second, out);
  }
  return out;
}

export function collectAllTabs<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T> | null
): T[] {
  const groups = collectGroups(node);
  const all: T[] = [];
  for (const g of groups) {
    all.push(...g.tabs);
  }
  return all;
}

export function countTotalTabs<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T> | null
): number {
  if (!node) return 0;
  if (node.type === 'group') return node.tabs.length;
  return countTotalTabs(node.first) + countTotalTabs(node.second);
}

export function findGroup<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T> | null,
  groupId: string
): WorkspaceGroupNode<T> | null {
  if (!node) return null;
  if (node.type === 'group') return node.id === groupId ? node : null;
  return findGroup(node.first, groupId) ?? findGroup(node.second, groupId);
}

export function findGroupContainingTab<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T> | null,
  tabId: string
): WorkspaceGroupNode<T> | null {
  if (!node) return null;
  if (node.type === 'group') {
    return node.tabs.some((t) => t.id === tabId) ? node : null;
  }
  return (
    findGroupContainingTab(node.first, tabId) ??
    findGroupContainingTab(node.second, tabId)
  );
}

export function firstGroup<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>
): WorkspaceGroupNode<T> {
  return node.type === 'group' ? node : firstGroup(node.first);
}

export function mapGroup<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  groupId: string,
  updater: (g: WorkspaceGroupNode<T>) => WorkspaceGroupNode<T>
): WorkspaceSplitTree<T> {
  if (node.type === 'group') {
    return node.id === groupId ? updater(node) : node;
  }
  return {
    ...node,
    first: mapGroup(node.first, groupId, updater),
    second: mapGroup(node.second, groupId, updater),
  };
}

export function mapAllTabs<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  updater: (t: T) => T
): WorkspaceSplitTree<T> {
  if (node.type === 'group') {
    let changed = false;
    const nextTabs = node.tabs.map((t) => {
      const next = updater(t);
      if (next !== t) changed = true;
      return next;
    });
    return changed ? { ...node, tabs: nextTabs } : node;
  }
  const nextFirst = mapAllTabs(node.first, updater);
  const nextSecond = mapAllTabs(node.second, updater);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function addTabToGroup<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  groupId: string,
  tab: T,
  activate = true
): WorkspaceSplitTree<T> {
  return mapGroup(node, groupId, (g) => ({
    ...g,
    tabs: [...g.tabs, tab],
    activeTabId: activate ? tab.id : g.activeTabId ?? tab.id,
  }));
}

export function removeTabFromWorkspace<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  tabId: string
): WorkspaceSplitTree<T> | null {
  if (node.type === 'group') {
    const idx = node.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return node;
    const nextTabs = node.tabs.filter((t) => t.id !== tabId);
    if (nextTabs.length === 0) return null;
    const nextActive =
      node.activeTabId === tabId
        ? nextTabs[Math.max(0, idx - 1)]?.id ?? nextTabs[0].id
        : node.activeTabId;
    return { ...node, tabs: nextTabs, activeTabId: nextActive };
  }
  const nextFirst = removeTabFromWorkspace(node.first, tabId);
  const nextSecond = removeTabFromWorkspace(node.second, tabId);
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function reorderTabInGroup<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  groupId: string,
  draggedTabId: string,
  targetTabId: string,
  position: 'before' | 'after'
): WorkspaceSplitTree<T> {
  if (draggedTabId === targetTabId) return node;
  return mapGroup(node, groupId, (g) => {
    const fromIdx = g.tabs.findIndex((t) => t.id === draggedTabId);
    const toIdx = g.tabs.findIndex((t) => t.id === targetTabId);
    if (fromIdx === -1 || toIdx === -1) return g;
    const next = [...g.tabs];
    const [moved] = next.splice(fromIdx, 1);
    const adjustedTarget = next.findIndex((t) => t.id === targetTabId);
    const insertAt = position === 'before' ? adjustedTarget : adjustedTarget + 1;
    if (insertAt === fromIdx) return g;
    next.splice(insertAt, 0, moved);
    return { ...g, tabs: next };
  });
}

export function moveTabToGroup<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  draggedTabId: string,
  targetGroupId: string,
  targetIndex?: number
): WorkspaceSplitTree<T> {
  const sourceGroup = findGroupContainingTab(root, draggedTabId);
  if (!sourceGroup) return root;
  const tab = sourceGroup.tabs.find((t) => t.id === draggedTabId);
  if (!tab) return root;

  if (sourceGroup.id === targetGroupId) {
    if (targetIndex === undefined) return root;
    const next = sourceGroup.tabs.filter((t) => t.id !== draggedTabId);
    const clamped = Math.max(0, Math.min(next.length, targetIndex));
    next.splice(clamped, 0, tab);
    return mapGroup(root, targetGroupId, (g) => ({
      ...g,
      tabs: next,
      activeTabId: tab.id,
    }));
  }

  const reduced = removeTabFromWorkspace(root, draggedTabId);
  if (!reduced) return root;
  return mapGroup(reduced, targetGroupId, (g) => {
    const next = [...g.tabs];
    const insertAt =
      targetIndex === undefined
        ? next.length
        : Math.max(0, Math.min(next.length, targetIndex));
    next.splice(insertAt, 0, tab);
    return { ...g, tabs: next, activeTabId: tab.id };
  });
}

export function canDropOnGroup<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T> | null,
  targetGroupId: string,
  zone: WorkspaceDropZone,
  payload:
    | { kind: 'session-tab'; groupId: string; tabId: string }
    | { kind: 'bookmark'; count?: number }
): { allowed: boolean } {
  if (!root) return { allowed: false };
  const targetGroup = findGroup(root, targetGroupId);
  if (!targetGroup) return { allowed: false };

  const totalTabs = countTotalTabs(root);

  if (payload.kind === 'session-tab') {
    const sourceGroup = findGroup(root, payload.groupId);
    if (!sourceGroup) return { allowed: false };

    if (zone === 'center') {
      // Only allow merging into a different group
      return { allowed: sourceGroup.id !== targetGroupId };
    }

    // Splitting requires at least 2 total sessions open
    if (totalTabs <= 1) return { allowed: false };

    // Splitting a group onto itself requires at least 2 tabs inside that group
    if (sourceGroup.id === targetGroupId && sourceGroup.tabs.length <= 1) {
      return { allowed: false };
    }
    return { allowed: true };
  }

  // Bookmark drop can always merge or split, even when only 1 session is open
  return { allowed: true };
}

export function splitGroupWithTab<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  draggedTabId: string,
  targetGroupId: string,
  zone: Exclude<WorkspaceDropZone, 'center'>,
  makeSplitId: () => string,
  makeGroupId: () => string
): WorkspaceSplitTree<T> {
  if (countTotalTabs(root) <= 1) return root;
  const sourceGroup = findGroupContainingTab(root, draggedTabId);
  if (!sourceGroup) return root;
  const tab = sourceGroup.tabs.find((t) => t.id === draggedTabId);
  if (!tab) return root;
  if (sourceGroup.id === targetGroupId && sourceGroup.tabs.length <= 1) {
    return root;
  }

  const reduced = removeTabFromWorkspace(root, draggedTabId);
  if (!reduced) return root;
  if (!findGroup(reduced, targetGroupId)) return root;

  const newGroup: WorkspaceGroupNode<T> = {
    type: 'group',
    id: makeGroupId(),
    tabs: [tab],
    activeTabId: tab.id,
  };
  const direction: SplitDirection =
    zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placeFirst = zone === 'left' || zone === 'top';

  const insert = (n: WorkspaceSplitTree<T>): WorkspaceSplitTree<T> => {
    if (n.type === 'group') {
      if (n.id !== targetGroupId) return n;
      return {
        type: 'split',
        id: makeSplitId(),
        direction,
        ratio: 0.5,
        first: placeFirst ? newGroup : n,
        second: placeFirst ? n : newGroup,
      };
    }
    return {
      ...n,
      first: insert(n.first),
      second: insert(n.second),
    };
  };

  return insert(reduced);
}

export function splitGroupWithNewTab<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  newTab: T,
  targetGroupId: string,
  zone: Exclude<WorkspaceDropZone, 'center'>,
  makeSplitId: () => string,
  makeGroupId: () => string
): { tree: WorkspaceSplitTree<T>; groupId: string } {
  const newGroupId = makeGroupId();
  const newGroup: WorkspaceGroupNode<T> = {
    type: 'group',
    id: newGroupId,
    tabs: [newTab],
    activeTabId: newTab.id,
  };
  const direction: SplitDirection =
    zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placeFirst = zone === 'left' || zone === 'top';

  const insert = (n: WorkspaceSplitTree<T>): WorkspaceSplitTree<T> => {
    if (n.type === 'group') {
      if (n.id !== targetGroupId) return n;
      return {
        type: 'split',
        id: makeSplitId(),
        direction,
        ratio: 0.5,
        first: placeFirst ? newGroup : n,
        second: placeFirst ? n : newGroup,
      };
    }
    return {
      ...n,
      first: insert(n.first),
      second: insert(n.second),
    };
  };

  return { tree: insert(root), groupId: newGroupId };
}

export function updateWorkspaceSplitRatio<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>,
  splitId: string,
  ratio: number
): WorkspaceSplitTree<T> {
  if (node.type === 'group') return node;
  if (node.id === splitId) {
    return { ...node, ratio: Math.min(0.85, Math.max(0.15, ratio)) };
  }
  return {
    ...node,
    first: updateWorkspaceSplitRatio(node.first, splitId, ratio),
    second: updateWorkspaceSplitRatio(node.second, splitId, ratio),
  };
}

function toGeometryTree<T extends WorkspaceTabLike>(
  node: WorkspaceSplitTree<T>
): SplitTreeNode {
  if (node.type === 'group') {
    return { type: 'pane', id: node.id, title: '' };
  }
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first: toGeometryTree(node.first),
    second: toGeometryTree(node.second),
  };
}

export function findAdjacentGroup<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  currentGroupId: string,
  direction: PaneNavigationDirection
): string | null {
  const rects = computeSplitPaneRects(toGeometryTree(root));
  const cur = rects.find((r) => r.id === currentGroupId);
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

export function splitTabIntoNewGroup<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  tabId: string,
  zone: Exclude<WorkspaceDropZone, 'center'>,
  makeSplitId: () => string,
  makeGroupId: () => string
): WorkspaceSplitTree<T> {
  const source = findGroupContainingTab(root, tabId);
  if (!source) return root;
  return splitGroupWithTab(root, tabId, source.id, zone, makeSplitId, makeGroupId);
}

export function closeGroupFromWorkspace<T extends WorkspaceTabLike>(
  root: WorkspaceSplitTree<T>,
  groupId: string
): WorkspaceSplitTree<T> | null {
  if (root.type === 'group') {
    return root.id === groupId ? null : root;
  }
  const nextFirst = closeGroupFromWorkspace(root.first, groupId);
  const nextSecond = closeGroupFromWorkspace(root.second, groupId);
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...root, first: nextFirst, second: nextSecond };
}

/**
 * Resolves the next or previous tab target across all workspace groups in tree order,
 * wrapping around at either end.
 */
export function resolveCycledTabTarget<T extends WorkspaceTabLike>(
  tree: WorkspaceSplitTree<T> | null,
  activeTabId: string | null,
  direction: 1 | -1
): { groupId: string; tab: T } | null {
  if (!tree) return null;
  const flattened: Array<{ groupId: string; tab: T }> = [];
  for (const group of collectGroups(tree)) {
    for (const tab of group.tabs) {
      flattened.push({ groupId: group.id, tab });
    }
  }
  if (flattened.length <= 1) return null;
  const curIdx = flattened.findIndex((entry) => entry.tab.id === activeTabId);
  const startIdx = curIdx === -1 ? 0 : curIdx;
  const nextIdx = (startIdx + direction + flattened.length) % flattened.length;
  return flattened[nextIdx] ?? null;
}

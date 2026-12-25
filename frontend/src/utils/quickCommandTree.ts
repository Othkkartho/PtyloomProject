import type { QuickCommand, QuickCommandFolder } from '../types/index.ts';

export interface QuickFolderOption {
  id: string;
  label: string;
  depth: number;
}

function slugifyGroup(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'group';
}

export function migrateLegacyQuickCommandGroups(
  folders: QuickCommandFolder[] | undefined,
  commands: QuickCommand[] | undefined
): {
  folders: QuickCommandFolder[];
  commands: QuickCommand[];
  migrated: boolean;
} {
  const safeFolders = Array.isArray(folders) ? folders : [];
  const safeCommands = Array.isArray(commands) ? commands : [];

  if (safeFolders.length > 0 || safeCommands.length === 0) {
    return {
      folders: safeFolders,
      commands: safeCommands,
      migrated: false,
    };
  }

  const groupToFolderId = new Map<string, string>();
  const nextFolders: QuickCommandFolder[] = [];
  let migrated = false;

  const nextCommands = safeCommands.map((cmd, idx) => {
    const existingFolderId = cmd.folder_id ?? null;
    if (existingFolderId) return cmd;
    const rawGroup = (cmd.group ?? '').trim();
    if (!rawGroup || rawGroup.toLowerCase() === 'general') {
      return {
        ...cmd,
        folder_id: null,
        sort_order: cmd.sort_order ?? idx,
      };
    }

    let folderId = groupToFolderId.get(rawGroup);
    if (!folderId) {
      folderId = `qcf-mig-${slugifyGroup(rawGroup)}-${nextFolders.length + 1}`;
      groupToFolderId.set(rawGroup, folderId);
      nextFolders.push({
        id: folderId,
        parent_id: null,
        name: rawGroup,
        sort_order: nextFolders.length,
      });
    }
    migrated = true;
    return {
      ...cmd,
      folder_id: folderId,
      sort_order: cmd.sort_order ?? idx,
    };
  });

  return {
    folders: nextFolders,
    commands: nextCommands,
    migrated,
  };
}

export function isDescendantQuickFolder(
  folders: QuickCommandFolder[],
  ancestorId: string,
  candidateId: string | null | undefined
): boolean {
  if (!candidateId) return false;
  if (candidateId === ancestorId) return true;
  const map = new Map<string, QuickCommandFolder>();
  for (const f of folders) map.set(f.id, f);

  let cur: string | null | undefined = candidateId;
  const seen = new Set<string>();
  while (cur) {
    if (cur === ancestorId) return true;
    if (seen.has(cur)) break;
    seen.add(cur);
    cur = map.get(cur)?.parent_id ?? null;
  }
  return false;
}

export function collectQuickFolderSubtreeIds(
  folders: QuickCommandFolder[],
  folderId: string
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const f of folders) {
    if (!f.parent_id) continue;
    const arr = childrenByParent.get(f.parent_id) ?? [];
    arr.push(f.id);
    childrenByParent.set(f.parent_id, arr);
  }

  const visited = new Set<string>();
  const queue: string[] = [folderId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const childId of childrenByParent.get(id) ?? []) {
      if (!visited.has(childId)) queue.push(childId);
    }
  }
  return visited;
}

export function getVisibleQuickFolderIds(
  folders: QuickCommandFolder[],
  matchingCommands: QuickCommand[],
  hasQuery: boolean
): Set<string> | null {
  if (!hasQuery) return null;
  const map = new Map<string, QuickCommandFolder>();
  for (const f of folders) map.set(f.id, f);

  const visible = new Set<string>();
  for (const cmd of matchingCommands) {
    let cur = cmd.folder_id ?? null;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (map.has(cur)) {
        visible.add(cur);
        cur = map.get(cur)?.parent_id ?? null;
      } else {
        break;
      }
    }
  }
  return visible;
}

export function formatQuickFolderOptions(
  folders: QuickCommandFolder[]
): QuickFolderOption[] {
  const byParent = new Map<string | null, QuickCommandFolder[]>();
  for (const f of folders) {
    const key = f.parent_id ?? null;
    const arr = byParent.get(key) ?? [];
    arr.push(f);
    byParent.set(key, arr);
  }
  byParent.forEach((arr) =>
    arr.sort((a, b) =>
      a.sort_order !== b.sort_order
        ? a.sort_order - b.sort_order
        : a.name.localeCompare(b.name)
    )
  );

  const result: QuickFolderOption[] = [];
  const visited = new Set<string>();

  const visit = (parentId: string | null, depth: number) => {
    for (const folder of byParent.get(parentId) ?? []) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      const prefix = depth > 0 ? `${'  '.repeat(depth)}└ ` : '';
      result.push({
        id: folder.id,
        label: `${prefix}${folder.name}`,
        depth,
      });
      visit(folder.id, depth + 1);
    }
  };

  visit(null, 0);
  return result;
}

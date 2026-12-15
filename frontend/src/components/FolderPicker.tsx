import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { Folder } from '../types';

interface FolderPickerProps {
  folders: Folder[];
  value: string;
  onChange: (folderId: string) => void;
}

export const FolderPicker: React.FC<FolderPickerProps> = ({
  folders,
  value,
  onChange,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(value);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const searchRef = useRef<HTMLInputElement | null>(null);

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const byParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>();
    for (const f of folders) {
      const key = f.parent_id ?? null;
      const list = map.get(key) ?? [];
      list.push(f);
      map.set(key, list);
    }
    map.forEach((arr) =>
      arr.sort((a, b) =>
        a.sort_order !== b.sort_order
          ? a.sort_order - b.sort_order
          : a.name.localeCompare(b.name)
      )
    );
    return map;
  }, [folders]);

  const selectedPathLabel = useMemo(() => {
    if (!value) return t('root');
    const parts: string[] = [];
    let cur: string | null = value;
    const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur)) break;
      seen.add(cur);
      const folder = folderMap.get(cur);
      if (!folder) break;
      parts.unshift(folder.name);
      cur = folder.parent_id ?? null;
    }
    return parts.length > 0 ? parts.join(' / ') : t('root');
  }, [value, folderMap, t]);

  const visibleFolderIds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const visible = new Set<string>();
    for (const f of folders) {
      if (f.name.toLowerCase().includes(q)) {
        let cur: string | null = f.id;
        const seen = new Set<string>();
        while (cur) {
          if (seen.has(cur)) break;
          seen.add(cur);
          visible.add(cur);
          cur = folderMap.get(cur)?.parent_id ?? null;
        }
      }
    }
    return visible;
  }, [folders, folderMap, query]);

  useEffect(() => {
    if (!open) return;
    setDraftValue(value);
    setQuery('');
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, value]);

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const confirmSelection = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  const renderTree = (
    parentId: string | null,
    depth: number,
    visited: Set<string>
  ): React.ReactNode => {
    const children = (byParent.get(parentId) ?? []).filter(
      (f) => !visibleFolderIds || visibleFolderIds.has(f.id)
    );
    if (children.length === 0) return null;

    return children.map((folder) => {
      if (visited.has(folder.id)) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(folder.id);
      const subChildren = (byParent.get(folder.id) ?? []).filter(
        (f) => !visibleFolderIds || visibleFolderIds.has(f.id)
      );
      const hasChildren = subChildren.length > 0;
      const isExpanded = visibleFolderIds !== null || !collapsed.has(folder.id);
      const isSelected = draftValue === folder.id;

      return (
        <div key={folder.id}>
          <button
            type="button"
            className={`folder-picker-row ${isSelected ? 'selected' : ''}`}
            style={{ paddingLeft: 10 + depth * 18 }}
            onClick={() => setDraftValue(folder.id)}
            onDoubleClick={() => confirmSelection(folder.id)}
          >
            <span
              className="folder-picker-chevron"
              onClick={(e) => {
                if (hasChildren) toggleExpand(folder.id, e);
              }}
            >
              {hasChildren ? (
                isExpanded ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )
              ) : (
                <span style={{ width: 13, display: 'inline-block' }} />
              )}
            </span>
            {isExpanded ? (
              <FolderOpen
                size={14}
                style={{ color: 'var(--accent)', flexShrink: 0 }}
              />
            ) : (
              <FolderIcon
                size={14}
                style={{ color: 'var(--accent)', flexShrink: 0 }}
              />
            )}
            <span className="row-label" style={{ flex: 1, textAlign: 'left' }}>
              {folder.name}
            </span>
            {isSelected && <Check size={14} style={{ color: 'var(--accent)' }} />}
          </button>
          {hasChildren &&
            isExpanded &&
            renderTree(folder.id, depth + 1, nextVisited)}
        </div>
      );
    });
  };

  const rootChildren = (byParent.get(null) ?? []).filter(
    (f) => !visibleFolderIds || visibleFolderIds.has(f.id)
  );

  return (
    <div className="folder-picker">
      <button
        type="button"
        className="folder-picker-trigger"
        onClick={() => setOpen(true)}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <FolderOpen
            size={14}
            style={{ color: 'var(--accent)', flexShrink: 0 }}
          />
          <span className="row-label">{selectedPathLabel}</span>
        </span>
        <ChevronDown
          size={14}
          style={{ color: 'var(--text-muted)', flexShrink: 0 }}
        />
      </button>

      {open &&
        createPortal(
          <div
            className="modal-backdrop"
            style={{ zIndex: 130 }}
            onClick={() => setOpen(false)}
          >
            <div
              className="modal-card folder-picker-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <span>{t('fieldSaveFolder')}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>

              <div className="folder-picker-search">
                <Search
                  size={13}
                  style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                />
                <input
                  ref={searchRef}
                  type="text"
                  placeholder={t('searchFolderPlaceholder')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              <div className="folder-picker-modal-list">
                {!query.trim() && (
                  <button
                    type="button"
                    className={`folder-picker-row ${
                      draftValue === '' ? 'selected' : ''
                    }`}
                    style={{ paddingLeft: 10 }}
                    onClick={() => setDraftValue('')}
                    onDoubleClick={() => confirmSelection('')}
                  >
                    <FolderIcon
                      size={14}
                      style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                    />
                    <span
                      className="row-label"
                      style={{ flex: 1, textAlign: 'left' }}
                    >
                      {t('root')}
                    </span>
                    {draftValue === '' && (
                      <Check size={14} style={{ color: 'var(--accent)' }} />
                    )}
                  </button>
                )}

                {rootChildren.length > 0 ? (
                  renderTree(null, 0, new Set())
                ) : query.trim() ? (
                  <div className="folder-picker-empty">
                    {t('noMatchingFolders')}
                  </div>
                ) : null}
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setOpen(false)}
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => confirmSelection(draftValue)}
                >
                  {t('confirm')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

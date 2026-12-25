import React, { useState } from 'react';
import { FolderTree, Layers, Radio, Zap } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { getViewsInZone, useAppStore } from '../store/useAppStore';
import type { DockViewId, DockZone } from '../types';
import { formatShortcutLabel } from '../utils/platform';

const VIEW_META: Record<
  DockViewId,
  { labelKey: MessageKey; shortcut: string; icon: React.FC<{ size?: number }> }
> = {
  bookmarks: {
    labelKey: 'viewBookmarks',
    shortcut: 'Ctrl+Shift+B',
    icon: ({ size = 18 }) => <FolderTree size={size} />,
  },
  open_sessions: {
    labelKey: 'viewOpenSessions',
    shortcut: 'Ctrl+Shift+L',
    icon: ({ size = 18 }) => <Layers size={size} />,
  },
  broadcast: {
    labelKey: 'viewBroadcast',
    shortcut: 'Ctrl+Shift+M',
    icon: ({ size = 18 }) => <Radio size={size} />,
  },
  quick_commands: {
    labelKey: 'viewQuickCommands',
    shortcut: 'Ctrl+Shift+Q',
    icon: ({ size = 18 }) => <Zap size={size} />,
  },
};

interface ActivityBarProps {
  zone: DockZone;
}

export const ActivityBar: React.FC<ActivityBarProps> = ({ zone }) => {
  const { t } = useI18n();
  const {
    viewZone,
    leftOpen,
    leftActiveView,
    rightOpen,
    rightActiveView,
    bottomOpen,
    bottomActiveView,
    draggingItem,
    toggleView,
    moveViewToZone,
    setDraggingItem,
  } = useAppStore();

  const [dropHover, setDropHover] = useState(false);

  const views = getViewsInZone(viewZone, zone);
  const isOpen =
    zone === 'left' ? leftOpen : zone === 'right' ? rightOpen : bottomOpen;
  const activeView =
    zone === 'left'
      ? leftActiveView
      : zone === 'right'
        ? rightActiveView
        : bottomActiveView;

  const isDockDragging = draggingItem?.kind === 'dock-view';

  return (
    <nav
      className={`activity-bar zone-${zone} ${
        views.length === 0 ? 'is-empty' : ''
      } ${isDockDragging ? 'dock-target-ready' : ''} ${
        dropHover ? 'dock-target-hover' : ''
      }`}
      aria-label={`${zone} activity bar`}
      onDragOver={(e) => {
        if (draggingItem?.kind === 'dock-view') {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropHover(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropHover(false);
        }
      }}
      onDrop={(e) => {
        setDropHover(false);
        if (draggingItem?.kind === 'dock-view') {
          e.preventDefault();
          moveViewToZone(draggingItem.viewId, zone);
          setDraggingItem(null);
        }
      }}
    >
      {views.map((viewId) => {
        const meta = VIEW_META[viewId];
        const Icon = meta.icon;
        const active = isOpen && activeView === viewId;
        const tooltip = `${t(meta.labelKey)} (${formatShortcutLabel(meta.shortcut)})`;
        return (
          <button
            key={viewId}
            className={`activity-icon-btn ${active ? 'active' : ''}`}
            onClick={() => toggleView(viewId)}
            draggable
            data-tooltip={tooltip}
            aria-label={tooltip}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', viewId);
              setDraggingItem({ kind: 'dock-view', viewId });
            }}
            onDragEnd={() => {
              setDropHover(false);
              setDraggingItem(null);
            }}
          >
            <Icon size={18} />
          </button>
        );
      })}
    </nav>
  );
};

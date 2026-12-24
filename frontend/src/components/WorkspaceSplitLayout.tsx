import React, { useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import type { TabItem } from '../types';
import type { WorkspaceSplitTree } from '../utils/workspaceTree';
import { TabGroupView } from './TabGroupView';

interface WorkspaceSplitLayoutProps {
  node: WorkspaceSplitTree<TabItem>;
}

export const WorkspaceSplitLayout: React.FC<WorkspaceSplitLayoutProps> = ({
  node,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const setWorkspaceSplitRatio = useAppStore((s) => s.setWorkspaceSplitRatio);

  if (node.type === 'group') {
    return <TabGroupView group={node} />;
  }

  const isHorizontal = node.direction === 'horizontal';

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    const onMove = (moveEvent: MouseEvent) => {
      const ratio = isHorizontal
        ? (moveEvent.clientX - rect.left) / rect.width
        : (moveEvent.clientY - rect.top) / rect.height;
      setWorkspaceSplitRatio(node.id, ratio);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      ref={containerRef}
      className={`split-container ${node.direction}`}
    >
      <div
        style={{
          flexBasis: 0,
          flexGrow: node.ratio,
          flexShrink: 1,
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <WorkspaceSplitLayout node={node.first} />
      </div>

      <div
        className={`split-resizer ${node.direction}`}
        onMouseDown={handleMouseDown}
      />

      <div
        style={{
          flexBasis: 0,
          flexGrow: 1 - node.ratio,
          flexShrink: 1,
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <WorkspaceSplitLayout node={node.second} />
      </div>
    </div>
  );
};

import React from 'react';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { DockViewId } from '../types';
import { BroadcastDrawer } from './BroadcastDrawer';
import { OpenSessionsPanel } from './OpenSessionsPanel';
import { QuickCommandPanel } from './QuickCommandPanel';
import { Sidebar } from './Sidebar';

const VIEW_TITLE_KEY: Record<DockViewId, MessageKey> = {
  bookmarks: 'viewBookmarks',
  open_sessions: 'viewOpenSessions',
  broadcast: 'viewBroadcast',
  quick_commands: 'viewQuickCommands',
};

function renderDockView(viewId: DockViewId): React.ReactNode {
  switch (viewId) {
    case 'bookmarks':
      return <Sidebar />;
    case 'open_sessions':
      return <OpenSessionsPanel />;
    case 'broadcast':
      return <BroadcastDrawer />;
    case 'quick_commands':
      return <QuickCommandPanel />;
  }
}

function hasCustomSidebarHeader(viewId: DockViewId): boolean {
  return (
    viewId === 'bookmarks' ||
    viewId === 'open_sessions' ||
    viewId === 'quick_commands'
  );
}

export const SidePanel: React.FC<{ zone: 'left' | 'right' }> = ({ zone }) => {
  const { t } = useI18n();
  const {
    leftOpen,
    leftActiveView,
    leftWidth,
    rightOpen,
    rightActiveView,
    rightWidth,
    setZoneSize,
  } = useAppStore();

  const isOpen = zone === 'left' ? leftOpen : rightOpen;
  const activeView = zone === 'left' ? leftActiveView : rightActiveView;
  const width = zone === 'left' ? leftWidth : rightWidth;

  if (!isOpen || !activeView) return null;

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;

    const onMove = (moveEvent: MouseEvent) => {
      const delta =
        zone === 'left'
          ? moveEvent.clientX - startX
          : startX - moveEvent.clientX;
      setZoneSize(zone, startWidth + delta);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const panelNode = (
    <aside className={`dock-side-panel ${zone}`} style={{ width }}>
      {!hasCustomSidebarHeader(activeView) && (
        <div className="dock-panel-header">
          <span>{t(VIEW_TITLE_KEY[activeView])}</span>
        </div>
      )}
      <div className="dock-panel-body">{renderDockView(activeView)}</div>
    </aside>
  );

  const resizerNode = (
    <div
      className="panel-resizer-v"
      onMouseDown={handleResizeMouseDown}
      title={t('resizeSidePanelTooltip')}
    />
  );

  return zone === 'left' ? (
    <>
      {panelNode}
      {resizerNode}
    </>
  ) : (
    <>
      {resizerNode}
      {panelNode}
    </>
  );
};

export const BottomPanel: React.FC = () => {
  const { t } = useI18n();
  const {
    bottomOpen,
    bottomActiveView,
    bottomHeight,
    setZoneSize,
  } = useAppStore();

  if (!bottomOpen || !bottomActiveView) return null;

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = bottomHeight;

    const onMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      setZoneSize('bottom', startHeight + delta);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <section className="bottom-dock" style={{ height: bottomHeight }}>
      <div
        className="panel-resizer-h"
        onMouseDown={handleResizeMouseDown}
        title={t('resizeBottomPanelTooltip')}
      />
      <div className="bottom-dock-header">
        <span className="bottom-dock-title">
          {t(VIEW_TITLE_KEY[bottomActiveView])}
        </span>
      </div>
      <div className="bottom-dock-body">{renderDockView(bottomActiveView)}</div>
    </section>
  );
};

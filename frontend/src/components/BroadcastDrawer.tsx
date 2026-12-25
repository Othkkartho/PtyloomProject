import React, { useMemo, useState } from 'react';
import { CornerDownLeft, OctagonX, Radio } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { shouldUseDelayedSend } from '../utils/delayedSend';
import type { BroadcastMode } from '../types';

export const BroadcastDrawer: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    settings,
    tabs,
    activeTabId,
    activePaneId,
    broadcastMode,
    setBroadcastMode,
    getAllConnectedPanes,
    getVisibleConnectedPanes,
    getBroadcastTargetIds,
    getActivePane,
    sendBroadcastInput,
    sendBroadcastCtrlC,
  } = useAppStore();

  const [command, setCommand] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const allPanes = useMemo(
    () => getAllConnectedPanes(),
    [tabs, getAllConnectedPanes]
  );
  const visiblePanes = useMemo(
    () => getVisibleConnectedPanes(),
    [tabs, activeTabId, getVisibleConnectedPanes]
  );
  const activePane = useMemo(
    () => getActivePane(),
    [tabs, activeTabId, activePaneId, getActivePane]
  );
  const targetIds = useMemo(
    () => getBroadcastTargetIds(),
    [tabs, activeTabId, activePaneId, broadcastMode, getBroadcastTargetIds]
  );

  const handleSend = async () => {
    const payload = command.endsWith('\r') || command.endsWith('\n') ? command : `${command}\r`;
    let count = 0;
    if (shouldUseDelayedSend(payload, settings)) {
      const ids = getBroadcastTargetIds();
      if (ids.length > 0) {
        await Promise.all(
          ids.map((sid) =>
            transport.writeSessionDelayed(
              sid,
              payload,
              Math.max(1, settings.paste_delay_chunk_size ?? 64),
              Math.max(0, settings.paste_delay_ms ?? 15),
              Math.max(0, settings.paste_delay_line_ms ?? 20),
              `bcast-${sid}-${Date.now()}`
            )
          )
        );
        count = ids.length;
      }
    } else {
      count = await sendBroadcastInput(command, true);
    }
    if (count === 0) {
      setStatusNotice(t('broadcastNoTarget'));
      return;
    }
    if (command.trim()) {
      setHistory((prev) => [command, ...prev.slice(0, 49)]);
    }
    setHistIdx(-1);
    setCommand('');
    setStatusNotice(t('broadcastSentCount', { count }));
  };

  const handleCtrlC = async () => {
    const count = await sendBroadcastCtrlC();
    setStatusNotice(
      count > 0
        ? t('broadcastCtrlCSentCount', { count })
        : t('broadcastNoTarget')
    );
  };

  const modes: Array<{ id: BroadcastMode; label: string; count: number }> = [
    { id: 'all', label: t('broadcastAll'), count: allPanes.length },
    { id: 'visible', label: t('broadcastVisible'), count: visiblePanes.length },
    {
      id: 'selected',
      label: t('broadcastSelected'),
      count:
        activePane?.sessionId !== null && activePane?.sessionId !== undefined
          ? 1
          : 0,
    },
  ];

  return (
    <div className="broadcast-panel">
      <div className="broadcast-modes">
        <div className="broadcast-mode-group">
          {modes.map((m) => (
            <button
              key={m.id}
              className={`mode-chip ${broadcastMode === m.id ? 'active' : ''}`}
              onClick={() => setBroadcastMode(m.id)}
            >
              <Radio size={12} />
              <span>{m.label}</span>
              <span className="chip-count">{m.count}</span>
            </button>
          ))}
        </div>

        <div className="broadcast-meta">
          <span className="target-badge">
            {broadcastMode === 'selected'
              ? t('currentFocusLabel', {
                  title: activePane ? activePane.title : t('none'),
                })
              : t('broadcastTargetCount', { count: targetIds.length })}
          </span>
          {statusNotice && (
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              {statusNotice}
            </span>
          )}
        </div>
      </div>

      <div className="broadcast-input-row">
        <textarea
          className="broadcast-textarea"
          placeholder={t('broadcastPlaceholder')}
          value={command}
          onContextMenu={(e) => e.preventDefault()}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            } else if (e.key === 'ArrowUp' && !e.shiftKey && command === '') {
              if (history.length > 0) {
                const next = Math.min(history.length - 1, histIdx + 1);
                setHistIdx(next);
                setCommand(history[next]);
              }
            } else if (e.key === 'ArrowDown' && histIdx >= 0) {
              const next = histIdx - 1;
              setHistIdx(next);
              setCommand(next >= 0 ? history[next] : '');
            }
          }}
        />
        <div className="broadcast-actions">
          <button
            className="btn-primary"
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
            onClick={() => void handleSend()}
          >
            <CornerDownLeft size={14} />
            <span>{t('sendBtn')}</span>
          </button>
          <button
            className="btn-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
            onClick={() => void handleCtrlC()}
            title={t('ctrlCTooltip')}
          >
            <OctagonX size={14} />
            <span>Ctrl+C</span>
          </button>
        </div>
      </div>
    </div>
  );
};

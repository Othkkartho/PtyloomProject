import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Keyboard, Lock, LockOpen, Terminal, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { isSftpTab, isTerminalTab, useAppStore } from '../store/useAppStore';
import { firstPane } from '../utils/splitTree';
import {
  formatTrafficBytes,
  formatTrafficRate,
  resolveSessionSecurityStatus,
} from '../utils/statusBarUtils';

export const StatusBar: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    settings,
    tabs,
    activeTabId,
    delayedSendProgress,
    inputSyncMode,
    setInputSyncMode,
    getVisibleConnectedPanes,
    getAllConnectedPanes,
    getInputSyncTargetIds,
  } = useAppStore();

  const [traffic, setTraffic] = useState({
    txBytes: 0,
    rxBytes: 0,
    txRate: 0,
    rxRate: 0,
  });
  const prevRef = useRef<{ sid: number | null; tx: number; rx: number; at: number }>({
    sid: null,
    tx: 0,
    rx: 0,
    at: 0,
  });

  const activeTab = tabs.find((item) => item.id === activeTabId) ?? null;
  const activePane =
    activeTab && isTerminalTab(activeTab) ? firstPane(activeTab.root) : null;
  const sessionId = activeTab
    ? isSftpTab(activeTab)
      ? activeTab.sessionId
      : activePane?.sessionId ?? null
    : null;
  const isConnected = activeTab
    ? isSftpTab(activeTab)
      ? activeTab.status === 'connected'
      : activePane?.status === 'connected'
    : false;

  useEffect(() => {
    if (!settings.show_status_bar || sessionId === null || !isConnected) {
      setTraffic({ txBytes: 0, rxBytes: 0, txRate: 0, rxRate: 0 });
      prevRef.current = { sid: null, tx: 0, rx: 0, at: 0 };
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const stats = await transport.getSessionTraffic(sessionId);
        if (cancelled) return;
        const now = Date.now();
        const prev = prevRef.current;
        if (prev.sid === sessionId && prev.at > 0 && now > prev.at) {
          const dtSec = Math.max(0.2, (now - prev.at) / 1000);
          setTraffic({
            txBytes: stats.tx_bytes,
            rxBytes: stats.rx_bytes,
            txRate: Math.max(0, (stats.tx_bytes - prev.tx) / dtSec),
            rxRate: Math.max(0, (stats.rx_bytes - prev.rx) / dtSec),
          });
        } else {
          setTraffic({
            txBytes: stats.tx_bytes,
            rxBytes: stats.rx_bytes,
            txRate: 0,
            rxRate: 0,
          });
        }
        prevRef.current = {
          sid: sessionId,
          tx: stats.tx_bytes,
          rx: stats.rx_bytes,
          at: now,
        };
      } catch {
        // Ignore transient polling errors when session closes
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings.show_status_bar, sessionId, isConnected, transport]);

  if (!settings.show_status_bar) return null;

  const sec = resolveSessionSecurityStatus(activeTab);
  const lockClass = `status-lock ${sec.level}`;
  const encodingLabel = activePane?.config.encoding?.toUpperCase() ?? null;
  const dimsLabel =
    activePane?.cols && activePane?.rows
      ? `${activePane.cols}×${activePane.rows}`
      : null;

  const syncCount =
    inputSyncMode === 'all'
      ? getAllConnectedPanes().length
      : getVisibleConnectedPanes().length;

  const cancelDelayedSend = (sid: number) => {
    // A synced paste runs once per session, but only one progress is shown.
    for (const id of new Set([sid, ...getInputSyncTargetIds(sid)])) {
      void transport.cancelDelayedWrite(id).catch(() => {});
    }
  };

  return (
    <footer className="status-bar" aria-label="Status bar">
      <div className="status-bar-left">
        <span className={lockClass} title={`${t(sec.labelKey)} — ${sec.detail}`}>
          {sec.level === 'encrypted' ? (
            <Lock size={12} />
          ) : sec.level === 'unencrypted' ? (
            <LockOpen size={12} />
          ) : sec.level === 'local' ? (
            <Terminal size={12} />
          ) : (
            <LockOpen size={12} />
          )}
          <span>{t(sec.labelKey)}</span>
        </span>
        {activeTab && (
          <span className="status-bar-item status-bar-host" title={sec.detail}>
            {activeTab.title}
          </span>
        )}
      </div>

      <div className="status-bar-right">
        {inputSyncMode !== 'off' && (
          <button
            type="button"
            className="status-sync-pill"
            title={t('inputSyncPillTooltip')}
            onClick={() => setInputSyncMode('off')}
          >
            <Keyboard size={11} />
            {t(inputSyncMode === 'all' ? 'inputSyncPillAll' : 'inputSyncPillVisible', {
              count: syncCount,
            })}
          </button>
        )}
        {delayedSendProgress && delayedSendProgress.status === 'running' && (
          <span className="status-bar-sending">
            <span>
              {t('sendingProgressLabel', {
                percent:
                  delayedSendProgress.total_bytes > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (delayedSendProgress.sent_bytes /
                            delayedSendProgress.total_bytes) *
                            100
                        )
                      )
                    : 0,
              })}
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ padding: 1 }}
              title={t('cancel')}
              onClick={() => cancelDelayedSend(delayedSendProgress.session_id)}
            >
              <X size={11} />
            </button>
          </span>
        )}
        {encodingLabel && <span className="status-bar-item">{encodingLabel}</span>}
        {dimsLabel && <span className="status-bar-item">{dimsLabel}</span>}
        <span className="status-bar-traffic" title="Up / Down network traffic">
          <span className="traffic-up">
            <ArrowUp size={11} />
            {formatTrafficRate(traffic.txRate)} ({formatTrafficBytes(traffic.txBytes)})
          </span>
          <span className="traffic-down">
            <ArrowDown size={11} />
            {formatTrafficRate(traffic.rxRate)} ({formatTrafficBytes(traffic.rxBytes)})
          </span>
        </span>
      </div>
    </footer>
  );
};

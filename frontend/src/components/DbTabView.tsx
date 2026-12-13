import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { getDbEngineBadge, useAppStore } from '../store/useAppStore';
import type { DbQueryResult, DbTabItem } from '../types';

interface DbTabViewProps {
  tab: DbTabItem;
}

const DEFAULT_SQL_SAMPLE = 'SELECT 1 AS ok;';

function escapeCsvCell(value: string | null): string {
  if (value === null) return '';
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export const DbTabView: React.FC<DbTabViewProps> = ({ tab }) => {
  const { t } = useI18n();
  const transport = useAppStore((s) => s.transport);
  const reconnectDbTab = useAppStore((s) => s.reconnectDbTab);

  const [sql, setSql] = useState(DEFAULT_SQL_SAMPLE);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DbQueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const [copiedCsv, setCopiedCsv] = useState(false);

  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);

  const [editorRatio, setEditorRatio] = useState(0.38);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current || !splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = (e.clientY - rect.top) / rect.height;
      setEditorRatio(Math.min(0.8, Math.max(0.15, ratio)));
    };
    const onMouseUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const executeSql = useCallback(async () => {
    const trimmed = sql.trim();
    if (!trimmed || tab.sessionId === null || tab.status !== 'connected' || running) {
      return;
    }
    setRunning(true);
    setQueryError(null);
    const started = performance.now();
    try {
      const res = await transport.dbExecuteQuery(tab.sessionId, trimmed);
      setResult(res);
      setLastElapsedMs(res.elapsed_ms);
      setHistory((prev) => {
        if (prev[prev.length - 1] === trimmed) return prev;
        const next = [...prev, trimmed];
        return next.length > 50 ? next.slice(next.length - 50) : next;
      });
      setHistoryIdx(-1);
    } catch (err: unknown) {
      const elapsed = Math.round(performance.now() - started);
      setResult(null);
      setLastElapsedMs(elapsed);
      setQueryError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [sql, tab.sessionId, tab.status, running, transport]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void executeSql();
    }
  };

  const handleHistoryPrev = () => {
    if (history.length === 0) return;
    const nextIdx =
      historyIdx === -1 ? history.length - 1 : Math.max(0, historyIdx - 1);
    setHistoryIdx(nextIdx);
    setSql(history[nextIdx] ?? '');
  };

  const handleHistoryNext = () => {
    if (history.length === 0 || historyIdx === -1) return;
    if (historyIdx >= history.length - 1) {
      setHistoryIdx(-1);
      setSql('');
      return;
    }
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setSql(history[nextIdx] ?? '');
  };

  const handleCopyCsv = async () => {
    if (!result || !result.is_result_set) return;
    const header = result.columns.map((c) => escapeCsvCell(c.name)).join(',');
    const body = result.rows
      .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\n');
    const csv = body ? `${header}\n${body}` : header;
    try {
      await navigator.clipboard.writeText(csv);
      setCopiedCsv(true);
      window.setTimeout(() => setCopiedCsv(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const canRun = tab.status === 'connected' && tab.sessionId !== null && !!sql.trim() && !running;
  const statusLabel =
    tab.status === 'connected'
      ? t('dbConnected')
      : tab.status === 'connecting'
        ? t('dbConnecting')
        : t('dbDisconnected');

  return (
    <div className="db-workbench">
      <div className="db-toolbar">
        <div className="db-toolbar-info">
          <span className="protocol-badge db-engine-badge">
            <Database size={12} />
            {getDbEngineBadge(tab.dbEngine)}
          </span>
          <span className="db-host-label" title={tab.hostLabel}>
            {tab.hostLabel}
          </span>
          {tab.databaseName && (
            <span className="db-name-chip" title={tab.databaseName}>
              {tab.databaseName}
            </span>
          )}
          {tab.serverVersion && (
            <span className="db-version-chip" title={tab.serverVersion}>
              {tab.serverVersion}
            </span>
          )}
          <span className={`db-status-pill is-${tab.status}`}>{statusLabel}</span>
        </div>

        <div className="db-toolbar-actions">
          <button
            type="button"
            className="btn-primary db-run-btn"
            disabled={!canRun}
            onClick={() => void executeSql()}
            title={`${t('dbRunQuery')} (Ctrl/Cmd+Enter)`}
          >
            <Play size={13} />
            {running ? t('dbRunning') : t('dbRunQuery')}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setSql('');
              setHistoryIdx(-1);
            }}
            title={t('dbClearSql')}
          >
            <Trash2 size={13} />
            {t('dbClearSql')}
          </button>
          <button
            type="button"
            className="btn-secondary icon-only"
            disabled={history.length === 0 || historyIdx === 0}
            onClick={handleHistoryPrev}
            title={t('dbHistoryPrev')}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary icon-only"
            disabled={history.length === 0 || historyIdx === -1}
            onClick={handleHistoryNext}
            title={t('dbHistoryNext')}
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={tab.status === 'connecting'}
            onClick={() => void reconnectDbTab(tab.id)}
            title={t('reconnectBtn')}
          >
            <RefreshCw size={13} />
            {t('reconnectBtn')}
          </button>
        </div>
      </div>

      <div className="db-split-body" ref={splitContainerRef}>
        <div
          className="db-editor-pane"
          style={{ height: `${Math.round(editorRatio * 100)}%` }}
        >
          <textarea
            className="db-sql-input"
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('dbSqlPlaceholder')}
            spellCheck={false}
          />
        </div>

        <div
          className="db-resizer"
          onMouseDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
          }}
        />

        <div className="db-result-pane">
          {tab.status === 'connecting' ? (
            <div className="db-empty-state">{t('dbConnecting')}</div>
          ) : tab.status === 'error' && tab.sessionId === null ? (
            <div className="db-status-card is-error">
              <div className="db-status-card-header">
                <AlertCircle size={16} />
                <span>{t('dbConnectionFailed')}</span>
              </div>
              <p className="db-status-card-message">
                {tab.errorMessage || t('dbDisconnected')}
              </p>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void reconnectDbTab(tab.id)}
              >
                <RefreshCw size={13} />
                {t('reconnectBtn')}
              </button>
            </div>
          ) : queryError ? (
            <div className="db-status-card is-error">
              <div className="db-status-card-header">
                <AlertCircle size={16} />
                <span>{t('dbQueryError')}</span>
                {lastElapsedMs !== null && (
                  <span className="db-elapsed-badge">{lastElapsedMs} ms</span>
                )}
              </div>
              <pre className="db-error-pre">{queryError}</pre>
            </div>
          ) : result ? (
            result.is_result_set ? (
              <div className="db-result-table-wrap">
                <div className="db-result-meta">
                  <span>
                    {result.rows.length} {t('dbRowsReturned')}
                    {result.truncated ? ` (${t('dbTruncated')})` : ''}
                  </span>
                  <span className="db-elapsed-badge">
                    {t('dbElapsed')}: {result.elapsed_ms} ms
                  </span>
                  <button
                    type="button"
                    className="btn-secondary db-copy-csv-btn"
                    onClick={() => void handleCopyCsv()}
                  >
                    <Copy size={12} />
                    {copiedCsv ? t('dbCopiedCsv') : t('dbCopyCsv')}
                  </button>
                </div>
                <div className="db-table-scroll">
                  <table className="db-result-table">
                    <thead>
                      <tr>
                        <th className="db-row-num-col">#</th>
                        {result.columns.map((col, idx) => (
                          <th key={`${col.name}-${idx}`}>
                            <div className="db-col-header">
                              <span className="db-col-name">{col.name}</span>
                              {col.type_name && (
                                <span className="db-col-type">{col.type_name}</span>
                              )}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={result.columns.length + 1}
                            className="db-no-rows-cell"
                          >
                            {t('dbEmptyResultSet')}
                          </td>
                        </tr>
                      ) : (
                        result.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            <td className="db-row-num-col">{rIdx + 1}</td>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx}>
                                {cell === null ? (
                                  <span className="db-null-badge">NULL</span>
                                ) : (
                                  cell
                                )}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="db-status-card is-success">
                <div className="db-status-card-header">
                  <CheckCircle2 size={16} />
                  <span>{t('dbStatementCompleted')}</span>
                  <span className="db-elapsed-badge">
                    {t('dbElapsed')}: {result.elapsed_ms} ms
                  </span>
                </div>
                <div className="db-status-metrics">
                  <div className="db-metric-item">
                    <span className="db-metric-label">{t('dbResultStatus')}</span>
                    <span className="db-metric-value">{result.message}</span>
                  </div>
                  <div className="db-metric-item">
                    <span className="db-metric-label">{t('dbRowsAffected')}</span>
                    <span className="db-metric-value">{result.rows_affected}</span>
                  </div>
                  <div className="db-metric-item">
                    <span className="db-metric-label">{t('dbElapsed')}</span>
                    <span className="db-metric-value">{result.elapsed_ms} ms</span>
                  </div>
                </div>
              </div>
            )
          ) : (
            <div className="db-empty-state">{t('dbRunPromptHint')}</div>
          )}
        </div>
      </div>
    </div>
  );
};

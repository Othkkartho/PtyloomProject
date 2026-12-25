import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export const DelayedSendModal: React.FC = () => {
  const { t } = useI18n();
  const {
    transport,
    settings,
    delayedSendModalTarget,
    delayedSendProgress,
    closeDelayedSendModal,
    setDelayedSendProgress,
  } = useAppStore();

  const [text, setText] = useState('');
  const [chunkSize, setChunkSize] = useState(64);
  const [chunkDelayMs, setChunkDelayMs] = useState(15);
  const [lineDelayMs, setLineDelayMs] = useState(20);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!delayedSendModalTarget) return;
    setText(delayedSendModalTarget.initialText);
    setChunkSize(settings.paste_delay_chunk_size ?? 64);
    setChunkDelayMs(settings.paste_delay_ms ?? 15);
    setLineDelayMs(settings.paste_delay_line_ms ?? 20);
    setSending(false);
    setDelayedSendProgress(null);
  }, [delayedSendModalTarget, settings, setDelayedSendProgress]);

  if (!delayedSendModalTarget) return null;

  const handleSend = async () => {
    if (!text) return;
    setSending(true);
    try {
      const transferId = `delay-${Date.now()}`;
      await transport.writeSessionDelayed(
        delayedSendModalTarget.sessionId,
        text,
        Math.max(1, chunkSize),
        Math.max(0, chunkDelayMs),
        Math.max(0, lineDelayMs),
        transferId
      );
    } finally {
      setSending(false);
    }
  };

  const handleCancel = async () => {
    await transport.cancelDelayedWrite(delayedSendModalTarget.sessionId);
    setSending(false);
  };

  const pct =
    delayedSendProgress && delayedSendProgress.total_bytes > 0
      ? Math.min(
          100,
          Math.round(
            (delayedSendProgress.sent_bytes / delayedSendProgress.total_bytes) * 100
          )
        )
      : 0;

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ width: 'min(520px, 94vw)' }}>
        <div className="modal-header">
          <span>{t('delayedSendTitle')}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              if (sending) void handleCancel();
              closeDelayedSendModal();
            }}
            aria-label={t('close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {t('delayedSendDesc')}
          </div>
          <textarea
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('delayedSendPlaceholder')}
            style={{ fontFamily: 'monospace', fontSize: 12 }}
            disabled={sending}
          />
          <div style={{ display: 'flex', gap: 10 }}>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('fieldPasteDelayChunkSize')}</span>
              <input
                type="number"
                min={1}
                max={4096}
                value={chunkSize}
                onChange={(e) => setChunkSize(Math.max(1, Number(e.target.value) || 64))}
                disabled={sending}
              />
            </label>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('fieldPasteDelayMs')}</span>
              <input
                type="number"
                min={0}
                max={5000}
                value={chunkDelayMs}
                onChange={(e) => setChunkDelayMs(Math.max(0, Number(e.target.value) || 0))}
                disabled={sending}
              />
            </label>
            <label className="form-field" style={{ flex: 1 }}>
              <span>{t('fieldPasteDelayLineMs')}</span>
              <input
                type="number"
                min={0}
                max={5000}
                value={lineDelayMs}
                onChange={(e) => setLineDelayMs(Math.max(0, Number(e.target.value) || 0))}
                disabled={sending}
              />
            </label>
          </div>
          {delayedSendProgress && (
            <div className="modem-progress-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>{delayedSendProgress.status}</span>
                <span>
                  {delayedSendProgress.sent_bytes} / {delayedSendProgress.total_bytes} B ({pct}%)
                </span>
              </div>
              <div className="transfer-progress-track">
                <div className="transfer-progress-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          {sending ? (
            <button type="button" className="btn-danger" onClick={() => void handleCancel()}>
              {t('delayedSendCancelBtn')}
            </button>
          ) : (
            <>
              <button type="button" className="btn-secondary" onClick={closeDelayedSendModal}>
                {t('close')}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!text}
                onClick={() => void handleSend()}
              >
                {t('delayedSendBtn')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

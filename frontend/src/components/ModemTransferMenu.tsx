import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronRight } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type {
  ModemDirection,
  ModemProtocol,
  SessionId,
  TaskNotificationVariant,
} from '../types';

const PROTOCOLS: readonly ModemProtocol[] = ['xmodem', 'ymodem', 'zmodem'];
const VIEWPORT_MARGIN = 8;

interface SubmenuProps {
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Keeps nested submenus on the side their parent opened to. */
  preferLeft?: boolean;
  children: (openLeft: boolean) => React.ReactNode;
}

const Submenu: React.FC<SubmenuProps> = ({
  label,
  icon,
  disabled = false,
  preferLeft = false,
  children,
}) => {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [openLeft, setOpenLeft] = useState(preferLeft);
  const [shiftY, setShiftY] = useState(0);
  const isOpen = open && !disabled;

  useLayoutEffect(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!isOpen || !anchor || !menu) return;
    const fitsRight =
      anchor.right + menu.offsetWidth <= window.innerWidth - VIEWPORT_MARGIN;
    const fitsLeft = anchor.left - menu.offsetWidth >= VIEWPORT_MARGIN;
    setOpenLeft(fitsLeft && (preferLeft || !fitsRight));
    const overflow =
      anchor.top + menu.offsetHeight - (window.innerHeight - VIEWPORT_MARGIN);
    setShiftY(Math.max(0, overflow));
  }, [isOpen, preferLeft]);

  return (
    <div
      ref={anchorRef}
      className={`context-submenu-anchor ${isOpen ? 'is-open' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="context-menu-item"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setOpen(true)}
      >
        {icon}
        <span>{label}</span>
        <ChevronRight size={13} className="context-submenu-arrow" />
      </button>
      {isOpen && (
        <div
          ref={menuRef}
          className={`context-menu context-submenu ${openLeft ? 'open-left' : ''}`}
          style={shiftY > 0 ? { marginTop: -shiftY } : undefined}
        >
          {children(openLeft)}
        </div>
      )}
    </div>
  );
};

interface ModemTransferMenuProps {
  sessionId: SessionId | null;
  tabId: string;
  paneId: string;
  disabled?: boolean;
  onDone: () => void;
}

/** X/Y/ZMODEM transfers for remote commands that were not detected automatically. */
export const ModemTransferMenu: React.FC<ModemTransferMenuProps> = ({
  sessionId,
  tabId,
  paneId,
  disabled = false,
  onDone,
}) => {
  const { t } = useI18n();

  const notify = (title: string, message: string, variant: TaskNotificationVariant) =>
    useAppStore.getState().addTaskNotification({ tabId, paneId, title, message, variant });
  const notifyError = (err: unknown) =>
    notify(t('modemErrorTitle'), err instanceof Error ? err.message : String(err), 'error');

  // App.tsx only reports transfers that the remote triggered, so this one reports its own.
  const runTransfer = async (protocol: ModemProtocol, direction: ModemDirection) => {
    onDone();
    if (sessionId === null) return;
    const { transport } = useAppStore.getState();
    const titleKey: MessageKey =
      direction === 'send' ? 'modemMenuSendTitle' : 'modemMenuReceiveTitle';
    const title = t(titleKey, { protocol: protocol.toUpperCase() });
    const completed: string[] = [];
    let skipped = 0;
    let started = false;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    try {
      let start: () => Promise<void>;
      if (direction === 'send') {
        const paths = (await transport.pickUploadFiles()).map((f) => f.path);
        if (paths.length === 0) return;
        // XMODEM has no batch mode.
        const batch = protocol === 'xmodem' ? paths.slice(0, 1) : paths;
        start = () => transport.modemSendFiles(sessionId, protocol, batch);
      } else {
        const saveDir = await transport.pickFolderPath();
        if (!saveDir) return;
        start = () => transport.modemReceiveFiles(sessionId, protocol, saveDir);
      }

      unsubscribe = await transport.onModemProgress?.((event) => {
        if (
          event.session_id !== sessionId ||
          event.protocol !== protocol ||
          event.direction !== direction
        ) {
          return;
        }
        if (event.status === 'completed') {
          completed.push(event.file_name);
        } else if (event.status === 'skipped') {
          skipped += 1;
        } else if (event.status === 'cancelled') {
          cancelled = true;
        } else if (event.status === 'running' && !started && event.file_name) {
          started = true;
          notify(title, t('modemStarted', { name: event.file_name }), 'info');
        }
      });
      await start();

      if (completed.length > 0) {
        notify(
          title,
          completed.length === 1
            ? t('modemCompleted', { name: completed[0] })
            : t('modemCompletedCount', { count: completed.length }),
          'success'
        );
      }
      if (skipped > 0) notify(title, t('modemSkipped', { count: skipped }), 'info');
    } catch (err) {
      if (cancelled) {
        notify(title, t('modemCancelled'), 'info');
      } else {
        notifyError(err);
      }
    } finally {
      unsubscribe?.();
    }
  };

  const sendCancelCode = () => {
    onDone();
    if (sessionId === null) return;
    void useAppStore.getState().transport.modemCancel(sessionId).catch(notifyError);
  };

  return (
    <Submenu
      label={t('modemMenuTransfer')}
      icon={<ArrowLeftRight size={13} />}
      disabled={disabled || sessionId === null}
    >
      {(openLeft) => (
        <>
          {PROTOCOLS.map((protocol) => {
            const name = protocol.toUpperCase();
            return (
              <Submenu key={protocol} label={name} preferLeft={openLeft}>
                {() => (
                  <>
                    <button
                      type="button"
                      className="context-menu-item"
                      onClick={() => void runTransfer(protocol, 'send')}
                    >
                      <span>{t('modemMenuSend', { protocol: name })}</span>
                    </button>
                    <button
                      type="button"
                      className="context-menu-item"
                      onClick={() => void runTransfer(protocol, 'receive')}
                    >
                      <span>{t('modemMenuReceive', { protocol: name })}</span>
                    </button>
                  </>
                )}
              </Submenu>
            );
          })}
          <div className="context-menu-sep" />
          <button type="button" className="context-menu-item" onClick={sendCancelCode}>
            <span>{t('modemMenuCancelCode')}</span>
          </button>
        </>
      )}
    </Submenu>
  );
};

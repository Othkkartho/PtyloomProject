import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Keyboard } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { isTerminalTab, useAppStore } from '../store/useAppStore';
import type { InputSyncScope } from '../types';
import { firstPane } from '../utils/splitTree';
import { focusTerminal } from '../utils/terminalRegistry';

export const INPUT_SYNC_OPTIONS: ReadonlyArray<{
  mode: InputSyncScope;
  labelKey: MessageKey;
}> = [
  { mode: 'current', labelKey: 'inputSyncCurrent' },
  { mode: 'all', labelKey: 'inputSyncAll' },
  { mode: 'visible', labelKey: 'inputSyncVisible' },
];

const VIEWPORT_MARGIN = 8;

interface KeyInputSyncMenuProps {
  /** Which kind of menu hosts the entry; decides the row styling. */
  variant: 'context' | 'menubar';
  onDone: () => void;
}

/** Cascading key input sync entry. Opens and flips like the submenus of ModemTransferMenu. */
export const KeyInputSyncMenu: React.FC<KeyInputSyncMenuProps> = ({ variant, onDone }) => {
  const { t } = useI18n();
  const inputSyncMode = useAppStore((s) => s.inputSyncMode);
  const setInputSyncMode = useAppStore((s) => s.setInputSyncMode);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [openLeft, setOpenLeft] = useState(false);
  const [shiftY, setShiftY] = useState(0);

  useLayoutEffect(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!open || !anchor || !menu) return;
    const fitsRight =
      anchor.right + menu.offsetWidth <= window.innerWidth - VIEWPORT_MARGIN;
    const fitsLeft = anchor.left - menu.offsetWidth >= VIEWPORT_MARGIN;
    setOpenLeft(fitsLeft && !fitsRight);
    const overflow =
      anchor.top + menu.offsetHeight - (window.innerHeight - VIEWPORT_MARGIN);
    setShiftY(Math.max(0, overflow));
  }, [open]);

  const selectScope = (mode: InputSyncScope) => {
    setInputSyncMode(inputSyncMode === mode ? 'off' : mode);
    onDone();
    const { tabs, activeTabId } = useAppStore.getState();
    const activeTab = tabs.find((item) => item.id === activeTabId);
    if (activeTab && isTerminalTab(activeTab)) {
      focusTerminal(firstPane(activeTab.root).id);
    }
  };

  const isMenubar = variant === 'menubar';
  const itemClass = isMenubar ? 'menubar-item' : 'context-menu-item';
  const iconClass = isMenubar ? 'menubar-item-icon' : 'context-menu-check';
  const labelClass = isMenubar ? 'menubar-item-label' : undefined;

  return (
    <div
      ref={anchorRef}
      className={`context-submenu-anchor ${open ? 'is-open' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        role="menuitem"
        className={itemClass}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {isMenubar ? (
          <span className={iconClass}>
            <Keyboard size={13} />
          </span>
        ) : (
          <Keyboard size={13} />
        )}
        <span className={labelClass}>{t('inputSyncTitle')}</span>
        <ChevronRight size={13} className="context-submenu-arrow" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className={`context-menu context-submenu ${isMenubar ? 'menubar-submenu' : ''} ${
            openLeft ? 'open-left' : ''
          }`}
          style={shiftY > 0 ? { marginTop: -shiftY } : undefined}
        >
          {INPUT_SYNC_OPTIONS.map(({ mode, labelKey }) => (
            <button
              key={mode}
              type="button"
              role="menuitemcheckbox"
              aria-checked={inputSyncMode === mode}
              className={itemClass}
              onClick={() => selectScope(mode)}
            >
              <span className={iconClass}>
                {inputSyncMode === mode ? <Check size={13} /> : null}
              </span>
              <span className={labelClass}>{t(labelKey)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

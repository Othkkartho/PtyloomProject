import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface ComboOption {
  value: string;
  label: string;
}

interface SearchableComboBoxProps {
  options: ComboOption[];
  value: string;
  onChange: (value: string) => void;
  displayLabel?: string;
  searchPlaceholder: string;
  emptyText: string;
  loading?: boolean;
  loadingText?: string;
  allowCustomNumeric?: {
    min: number;
    max: number;
    suffix?: string;
  };
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxListHeight: number;
}

export const SearchableComboBox: React.FC<SearchableComboBoxProps> = ({
  options,
  value,
  onChange,
  displayLabel,
  searchPlaceholder,
  emptyText,
  loading = false,
  loadingText,
  allowCustomNumeric,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = !q
      ? options
      : options.filter(
          (o) =>
            o.label.toLowerCase().includes(q) ||
            o.value.toLowerCase().includes(q)
        );

    if (allowCustomNumeric && q) {
      const parsed = Number(q.replace(/px$/i, '').trim());
      if (
        Number.isInteger(parsed) &&
        parsed >= allowCustomNumeric.min &&
        parsed <= allowCustomNumeric.max &&
        !matched.some((o) => o.value === String(parsed))
      ) {
        return [
          {
            value: String(parsed),
            label: `${parsed}${allowCustomNumeric.suffix ?? ''}`,
          },
          ...matched,
        ];
      }
    }

    return matched;
  }, [options, query, allowCustomNumeric]);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const margin = 10;
    const searchHeaderHeight = 38;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableHeight = Math.max(
      110,
      Math.min(250, (openUp ? spaceAbove : spaceBelow) - gap)
    );
    const left = Math.max(
      margin,
      Math.min(rect.left, window.innerWidth - rect.width - margin)
    );

    if (openUp) {
      setCoords({
        bottom: window.innerHeight - rect.top + gap,
        left,
        width: rect.width,
        maxListHeight: Math.max(80, availableHeight - searchHeaderHeight),
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left,
        width: rect.width,
        maxListHeight: Math.max(80, availableHeight - searchHeaderHeight),
      });
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    setQuery('');
    setHighlightIdx(0);
    updatePopoverPosition();
    window.setTimeout(() => searchRef.current?.focus(), 15);

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onScrollOrResize = (e: Event) => {
      if (
        e.type === 'scroll' &&
        popoverRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      updatePopoverPosition();
    };

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePopoverPosition]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  const currentOption = options.find((o) => o.value === value);
  const triggerText =
    displayLabel ??
    currentOption?.label ??
    (allowCustomNumeric?.suffix ? `${value}${allowCustomNumeric.suffix}` : value);

  const selectValue = (val: string) => {
    onChange(val);
    setOpen(false);
  };

  return (
    <div className="searchable-combobox" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="folder-picker-trigger"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="row-label" style={{ textAlign: 'left' }}>
          {triggerText}
        </span>
        <ChevronDown
          size={14}
          style={{ color: 'var(--text-muted)', flexShrink: 0 }}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            className="searchable-combobox-popover"
            style={{
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
            }}
          >
            <div className="folder-picker-search">
              <Search
                size={13}
                style={{ color: 'var(--text-muted)', flexShrink: 0 }}
              />
              <input
                ref={searchRef}
                type="text"
                placeholder={searchPlaceholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpen(false);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightIdx((i) =>
                      Math.min(Math.max(0, filtered.length - 1), i + 1)
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const target = filtered[highlightIdx] ?? filtered[0];
                    if (target) {
                      selectValue(target.value);
                    }
                  }
                }}
              />
            </div>

            <div
              className="folder-picker-list"
              style={{ maxHeight: coords.maxListHeight }}
            >
              {loading ? (
                <div className="folder-picker-empty">
                  {loadingText ?? '...'}
                </div>
              ) : filtered.length === 0 ? (
                <div className="folder-picker-empty">{emptyText}</div>
              ) : (
                filtered.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightIdx;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={`folder-picker-row ${isSelected ? 'selected' : ''} ${
                        isHighlighted ? 'highlighted' : ''
                      }`}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => selectValue(opt.value)}
                    >
                      <span
                        className="row-label"
                        style={{ flex: 1, minWidth: 0, textAlign: 'left' }}
                      >
                        {opt.label}
                      </span>
                      {isSelected && (
                        <Check
                          size={13}
                          style={{ color: 'var(--accent)', flexShrink: 0 }}
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

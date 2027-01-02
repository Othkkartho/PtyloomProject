import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n, type MessageKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { focusTerminal } from '../utils/terminalRegistry';

interface TutorialStep {
  /** `data-tutorial-id` values; the spotlight surrounds all that are visible. */
  targets: readonly string[];
  titleKey: MessageKey;
  bodyKey: MessageKey;
}

const STEPS: readonly TutorialStep[] = [
  {
    targets: ['session-manager-btn', 'quick-connect-btn'],
    titleKey: 'tutorialSessionsTitle',
    bodyKey: 'tutorialSessionsBody',
  },
  {
    targets: ['group-tabbar-first'],
    titleKey: 'tutorialTabsTitle',
    bodyKey: 'tutorialTabsBody',
  },
  {
    targets: ['input-sync-btn'],
    titleKey: 'tutorialSyncTitle',
    bodyKey: 'tutorialSyncBody',
  },
  {
    targets: ['font-toolbar'],
    titleKey: 'tutorialFontTitle',
    bodyKey: 'tutorialFontBody',
  },
  {
    targets: ['encoding-btn'],
    titleKey: 'tutorialEncodingTitle',
    bodyKey: 'tutorialEncodingBody',
  },
  {
    targets: ['settings-btn'],
    titleKey: 'tutorialSettingsTitle',
    bodyKey: 'tutorialSettingsBody',
  },
];

const VIEWPORT_MARGIN = 12;
const RING_PADDING = 4;
const ARROW_GAP = 14;
const ARROW_INSET = 20;
/** Wide targets such as the tab bar are pointed at near their start, where the content is. */
const MAX_ARROW_OFFSET = 90;
/** Targets also move without a resize event, e.g. when the toolbar font name loads. */
const REMEASURE_INTERVAL_MS = 300;

interface TutorialLayout {
  ring: { left: number; top: number; width: number; height: number } | null;
  bubble: { left: number; top: number };
  arrow: { side: 'top' | 'bottom'; left: number } | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function measureTargets(ids: readonly string[]): DOMRect | null {
  const rects = ids
    .map((id) => document.querySelector(`[data-tutorial-id="${id}"]`)?.getBoundingClientRect())
    .filter(
      (r): r is DOMRect =>
        r !== undefined &&
        r.width > 0 &&
        r.height > 0 &&
        r.left >= 0 &&
        r.top >= 0 &&
        r.left < window.innerWidth &&
        r.top < window.innerHeight
    );
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.min(window.innerWidth, Math.max(...rects.map((r) => r.right)));
  const bottom = Math.min(window.innerHeight, Math.max(...rects.map((r) => r.bottom)));
  return new DOMRect(left, top, right - left, bottom - top);
}

/** Places the bubble below or above the target, or in the center when there is no target. */
function computeLayout(target: DOMRect | null, width: number, height: number): TutorialLayout {
  const centered: TutorialLayout = {
    ring: null,
    bubble: {
      left: Math.max(0, (window.innerWidth - width) / 2),
      top: Math.max(0, (window.innerHeight - height) / 2),
    },
    arrow: null,
  };
  if (!target) return centered;

  const below = target.bottom + RING_PADDING + ARROW_GAP;
  const above = target.top - RING_PADDING - ARROW_GAP - height;
  const fitsBelow = below + height <= window.innerHeight - VIEWPORT_MARGIN;
  if (!fitsBelow && above < VIEWPORT_MARGIN) return centered;

  const pointX = target.left + Math.min(target.width / 2, MAX_ARROW_OFFSET);
  const left = clamp(
    pointX - width / 2,
    VIEWPORT_MARGIN,
    Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN)
  );
  return {
    ring: {
      left: target.left - RING_PADDING,
      top: target.top - RING_PADDING,
      width: target.width + RING_PADDING * 2,
      height: target.height + RING_PADDING * 2,
    },
    bubble: { left, top: fitsBelow ? below : above },
    arrow: {
      side: fitsBelow ? 'top' : 'bottom',
      left: clamp(pointX - left, ARROW_INSET, width - ARROW_INSET),
    },
  };
}

/** Speech bubble tour of the main controls, shown on first launch and from the Help menu. */
export const OnboardingTutorial: React.FC = () => {
  const { language, t } = useI18n();
  const [stepIndex, setStepIndex] = useState(0);
  const [layout, setLayout] = useState<TutorialLayout | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  const close = useCallback(() => {
    const { settings, settingsLoaded, updateSettings, setTutorialOpen, getActivePane } =
      useAppStore.getState();
    // Saving settings that were never loaded would overwrite the user's own with defaults.
    if (settingsLoaded && !settings.tutorial_completed) {
      void updateSettings({ ...settings, tutorial_completed: true });
    }
    setTutorialOpen(false);
    const pane = getActivePane();
    if (pane) focusTerminal(pane.id);
  }, []);

  useLayoutEffect(() => {
    const measure = () => {
      const bubble = bubbleRef.current;
      if (!bubble) return;
      const next = computeLayout(
        measureTargets(step.targets),
        bubble.offsetWidth,
        bubble.offsetHeight
      );
      setLayout((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = window.setInterval(measure, REMEASURE_INTERVAL_MS);
    return () => {
      window.removeEventListener('resize', measure);
      window.clearInterval(timer);
    };
  }, [step, language]);

  const isPlaced = layout !== null;
  useEffect(() => {
    // Hidden elements cannot take focus, so wait for the first placement.
    if (isPlaced) primaryRef.current?.focus();
  }, [stepIndex, isPlaced]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const insideBubble = bubbleRef.current?.contains(e.target as Node | null) ?? false;
      if (e.key === 'Escape') {
        close();
      } else if (e.key === 'ArrowRight') {
        setStepIndex((i) => Math.min(i + 1, STEPS.length - 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIndex((i) => Math.max(i - 1, 0));
      } else if (insideBubble) {
        return;
      } else {
        // Keys must not reach the terminal behind the tutorial.
        primaryRef.current?.focus();
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close]);

  return (
    <div className={`tutorial-overlay ${layout?.ring ? '' : 'is-dimmed'}`}>
      {layout?.ring && <div className="tutorial-ring" style={layout.ring} />}
      <div
        ref={bubbleRef}
        className="tutorial-bubble"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tutorial-title"
        aria-describedby="tutorial-body"
        style={layout ? layout.bubble : { left: 0, top: 0, visibility: 'hidden' }}
      >
        {layout?.arrow && (
          <span
            className={`tutorial-arrow on-${layout.arrow.side}`}
            style={{ left: layout.arrow.left }}
            aria-hidden="true"
          />
        )}
        <div className="tutorial-header">
          <strong id="tutorial-title">{t(step.titleKey)}</strong>
          <span className="tutorial-progress">
            {stepIndex + 1} / {STEPS.length}
          </span>
        </div>
        <p id="tutorial-body" className="tutorial-body">
          {t(step.bodyKey)}
        </p>
        <div className="tutorial-actions">
          {!isLast && (
            <button type="button" className="tutorial-skip" onClick={close}>
              {t('tutorialSkip')}
            </button>
          )}
          <span className="tutorial-actions-gap" />
          {stepIndex > 0 && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStepIndex(stepIndex - 1)}
            >
              {t('tutorialPrev')}
            </button>
          )}
          <button
            ref={primaryRef}
            type="button"
            className="btn-primary"
            onClick={isLast ? close : () => setStepIndex(stepIndex + 1)}
          >
            {t(isLast ? 'tutorialFinish' : 'tutorialNext')}
          </button>
        </div>
      </div>
    </div>
  );
};

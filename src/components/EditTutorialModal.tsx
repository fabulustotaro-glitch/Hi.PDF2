import { ArrowLeft, ArrowRight, Check, Image as ImageIcon, MousePointer2, ScanText, X } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export const EDIT_TUTORIAL_STORAGE_KEY = 'hipdf_edit_tutorial_dismissed_v1';

export function isEditTutorialDismissed(): boolean {
  try {
    return window.localStorage.getItem(EDIT_TUTORIAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setEditTutorialDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      window.localStorage.setItem(EDIT_TUTORIAL_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(EDIT_TUTORIAL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

interface EditTutorialModalProps {
  isOpen: boolean;
  initialStep?: number;
  onClose: (dontShowAgain: boolean) => void;
}

type TutorialTargetKey = 'edit-tools' | 'ocr-button' | 'images-button';
type PreferredPlacement = 'bottom' | 'top';

interface TutorialStepSpec {
  id: string;
  num: string;
  targetKey: TutorialTargetKey;
  preferredSide: PreferredPlacement;
  accent: 'blue' | 'emerald';
  title: string;
  description: string;
  Icon: React.FC<{ className?: string }>;
}

const TUTORIAL_STEPS: TutorialStepSpec[] = [
  {
    id: 'text-selection',
    num: '01',
    targetKey: 'edit-tools',
    preferredSide: 'bottom',
    accent: 'blue',
    title: 'Selezione e testo',
    description:
      'Clicca un testo sulla pagina per selezionarlo o spostarlo; fai doppio clic per modificarlo. Usa Multipla o Continua per selezionare più righe insieme.',
    Icon: MousePointer2,
  },
  {
    id: 'ocr-button',
    num: '02',
    targetKey: 'ocr-button',
    preferredSide: 'top',
    accent: 'emerald',
    title: 'Pulsante OCR',
    description:
      'Premi qui su pagine scansionate, foto o planimetrie per riconoscere testi, numeri e sigle tecniche trasformandoli in blocchi modificabili.',
    Icon: ScanText,
  },
  {
    id: 'images-button',
    num: '03',
    targetKey: 'images-button',
    preferredSide: 'top',
    accent: 'emerald',
    title: 'Pulsante IMMAGINI',
    description:
      'Premi qui per separare loghi, foto e grafici dal testo. Le immagini restano sotto al testo così puoi modificare o cancellare le scritte senza rovinarle.',
    Icon: ImageIcon,
  },
];

interface AnchorRect {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface CalloutPosition {
  top: number;
  left: number;
  width: number;
  placement: 'top' | 'bottom';
  arrowLeft: number;
}

function getViewportMetrics() {
  const vw = Math.min(
    window.innerWidth,
    document.documentElement.clientWidth || window.innerWidth
  );
  const vh = Math.min(
    window.innerHeight,
    document.documentElement.clientHeight || window.innerHeight
  );
  return { vw, vh };
}

export function findVisibleTutorialTarget(targetKey: TutorialTargetKey): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<HTMLElement>(
    `[data-tutorial-target="${targetKey}"]`
  );
  for (const el of candidates) {
    if (el.getClientRects().length === 0) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width >= 8 && rect.height >= 8) {
      return el;
    }
  }
  return null;
}

export function hasVisibleEditaTutorialTargets(): boolean {
  return TUTORIAL_STEPS.some((step) => findVisibleTutorialTarget(step.targetKey) !== null);
}

function toAnchorRect(el: HTMLElement): AnchorRect | null {
  const rect = el.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return null;
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.right,
    bottom: rect.bottom,
  };
}

function computeCalloutPosition(
  anchor: AnchorRect,
  cardHeight: number,
  preferredSide: PreferredPlacement
): CalloutPosition {
  const { vw, vh } = getViewportMetrics();
  const margin = 12;
  const gap = 14;
  const cardWidth = Math.min(340, Math.max(240, vw - margin * 2));
  const safeHeight = Math.max(160, cardHeight);

  const spaceAbove = anchor.top - margin;
  const spaceBelow = vh - anchor.bottom - margin;

  let placement: 'top' | 'bottom' = preferredSide;
  if (preferredSide === 'top' && spaceAbove < safeHeight + gap && spaceBelow >= safeHeight + gap) {
    placement = 'bottom';
  } else if (
    preferredSide === 'bottom' &&
    spaceBelow < safeHeight + gap &&
    spaceAbove >= safeHeight + gap
  ) {
    placement = 'top';
  } else if (preferredSide === 'top' && spaceAbove < safeHeight + gap && spaceBelow > spaceAbove) {
    placement = 'bottom';
  } else if (preferredSide === 'bottom' && spaceBelow < safeHeight + gap && spaceAbove > spaceBelow) {
    placement = 'top';
  }

  const rawTop =
    placement === 'top' ? anchor.top - safeHeight - gap : anchor.bottom + gap;
  const top = Math.max(margin, Math.min(vh - safeHeight - margin, rawTop));

  const anchorCenterX = anchor.left + anchor.width / 2;
  const rawLeft = anchorCenterX - cardWidth / 2;
  const left = Math.max(margin, Math.min(vw - cardWidth - margin, rawLeft));

  const arrowLeft = Math.max(22, Math.min(cardWidth - 22, anchorCenterX - left));

  return {
    top,
    left,
    width: cardWidth,
    placement,
    arrowLeft,
  };
}

export const EditTutorialModal: React.FC<EditTutorialModalProps> = ({
  isOpen,
  initialStep = 0,
  onClose,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => isEditTutorialDismissed());
  const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null);
  const [cardHeight, setCardHeight] = useState<number>(232);
  const [targetResolved, setTargetResolved] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const activeTargetElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setAnchorRect(null);
      setTargetResolved(false);
      activeTargetElRef.current = null;
      return;
    }
    const clampedInitial = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, initialStep));
    setStepIndex(clampedInitial);
    setDontShowAgain(isEditTutorialDismissed());
  }, [isOpen, initialStep]);

  const currentStep = TUTORIAL_STEPS[stepIndex] ?? TUTORIAL_STEPS[0];

  const syncAnchorRect = useCallback((): boolean => {
    const el = findVisibleTutorialTarget(currentStep.targetKey);
    if (!el) {
      activeTargetElRef.current = null;
      setAnchorRect(null);
      return false;
    }
    activeTargetElRef.current = el;
    const nextRect = toAnchorRect(el);
    if (!nextRect) {
      setAnchorRect(null);
      return false;
    }
    setAnchorRect((prev) => {
      if (
        prev &&
        Math.abs(prev.top - nextRect.top) < 0.5 &&
        Math.abs(prev.left - nextRect.left) < 0.5 &&
        Math.abs(prev.width - nextRect.width) < 0.5 &&
        Math.abs(prev.height - nextRect.height) < 0.5
      ) {
        return prev;
      }
      return nextRect;
    });
    setTargetResolved(true);
    return true;
  }, [currentStep.targetKey]);

  // Measure target when step changes; wait briefly if DOM is settling, or skip cleanly to an existing target
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    let rafId = 0;
    let retryTimer: number | null = null;
    let attempts = 0;
    const maxAttempts = 8;

    const target = findVisibleTutorialTarget(currentStep.targetKey);
    if (target) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    }

    const attemptSync = () => {
      if (cancelled) return;
      if (syncAnchorRect()) return;

      attempts += 1;
      if (attempts < maxAttempts) {
        retryTimer = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(attemptSync);
        }, 75);
        return;
      }

      // Target for this step is not in the DOM: skip to another mounted step or close cleanly
      const fallbackIdx = TUTORIAL_STEPS.findIndex(
        (step, idx) => idx !== stepIndex && findVisibleTutorialTarget(step.targetKey) !== null
      );
      if (fallbackIdx !== -1) {
        setStepIndex(fallbackIdx);
      } else {
        setTargetResolved(false);
        setAnchorRect(null);
        onClose(dontShowAgain);
      }
    };

    rafId = window.requestAnimationFrame(attemptSync);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [isOpen, stepIndex, currentStep.targetKey, syncAnchorRect, dontShowAgain, onClose]);

  const findAdjacentMountedStep = useCallback(
    (direction: 1 | -1): number | null => {
      for (let idx = stepIndex + direction; idx >= 0 && idx < TUTORIAL_STEPS.length; idx += direction) {
        if (findVisibleTutorialTarget(TUTORIAL_STEPS[idx].targetKey) !== null) {
          return idx;
        }
      }
      return null;
    },
    [stepIndex]
  );

  // Keep position synchronized on resize, scroll (capture across all containers), and DOM size changes
  useEffect(() => {
    if (!isOpen) return;

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        syncAnchorRect();
      });
    };

    window.addEventListener('resize', scheduleSync, { passive: true });
    window.addEventListener('scroll', scheduleSync, { capture: true, passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleSync);
      if (activeTargetElRef.current) ro.observe(activeTargetElRef.current);
      if (cardRef.current) ro.observe(cardRef.current);
      ro.observe(document.body);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('scroll', scheduleSync, true);
      ro?.disconnect();
    };
  }, [isOpen, syncAnchorRect, anchorRect !== null]);

  // Measure actual callout card height for exact top/bottom clamping
  useLayoutEffect(() => {
    if (!isOpen || !cardRef.current) return;
    const nextHeight = cardRef.current.offsetHeight;
    if (nextHeight > 0 && Math.abs(nextHeight - cardHeight) > 1) {
      setCardHeight(nextHeight);
    }
  }, [isOpen, stepIndex, anchorRect, cardHeight]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(dontShowAgain);
      } else if (e.key === 'ArrowRight') {
        const nextIdx = findAdjacentMountedStep(1);
        if (nextIdx !== null) setStepIndex(nextIdx);
      } else if (e.key === 'ArrowLeft') {
        const prevIdx = findAdjacentMountedStep(-1);
        if (prevIdx !== null) setStepIndex(prevIdx);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, dontShowAgain, onClose, findAdjacentMountedStep]);

  if (!isOpen || !targetResolved || !anchorRect || typeof document === 'undefined') {
    return null;
  }

  const pos = computeCalloutPosition(anchorRect, cardHeight, currentStep.preferredSide);
  const StepIcon = currentStep.Icon;
  const prevMountedStep = findAdjacentMountedStep(-1);
  const nextMountedStep = findAdjacentMountedStep(1);
  const isLast = nextMountedStep === null;

  const isEmerald = currentStep.accent === 'emerald';
  const spotlightPadding = 4;

  return createPortal(
    <>
      {/* Click-outside backdrop */}
      <div
        className="fixed inset-0 z-[60]"
        aria-hidden="true"
        onClick={() => onClose(dontShowAgain)}
      />

      {/* Spotlight ring anchored strictly over the target button */}
      <div
        aria-hidden="true"
        style={{
          top: `${Math.max(2, anchorRect.top - spotlightPadding)}px`,
          left: `${Math.max(2, anchorRect.left - spotlightPadding)}px`,
          width: `${anchorRect.width + spotlightPadding * 2}px`,
          height: `${anchorRect.height + spotlightPadding * 2}px`,
          boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.34)',
        }}
        className={`pointer-events-none fixed z-[61] rounded-xl ring-2 transition-all duration-200 ease-out ${
          isEmerald
            ? 'ring-emerald-400 dark:ring-emerald-400'
            : 'ring-blue-500 dark:ring-blue-400'
        }`}
      />

      {/* Anchored callout card positioned next to the target element */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-callout-title"
        style={{
          top: `${pos.top}px`,
          left: `${pos.left}px`,
          width: `${pos.width}px`,
        }}
        className="fixed z-[62] rounded-xl border border-slate-200/95 bg-white p-4 text-left shadow-[0_18px_40px_-10px_rgba(15,23,42,0.34),0_4px_12px_rgba(15,23,42,0.12)] transition-[top,left] duration-200 ease-out dark:border-slate-700 dark:bg-slate-900 dark:shadow-[0_20px_44px_-10px_rgba(0,0,0,0.72)]"
      >
        {/* Aligned arrow pointing directly to the highlighted button */}
        <span
          aria-hidden="true"
          style={{ left: `${pos.arrowLeft - 6}px` }}
          className={`pointer-events-none absolute h-3 w-3 rotate-45 border-slate-200/95 bg-white dark:border-slate-700 dark:bg-slate-900 ${
            pos.placement === 'top'
              ? '-bottom-[7px] border-r border-b'
              : '-top-[7px] border-t border-l'
          }`}
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                isEmerald
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
              }`}
            >
              <StepIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[10.5px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                Passo {currentStep.num} / 0{TUTORIAL_STEPS.length}
              </div>
              <h2
                id="edit-callout-title"
                className="font-display text-sm font-bold leading-snug text-slate-900 dark:text-slate-100"
              >
                {currentStep.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onClose(dontShowAgain)}
            aria-label="Chiudi tutorial"
            title="Chiudi"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Concise body */}
        <p className="mt-2.5 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
          {currentStep.description}
        </p>

        {/* Opt-out checkbox */}
        <label className="mt-3 flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => {
              const checked = e.target.checked;
              setDontShowAgain(checked);
              setEditTutorialDismissed(checked);
            }}
            className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-blue-600 focus:ring-2 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
          />
          <span>Non mostrare più all’apertura</span>
        </label>

        {/* Navigation controls */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div>
            {!isLast ? (
              <button
                type="button"
                onClick={() => onClose(dontShowAgain)}
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
              >
                Salta
              </button>
            ) : (
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                Fine guida
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {prevMountedStep !== null && (
              <button
                type="button"
                onClick={() => setStepIndex(prevMountedStep)}
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Indietro</span>
              </button>
            )}

            {nextMountedStep === null ? (
              <button
                type="button"
                onClick={() => onClose(dontShowAgain)}
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white shadow-xs transition-all hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>Ho capito</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex(nextMountedStep)}
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white shadow-xs transition-all hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
              >
                <span>Avanti</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
};

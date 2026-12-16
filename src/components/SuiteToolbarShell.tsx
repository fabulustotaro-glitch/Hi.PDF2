import React, { useLayoutEffect, useRef, useState } from 'react';
import { getVisualViewportRect } from '../utils/useViewportClamp';

export type SuiteToolbarTone = 'blue' | 'indigo' | 'emerald' | 'red' | 'amber' | 'slate';

const ACTIVE_ICON_TINTS: Record<SuiteToolbarTone, string> = {
  blue: 'text-blue-600 dark:text-blue-400',
  indigo: 'text-indigo-600 dark:text-indigo-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  red: 'text-red-600 dark:text-red-400',
  amber: 'text-amber-600 dark:text-amber-400',
  slate: 'text-slate-900 dark:text-slate-100',
};

const ACTIVE_RING_TINTS: Record<SuiteToolbarTone, string> = {
  blue: 'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-blue-500/25 dark:bg-slate-700 dark:text-white dark:ring-blue-400/40',
  indigo:
    'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-indigo-500/25 dark:bg-slate-700 dark:text-white dark:ring-indigo-400/40',
  emerald:
    'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-emerald-500/25 dark:bg-slate-700 dark:text-white dark:ring-emerald-400/40',
  red: 'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-red-500/25 dark:bg-slate-700 dark:text-white dark:ring-red-400/40',
  amber:
    'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-amber-500/25 dark:bg-slate-700 dark:text-white dark:ring-amber-400/40',
  slate:
    'bg-white text-slate-950 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-slate-300/80 dark:bg-slate-700 dark:text-white dark:ring-slate-500/60',
};

interface SuiteDockSegmentItemProps {
  icon: React.ReactNode;
  label: string;
  tone?: SuiteToolbarTone;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  tutorialTarget?: string;
  /** On medium viewports (< lg), keep label visible only when active to avoid crowding */
  collapseInactiveLabelOnMd?: boolean;
  className?: string;
  onClick: () => void;
}

/**
 * Segmento compatto e non invadente per la barra dock della suite Hi.PDF:
 * trasparente e leggero a riposo, si illumina in una scheda bianca elevata
 * con accento colorato solo sullo strumento attivo.
 */
export const SuiteToolbarTile: React.FC<SuiteDockSegmentItemProps> = ({
  icon,
  label,
  tone = 'blue',
  active = false,
  disabled = false,
  title,
  tutorialTarget,
  collapseInactiveLabelOnMd = true,
  className = '',
  onClick,
}) => {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title ?? label}
      aria-pressed={active}
      data-tutorial-target={tutorialTarget}
      className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide transition-all duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap ${
        active
          ? ACTIVE_RING_TINTS[tone]
          : 'text-slate-600 hover:bg-white/65 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center ${
          active ? ACTIVE_ICON_TINTS[tone] : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {icon}
      </span>
      <span
        className={
          collapseInactiveLabelOnMd && !active ? 'hidden lg:inline' : 'inline'
        }
      >
        {label}
      </span>
    </button>
  );
};

interface SuiteToolbarShellProps {
  ariaLabel: string;
  desktopDockContent: React.ReactNode;
  mobileBar: React.ReactNode;
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
  mobileDrawerContent: React.ReactNode;
}

/**
 * Barra dock centrata, leggera e riutilizzabile per Edita.PDF e i prossimi servizi Hi.PDF.
 */
export const SuiteToolbarShell: React.FC<SuiteToolbarShellProps> = ({
  ariaLabel,
  desktopDockContent,
  mobileBar,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  mobileDrawerContent,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const mobileBarRef = useRef<HTMLDivElement>(null);
  const [drawerBounds, setDrawerBounds] = useState<{ top: number; maxHeight: number }>({
    top: 108,
    maxHeight: 360,
  });

  useLayoutEffect(() => {
    if (!mobileDrawerOpen) return;

    const updateBounds = () => {
      const vv = getVisualViewportRect();
      const barRect = mobileBarRef.current?.getBoundingClientRect() ?? navRef.current?.getBoundingClientRect();
      const barBottom = barRect ? Math.max(vv.top, Math.round(barRect.bottom)) : vv.top + 108;
      const availableHeight = Math.max(160, Math.floor(vv.bottom - barBottom - 8));
      setDrawerBounds({
        top: barBottom,
        maxHeight: availableHeight,
      });
    };

    updateBounds();
    window.addEventListener('resize', updateBounds, { passive: true });
    window.visualViewport?.addEventListener('resize', updateBounds);
    window.visualViewport?.addEventListener('scroll', updateBounds);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && mobileBarRef.current) {
      ro = new ResizeObserver(updateBounds);
      ro.observe(mobileBarRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateBounds);
      window.visualViewport?.removeEventListener('resize', updateBounds);
      window.visualViewport?.removeEventListener('scroll', updateBounds);
      ro?.disconnect();
    };
  }, [mobileDrawerOpen]);

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className="relative z-30 shrink-0 border-b border-slate-200/80 dark:border-slate-800"
    >
      {/* Keep backdrop blur on a sibling layer so fixed-position descendants are never trapped inside <nav> */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-slate-50 dark:bg-slate-900"
      />

      {/* Desktop & Tablet (>= md): Centered & Justified Studio Dock */}
      <div className="mx-auto hidden max-w-5xl items-center justify-center px-3 py-1.5 md:flex">
        <div className="relative flex w-full max-w-[700px] items-center justify-center rounded-2xl border border-slate-200/90 bg-white/95 p-1 shadow-[0_2px_10px_-3px_rgba(15,23,42,0.07)] dark:border-slate-700/90 dark:bg-slate-800/95 dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.45)] lg:max-w-[900px]">
          {desktopDockContent}
        </div>
      </div>

      {/* Mobile (< md): Compact Single-Row Bar + Viewport-Clamped Sleek Drawer */}
      <div className="flex flex-col md:hidden">
        <div ref={mobileBarRef}>{mobileBar}</div>

        {mobileDrawerOpen && (
          <>
            <div
              style={{ top: `${drawerBounds.top}px` }}
              className="fixed inset-x-0 bottom-0 z-20 bg-slate-900/20 backdrop-blur-[1px] dark:bg-slate-950/60"
              onClick={onCloseMobileDrawer}
            />
            <div
              style={{ maxHeight: `${drawerBounds.maxHeight}px` }}
              className="relative z-30 overflow-y-auto overscroll-contain border-t border-slate-200 bg-white px-3 py-3 shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="mx-auto flex max-w-md flex-col items-center gap-3">
                {mobileDrawerContent}
              </div>
            </div>
          </>
        )}
      </div>
    </nav>
  );
};

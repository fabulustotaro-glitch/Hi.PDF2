import { ArrowRightLeft, ChevronDown, Loader2 } from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SERVICE_LABELS, type SuiteServiceId } from '../types/suite';
import { getVisualViewportRect } from '../utils/useViewportClamp';
import {
  ComprimiPdfIcon,
  ConvertiPdfIcon,
  EditaPdfIcon,
  ModelliPdfIcon,
  SicurezzaPdfIcon,
  UnisciPdfIcon,
} from './ServiceIcons';

const SERVICE_ICONS: Record<SuiteServiceId, React.FC<{ className?: string }>> = {
  edit: EditaPdfIcon,
  templates: ModelliPdfIcon,
  merge: UnisciPdfIcon,
  compress: ComprimiPdfIcon,
  convert: ConvertiPdfIcon,
  security: SicurezzaPdfIcon,
};

const SERVICE_DESCRIPTIONS: Record<SuiteServiceId, string> = {
  edit: 'Modifica testo, immagini o OCR',
  templates: 'Scegli un PDF Master modificabile',
  merge: 'Aggiungi alla coda Unisci PDF',
  compress: 'Riduci il peso del documento',
  convert: 'Esporta in immagini, Word, TXT',
  security: 'Imposta o rimuovi password',
};

interface ServiceHandoffMenuProps {
  currentService: SuiteServiceId;
  disabled?: boolean;
  isBusy?: boolean;
  label?: string;
  menuHeading?: string;
  buttonTitle?: string;
  showDirectEditButton?: boolean;
  directEditLabel?: string;
  onSelectTarget: (target: SuiteServiceId) => void;
  align?: 'left' | 'right';
  variant?: 'default' | 'toolbar' | 'header';
  fullWidthInGrid?: boolean;
  matchPrimarySize?: boolean;
  includeTemplates?: boolean;
}

export const ServiceHandoffMenu: React.FC<ServiceHandoffMenuProps> = ({
  currentService,
  disabled = false,
  isBusy = false,
  label = 'PASSA DOCUMENTO A',
  menuHeading = 'Continua su altro servizio',
  buttonTitle = 'Passa il documento a un altro servizio Hi.PDF',
  showDirectEditButton = currentService !== 'edit',
  directEditLabel = 'APRI IN EDITA.PDF',
  onSelectTarget,
  align = 'right',
  variant = 'default',
  fullWidthInGrid = false,
  matchPrimarySize = false,
  includeTemplates = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = dropdownRef.current;
    const trigger = triggerRef.current;
    if (!open || !el || !trigger) return;

    const updatePosition = () => {
      const margin = 8;
      const gap = 6;
      const vv = getVisualViewportRect();
      const maxAllowedWidth = Math.max(160, Math.floor(vv.width - margin * 2));
      const maxAllowedHeight = Math.max(120, Math.floor(vv.height - margin * 2));
      const tRect = trigger.getBoundingClientRect();

      el.style.maxWidth = `${maxAllowedWidth}px`;
      el.style.maxHeight = '';
      const naturalHeight = Math.min(maxAllowedHeight, el.scrollHeight || el.offsetHeight || 220);
      const menuWidth = Math.min(el.offsetWidth || 256, maxAllowedWidth);

      let preferredLeft: number;
      if (vv.width < 1024 && variant === 'default' && !fullWidthInGrid) {
        preferredLeft = tRect.left + tRect.width / 2 - menuWidth / 2;
      } else if (fullWidthInGrid || align === 'right') {
        preferredLeft = tRect.right - menuWidth;
      } else {
        preferredLeft = tRect.left;
      }

      const clampedLeft = Math.max(
        vv.left + margin,
        Math.min(vv.right - margin - menuWidth, preferredLeft)
      );

      const spaceBelow = Math.max(0, vv.bottom - margin - (tRect.bottom + gap));
      const spaceAbove = Math.max(0, tRect.top - gap - (vv.top + margin));
      const openUpward = spaceBelow < naturalHeight && spaceAbove > spaceBelow;
      const availHeight = Math.min(
        maxAllowedHeight,
        Math.max(120, openUpward ? spaceAbove : spaceBelow)
      );
      const finalHeight = Math.min(naturalHeight, availHeight);
      const top = openUpward
        ? Math.max(vv.top + margin, tRect.top - gap - finalHeight)
        : Math.max(vv.top + margin, Math.min(vv.bottom - margin - finalHeight, tRect.bottom + gap));

      el.style.left = `${Math.round(clampedLeft)}px`;
      el.style.top = `${Math.round(top)}px`;
      el.style.maxHeight = `${Math.round(availHeight)}px`;
    };

    updatePosition();
    const rafId = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition, { passive: true });
    window.addEventListener('scroll', updatePosition, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updatePosition);
      ro.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
      ro?.disconnect();
      el.style.left = '';
      el.style.top = '';
      el.style.maxWidth = '';
      el.style.maxHeight = '';
    };
  }, [open, align, variant, fullWidthInGrid]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideTriggerContainer = Boolean(
        containerRef.current && containerRef.current.contains(target)
      );
      const insideDropdown = Boolean(
        dropdownRef.current && dropdownRef.current.contains(target)
      );
      if (!insideTriggerContainer && !insideDropdown) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const candidateTargets: SuiteServiceId[] = includeTemplates
    ? ['edit', 'templates', 'merge', 'compress', 'convert', 'security']
    : ['edit', 'merge', 'compress', 'convert', 'security'];
  const otherTargets = candidateTargets.filter(
    (id) => id !== currentService && (!showDirectEditButton || id !== 'edit')
  );

  const triggerClassName =
    variant === 'header'
      ? `inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide shadow-2xs transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 ${
          open
            ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-600'
            : 'border-blue-200/90 bg-blue-50/80 text-blue-700 hover:border-blue-300 hover:bg-blue-100/90 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/90'
        }`
      : variant === 'toolbar'
        ? `inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap ${
            open
              ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-600'
              : 'border-blue-200/90 bg-blue-50/75 text-blue-700 hover:border-blue-300 hover:bg-blue-100/80 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/80'
          }`
        : fullWidthInGrid
          ? 'inline-flex w-full min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap sm:px-3 lg:w-auto lg:h-8 lg:min-h-0 lg:px-2.5'
          : matchPrimarySize
            ? 'inline-flex w-full max-w-full min-w-0 h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 sm:w-auto whitespace-nowrap'
            : 'inline-flex max-w-full min-w-0 h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap';

  const iconSizeClass = 'h-3.5 w-3.5';

  return (
    <div
      className={
        fullWidthInGrid
          ? 'contents'
          : matchPrimarySize
            ? 'flex w-full max-w-full flex-col items-stretch gap-2 sm:inline-flex sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-2'
            : 'inline-flex max-w-full flex-wrap items-center gap-1.5'
      }
    >
      {showDirectEditButton && currentService !== 'edit' && (
        <button
          type="button"
          disabled={disabled || isBusy}
          onClick={() => onSelectTarget('edit')}
          className={
            fullWidthInGrid
              ? 'inline-flex w-full min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80 whitespace-nowrap sm:px-3 lg:w-auto lg:h-8 lg:min-h-0 lg:px-2.5'
              : matchPrimarySize
                ? 'inline-flex w-full max-w-full min-w-0 h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80 sm:w-auto whitespace-nowrap'
                : 'inline-flex max-w-full min-w-0 h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80 whitespace-nowrap'
          }
        >
          <EditaPdfIcon className={`${iconSizeClass} shrink-0`} />
          <span className="min-w-0 truncate">{directEditLabel}</span>
        </button>
      )}

      <div
        ref={containerRef}
        className={
          fullWidthInGrid
            ? 'relative w-full lg:w-auto'
            : matchPrimarySize
              ? 'relative w-full max-w-full sm:w-auto'
              : 'relative max-w-full'
        }
      >
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled || isBusy}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title={buttonTitle}
          className={triggerClassName}
        >
          {isBusy ? (
            <Loader2 className={`${iconSizeClass} shrink-0 animate-spin`} />
          ) : (
            <ArrowRightLeft
              className={`${iconSizeClass} shrink-0 ${
                variant === 'toolbar' || variant === 'header'
                  ? open
                    ? 'text-white'
                    : 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            />
          )}
          <span className="min-w-0 truncate">{isBusy ? 'PASSAGGIO...' : label}</span>
          <ChevronDown
            className={`${iconSizeClass} shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {open &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={dropdownRef}
              className="fixed z-[70] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[#f0e2e2] bg-white p-1.5 shadow-[0_12px_30px_-8px_rgba(15,23,42,0.22)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_14px_34px_-8px_rgba(0,0,0,0.65)]"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {menuHeading}
              </div>
              {otherTargets.map((targetId) => {
                const Icon = SERVICE_ICONS[targetId];
                return (
                  <button
                    key={targetId}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onSelectTarget(targetId);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-700/80"
                  >
                    <Icon className="h-6 w-6 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {SERVICE_LABELS[targetId]}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {SERVICE_DESCRIPTIONS[targetId]}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>,
            document.body
          )}
      </div>
    </div>
  );
};

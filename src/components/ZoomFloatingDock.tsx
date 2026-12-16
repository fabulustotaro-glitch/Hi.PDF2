import { HelpCircle, Image as ImageIcon, Loader2, Maximize2, ScanText, ZoomIn, ZoomOut } from 'lucide-react';
import React from 'react';

interface ZoomFloatingDockProps {
  zoomPercent: number;
  activePageIndex: number;
  totalPages: number;
  isRunningOcr: boolean;
  ocrProgress: number;
  isAnalyzingImages?: boolean;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitZoom: () => void;
  onResetZoom100: () => void;
  onRunOcr: () => void;
  onSegmentImages?: () => void;
  onOpenTutorial?: () => void;
}

export const ZoomFloatingDock: React.FC<ZoomFloatingDockProps> = React.memo(({
  zoomPercent,
  activePageIndex,
  totalPages,
  isRunningOcr,
  ocrProgress,
  isAnalyzingImages = false,
  onZoomOut,
  onZoomIn,
  onFitZoom,
  onResetZoom100,
  onRunOcr,
  onSegmentImages,
  onOpenTutorial,
}) => {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-30 flex max-w-full justify-center px-1.5 sm:bottom-4 sm:px-3">
      <div
        role="group"
        aria-label="Controlli adattamento pagina, zoom, OCR e immagini"
        className="pointer-events-auto inline-flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-[0_10px_24px_-6px_rgba(15,23,42,0.34),0_2px_6px_rgba(15,23,42,0.14)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.58)] sm:flex-nowrap sm:gap-1 sm:p-1.5"
      >
        <span className="hidden shrink-0 border-r border-slate-200 pr-2.5 pl-1.5 font-mono text-[11px] font-semibold uppercase text-slate-500 tabular-nums dark:border-slate-700 dark:text-slate-400 sm:inline-flex">
          PAG. {activePageIndex + 1}/{totalPages}
        </span>

        <button
          type="button"
          onClick={onFitZoom}
          title="Adatta pagina alla finestra"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-2 text-[10px] font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.32),inset_0_1px_0_rgba(255,255,255,0.2)] transition-colors duration-100 hover:from-blue-500 hover:to-blue-700 active:scale-[0.97] whitespace-nowrap sm:h-8 sm:gap-1.5 sm:px-3 sm:text-[11px]"
        >
          <Maximize2 className="h-3.5 w-3.5 shrink-0" />
          <span>ADATTA</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-slate-700 sm:block sm:h-5" />

        <div className="inline-flex shrink-0 items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            disabled={zoomPercent <= 20}
            onClick={onZoomOut}
            aria-label="Riduci zoom"
            title="Riduci zoom"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-200/75 bg-slate-50/90 text-slate-700 transition-colors duration-100 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white sm:h-8 sm:w-8"
          >
            <ZoomOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>

          <button
            type="button"
            onClick={onResetZoom100}
            title="Clicca per reimpostare lo zoom al 100%"
            className="inline-flex h-7 min-w-[38px] shrink-0 cursor-pointer items-center justify-center rounded-lg px-1 font-mono text-[11px] font-bold text-slate-900 tabular-nums transition-colors duration-100 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-700 sm:h-8 sm:min-w-[54px] sm:px-2 sm:text-xs"
          >
            {zoomPercent}%
          </button>

          <button
            type="button"
            disabled={zoomPercent >= 300}
            onClick={onZoomIn}
            aria-label="Aumenta zoom"
            title="Aumenta zoom (max 300%)"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-200/75 bg-slate-50/90 text-slate-700 transition-colors duration-100 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white sm:h-8 sm:w-8"
          >
            <ZoomIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
        </div>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-slate-700 sm:block sm:h-5" />

        <button
          type="button"
          data-tutorial-target="ocr-button"
          disabled={isRunningOcr || isAnalyzingImages}
          onClick={onRunOcr}
          title="Riconoscimento ottico testo (OCR) sulla pagina attiva"
          aria-label="Esegui OCR sulla pagina attiva"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-gradient-to-b from-emerald-600 to-emerald-700 px-2 text-[10px] font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(5,150,105,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] transition-colors duration-100 hover:from-emerald-500 hover:to-emerald-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-70 whitespace-nowrap sm:h-8 sm:gap-1.5 sm:px-3 sm:text-[11px]"
        >
          {isRunningOcr ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          ) : (
            <ScanText className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="tabular-nums">
            {isRunningOcr ? `OCR ${ocrProgress}%` : 'OCR'}
          </span>
        </button>

        {onSegmentImages && (
          <button
            type="button"
            data-tutorial-target="images-button"
            disabled={isAnalyzingImages || isRunningOcr}
            onClick={onSegmentImages}
            title="Separa e riconosci immagini presenti nel foglio attivo"
            aria-label="Separa immagini nel foglio attivo"
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/85 px-2 text-[10px] font-semibold uppercase tracking-wide text-emerald-800 shadow-[0_1px_2px_rgba(5,150,105,0.08)] transition-colors duration-100 hover:border-emerald-300 hover:bg-emerald-100/90 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60 whitespace-nowrap sm:h-8 sm:gap-1.5 sm:px-2.5 sm:text-[11px]"
          >
            {isAnalyzingImages ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="sm:hidden">{isAnalyzingImages ? 'IMMAGINI...' : 'IMMAGINI'}</span>
            <span className="hidden sm:inline">
              {isAnalyzingImages ? 'ANALISI...' : 'SEPARA IMMAGINI'}
            </span>
          </button>
        )}

        {onOpenTutorial && (
          <>
            <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px shrink-0 bg-slate-200 dark:bg-slate-700 sm:block sm:h-5" />
            <button
              type="button"
              onClick={onOpenTutorial}
              title="Riapri guida rapida: testo, OCR e immagini"
              aria-label="Apri guida rapida Edita"
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-200/80 bg-slate-50/90 text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700 dark:bg-slate-900/75 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white sm:h-8 sm:w-8"
            >
              <HelpCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
});

import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import React, { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../utils/pdfExporter';
import {
  buildPdfJsDocumentParams,
  computeSafePreviewScale,
  isRenderingCancelledError,
} from '../utils/pdfjsConfig';
import { type PdfQueueItem, formatPtsToMm } from '../utils/suiteTools';

interface MergeItemZoomModalProps {
  item: PdfQueueItem | null;
  positionIndex: number;
  onClose: () => void;
  onRotate: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}

export const MergeItemZoomModal: React.FC<MergeItemZoomModalProps> = ({
  item,
  positionIndex,
  onClose,
  onRotate,
  onDuplicate,
  onRemove,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState(720);
  const [dimsPt, setDimsPt] = useState<{ w: number; h: number }>({ w: 595.28, h: 841.89 });
  const [isRendering, setIsRendering] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setContainerWidth(el.clientWidth || 720);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [item]);

  useEffect(() => {
    if (!item) {
      setPdfDoc(null);
      return;
    }
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setPageNum(1);
    setFitMode(true);
    setZoom(1);

    (async () => {
      try {
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        if (cancelled) return;
        loadingTask = pdfjsLib.getDocument(buildPdfJsDocumentParams({ data: bytes }));
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy().catch(() => undefined);
          return;
        }
        setPdfDoc(doc);
      } catch {
        if (!cancelled) setPdfDoc(null);
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [item?.id, item?.file]);

  useEffect(() => {
    if (!item || !pdfDoc) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    setIsRendering(true);

    (async () => {
      try {
        const safePage = Math.max(1, Math.min(pdfDoc.numPages, pageNum));
        const page = await pdfDoc.getPage(safePage);
        if (cancelled) return;
        const totalRot = ((page.rotate + (item.rotation || 0)) % 360 + 360) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: totalRot });
        setDimsPt({ w: baseVp.width, h: baseVp.height });

        const availW = Math.max(260, containerWidth - 48);
        const cssScale = fitMode
          ? Math.min(1.6, availW / Math.max(1, baseVp.width))
          : (96 / 72) * zoom;

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const safeScale = computeSafePreviewScale(
          baseVp.width,
          baseVp.height,
          cssScale * dpr,
          false
        );
        const renderVp = page.getViewport({ scale: safeScale, rotation: totalRot });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        canvas.style.width = `${Math.max(1, Math.round(baseVp.width * cssScale))}px`;
        canvas.style.height = `${Math.max(1, Math.round(baseVp.height * cssScale))}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({ canvas, canvasContext: ctx, viewport: renderVp });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled && !isRenderingCancelledError(err)) {
          try {
            const safePage = Math.max(1, Math.min(pdfDoc.numPages, pageNum));
            const page = await pdfDoc.getPage(safePage);
            const canvas = canvasRef.current;
            if (!canvas || cancelled) return;
            const totalRot = ((page.rotate + (item.rotation || 0)) % 360 + 360) % 360;
            const baseVp = page.getViewport({ scale: 1, rotation: totalRot });
            const fallbackScale = computeSafePreviewScale(baseVp.width, baseVp.height, 1.0, true);
            const renderVp = page.getViewport({ scale: fallbackScale, rotation: totalRot });
            canvas.width = Math.max(1, Math.round(renderVp.width));
            canvas.height = Math.max(1, Math.round(renderVp.height));
            const ctx = canvas.getContext('2d', { alpha: false });
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              renderTask = page.render({ canvas, canvasContext: ctx, viewport: renderVp });
              await renderTask.promise;
            }
          } catch {
            // Non-fatal fallback
          }
        }
      } finally {
        if (!cancelled) setIsRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [item, item?.rotation, pdfDoc, pageNum, fitMode, zoom, containerWidth]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const stepZoom = (delta: number) => {
    setFitMode(false);
    setZoom((prev) => Math.min(3, Math.max(0.4, Number((prev + delta).toFixed(2)))));
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[1px] dark:bg-slate-950/75 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Anteprima zoom ${item.file.name}`}
    >
      <div className="flex h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-5 items-center rounded bg-indigo-50 px-1.5 font-mono text-[11px] font-bold text-indigo-700 tabular-nums dark:bg-indigo-950/70 dark:text-indigo-300">
                #{positionIndex + 1}
              </span>
              <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base">
                {item.file.name}
              </h3>
            </div>
            <p className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {item.pageCount} pag · {formatPtsToMm(dimsPt.w)} × {formatPtsToMm(dimsPt.h)} mm ·{' '}
              {formatBytes(item.bytesLength)}
              {item.rotation !== 0 ? ` · Rotazione ${item.rotation}°` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {item.pageCount > 1 && (
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  aria-label="Pagina precedente"
                  className="cursor-pointer rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                  {pageNum}/{item.pageCount}
                </span>
                <button
                  type="button"
                  disabled={pageNum >= item.pageCount}
                  onClick={() => setPageNum((p) => Math.min(item.pageCount, p + 1))}
                  aria-label="Pagina successiva"
                  className="cursor-pointer rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  setFitMode(true);
                  setZoom(1);
                }}
                className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                  fitMode
                    ? 'bg-white text-indigo-700 shadow-2xs dark:bg-slate-700 dark:text-indigo-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                ADATTA
              </button>
              <button
                type="button"
                disabled={!fitMode && zoom <= 0.4}
                onClick={() => stepZoom(-0.25)}
                aria-label="Zoom indietro"
                className="cursor-pointer rounded-md p-1 text-slate-600 hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[40px] text-center font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                {fitMode ? 'Fit' : `${Math.round(zoom * 100)}%`}
              </span>
              <button
                type="button"
                disabled={!fitMode && zoom >= 3}
                onClick={() => stepZoom(0.25)}
                aria-label="Zoom avanti"
                title="Zoom avanti (max 300%)"
                className="cursor-pointer rounded-md p-1 text-slate-600 hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => onRotate(item.id)}
              title="Ruota 90°"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>RUOTA</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onDuplicate(item.id);
              }}
              title="Duplica documento"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              <span>DUPLICA</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onRemove(item.id);
                onClose();
              }}
              title="Elimina dalla coda"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-red-700 hover:bg-red-100 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>ELIMINA</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi zoom"
              className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Zoom canvas area */}
        <div
          ref={containerRef}
          className="flex flex-1 items-start justify-center overflow-auto bg-slate-100/90 p-4 dark:bg-slate-950 sm:p-6"
        >
          <div className="relative rounded-sm border border-slate-300 bg-white shadow-md dark:border-slate-700">
            <canvas ref={canvasRef} className="block" />
            {isRendering && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/70 text-xs text-slate-500">
                Rendering...
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

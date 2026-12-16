import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  PanelLeftOpen,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import type * as pdfjsLib from 'pdfjs-dist';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PdfPageModel } from '../types/pdf';
import { paintBlocksOnCanvas } from '../utils/pdfExporter';
import { computeSafePreviewScale } from '../utils/pdfjsConfig';

interface PageThumbnailCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedStreamImageIds?: Set<string>;
  pageModel: PdfPageModel;
  isVisible: boolean;
  targetWidth?: number;
  className?: string;
}

const PageThumbnailCanvas: React.FC<PageThumbnailCanvasProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  redactedStreamImageIds,
  pageModel,
  isVisible,
  targetWidth = 148,
  className = 'block max-w-full',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageModelRef = useRef(pageModel);
  pageModelRef.current = pageModel;
  const baseRenderCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
    scale: number;
    textlessKey: string;
    textlessCanvas: HTMLCanvasElement | null;
  } | null>(null);
  const prevStructuralKeyRef = useRef<string>('');
  const [asyncTick, setAsyncTick] = useState(0);

  const hasImageEdits = useMemo(
    () => Boolean(pageModel.images?.some((img) => img.isModified || img.isDeleted)),
    [pageModel.images]
  );

  const hasMasks = useMemo(
    () =>
      pageModel.blocks.some(
        (b) => (b.isDeleted || b.isModified || b.text !== b.originalText) && b.source !== 'added'
      ),
    [pageModel.blocks]
  );

  const needsNativeTextless = useMemo(
    () =>
      Boolean(textlessPdfDoc) &&
      pageModel.blocks.some(
        (b) =>
          (b.isDeleted || b.isModified || b.text !== b.originalText) &&
          b.source === 'native'
      ),
    [textlessPdfDoc, pageModel.blocks]
  );

  const redactedIdsKey = useMemo(
    () =>
      hasImageEdits && redactedStreamImageIds
        ? Array.from(redactedStreamImageIds).sort().join(',')
        : '',
    [hasImageEdits, redactedStreamImageIds]
  );

  const totalRotation =
    (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;

  const editsSignature = useMemo(() => {
    const blkParts: string[] = [];
    for (const b of pageModel.blocks) {
      if (b.isDeleted || b.isModified || b.source === 'added' || b.text !== b.originalText) {
        blkParts.push(
          `${b.id}:${b.isDeleted ? 1 : 0}:${b.x}:${b.y}:${b.width}:${b.height}:${b.fontSize}:${b.color}:${b.backgroundColor}:${b.text}`
        );
      }
    }
    const imgParts: string[] = [];
    for (const img of pageModel.images ?? []) {
      if (img.isDeleted || img.isModified) {
        imgParts.push(
          `${img.id}:${img.isDeleted ? 1 : 0}:${img.x}:${img.y}:${img.width}:${img.height}:${img.extraRotation ?? 0}:${img.backgroundColor ?? ''}:${img.imageDataUrl ? 1 : 0}`
        );
      }
    }
    return `${blkParts.join('|')}#${imgParts.join('|')}`;
  }, [pageModel.blocks, pageModel.images]);

  const effectiveBaseDoc =
    hasImageEdits && imageRedactedPdfDoc ? imageRedactedPdfDoc : pdfDoc;
  const effectiveTextlessDoc = needsNativeTextless ? textlessPdfDoc ?? null : null;
  const effectiveRedactedSet =
    hasImageEdits && imageRedactedPdfDoc ? redactedStreamImageIds : undefined;

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function drawThumb() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const model = pageModelRef.current;
      const baseKey = `${model.originalPageIndex}:${totalRotation}:${targetWidth}:${
        hasImageEdits && imageRedactedPdfDoc ? redactedIdsKey : 'orig'
      }`;

      const paintFromCachedBase = (
        baseCanvas: HTMLCanvasElement,
        scale: number,
        tlCanvas: HTMLCanvasElement | null
      ) => {
        if (canvas.width !== baseCanvas.width) canvas.width = baseCanvas.width;
        if (canvas.height !== baseCanvas.height) canvas.height = baseCanvas.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(baseCanvas, 0, 0);

        const imagePaintOpts = {
          streamRedactedIds: effectiveRedactedSet,
          onAsyncImageLoaded: () => {
            if (!cancelled) setAsyncTick((v) => v + 1);
          },
        };

        paintBlocksOnCanvas(
          ctx,
          model.blocks,
          scale,
          baseCanvas,
          hasMasks ? tlCanvas : undefined,
          model.images,
          imagePaintOpts
        );
      };

      const cached = baseRenderCacheRef.current;
      let baseCanvas = cached && cached.key === baseKey ? cached.canvas : null;
      let scale = cached && cached.key === baseKey ? cached.scale : 1;
      let tlCanvas = cached && cached.key === baseKey ? cached.textlessCanvas : null;
      let tlKey = cached && cached.key === baseKey ? cached.textlessKey : '';

      if (!baseCanvas) {
        const page = await effectiveBaseDoc.getPage(model.originalPageIndex + 1);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
        scale = computeSafePreviewScale(
          baseVp.width,
          baseVp.height,
          targetWidth / Math.max(1, baseVp.width),
          true
        );
        const viewport = page.getViewport({ scale, rotation: totalRotation });

        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.floor(viewport.width));
        off.height = Math.max(1, Math.floor(viewport.height));
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        if (!offCtx) return;

        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, off.width, off.height);

        renderTask = page.render({ canvasContext: offCtx, viewport, canvas: off });
        try {
          await renderTask.promise;
        } catch {
          return;
        }
        if (cancelled) return;
        baseCanvas = off;
        tlCanvas = null;
        tlKey = '';
        baseRenderCacheRef.current = {
          key: baseKey,
          canvas: baseCanvas,
          scale,
          textlessKey: tlKey,
          textlessCanvas: null,
        };
      }

      const desiredTlKey = effectiveTextlessDoc ? baseKey : '';
      if (effectiveTextlessDoc && needsNativeTextless && tlKey !== desiredTlKey) {
        try {
          const tlPage = await effectiveTextlessDoc.getPage(model.originalPageIndex + 1);
          if (!cancelled) {
            const tlVp = tlPage.getViewport({ scale, rotation: totalRotation });
            const offTl = document.createElement('canvas');
            offTl.width = baseCanvas.width;
            offTl.height = baseCanvas.height;
            const offTlCtx = offTl.getContext('2d', { willReadFrequently: true });
            if (offTlCtx) {
              offTlCtx.fillStyle = '#ffffff';
              offTlCtx.fillRect(0, 0, offTl.width, offTl.height);
              await tlPage.render({
                canvasContext: offTlCtx,
                viewport: tlVp,
                canvas: offTl,
                annotationMode: 0,
              }).promise;
              tlCanvas = offTl;
              if (baseRenderCacheRef.current?.key === baseKey) {
                baseRenderCacheRef.current.textlessCanvas = offTl;
                baseRenderCacheRef.current.textlessKey = desiredTlKey;
              }
            }
          }
        } catch {
          tlCanvas = null;
        }
      }

      if (!cancelled) {
        paintFromCachedBase(baseCanvas, scale, tlCanvas);
      }
    }

    const structuralKey = `${effectiveBaseDoc === imageRedactedPdfDoc ? 'ir' : 'orig'}:${Boolean(
      effectiveTextlessDoc
    )}:${pageModel.originalPageIndex}:${totalRotation}:${targetWidth}:${redactedIdsKey}:${isVisible ? 1 : 0}`;
    const isEditOnlyUpdate = prevStructuralKeyRef.current === structuralKey;
    prevStructuralKeyRef.current = structuralKey;

    if (isEditOnlyUpdate) {
      const debounceId = window.setTimeout(() => {
        if (!cancelled) void drawThumb();
      }, 150);
      return () => {
        cancelled = true;
        window.clearTimeout(debounceId);
        renderTask?.cancel();
      };
    }

    drawThumb();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [
    effectiveBaseDoc,
    effectiveTextlessDoc,
    imageRedactedPdfDoc,
    effectiveRedactedSet,
    hasImageEdits,
    hasMasks,
    needsNativeTextless,
    redactedIdsKey,
    pageModel.originalPageIndex,
    totalRotation,
    editsSignature,
    isVisible,
    targetWidth,
    asyncTick,
  ]);

  return <canvas ref={canvasRef} className={className} />;
});

interface ThumbnailItemProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedStreamImageIds?: Set<string>;
  pageModel: PdfPageModel;
  displayIndex: number;
  totalPages: number;
  isActive: boolean;
  onSelect: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRotate: () => void;
  onDelete: () => void;
}

const ThumbnailItem: React.FC<ThumbnailItemProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  redactedStreamImageIds,
  pageModel,
  displayIndex,
  totalPages,
  isActive,
  onSelect,
  onMoveUp,
  onMoveDown,
  onRotate,
  onDelete,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(displayIndex < 3);
  const modifiedCount =
    pageModel.blocks.filter(
      (b) => b.isModified || b.isDeleted || b.source === 'added'
    ).length +
    (pageModel.images?.filter((img) => img.isModified || img.isDeleted).length ?? 0);

  useEffect(() => {
    if (isVisible) return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);

  return (
    <div
      ref={containerRef}
      className={`group relative rounded-lg border p-2 transition-colors ${
        isActive
          ? 'border-blue-600 bg-blue-50/60 dark:border-blue-500 dark:bg-blue-950/50'
          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-600'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex min-h-[44px] w-full flex-col items-center focus-visible:outline-none"
      >
        <div className="overflow-hidden rounded border border-slate-200 bg-white shadow-xs dark:border-slate-600">
          <PageThumbnailCanvas
            pdfDoc={pdfDoc}
            textlessPdfDoc={textlessPdfDoc}
            imageRedactedPdfDoc={imageRedactedPdfDoc}
            redactedStreamImageIds={redactedStreamImageIds}
            pageModel={pageModel}
            isVisible={isVisible}
          />
        </div>
        <div className="mt-2 flex w-full items-center justify-between px-0.5 text-xs">
          <span className="font-mono font-medium uppercase text-slate-700 tabular-nums dark:text-slate-200">
            PAG. {displayIndex + 1}
          </span>
          {modifiedCount > 0 ? (
            <span className="font-mono text-[11px] font-medium text-blue-700 tabular-nums dark:text-blue-400">
              {modifiedCount} mod.
            </span>
          ) : pageModel.isLazyPending ? (
            <span className="font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
              Pronta
            </span>
          ) : (
            <span className="font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
              {pageModel.blocks.length} blocchi
            </span>
          )}
        </div>
      </button>

      <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1 dark:border-slate-700">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onMoveUp}
            disabled={displayIndex === 0}
            title="Sposta pagina su"
            aria-label={`Sposta pagina ${displayIndex + 1} su`}
            className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-md text-slate-500 transition-all duration-150 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white lg:min-h-[28px] lg:min-w-[28px]"
          >
            <ArrowUp className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
          </button>
          <button
            type="button"
            onClick={onMoveDown}
            disabled={displayIndex === totalPages - 1}
            title="Sposta pagina giù"
            aria-label={`Sposta pagina ${displayIndex + 1} giù`}
            className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-md text-slate-500 transition-all duration-150 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white lg:min-h-[28px] lg:min-w-[28px]"
          >
            <ArrowDown className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onRotate}
            title="Ruota 90°"
            aria-label={`Ruota pagina ${displayIndex + 1} di 90 gradi`}
            className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-md text-slate-500 transition-all duration-150 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.94] dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white lg:min-h-[28px] lg:min-w-[28px]"
          >
            <RotateCw className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={totalPages <= 1}
            title="Elimina pagina"
            aria-label={`Elimina pagina ${displayIndex + 1}`}
            className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-md text-slate-500 transition-all duration-150 hover:bg-red-50 hover:text-red-600 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-red-950/60 dark:hover:text-red-400 lg:min-h-[28px] lg:min-w-[28px]"
          >
            <Trash2 className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
});

interface CompactThumbnailItemProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedStreamImageIds?: Set<string>;
  pageModel: PdfPageModel;
  displayIndex: number;
  isActive: boolean;
  onSelect: () => void;
}

const CompactThumbnailItem: React.FC<CompactThumbnailItemProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  redactedStreamImageIds,
  pageModel,
  displayIndex,
  isActive,
  onSelect,
}) => {
  const containerRef = useRef<HTMLButtonElement>(null);
  const [isVisible, setIsVisible] = useState(displayIndex < 8);
  const modifiedCount =
    pageModel.blocks.filter(
      (b) => b.isModified || b.isDeleted || b.source === 'added'
    ).length +
    (pageModel.images?.filter((img) => img.isModified || img.isDeleted).length ?? 0);

  useEffect(() => {
    if (isVisible) return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={onSelect}
      title={`Vai a pagina ${displayIndex + 1}`}
      aria-label={`Pagina ${displayIndex + 1}`}
      aria-current={isActive ? 'page' : undefined}
      className={`group relative flex w-full cursor-pointer flex-col items-center gap-1 rounded-lg border p-1 transition-all active:scale-[0.97] ${
        isActive
          ? 'border-blue-600 bg-blue-50/90 ring-2 ring-blue-600/25 shadow-xs dark:border-blue-500 dark:bg-blue-950/60 dark:ring-blue-500/35'
          : 'border-slate-200/90 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-600'
      }`}
    >
      <div className="w-full overflow-hidden rounded-[4px] border border-slate-200 bg-white dark:border-slate-600">
        <PageThumbnailCanvas
          pdfDoc={pdfDoc}
          textlessPdfDoc={textlessPdfDoc}
          imageRedactedPdfDoc={imageRedactedPdfDoc}
          redactedStreamImageIds={redactedStreamImageIds}
          pageModel={pageModel}
          isVisible={isVisible}
          targetWidth={112}
          className="block h-auto w-full"
        />
      </div>

      {/* Prominent, highly legible page number */}
      <div className="flex items-center justify-center gap-1">
        <span
          className={`inline-flex min-w-[24px] items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-sm font-extrabold leading-none tabular-nums sm:text-[15px] ${
            isActive ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-800 dark:text-slate-200'
          }`}
        >
          {displayIndex + 1}
        </span>
        {modifiedCount > 0 && (
          <span
            aria-label={`${modifiedCount} modifiche`}
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
          />
        )}
      </div>
    </button>
  );
});

interface CompactMobileThumbnailRailProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedImageIdsByPage?: Map<number, Set<string>>;
  pages: PdfPageModel[];
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onOpenFullDrawer: () => void;
}

/**
 * Barra laterale compatta visibile solo su Mobile e Tablet (< lg),
 * con miniature ridotte, numero pagina grande ben leggibile
 * e linguetta sottile richiudibile a scomparsa.
 */
export const CompactMobileThumbnailRail: React.FC<CompactMobileThumbnailRailProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  redactedImageIdsByPage,
  pages,
  activePageIndex,
  onSelectPage,
  onOpenFullDrawer,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (collapsed) {
    return (
      <aside
        aria-label="Apri miniature pagine"
        className="flex h-full w-6 shrink-0 flex-col items-center border-r border-slate-300 bg-[#DFE4EB] py-2 dark:border-slate-800 dark:bg-slate-900 lg:hidden sm:w-7"
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Mostra anteprime pagine"
          aria-label="Mostra anteprime pagine"
          className="flex h-full w-full cursor-pointer flex-col items-center justify-start gap-2 pt-1 text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
        >
          <span className="flex h-6 w-5 items-center justify-center rounded-md border border-slate-300/90 bg-white shadow-2xs dark:border-slate-700 dark:bg-slate-800">
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
          <span className="rounded bg-blue-600 px-1 py-0.5 font-mono text-xs font-extrabold text-white tabular-nums">
            {activePageIndex + 1}
          </span>
          <span className="font-mono text-[10px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
            /{pages.length}
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Anteprime rapide pagine"
      className="flex h-full w-16 shrink-0 flex-col border-r border-slate-300 bg-[#DFE4EB] transition-[width] duration-150 dark:border-slate-800 dark:bg-slate-900 sm:w-[74px] lg:hidden"
    >
      {/* Slim header controls: Collapse strip & Expand full drawer */}
      <div className="flex items-center justify-between gap-0.5 border-b border-slate-300/90 px-1 py-1.5 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          title="Nascondi barra pagine"
          aria-label="Nascondi barra pagine"
          className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center rounded-md border border-slate-300/80 bg-white/90 text-slate-600 transition-colors hover:bg-white hover:text-slate-950 active:scale-[0.95] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onOpenFullDrawer}
          title="Espandi gestione pagine (sposta, ruota, elimina)"
          aria-label="Espandi gestione pagine"
          className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center rounded-md border border-slate-300/80 bg-white/90 text-blue-700 transition-colors hover:bg-white hover:text-blue-800 active:scale-[0.95] dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400 dark:hover:bg-slate-700 dark:hover:text-blue-300"
        >
          <PanelLeftOpen className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable mini thumbnails with prominent page numbers */}
      <div className="touch-pan-surface flex-1 space-y-1.5 overflow-y-auto p-1.5">
        {pages.map((pageModel, idx) => (
          <CompactThumbnailItem
            key={pageModel.id}
            pdfDoc={pdfDoc}
            textlessPdfDoc={textlessPdfDoc}
            imageRedactedPdfDoc={imageRedactedPdfDoc}
            redactedStreamImageIds={redactedImageIdsByPage?.get(pageModel.originalPageIndex)}
            pageModel={pageModel}
            displayIndex={idx}
            isActive={idx === activePageIndex}
            onSelect={() => onSelectPage(idx)}
          />
        ))}
      </div>
    </aside>
  );
});

interface PageThumbnailRailProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedImageIdsByPage?: Map<number, Set<string>>;
  pages: PdfPageModel[];
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onRotatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onClose?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const PageThumbnailRail: React.FC<PageThumbnailRailProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  redactedImageIdsByPage,
  pages,
  activePageIndex,
  onSelectPage,
  onMovePage,
  onRotatePage,
  onDeletePage,
  onClose,
  isCollapsed = false,
  onToggleCollapse,
}) => {
  if (isCollapsed && onToggleCollapse) {
    return (
      <aside
        aria-label="Mostra miniature pagine"
        className="flex h-full w-9 shrink-0 flex-col items-center border-r border-slate-300 bg-[#DFE4EB] py-2.5 transition-all duration-150 dark:border-slate-800 dark:bg-slate-900"
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Mostra miniature pagine"
          aria-label="Mostra miniature pagine"
          className="flex h-full w-full cursor-pointer flex-col items-center justify-start gap-2 text-slate-700 transition-colors hover:text-slate-950 focus-visible:outline-none dark:text-slate-300 dark:hover:text-white"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-300/90 bg-white shadow-2xs transition-colors hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-600">
            <ChevronRight className="h-4 w-4" />
          </span>
          <span className="rounded bg-blue-600 px-1.5 py-0.5 font-mono text-xs font-extrabold text-white tabular-nums">
            {activePageIndex + 1}
          </span>
          <span className="font-mono text-[10px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
            /{pages.length}
          </span>
          <span className="mt-2 rotate-180 select-none text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400 [writing-mode:vertical-rl]">
            PAGINE
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-300 bg-[#DFE4EB] dark:border-slate-800 dark:bg-slate-900 lg:w-64 xl:w-72">
      <div className="flex items-center justify-between border-b border-slate-300 px-3.5 py-2 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-800 dark:text-slate-200">
            TUTTE LE PAGINE
          </span>
          <span className="font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
            {pages.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Nascondi miniature pagine"
              aria-label="Nascondi miniature pagine"
              className="hidden h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-300/80 bg-white/85 text-slate-600 shadow-2xs transition-colors hover:bg-white hover:text-slate-950 active:scale-[0.95] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white lg:inline-flex"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi elenco pagine"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 hover:bg-slate-300/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div className="touch-pan-surface flex-1 space-y-2.5 overflow-y-auto p-3">
        {pages.map((pageModel, idx) => (
          <ThumbnailItem
            key={pageModel.id}
            pdfDoc={pdfDoc}
            textlessPdfDoc={textlessPdfDoc}
            imageRedactedPdfDoc={imageRedactedPdfDoc}
            redactedStreamImageIds={redactedImageIdsByPage?.get(pageModel.originalPageIndex)}
            pageModel={pageModel}
            displayIndex={idx}
            totalPages={pages.length}
            isActive={idx === activePageIndex}
            onSelect={() => {
              onSelectPage(idx);
              onClose?.();
            }}
            onMoveUp={() => onMovePage(idx, idx - 1)}
            onMoveDown={() => onMovePage(idx, idx + 1)}
            onRotate={() => onRotatePage(idx)}
            onDelete={() => onDeletePage(idx)}
          />
        ))}
      </div>
    </aside>
  );
});

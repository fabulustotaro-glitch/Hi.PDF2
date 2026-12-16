import JSZip from 'jszip';
import {
  Download,
  FileText,
  Image as ImageIcon,
  Lock,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatBytes } from '../utils/pdfExporter';
import {
  buildPdfJsDocumentParams,
  computeSafePreviewScale,
  isRenderingCancelledError,
} from '../utils/pdfjsConfig';
import { formatPtsToMm, triggerFileDownload } from '../utils/suiteTools';
import { WhatsAppSendControl, type WhatsAppStatusFeedback } from './WhatsAppSendControl';

export interface PreviewOutputFile {
  blob: Blob;
  filename: string;
}

interface OutputPreviewModalProps {
  file: PreviewOutputFile | null;
  onClose: () => void;
  onBeforeDownload?: () => boolean;
  onDownloaded?: (file: PreviewOutputFile) => void;
  mode?: 'output' | 'input';
  badgeLabel?: string;
}

interface PdfPageMeta {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
}

interface ZipImageEntry {
  name: string;
  url: string;
  bytes: number;
  widthPx: number;
  heightPx: number;
}

interface DocxParagraphItem {
  text: string;
  bold: boolean;
  italic: boolean;
}

type PreviewPayload =
  | {
      kind: 'pdf';
      doc: pdfjsLib.PDFDocumentProxy;
      loadingTask: pdfjsLib.PDFDocumentLoadingTask;
      pages: PdfPageMeta[];
    }
  | {
      kind: 'pdf-locked';
      bytes: Uint8Array;
      errorNote?: string;
    }
  | {
      kind: 'image';
      url: string;
      widthPx: number;
      heightPx: number;
    }
  | {
      kind: 'zip-images';
      entries: ZipImageEntry[];
    }
  | {
      kind: 'html';
      html: string;
    }
  | {
      kind: 'txt';
      text: string;
    }
  | {
      kind: 'docx';
      pages: DocxParagraphItem[][];
    };

type ZoomMode = 'fit' | 'actual' | 'custom';

const PdfCanvasPage: React.FC<{
  doc: pdfjsLib.PDFDocumentProxy;
  meta: PdfPageMeta;
  zoomMode: ZoomMode;
  customZoom: number;
  containerWidth: number;
}> = ({ doc, meta, zoomMode, customZoom, containerWidth }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hasRenderedRef = useRef(false);
  const renderedDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderedPageRef = useRef<number>(-1);
  const [hasInitialBitmap, setHasInitialBitmap] = useState(false);
  const [rendering, setRendering] = useState(true);

  const availW = Math.max(200, containerWidth - 48);
  const baseCssScale =
    zoomMode === 'fit'
      ? Math.min(1.6, availW / Math.max(1, meta.widthPt))
      : zoomMode === 'actual'
        ? 96 / 72
        : (96 / 72) * customZoom;

  const displayW = Math.max(1, Math.round(meta.widthPt * baseCssScale));
  const displayH = Math.max(1, Math.round(meta.heightPt * baseCssScale));

  useEffect(() => {
    if (renderedDocRef.current !== doc || renderedPageRef.current !== meta.pageNumber) {
      hasRenderedRef.current = false;
      setHasInitialBitmap(false);
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const runRender = async () => {
      if (!hasRenderedRef.current) {
        setRendering(true);
      }
      try {
        const page = await doc.getPage(meta.pageNumber);
        if (cancelled) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const safeScale = computeSafePreviewScale(
          meta.widthPt,
          meta.heightPt,
          baseCssScale * dpr,
          false
        );
        const vp = page.getViewport({ scale: safeScale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        if (!cancelled) {
          hasRenderedRef.current = true;
          renderedDocRef.current = doc;
          renderedPageRef.current = meta.pageNumber;
          setHasInitialBitmap(true);
        }
      } catch (err) {
        if (!cancelled && !isRenderingCancelledError(err)) {
          try {
            const page = await doc.getPage(meta.pageNumber);
            const canvas = canvasRef.current;
            if (!canvas || cancelled) return;
            const fallbackScale = computeSafePreviewScale(meta.widthPt, meta.heightPt, 1.0, true);
            const vp = page.getViewport({ scale: fallbackScale });
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d', { alpha: false });
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
              await renderTask.promise;
              if (!cancelled) {
                hasRenderedRef.current = true;
                renderedDocRef.current = doc;
                renderedPageRef.current = meta.pageNumber;
                setHasInitialBitmap(true);
              }
            }
          } catch {
            // Non-fatal fallback
          }
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    const delayMs = hasRenderedRef.current ? 120 : 0;
    const timer = window.setTimeout(() => {
      void runRender();
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      renderTask?.cancel();
    };
  }, [doc, meta.pageNumber, meta.widthPt, meta.heightPt, baseCssScale]);

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          Pagina {meta.pageNumber} / {doc.numPages}
        </span>
        <span>·</span>
        <span>
          {formatPtsToMm(meta.widthPt)} × {formatPtsToMm(meta.heightPt)} mm
        </span>
        <span className="text-slate-400 dark:text-slate-500">
          ({Math.round(meta.widthPt)} × {Math.round(meta.heightPt)} pt)
        </span>
      </div>

      <div
        className="relative overflow-hidden rounded-sm border border-slate-300 bg-white shadow-md dark:border-slate-700"
        style={{ width: displayW, height: displayH }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: displayW, height: displayH }}
          className="block"
        />
        {!hasInitialBitmap && rendering && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/75 text-xs text-slate-500">
            Rendering pagina...
          </div>
        )}
      </div>
    </div>
  );
};

function parseDocxXmlToPages(xmlText: string): DocxParagraphItem[][] {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  const body = xml.getElementsByTagName('w:body')[0] ?? xml.documentElement;
  const paragraphs = Array.from(body.getElementsByTagName('w:p'));

  const pages: DocxParagraphItem[][] = [[]];
  for (const p of paragraphs) {
    const breaks = Array.from(p.getElementsByTagName('w:br')).some(
      (br) => br.getAttribute('w:type') === 'page'
    );
    const runs = Array.from(p.getElementsByTagName('w:r'));
    let combinedText = '';
    let isBold = false;
    let isItalic = false;

    for (const r of runs) {
      const rPr = r.getElementsByTagName('w:rPr')[0];
      if (rPr?.getElementsByTagName('w:b').length) isBold = true;
      if (rPr?.getElementsByTagName('w:i').length) isItalic = true;
      const tNodes = Array.from(r.getElementsByTagName('w:t'));
      for (const t of tNodes) {
        combinedText += t.textContent ?? '';
      }
    }

    if (combinedText.trim()) {
      pages[pages.length - 1].push({
        text: combinedText,
        bold: isBold,
        italic: isItalic,
      });
    }

    if (breaks) {
      pages.push([]);
    }
  }

  const nonEmpty = pages.filter((pg) => pg.length > 0);
  return nonEmpty.length > 0 ? nonEmpty : [[{ text: '(Documento vuoto)', bold: false, italic: false }]];
}

export const OutputPreviewModal: React.FC<OutputPreviewModalProps> = ({
  file,
  onClose,
  onBeforeDownload,
  onDownloaded,
  mode = 'output',
  badgeLabel,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(840);
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [customZoom, setCustomZoom] = useState(1);
  const [canPan, setCanPan] = useState(false);
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [unlockPwd, setUnlockPwd] = useState('');
  const [whatsAppStatus, setWhatsAppStatus] = useState<WhatsAppStatusFeedback | null>(null);
  const latestPayloadRef = useRef<PreviewPayload | null>(null);
  latestPayloadRef.current = payload;
  const pendingScrollRatioRef = useRef<{ rx: number; ry: number } | null>(null);
  const dragPanRef = useRef<{
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);
  const zoomStateRef = useRef({ zoomMode, customZoom, containerWidth });
  zoomStateRef.current = { zoomMode, customZoom, containerWidth };

  useEffect(() => {
    setWhatsAppStatus(null);
  }, [file]);

  const cleanupPayload = useCallback((current: PreviewPayload | null) => {
    if (!current) return;
    if (current.kind === 'pdf') {
      void current.loadingTask.destroy().catch(() => undefined);
    } else if (current.kind === 'image') {
      URL.revokeObjectURL(current.url);
    } else if (current.kind === 'zip-images') {
      current.entries.forEach((e) => URL.revokeObjectURL(e.url));
    }
  }, []);

  useEffect(() => {
    return () => cleanupPayload(latestPayloadRef.current);
  }, [cleanupPayload]);

  const loadPdfFromBytes = useCallback(
    async (bytes: Uint8Array, password?: string) => {
      const loadingTask = pdfjsLib.getDocument(
        buildPdfJsDocumentParams({
          data: bytes.slice(),
          password: password || undefined,
        })
      );
      try {
        const doc = await loadingTask.promise;
        const pages: PdfPageMeta[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const p = await doc.getPage(i);
          const vp = p.getViewport({ scale: 1 });
          pages.push({ pageNumber: i, widthPt: vp.width, heightPt: vp.height });
        }
        setPayload((prev) => {
          cleanupPayload(prev);
          return { kind: 'pdf', doc, loadingTask, pages };
        });
      } catch (err) {
        await loadingTask.destroy().catch(() => undefined);
        const msg = err instanceof Error ? err.message : '';
        const name = err instanceof Error ? err.name : '';
        if (name === 'PasswordException' || /password/i.test(msg)) {
          setPayload((prev) => {
            cleanupPayload(prev);
            return {
              kind: 'pdf-locked',
              bytes,
              errorNote: password ? 'Password non corretta. Riprova.' : undefined,
            };
          });
          return;
        }
        throw err;
      }
    },
    [cleanupPayload]
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      const nextW = el.clientWidth || 840;
      setContainerWidth((prev) => (Math.abs(prev - nextW) > 1 ? nextW : prev));
      setCanPan(el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [file, payload]);

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (pendingScrollRatioRef.current) {
      const { rx, ry } = pendingScrollRatioRef.current;
      pendingScrollRatioRef.current = null;
      const maxX = Math.max(0, el.scrollWidth - el.clientWidth);
      const maxY = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollLeft = Math.max(0, Math.min(maxX, Math.round(rx * el.scrollWidth - el.clientWidth / 2)));
      el.scrollTop = Math.max(0, Math.min(maxY, Math.round(ry * el.scrollHeight - el.clientHeight / 2)));
    }
    setCanPan(el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2);
  }, [zoomMode, customZoom, containerWidth, payload]);

  useEffect(() => {
    if (!file) {
      setPayload((prev) => {
        cleanupPayload(prev);
        return null;
      });
      setLoadError(null);
      setZoomMode('fit');
      setCustomZoom(1);
      setUnlockPwd('');
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    setZoomMode('fit');
    setCustomZoom(1);
    setUnlockPwd('');

    (async () => {
      try {
        const lower = file.filename.toLowerCase();
        const type = file.blob.type.toLowerCase();

        if (type === 'application/pdf' || lower.endsWith('.pdf')) {
          const bytes = new Uint8Array(await file.blob.arrayBuffer());
          if (cancelled) return;
          await loadPdfFromBytes(bytes);
          return;
        }

        if (
          type.startsWith('image/') ||
          /\.(png|jpe?g|webp)$/i.test(lower)
        ) {
          const url = URL.createObjectURL(file.blob);
          const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
            img.onerror = () => reject(new Error('Impossibile decodificare l’immagine generata.'));
            img.src = url;
          });
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          setPayload((prev) => {
            cleanupPayload(prev);
            return { kind: 'image', url, widthPx: dims.w, heightPx: dims.h };
          });
          return;
        }

        if (lower.endsWith('.zip')) {
          const zip = await JSZip.loadAsync(file.blob);
          const names = Object.keys(zip.files)
            .filter((n) => !zip.files[n].dir && /\.(png|jpe?g|webp)$/i.test(n))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

          const entries: ZipImageEntry[] = [];
          for (const name of names) {
            const blob = await zip.files[name].async('blob');
            const url = URL.createObjectURL(blob);
            const dims = await new Promise<{ w: number; h: number }>((resolve) => {
              const img = new Image();
              img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
              img.onerror = () => resolve({ w: 0, h: 0 });
              img.src = url;
            });
            entries.push({
              name,
              url,
              bytes: blob.size,
              widthPx: dims.w,
              heightPx: dims.h,
            });
          }

          if (cancelled) {
            entries.forEach((e) => URL.revokeObjectURL(e.url));
            return;
          }
          setPayload((prev) => {
            cleanupPayload(prev);
            return { kind: 'zip-images', entries };
          });
          return;
        }

        if (type.includes('html') || lower.endsWith('.html') || lower.endsWith('.htm')) {
          const html = await file.blob.text();
          if (cancelled) return;
          setPayload((prev) => {
            cleanupPayload(prev);
            return { kind: 'html', html };
          });
          return;
        }

        if (lower.endsWith('.docx')) {
          const zip = await JSZip.loadAsync(file.blob);
          const docXmlFile = zip.file('word/document.xml');
          const xmlText = docXmlFile ? await docXmlFile.async('text') : '';
          const parsedPages = xmlText
            ? parseDocxXmlToPages(xmlText)
            : [[{ text: '(Contenuto DOCX vuoto)', bold: false, italic: false }]];
          if (cancelled) return;
          setPayload((prev) => {
            cleanupPayload(prev);
            return { kind: 'docx', pages: parsedPages };
          });
          return;
        }

        const text = await file.blob.text();
        if (cancelled) return;
        setPayload((prev) => {
          cleanupPayload(prev);
          return { kind: 'txt', text };
        });
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Impossibile aprire l’anteprima del file generato.'
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [file, cleanupPayload, loadPdfFromBytes]);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, onClose]);

  const isVisualZoomable =
    payload?.kind === 'pdf' || payload?.kind === 'image' || payload?.kind === 'zip-images';

  const getEffectiveZoomRatio = useCallback(() => {
    const { zoomMode: zMode, customZoom: cZoom, containerWidth: cWidth } = zoomStateRef.current;
    if (zMode === 'actual') return 1;
    if (zMode === 'custom') return cZoom;
    const availW = Math.max(200, cWidth - 48);
    const p = latestPayloadRef.current;
    if (p?.kind === 'pdf' && p.pages[0]) {
      const fitCss = Math.min(1.6, availW / Math.max(1, p.pages[0].widthPt));
      return Math.max(0.3, Math.min(3, fitCss / (96 / 72)));
    }
    if (p?.kind === 'image') {
      return Math.max(0.3, Math.min(1, availW / Math.max(1, p.widthPx)));
    }
    if (p?.kind === 'zip-images' && p.entries[0]) {
      return Math.max(0.3, Math.min(1, availW / Math.max(1, p.entries[0].widthPx)));
    }
    return 1;
  }, []);

  const captureScrollRatio = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const rx = el.scrollWidth > el.clientWidth + 2 ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5;
    const ry = el.scrollHeight > el.clientHeight + 2 ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : 0.5;
    pendingScrollRatioRef.current = { rx, ry };
  }, []);

  const stepZoom = useCallback(
    (delta: number) => {
      captureScrollRatio();
      const base =
        zoomStateRef.current.zoomMode === 'fit'
          ? Math.round(getEffectiveZoomRatio() * 10) / 10
          : zoomStateRef.current.zoomMode === 'actual'
            ? 1
            : zoomStateRef.current.customZoom;
      const next = Math.min(3, Math.max(0.3, Number((base + delta).toFixed(2))));
      setZoomMode('custom');
      setCustomZoom(next);
    },
    [captureScrollRatio, getEffectiveZoomRatio]
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !file || !isVisualZoomable) return;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pinchRaf: number | null = null;
    let latestPinchZoom = 1;

    const getTouchDistance = (touches: TouchList) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchStartDist = getTouchDistance(e.touches);
        pinchStartZoom = getEffectiveZoomRatio();
        latestPinchZoom = pinchStartZoom;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const dist = getTouchDistance(e.touches);
        const ratio = dist / pinchStartDist;
        latestPinchZoom = Math.min(3, Math.max(0.3, Number((pinchStartZoom * ratio).toFixed(2))));
        if (pinchRaf === null) {
          pinchRaf = window.requestAnimationFrame(() => {
            pinchRaf = null;
            captureScrollRatio();
            setZoomMode('custom');
            setCustomZoom(latestPinchZoom);
          });
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.15 : -0.15;
        stepZoom(step);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      if (pinchRaf !== null) window.cancelAnimationFrame(pinchRaf);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [file, isVisualZoomable, captureScrollRatio, getEffectiveZoomRatio, stepZoom]);

  if (!file) return null;

  const headerSpecSummary = (() => {
    if (!payload) return formatBytes(file.blob.size);
    if (payload.kind === 'pdf' && payload.pages.length > 0) {
      const p0 = payload.pages[0];
      return `${payload.pages.length} ${payload.pages.length === 1 ? 'pag' : 'pag'} · ${formatPtsToMm(p0.widthPt)} × ${formatPtsToMm(p0.heightPt)} mm · ${formatBytes(file.blob.size)}`;
    }
    if (payload.kind === 'image') {
      return `${payload.widthPx} × ${payload.heightPx} px · ${formatBytes(file.blob.size)}`;
    }
    if (payload.kind === 'zip-images') {
      const first = payload.entries[0];
      return `${payload.entries.length} immagini${first ? ` · ${first.widthPx} × ${first.heightPx} px` : ''} · ${formatBytes(file.blob.size)}`;
    }
    if (payload.kind === 'docx') {
      return `${payload.pages.length} ${payload.pages.length === 1 ? 'pagina' : 'pagine'} · ${formatBytes(file.blob.size)}`;
    }
    return formatBytes(file.blob.size);
  })();

  const handleViewerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isVisualZoomable) return;
    if (e.pointerType === 'touch') return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, iframe, form')) return;

    const el = scrollContainerRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth + 2 && el.scrollHeight <= el.clientHeight + 2) return;

    dragPanRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: el.scrollLeft,
      startScrollTop: el.scrollTop,
    };
    setIsDraggingPan(true);

    const handleWindowMove = (ev: PointerEvent) => {
      const drag = dragPanRef.current;
      const container = scrollContainerRef.current;
      if (!drag || !container) return;
      container.scrollLeft = drag.startScrollLeft - (ev.clientX - drag.startX);
      container.scrollTop = drag.startScrollTop - (ev.clientY - drag.startY);
    };

    const handleWindowUp = () => {
      dragPanRef.current = null;
      setIsDraggingPan(false);
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowUp);
      window.removeEventListener('pointercancel', handleWindowUp);
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowUp);
    window.addEventListener('pointercancel', handleWindowUp);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-2.5 backdrop-blur-[1px] dark:bg-slate-950/75 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Anteprima reale ${file.filename}`}
    >
      <div className="flex h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300">
              {payload?.kind === 'image' || payload?.kind === 'zip-images' ? (
                <ImageIcon className="h-4 w-4" />
              ) : (
                <FileText className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {badgeLabel && (
                  <span className="inline-flex h-5 shrink-0 items-center rounded bg-slate-900 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums dark:bg-slate-700">
                    {badgeLabel}
                  </span>
                )}
                <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base">
                  {file.filename}
                </h3>
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {mode === 'input' ? 'Anteprima file' : 'Anteprima reale'}
                </span>
              </div>
              <p className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                {headerSpecSummary}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isVisualZoomable && (
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    captureScrollRatio();
                    setZoomMode('fit');
                  }}
                  className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                    zoomMode === 'fit'
                      ? 'bg-white text-blue-700 shadow-2xs dark:bg-slate-700 dark:text-blue-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  ADATTA
                </button>
                <button
                  type="button"
                  onClick={() => {
                    captureScrollRatio();
                    setZoomMode('actual');
                    setCustomZoom(1);
                  }}
                  title="Visualizza alle dimensioni reali 100%"
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                    zoomMode === 'actual'
                      ? 'bg-white text-blue-700 shadow-2xs dark:bg-slate-700 dark:text-blue-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Maximize2 className="h-3 w-3" />
                  <span>100% REALE</span>
                </button>
                <button
                  type="button"
                  disabled={zoomMode === 'custom' && customZoom <= 0.3}
                  onClick={() => stepZoom(-0.2)}
                  aria-label="Riduci zoom"
                  className="cursor-pointer rounded-md p-1 text-slate-600 hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[40px] text-center font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                  {zoomMode === 'fit' ? 'Fit' : `${Math.round(customZoom * 100)}%`}
                </span>
                <button
                  type="button"
                  disabled={zoomMode === 'custom' && customZoom >= 3}
                  onClick={() => stepZoom(0.2)}
                  aria-label="Aumenta zoom"
                  title="Aumenta zoom (max 300%)"
                  className="cursor-pointer rounded-md p-1 text-slate-600 hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi anteprima"
              className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div
          ref={scrollContainerRef}
          onPointerDown={handleViewerPointerDown}
          className={`touch-pan-surface min-h-0 min-w-0 flex-1 overflow-auto bg-slate-100/90 dark:bg-slate-950 ${
            isVisualZoomable && canPan
              ? isDraggingPan
                ? 'cursor-grabbing select-none'
                : 'cursor-grab'
              : ''
          }`}
        >
          {isLoading ? (
            <div className="flex h-full items-center justify-center p-4 text-sm font-medium text-slate-500 dark:text-slate-400 sm:p-6">
              Apertura anteprima reale del file...
            </div>
          ) : loadError ? (
            <div className="p-4 sm:p-6">
              <div className="mx-auto max-w-md rounded-lg border border-red-200 bg-red-50 p-4 text-center text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
                {loadError}
              </div>
            </div>
          ) : payload?.kind === 'pdf' ? (
            <div className="mx-auto flex min-h-full w-max min-w-full flex-col items-center gap-6 p-4 sm:p-6">
              {payload.pages.map((meta) => (
                <PdfCanvasPage
                  key={meta.pageNumber}
                  doc={payload.doc}
                  meta={meta}
                  zoomMode={zoomMode}
                  customZoom={customZoom}
                  containerWidth={containerWidth}
                />
              ))}
            </div>
          ) : payload?.kind === 'pdf-locked' ? (
            <div className="p-4 sm:p-6">
              <div className="mx-auto mt-10 max-w-md space-y-3 rounded-xl border border-amber-200 bg-white p-5 shadow-xs dark:border-amber-800/70 dark:bg-slate-800">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                  <Lock className="h-5 w-5" />
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    PDF protetto da password di apertura
                  </h4>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  La cifratura è attiva correttamente sul file generato. Inserisci la password scelta per aprirne l’anteprima reale.
                </p>
                {payload.errorNote && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">{payload.errorNote}</p>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadPdfFromBytes(payload.bytes, unlockPwd);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="password"
                    value={unlockPwd}
                    onChange={(e) => setUnlockPwd(e.target.value)}
                    placeholder="Password di apertura..."
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                  <button
                    type="submit"
                    className="cursor-pointer rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-amber-700"
                  >
                    APRI
                  </button>
                </form>
              </div>
            </div>
          ) : payload?.kind === 'image' ? (
            <div className="flex min-h-full w-max min-w-full items-center justify-center p-4 sm:p-6">
              <img
                src={payload.url}
                alt={file.filename}
                draggable={false}
                style={
                  zoomMode === 'fit'
                    ? undefined
                    : {
                        width: Math.round(payload.widthPx * customZoom),
                        height: Math.round(payload.heightPx * customZoom),
                        maxWidth: 'none',
                        maxHeight: 'none',
                      }
                }
                className={
                  zoomMode === 'fit'
                    ? 'max-h-[74vh] max-w-full rounded border border-slate-300 bg-white object-contain shadow-md dark:border-slate-700'
                    : 'rounded border border-slate-300 bg-white shadow-md dark:border-slate-700'
                }
              />
            </div>
          ) : payload?.kind === 'zip-images' ? (
            <div className="mx-auto flex min-h-full w-max min-w-full flex-col items-center gap-6 p-4 sm:p-6">
              {payload.entries.map((entry) => (
                <div key={entry.name} className="flex flex-col items-center gap-1.5">
                  <div className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    <strong className="text-slate-700 dark:text-slate-200">{entry.name}</strong> · {entry.widthPx} ×{' '}
                    {entry.heightPx} px · {formatBytes(entry.bytes)}
                  </div>
                  <img
                    src={entry.url}
                    alt={entry.name}
                    draggable={false}
                    style={
                      zoomMode === 'fit'
                        ? undefined
                        : {
                            width: Math.round(entry.widthPx * customZoom),
                            height: Math.round(entry.heightPx * customZoom),
                            maxWidth: 'none',
                            maxHeight: 'none',
                          }
                    }
                    className={
                      zoomMode === 'fit'
                        ? 'max-h-[70vh] max-w-full rounded border border-slate-300 bg-white object-contain shadow-md dark:border-slate-700'
                        : 'rounded border border-slate-300 bg-white shadow-md dark:border-slate-700'
                    }
                  />
                </div>
              ))}
            </div>
          ) : payload?.kind === 'html' ? (
            <div className="h-full min-h-[68vh] w-full p-4 sm:p-6">
              <iframe
                srcDoc={payload.html}
                sandbox=""
                title={file.filename}
                className="h-full min-h-[64vh] w-full rounded-lg border border-slate-300 bg-white shadow-sm dark:border-slate-700"
              />
            </div>
          ) : payload?.kind === 'docx' ? (
            <div className="mx-auto flex max-w-3xl flex-col gap-5 p-4 sm:p-6">
              {payload.pages.map((paragraphs, pageIdx) => (
                <div
                  key={pageIdx}
                  className="space-y-2.5 rounded-sm border border-slate-300 bg-white p-6 shadow-md dark:border-slate-700 sm:p-10"
                >
                  <div className="border-b border-slate-100 pb-2 font-mono text-[11px] text-slate-400">
                    Documento Word (.docx) · Pagina {pageIdx + 1} di {payload.pages.length}
                  </div>
                  {paragraphs.map((p, pIdx) => (
                    <p
                      key={pIdx}
                      className={`text-sm leading-relaxed text-slate-800 ${
                        p.bold ? 'font-bold' : ''
                      } ${p.italic ? 'italic' : ''}`}
                    >
                      {p.text}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : payload?.kind === 'txt' ? (
            <div className="p-4 sm:p-6">
              <div className="mx-auto max-w-3xl rounded-lg border border-slate-300 bg-white p-5 shadow-sm dark:border-slate-700 sm:p-8">
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-800">
                  {payload.text}
                </pre>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/80 sm:px-5">
          {mode === 'output' && whatsAppStatus && (
            <div
              role={whatsAppStatus.kind === 'error' ? 'alert' : 'status'}
              className={`mb-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                whatsAppStatus.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200'
              }`}
            >
              {whatsAppStatus.text}
            </div>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {mode === 'input'
                ? 'Anteprima del documento caricato.'
                : 'Anteprima reale pronta per il salvataggio.'}
            </span>
            <div className="flex w-full items-center justify-end gap-1.5 sm:w-auto">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                CHIUDI
              </button>
              {mode === 'output' && (
                <>
                  <WhatsAppSendControl
                    label="WHATSAPP"
                    getFile={async () => ({ blob: file.blob, filename: file.filename })}
                    onBeforeSend={onBeforeDownload}
                    onStatusChange={setWhatsAppStatus}
                    onSentSuccess={() => {
                      onDownloaded?.(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (onBeforeDownload && !onBeforeDownload()) return;
                      triggerFileDownload(file.blob, file.filename);
                      onDownloaded?.(file);
                    }}
                    className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white shadow-xs hover:from-blue-500 hover:to-blue-700 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>SCARICA FILE</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

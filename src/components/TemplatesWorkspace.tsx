import {
  ArrowLeft,
  Download,
  Eye,
  FileCheck2,
  Loader2,
  PenLine,
  Search,
  X,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SERVICE_LABELS, type SuiteServiceId } from '../types/suite';
import { buildPdfJsDocumentParams } from '../utils/pdfjsConfig';
import {
  generateMasterPdfBytes,
  PDF_MASTER_CATEGORIES,
  PDF_MASTER_TEMPLATES,
  type PdfMasterCategory,
  type PdfMasterTemplateId,
  type PdfMasterTemplateSpec,
} from '../utils/pdfTemplates';
import { triggerFileDownload } from '../utils/suiteTools';
import { AllServicesGridIcon, ModelliPdfIcon } from './ServiceIcons';
import { ServiceStepInfographic } from './ServiceStepInfographic';

interface TemplatesWorkspaceProps {
  previousService?: SuiteServiceId | null;
  onBackToPreviousService?: () => void;
  onBackHome: () => void;
  onOpenTemplateInEditor: (bytes: Uint8Array, filename: string) => Promise<void>;
  isOpeningEditor?: boolean;
}

const thumbnailCache = new Map<PdfMasterTemplateId, string>();
const MAX_CONCURRENT_THUMBS = 2;
let activeThumbWorkers = 0;
const thumbWaitQueue: Array<() => void> = [];
let sharedThumbWorker: pdfjsLib.PDFWorker | null = null;

function getSharedThumbWorker(): pdfjsLib.PDFWorker {
  if (!sharedThumbWorker || sharedThumbWorker.destroyed) {
    sharedThumbWorker = pdfjsLib.PDFWorker.create({ name: 'templates-thumb-worker' });
  }
  return sharedThumbWorker;
}

function acquireThumbSlot(): Promise<void> {
  if (activeThumbWorkers < MAX_CONCURRENT_THUMBS) {
    activeThumbWorkers += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    thumbWaitQueue.push(() => {
      activeThumbWorkers += 1;
      resolve();
    });
  });
}

function releaseThumbSlot(): void {
  activeThumbWorkers = Math.max(0, activeThumbWorkers - 1);
  const next = thumbWaitQueue.shift();
  if (next) next();
}

const TemplateThumbnailPreview: React.FC<{
  template: PdfMasterTemplateSpec;
  onPreview: () => void;
}> = ({ template, onPreview }) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(
    () => thumbnailCache.get(template.id) ?? null
  );
  const [isVisible, setIsVisible] = useState<boolean>(
    () =>
      thumbnailCache.has(template.id) ||
      typeof window === 'undefined' ||
      typeof window.IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (thumbnailCache.has(template.id)) {
      setDataUrl(thumbnailCache.get(template.id) ?? null);
      setIsVisible(true);
      return;
    }

    const node = buttonRef.current;
    if (!node || typeof window.IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '600px 0px 600px 0px', threshold: 0.01 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [template.id]);

  useEffect(() => {
    if (!isVisible) return;
    if (thumbnailCache.has(template.id)) {
      setDataUrl(thumbnailCache.get(template.id) ?? null);
      return;
    }

    let cancelled = false;
    let docProxy: pdfjsLib.PDFDocumentProxy | null = null;
    let acquired = false;

    void (async () => {
      try {
        await acquireThumbSlot();
        acquired = true;
        if (cancelled) return;
        const cached = thumbnailCache.get(template.id);
        if (cached) {
          setDataUrl(cached);
          return;
        }
        const bytes = await generateMasterPdfBytes(template.id);
        if (cancelled) return;
        const loadingTask = pdfjsLib.getDocument(
          buildPdfJsDocumentParams({ data: bytes, worker: getSharedThumbWorker() })
        );
        docProxy = await loadingTask.promise;
        if (cancelled) return;
        const page = await docProxy.getPage(1);
        const vp = page.getViewport({ scale: 0.56 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
          if (!cancelled) {
            const url = canvas.toDataURL('image/png');
            thumbnailCache.set(template.id, url);
            setDataUrl(url);
          }
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch (err) {
        console.error('Errore rendering anteprima modello:', err);
      } finally {
        if (acquired) releaseThumbSlot();
        void docProxy?.cleanup?.();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isVisible, template.id]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onPreview}
      title={`Anteprima ${template.title}`}
      className="group/thumb relative flex aspect-[595/420] w-full cursor-pointer items-start justify-center overflow-hidden border-b border-slate-200/80 bg-slate-100/90 px-4 pt-3.5 text-left transition-colors hover:bg-slate-200/70 dark:border-slate-700/80 dark:bg-slate-900/90 dark:hover:bg-slate-900"
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`Anteprima ${template.title}`}
          draggable={false}
          className="h-auto w-full max-w-[230px] rounded-t-md border border-slate-200/90 bg-white object-cover object-top shadow-[0_6px_18px_-6px_rgba(15,23,42,0.22)] transition-transform duration-200 group-hover/thumb:-translate-y-0.5 dark:border-slate-700"
        />
      ) : (
        <div className="flex h-full w-full max-w-[220px] flex-col gap-2 rounded-t-md border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800">
          <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-700" />
          <div className="h-2.5 w-full rounded bg-slate-100 dark:bg-slate-700/70" />
          <div className="h-2.5 w-5/6 rounded bg-slate-100 dark:bg-slate-700/70" />
          <div className="mt-2 h-14 w-full rounded bg-slate-50 dark:bg-slate-900/60" />
        </div>
      )}

      <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-md border border-slate-200/90 bg-white/95 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700 shadow-sm opacity-95 transition-opacity group-hover/thumb:opacity-100 dark:border-slate-700 dark:bg-slate-800/95 dark:text-slate-200">
        <Eye className="h-3 w-3 text-violet-600 dark:text-violet-400" />
        <span>Anteprima</span>
      </span>
    </button>
  );
};

interface TemplateFullPreviewModalProps {
  template: PdfMasterTemplateSpec;
  isBusy: boolean;
  onClose: () => void;
  onEdit: (template: PdfMasterTemplateSpec) => void;
  onDownload: (template: PdfMasterTemplateSpec) => void;
}

const TemplateFullPreviewModal: React.FC<TemplateFullPreviewModalProps> = ({
  template,
  isBusy,
  onClose,
  onEdit,
  onDownload,
}) => {
  const [pageImages, setPageImages] = useState<string[]>([]);
  const [isRendering, setIsRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let docProxy: pdfjsLib.PDFDocumentProxy | null = null;
    setIsRendering(true);

    void (async () => {
      try {
        const bytes = await generateMasterPdfBytes(template.id);
        if (cancelled) return;
        const loadingTask = pdfjsLib.getDocument(buildPdfJsDocumentParams({ data: bytes }));
        docProxy = await loadingTask.promise;
        if (cancelled) return;
        const urls: string[] = [];
        for (let i = 1; i <= docProxy.numPages; i++) {
          const page = await docProxy.getPage(i);
          const vp = page.getViewport({ scale: 1.35 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
            urls.push(canvas.toDataURL('image/png'));
          }
          canvas.width = 0;
          canvas.height = 0;
        }
        if (!cancelled) {
          setPageImages(urls);
        }
      } catch (err) {
        console.error('Errore rendering anteprima completa modello:', err);
      } finally {
        if (!cancelled) setIsRendering(false);
        void docProxy?.loadingTask?.destroy?.();
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [template.id, onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Anteprima ${template.title}`}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                {template.category}
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {template.pageCount === 1 ? '1 pagina A4' : `${template.pageCount} pagine A4`}
              </span>
            </div>
            <h2 className="mt-0.5 truncate font-display text-base font-bold text-slate-900 dark:text-slate-100 sm:text-lg">
              {template.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi anteprima"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-200/75 p-4 dark:bg-slate-950 sm:p-6">
          {isRendering ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 text-slate-600 dark:text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-violet-600 dark:text-violet-400" />
              <span className="text-xs font-medium">Generazione anteprima PDF Master...</span>
            </div>
          ) : (
            <div className="mx-auto flex max-w-2xl flex-col gap-5">
              {pageImages.map((src, idx) => (
                <div key={idx} className="overflow-hidden rounded-lg border border-slate-300/80 bg-white shadow-lg dark:border-slate-700">
                  <img
                    src={src}
                    alt={`${template.title} - Pagina ${idx + 1}`}
                    className="block h-auto w-full select-none"
                    draggable={false}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:px-5">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Modifica liberamente ogni campo di testo, importo o riga direttamente dentro <strong className="font-semibold text-slate-800 dark:text-slate-200">Edita.PDF</strong>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onDownload(template)}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Scarica PDF</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onEdit(template)}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-violet-600 to-violet-700 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(109,40,217,0.3)] transition-all hover:from-violet-500 hover:to-violet-700 active:scale-[0.98] disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PenLine className="h-3.5 w-3.5" />
              )}
              <span>Apri in Edita.PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const TemplatesWorkspace: React.FC<TemplatesWorkspaceProps> = ({
  previousService,
  onBackToPreviousService,
  onBackHome,
  onOpenTemplateInEditor,
  isOpeningEditor = false,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'Tutti' | PdfMasterCategory>('Tutti');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTemplateId, setActiveTemplateId] = useState<PdfMasterTemplateId | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<PdfMasterTemplateSpec | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const map: Record<'Tutti' | PdfMasterCategory, number> = {
      Tutti: PDF_MASTER_TEMPLATES.length,
      'Documenti Legali': 0,
      'Modelli Finanziari': 0,
      Candidature: 0,
      Dichiarazioni: 0,
      'Modelli Aziendali': 0,
      'Modelli di Lettera': 0,
      'Moduli Disdetta': 0,
      Pianificazioni: 0,
      'Biglietti Auguri': 0,
    };
    for (const tpl of PDF_MASTER_TEMPLATES) {
      map[tpl.category] += 1;
    }
    return map;
  }, []);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PDF_MASTER_TEMPLATES.filter((tpl) => {
      if (selectedCategory !== 'Tutti' && tpl.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        tpl.title.toLowerCase().includes(q) ||
        tpl.category.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.editableFieldsHint.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery]);

  const handleOpenInEditor = async (template: PdfMasterTemplateSpec) => {
    if (isOpeningEditor || activeTemplateId) return;
    setErrorMessage(null);
    setActiveTemplateId(template.id);
    try {
      const bytes = await generateMasterPdfBytes(template.id);
      setPreviewTemplate(null);
      await onOpenTemplateInEditor(bytes, template.filename);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `Impossibile aprire il modello: ${err.message}`
          : 'Errore durante l apertura del modello PDF.'
      );
    } finally {
      setActiveTemplateId(null);
    }
  };

  const handleDownloadTemplate = async (template: PdfMasterTemplateSpec) => {
    setErrorMessage(null);
    try {
      const bytes = await generateMasterPdfBytes(template.id);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      triggerFileDownload(blob, template.filename);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `Impossibile scaricare il modello: ${err.message}`
          : 'Errore durante il download del modello PDF.'
      );
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col overflow-x-hidden overflow-y-auto px-3.5 py-4 sm:px-6 sm:py-6 lg:py-8">
      {/* Header */}
      <div className="mx-auto mb-3.5 flex w-full max-w-3xl flex-col items-center text-center sm:mb-4">
        <div className="mb-1.5 flex w-full flex-wrap items-center justify-center gap-2.5 sm:mb-2 sm:gap-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <ModelliPdfIcon className="h-9 w-9 shrink-0 sm:h-11 sm:w-11 lg:h-12 lg:w-12" />
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
              Modelli.PDF
            </h1>
          </div>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 lg:hidden whitespace-nowrap"
          >
            <AllServicesGridIcon className="h-3.5 w-3.5 shrink-0" />
            <span>TUTTI I SERVIZI</span>
          </button>
        </div>
        <p
          className="font-display text-sm font-medium leading-snug text-slate-600 dark:text-slate-300 sm:text-base"
          style={{ textWrap: 'balance' }}
        >
          Scegli un PDF Master già impostato e aprilo in Edita.PDF per personalizzare testi, dati e tabelle.
        </p>
      </div>

      <ServiceStepInfographic service="templates" />

      {/* Filter & Search Bar */}
      <div className="mb-5 flex flex-col gap-3 rounded-xl border border-slate-200/90 bg-white p-3 shadow-2xs dark:border-slate-700/85 dark:bg-slate-800/90 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div
            role="tablist"
            aria-label="Filtra modelli per categoria"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(['Tutti', ...PDF_MASTER_CATEGORIES] as const).map((cat) => {
              const active = selectedCategory === cat;
              const count = categoryCounts[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(cat)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-violet-600 text-white shadow-2xs dark:bg-violet-600'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{cat}</span>
                  <span
                    className={`font-mono text-[10px] ${
                      active ? 'text-violet-100' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row sm:items-center lg:w-72">
            <div className="relative w-full">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca modello (CAI, delega, CV, fattura...)"
                aria-label="Cerca tra i modelli PDF"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-violet-400"
              />
            </div>
          </div>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {/* Master PDF Grid */}
      {filteredTemplates.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/80 px-5 py-12 text-center dark:border-slate-700 dark:bg-slate-800/60">
          <FileCheck2 className="mb-2 h-8 w-8 text-slate-400" />
          <p className="font-display text-sm font-semibold text-slate-800 dark:text-slate-200">
            Nessun modello corrisponde alla ricerca
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('Tutti');
              setSearchQuery('');
            }}
            className="mt-3 cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
          >
            Mostra tutti i modelli
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredTemplates.map((tpl) => {
            const busyThis = activeTemplateId === tpl.id;
            const anyBusy = isOpeningEditor || activeTemplateId !== null;
            return (
              <article
                key={tpl.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-all duration-150 hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-[0_12px_26px_-10px_rgba(109,40,217,0.18)] dark:border-slate-700/90 dark:bg-slate-800 dark:hover:border-violet-600/80"
              >
                <TemplateThumbnailPreview
                  template={tpl}
                  onPreview={() => setPreviewTemplate(tpl)}
                />

                <div className="flex flex-1 flex-col p-3.5 sm:p-4">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                      {tpl.category}
                    </span>
                    <span className="font-mono text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      {tpl.pageCount === 1 ? '1 pagina' : `${tpl.pageCount} pagine`}
                    </span>
                  </div>

                  <h2 className="font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {tpl.title}
                  </h2>

                  <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {tpl.description}
                  </p>

                  <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50/90 px-2.5 py-1.5 text-[11px] text-slate-600 dark:border-slate-700/70 dark:bg-slate-900/70 dark:text-slate-300">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">Modificabile: </span>
                    <span>{tpl.editableFieldsHint}</span>
                  </div>

                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={anyBusy}
                      onClick={() => void handleOpenInEditor(tpl)}
                      className="inline-flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-violet-600 to-violet-700 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(109,40,217,0.28)] transition-all hover:from-violet-500 hover:to-violet-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
                    >
                      {busyThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : (
                        <PenLine className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{busyThis ? 'Apertura...' : 'Apri in Edita.PDF'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={anyBusy}
                      onClick={() => void handleDownloadTemplate(tpl)}
                      title={`Scarica ${tpl.filename}`}
                      aria-label={`Scarica ${tpl.title}`}
                      className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 border-t border-slate-200/80 pt-4 dark:border-slate-800">
          {previousService && onBackToPreviousService && (
            <button
              type="button"
              onClick={onBackToPreviousService}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Torna a {SERVICE_LABELS[previousService]}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onBackHome}
            className="hidden min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 lg:inline-flex"
          >
            <AllServicesGridIcon className="h-4 w-4" />
            <span>Tutti i Servizi</span>
          </button>
      </div>

      {previewTemplate && (
        <TemplateFullPreviewModal
          template={previewTemplate}
          isBusy={isOpeningEditor || activeTemplateId !== null}
          onClose={() => setPreviewTemplate(null)}
          onEdit={(tpl) => void handleOpenInEditor(tpl)}
          onDownload={(tpl) => void handleDownloadTemplate(tpl)}
        />
      )}
    </main>
  );
};

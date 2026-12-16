import {
  AlignLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Maximize2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type * as pdfjsLib from 'pdfjs-dist';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CleanReleaseDpi,
  ColorMode,
  ExportConfig,
  ExportFormat,
  PdfExportMode,
  PdfPageModel,
  PdfSecurityReport,
} from '../types/pdf';
import {
  computeDpiScaleFactor,
  estimateOutputSizeBytes,
  exportDocument,
  formatBytes,
  getCleanReleaseQuality,
  parsePageSelection,
} from '../utils/pdfExporter';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useFirebase } from '../contexts/FirebaseContext';
import { OutputPreviewModal, type PreviewOutputFile } from './OutputPreviewModal';
import { WhatsAppSendControl, type WhatsAppStatusFeedback } from './WhatsAppSendControl';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  originalPdfBytes: Uint8Array;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pages: PdfPageModel[];
  currentPageIndex: number;
  initialFilename: string;
  isTrialDocument?: boolean;
}

const FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  label: string;
  ext: string;
  desc: string;
}> = [
  {
    id: 'pdf',
    label: 'PDF',
    ext: '.pdf',
    desc: 'Dimensione originale o Pulisci e Rilascia',
  },
  {
    id: 'docx',
    label: 'Word',
    ext: '.docx',
    desc: 'Documento modificabile con pagine',
  },
  {
    id: 'png',
    label: 'PNG',
    ext: '.png / .zip',
    desc: 'Immagine nitida senza perdita',
  },
  {
    id: 'jpeg',
    label: 'JPEG',
    ext: '.jpg / .zip',
    desc: 'Immagine compressa leggera',
  },
  {
    id: 'webp',
    label: 'WebP',
    ext: '.webp / .zip',
    desc: 'Alta compressione moderna',
  },
  {
    id: 'html',
    label: 'HTML',
    ext: '.html',
    desc: 'Testo strutturato per il web',
  },
  {
    id: 'txt',
    label: 'Testo',
    ext: '.txt',
    desc: 'Testo puro estratto e aggiornato',
  },
];

const CLEAN_RELEASE_DPI_OPTIONS: Array<{
  dpi: CleanReleaseDpi;
  title: string;
  scaleLabel: string;
  badge: string;
  desc: string;
}> = [
  {
    dpi: 96,
    title: '96 DPI',
    scaleLabel: `Scala ${computeDpiScaleFactor(96).toFixed(2)}×`,
    badge: 'Bassa',
    desc: 'Peso leggero e generazione veloce, ideale per invio rapido o anteprima schermo.',
  },
  {
    dpi: 150,
    title: '150 DPI',
    scaleLabel: `Scala ${computeDpiScaleFactor(150).toFixed(2)}×`,
    badge: 'Media',
    desc: 'Equilibrio ottimale tra nitidezza di lettura, immagini chiare e peso contenuto.',
  },
  {
    dpi: 300,
    title: '300 DPI',
    scaleLabel: `Scala ${computeDpiScaleFactor(300).toFixed(2)}×`,
    badge: 'Alta',
    desc: 'Massima definizione di stampa (qualità 1:1 senza perdita), con peso reale proporzionato.',
  },
];

const IMAGE_EXPORT_DPI_OPTIONS: Array<{
  dpi: 300 | 150 | 96;
  title: string;
  scaleLabel: string;
  badge: string;
  desc: string;
}> = [
  {
    dpi: 300,
    title: 'Originale (300+ DPI)',
    scaleLabel: `Scala ≥ ${computeDpiScaleFactor(300).toFixed(2)}× (Nativa)`,
    badge: 'Qualità 1:1',
    desc: 'Preserva la risoluzione nativa delle immagini originali al 100% senza compressione con perdita.',
  },
  {
    dpi: 150,
    title: '150 DPI',
    scaleLabel: `Scala ${computeDpiScaleFactor(150).toFixed(2)}×`,
    badge: 'Qualità media',
    desc: 'Risoluzione bilanciata per condivisione standard.',
  },
  {
    dpi: 96,
    title: '96 DPI',
    scaleLabel: `Scala ${computeDpiScaleFactor(96).toFixed(2)}×`,
    badge: 'Leggera Web',
    desc: 'Ottimizzato per anteprime web e caricamento rapido.',
  },
];

const STANDARD_PAPER_FORMATS: Array<{ name: string; wMm: number; hMm: number }> = [
  { name: 'A0', wMm: 841, hMm: 1189 },
  { name: 'A1', wMm: 594, hMm: 841 },
  { name: 'A2', wMm: 420, hMm: 594 },
  { name: 'A3', wMm: 297, hMm: 420 },
  { name: 'A4', wMm: 210, hMm: 297 },
  { name: 'A5', wMm: 148, hMm: 210 },
  { name: 'A6', wMm: 105, hMm: 148 },
  { name: 'B4', wMm: 250, hMm: 353 },
  { name: 'B5', wMm: 176, hMm: 250 },
  { name: 'Letter', wMm: 215.9, hMm: 279.4 },
  { name: 'Legal', wMm: 215.9, hMm: 355.6 },
  { name: 'Tabloid', wMm: 279.4, hMm: 431.8 },
];

function formatMmValue(pt: number): string {
  const mm = (pt * 25.4) / 72;
  const rounded = Math.round(mm * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function detectPaperFormatLabel(widthPt: number, heightPt: number): string {
  const wMm = (widthPt * 25.4) / 72;
  const hMm = (heightPt * 25.4) / 72;
  const minDim = Math.min(wMm, hMm);
  const maxDim = Math.max(wMm, hMm);
  for (const fmt of STANDARD_PAPER_FORMATS) {
    if (Math.abs(minDim - fmt.wMm) <= 3.5 && Math.abs(maxDim - fmt.hMm) <= 3.5) {
      return fmt.name;
    }
  }
  return 'Personalizzato';
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  originalPdfBytes,
  pdfDoc,
  pages,
  currentPageIndex,
  initialFilename,
  isTrialDocument = false,
}) => {
  const { user, quickAccess, recordActivity } = useFirebase();
  const {
    isBypassActive,
    envEnforceLimits,
    hasRuntimeOverride,
    toggleBypassMode,
    tryConsumePersonalExport,
  } = useEntitlements();
  const [config, setConfig] = useState<ExportConfig>({
    format: 'pdf',
    pdfMode: 'original-size',
    dpi: 150,
    imageQuality: getCleanReleaseQuality(150),
    preserveOriginalImageQuality: true,
    compressStreams: true,
    colorMode: 'original',
    pageRangeMode: 'all',
    customPageRange: `1-${pages.length}`,
    filename: initialFilename,
  });

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [exportResult, setExportResult] = useState<{
    filename: string;
    bytes: number;
    blob: Blob;
    securityReport?: PdfSecurityReport;
    recordedInAccount?: boolean;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [whatsAppStatus, setWhatsAppStatus] = useState<WhatsAppStatusFeedback | null>(null);

  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewOutputFile | null>(null);
  const [isFormatMenuOpen, setIsFormatMenuOpen] = useState(false);
  const formatMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setConfig((prev) => ({
      ...prev,
      filename: initialFilename,
      customPageRange: `1-${pages.length}`,
    }));
    setExportResult(null);
    setExportError(null);
    setWhatsAppStatus(null);
    setPreviewFile(null);
  }, [initialFilename, pages.length]);

  useEffect(() => {
    setWhatsAppStatus(null);
  }, [config, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setIsFormatMenuOpen(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isFormatMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (formatMenuRef.current && !formatMenuRef.current.contains(e.target as Node)) {
        setIsFormatMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFormatMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFormatMenuOpen]);

  const selectedIndices = useMemo(
    () => parsePageSelection(pages, config, currentPageIndex),
    [pages, config, currentPageIndex]
  );

  const estimatedBytes = useMemo(
    () => estimateOutputSizeBytes(originalPdfBytes.length, pages, selectedIndices, config),
    [originalPdfBytes.length, pages, selectedIndices, config]
  );

  const referencePage = pages[selectedIndices[0] ?? currentPageIndex] ?? pages[0];
  const referenceWidthPt = referencePage ? referencePage.exactWidthPt || referencePage.width : 0;
  const referenceHeightPt = referencePage ? referencePage.exactHeightPt || referencePage.height : 0;
  const referencePaperFormat = referencePage
    ? detectPaperFormatLabel(referenceWidthPt, referenceHeightPt)
    : null;

  const editsCount = useMemo(
    () =>
      pages.reduce(
        (acc, p) =>
          acc +
          p.blocks.filter((b) => b.isModified || b.isDeleted || b.source === 'added').length +
          (p.images?.filter((img) => img.isModified || img.isDeleted).length ?? 0),
        0
      ),
    [pages]
  );

  if (!isOpen) return null;

  const isRasterImageFormat =
    config.format === 'png' || config.format === 'jpeg' || config.format === 'webp';
  const showsDpiOptions =
    isRasterImageFormat || (config.format === 'pdf' && config.pdfMode === 'clean-release');

  const selectPdfMode = (mode: PdfExportMode) => {
    setExportResult(null);
    setExportError(null);
    setConfig((prev) => {
      const nextDpi: CleanReleaseDpi =
        prev.dpi === 300 || prev.dpi === 150 || prev.dpi === 96 ? prev.dpi : 150;
      return {
        ...prev,
        pdfMode: mode,
        dpi: nextDpi,
        imageQuality: getCleanReleaseQuality(nextDpi),
      };
    });
  };

  const selectDpi = (dpi: number) => {
    setExportResult(null);
    setExportError(null);
    const isOrigImgQuality = config.format !== 'pdf' && dpi >= 225;
    const nextQuality =
      config.format === 'pdf'
        ? getCleanReleaseQuality(dpi === 300 || dpi === 150 || dpi === 96 ? dpi : 150)
        : dpi >= 225
          ? 1.0
          : dpi >= 120
            ? 0.9
            : 0.78;
    setConfig((prev) => ({
      ...prev,
      dpi,
      imageQuality: nextQuality,
      preserveOriginalImageQuality: isOrigImgQuality,
    }));
  };

  const buildExportActionLabel = () => {
    const modeLabel =
      config.format === 'pdf'
        ? config.pdfMode === 'original-size'
          ? 'Dim. Originale'
          : 'Pulisci e Rilascia'
        : config.format.toUpperCase();
    const editsSuffix =
      editsCount > 0 ? ` · ${editsCount} ${editsCount === 1 ? 'modifica' : 'modifiche'}` : '';
    return config.format === 'pdf'
      ? `Esportato PDF (${modeLabel})${editsSuffix}`
      : `Esportato ${modeLabel}${editsSuffix}`;
  };

  const handleExport = async () => {
    if (
      !tryConsumePersonalExport({
        isTrialDocument,
        documentName: `${config.filename}.${config.format}`,
        actionLabel: buildExportActionLabel(),
      })
    ) {
      return;
    }
    setIsExporting(true);
    setExportError(null);
    setExportResult(null);
    setProgress(5);
    setProgressLabel('Inizializzazione esportazione...');

    try {
      const res = await exportDocument({
        originalPdfBytes,
        pdfDoc,
        pages,
        config,
        currentPageIndex,
        onProgress: (pct, lbl) => {
          setProgress(pct);
          setProgressLabel(lbl);
        },
      });
      let recordedInAccount = false;
      if (user || quickAccess) {
        try {
          await recordActivity({
            serviceId: 'edit',
            fileName: res.downloadedFilename,
            actionLabel: buildExportActionLabel(),
            pageCount: selectedIndices.length,
            outputSizeBytes: res.actualBytes,
            fileBlob: res.blob,
          });
          recordedInAccount = true;
        } catch (err) {
          console.error('Registrazione attività Firestore non riuscita:', err);
        }
      }
      setExportResult({
        filename: res.downloadedFilename,
        bytes: res.actualBytes,
        blob: res.blob,
        securityReport: res.securityReport,
        recordedInAccount,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Errore imprevisto durante la generazione del file.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const prepareFileForWhatsApp = async () => {
    if (exportResult) {
      return {
        blob: exportResult.blob,
        filename: exportResult.filename,
        skipDownloadFallback: true,
      };
    }

    setIsExporting(true);
    setExportError(null);
    setProgress(5);
    setProgressLabel('Preparazione file per WhatsApp...');

    try {
      const res = await exportDocument({
        originalPdfBytes,
        pdfDoc,
        pages,
        config,
        currentPageIndex,
        skipDownload: true,
        onProgress: (pct, lbl) => {
          setProgress(pct);
          setProgressLabel(lbl);
        },
      });
      let recordedInAccount = false;
      if (user || quickAccess) {
        try {
          await recordActivity({
            serviceId: 'edit',
            fileName: res.downloadedFilename,
            actionLabel: buildExportActionLabel(),
            pageCount: selectedIndices.length,
            outputSizeBytes: res.actualBytes,
            fileBlob: res.blob,
          });
          recordedInAccount = true;
        } catch (err) {
          console.error('Registrazione attività Firestore non riuscita:', err);
        }
      }
      setExportResult({
        filename: res.downloadedFilename,
        bytes: res.actualBytes,
        blob: res.blob,
        securityReport: res.securityReport,
        recordedInAccount,
      });
      return {
        blob: res.blob,
        filename: res.downloadedFilename,
        skipDownloadFallback: false,
      };
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenRealPreview = async () => {
    setIsPreviewing(true);
    setExportError(null);
    setProgress(5);
    setProgressLabel('Generazione anteprima reale...');

    try {
      const res = await exportDocument({
        originalPdfBytes,
        pdfDoc,
        pages,
        config,
        currentPageIndex,
        skipDownload: true,
        onProgress: (pct, lbl) => {
          setProgress(pct);
          setProgressLabel(lbl);
        },
      });
      setPreviewFile({ blob: res.blob, filename: res.downloadedFilename });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Errore imprevisto durante la generazione dell’anteprima.'
      );
    } finally {
      setIsPreviewing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4 backdrop-blur-[1px] dark:bg-slate-950/75"
      role="dialog"
      aria-modal="true"
      aria-label="Esportazione documento"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">
              Esporta Documento
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Scegli la modalità di esportazione, il formato e le pagine da includere.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Chiudi"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:space-y-6 sm:p-6">
          {/* Destination format — clickable dropdown menu */}
          <div ref={formatMenuRef} className="relative">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Formato di esportazione
              </span>
              <span className="font-mono text-[11px] uppercase text-slate-400 dark:text-slate-500">
                {FORMAT_OPTIONS.length} formati disponibili
              </span>
            </div>

            {(() => {
              const activeFormatOption =
                FORMAT_OPTIONS.find((o) => o.id === config.format) ?? FORMAT_OPTIONS[0];
              const renderFormatIcon = (fmtId: ExportFormat, activeStyle: boolean) => {
                const iconClass = `h-4 w-4 ${
                  activeStyle
                    ? 'text-blue-600 dark:text-blue-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`;
                if (fmtId === 'png' || fmtId === 'jpeg' || fmtId === 'webp') {
                  return <ImageIcon className={iconClass} />;
                }
                if (fmtId === 'html') {
                  return <Code2 className={iconClass} />;
                }
                if (fmtId === 'txt') {
                  return <AlignLeft className={iconClass} />;
                }
                return <FileText className={iconClass} />;
              };

              const handleSelectFormat = (optId: ExportFormat) => {
                setExportResult(null);
                setExportError(null);
                setConfig((prev) => {
                  const isImg = optId === 'png' || optId === 'jpeg' || optId === 'webp';
                  const nextDpi = isImg
                    ? prev.format === 'pdf'
                      ? 300
                      : prev.dpi === 300 || prev.dpi === 150 || prev.dpi === 96
                        ? prev.dpi
                        : 300
                    : prev.dpi === 300 || prev.dpi === 150 || prev.dpi === 96
                      ? prev.dpi
                      : 150;
                  const isOrigImgQuality = isImg && nextDpi >= 225;
                  return {
                    ...prev,
                    format: optId,
                    dpi: nextDpi,
                    preserveOriginalImageQuality: isImg ? isOrigImgQuality : true,
                    imageQuality: isImg
                      ? nextDpi >= 225
                        ? 1.0
                        : nextDpi >= 120
                          ? 0.9
                          : 0.78
                      : getCleanReleaseQuality(nextDpi as CleanReleaseDpi),
                  };
                });
                setIsFormatMenuOpen(false);
              };

              return (
                <>
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={isFormatMenuOpen}
                    onClick={() => setIsFormatMenuOpen((v) => !v)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 active:scale-[0.995] ${
                      isFormatMenuOpen
                        ? 'border-blue-500 bg-blue-50/45 ring-2 ring-blue-600/15 dark:border-blue-500 dark:bg-blue-950/40 dark:ring-blue-500/20'
                        : 'border-slate-200 bg-white shadow-2xs hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/90 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200/80 bg-blue-50/80 dark:border-blue-800/70 dark:bg-blue-950/60">
                        {renderFormatIcon(activeFormatOption.id, true)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display text-xs font-bold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                            {activeFormatOption.label}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                            {activeFormatOption.ext}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {activeFormatOption.desc}
                        </p>
                      </div>
                    </div>

                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100/80 text-slate-500 transition-colors dark:bg-slate-700/70 dark:text-slate-300">
                      <ChevronDown
                        className={`h-4 w-4 transition-transform duration-150 ${
                          isFormatMenuOpen ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''
                        }`}
                      />
                    </span>
                  </button>

                  {isFormatMenuOpen && (
                    <div
                      role="listbox"
                      aria-label="Formato di esportazione"
                      className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-[min(320px,52vh)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-1.5 shadow-[0_14px_34px_-8px_rgba(15,23,42,0.22)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_16px_36px_-8px_rgba(0,0,0,0.65)]"
                    >
                      {FORMAT_OPTIONS.map((opt) => {
                        const active = config.format === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => handleSelectFormat(opt.id)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                              active
                                ? 'bg-blue-50/90 text-blue-950 dark:bg-blue-950/65 dark:text-blue-100'
                                : 'text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-700/75'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                                  active
                                    ? 'border-blue-200 bg-white dark:border-blue-700 dark:bg-blue-900/60'
                                    : 'border-slate-200/80 bg-slate-50 dark:border-slate-700 dark:bg-slate-900/70'
                                }`}
                              >
                                {renderFormatIcon(opt.id, active)}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-display text-xs font-bold uppercase tracking-wide">
                                    {opt.label}
                                  </span>
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                      active
                                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/80 dark:text-blue-200'
                                        : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300'
                                    }`}
                                  >
                                    {opt.ext}
                                  </span>
                                </div>
                                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {opt.desc}
                                </p>
                              </div>
                            </div>
                            {active && (
                              <Check className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {/* Centered prominent Output Filename directly above the two export buttons */}
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/75 px-4 py-3.5 text-center dark:border-slate-700/90 dark:bg-slate-800/60">
            <label
              htmlFor="export-filename-input"
              className="mb-2 block text-center text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
            >
              Nome file di output
            </label>
            <input
              id="export-filename-input"
              type="text"
              value={config.filename}
              onChange={(e) => setConfig((prev) => ({ ...prev, filename: e.target.value }))}
              className="mx-auto block w-full max-w-md rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-center text-base font-semibold text-slate-900 shadow-2xs transition-colors focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:ring-blue-500/25"
            />
          </div>

          {/* ONLY TWO PDF EXPORT MODES — Distinct Emerald Green & Blue buttons */}
          {config.format === 'pdf' && (
            <div>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  Modalità di esportazione PDF
                </span>
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  Rimozione definitiva testo cancellato &amp; metadati attiva
                </span>
              </div>

              <div
                role="group"
                aria-label="Modalità di esportazione PDF"
                className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              >
                <button
                  type="button"
                  aria-pressed={config.pdfMode === 'original-size'}
                  onClick={() => selectPdfMode('original-size')}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-left transition-all duration-150 active:scale-[0.98] ${
                    config.pdfMode === 'original-size'
                      ? 'border-emerald-700 bg-gradient-to-b from-emerald-600 to-emerald-700 text-white shadow-[0_2px_6px_-1px_rgba(5,150,105,0.34),inset_0_1px_0_rgba(255,255,255,0.18)]'
                      : 'border-emerald-300/90 bg-emerald-50/40 text-emerald-950 shadow-2xs hover:border-emerald-400 hover:bg-emerald-50 dark:border-emerald-800/80 dark:bg-emerald-950/35 dark:text-emerald-100 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/60'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      config.pdfMode === 'original-size'
                        ? 'bg-white/18 text-white'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/70 dark:text-emerald-300'
                    }`}
                  >
                    <Maximize2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-xs font-bold uppercase tracking-wide">
                      DIMENSIONE ORIGINALE
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={config.pdfMode === 'clean-release'}
                  onClick={() => selectPdfMode('clean-release')}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-left transition-all duration-150 active:scale-[0.98] ${
                    config.pdfMode === 'clean-release'
                      ? 'border-blue-700 bg-gradient-to-b from-blue-600 to-blue-700 text-white shadow-[0_2px_6px_-1px_rgba(29,78,216,0.32),inset_0_1px_0_rgba(255,255,255,0.18)]'
                      : 'border-blue-300/90 bg-blue-50/40 text-blue-950 shadow-2xs hover:border-blue-400 hover:bg-blue-50 dark:border-blue-800/80 dark:bg-blue-950/35 dark:text-blue-100 dark:hover:border-blue-700 dark:hover:bg-blue-950/60'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      config.pdfMode === 'clean-release'
                        ? 'bg-white/18 text-white'
                        : 'bg-blue-100 text-blue-700 dark:bg-blue-900/70 dark:text-blue-300'
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-xs font-bold uppercase tracking-wide">
                      PULISCI E RILASCIA
                    </div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Dimensioni attuali & Formato per Dimensione Originale */}
          {config.format === 'pdf' && config.pdfMode === 'original-size' && referencePage && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/75 px-4 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/50">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  Dimensioni attuali:
                </span>
                <strong className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatMmValue(referenceWidthPt)} × {formatMmValue(referenceHeightPt)} mm
                </strong>
              </div>
              {referencePaperFormat && (
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <span className="font-medium text-slate-500 dark:text-slate-400">
                    Formato:
                  </span>
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {referencePaperFormat}
                  </span>
                </div>
              )}
            </div>
          )}

          {showsDpiOptions && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-700 dark:bg-slate-800/40 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Layers className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                  <span>
                    {config.format === 'pdf'
                      ? 'Qualità esportazione — Pulisci e Rilascia'
                      : 'Risoluzione reale di esportazione'}
                  </span>
                </div>
                {referencePage && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatMmValue(referenceWidthPt)} × {formatMmValue(referenceHeightPt)} mm
                    {referencePaperFormat ? ` · ${referencePaperFormat}` : ''}
                  </span>
                )}
              </div>

              {/* Compact quality options for Pulisci e Rilascia (Bassa 96 / Media 150 / Alta 300 DPI) or images */}
              <div className="grid grid-cols-3 gap-2">
                {(config.format === 'pdf'
                  ? CLEAN_RELEASE_DPI_OPTIONS
                  : IMAGE_EXPORT_DPI_OPTIONS
                ).map((opt) => {
                  const active = config.dpi === opt.dpi;
                  return (
                    <button
                      key={opt.dpi}
                      type="button"
                      onClick={() => selectDpi(opt.dpi)}
                      className={`flex cursor-pointer flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-all duration-150 active:scale-[0.98] sm:flex-row sm:items-center sm:justify-between sm:px-3 ${
                        active
                          ? 'border-blue-600 bg-blue-50/75 shadow-[0_1px_3px_rgba(37,99,235,0.14)] ring-1 ring-blue-600/20 dark:border-blue-500 dark:bg-blue-950/50 dark:ring-blue-500/30'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/90 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="font-mono text-xs font-bold uppercase text-slate-900 tabular-nums dark:text-slate-100 whitespace-nowrap">
                        {opt.dpi} DPI
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {config.format === 'pdf' && config.pdfMode === 'clean-release' && (
                <div className="rounded-md border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/45 dark:text-emerald-200">
                  Pulizia completa su dimensione pagina originale: ogni pagina viene consolidata a{' '}
                  <strong className="font-mono">{config.dpi} DPI</strong> eliminando layer nascosti,
                  annotazioni, metadati e flussi cancellati.
                </div>
              )}

              {/* Color profile */}
              <div className="border-t border-slate-100 pt-3.5 dark:border-slate-700/80">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  <ImageIcon className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Profilo colore</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: 'original', label: 'Colore originale' },
                      { id: 'grayscale', label: 'Scala di grigi (B/N)' },
                      { id: 'high-contrast', label: 'Alto contrasto' },
                    ] as Array<{ id: ColorMode; label: string }>
                  ).map((cm) => (
                    <button
                      key={cm.id}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, colorMode: cm.id }))}
                      className={`cursor-pointer rounded-lg border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                        config.colorMode === cm.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {cm.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Page range */}
          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700 dark:bg-slate-800/40">
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-800 dark:text-slate-200">
              Pagine da esportare
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `Tutte (${pages.length})` },
                  { id: 'current', label: `Solo pagina corrente (${currentPageIndex + 1})` },
                  { id: 'custom', label: 'Intervallo personalizzato' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, pageRangeMode: opt.id }))}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap ${
                    config.pageRangeMode === opt.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              {config.pageRangeMode === 'custom' && (
                <input
                  type="text"
                  value={config.customPageRange}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, customPageRange: e.target.value }))
                  }
                  placeholder="Es. 1-3, 5"
                  className="w-40 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
              )}
            </div>
          </div>

          {/* Progress or Result Feedback */}
          {(isExporting || isPreviewing) && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 dark:border-blue-900/70 dark:bg-blue-950/50">
              <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-blue-900 dark:text-blue-200">
                <span>{progressLabel}</span>
                <span className="font-mono tabular-nums">{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-blue-900/60">
                <div
                  className="h-full bg-blue-700 transition-all duration-150 dark:bg-blue-500"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {exportResult && (
            <div className="space-y-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  File <strong>{exportResult.filename}</strong> scaricato con successo (
                  <span className="font-mono tabular-nums">{formatBytes(exportResult.bytes)}</span>)
                  {exportResult.recordedInAccount
                    ? ' · Registrato nelle attività recenti dell’account.'
                    : '.'}
                </span>
              </div>
              {exportResult.securityReport && (
                <div className="pl-6 text-[11px] leading-relaxed text-emerald-800 dark:text-emerald-300">
                  <span className="font-semibold">
                    {exportResult.securityReport.mode === 'original-size'
                      ? 'Ricompilazione Dimensione Originale:'
                      : 'Pulizia totale Pulisci e Rilascia:'}
                  </span>{' '}
                  {exportResult.securityReport.removedOperatorsCount > 0 && (
                    <span>
                      {exportResult.securityReport.removedOperatorsCount} operatori testo rimossi dallo stream ·{' '}
                    </span>
                  )}
                  {exportResult.securityReport.removedFontsCount > 0 && (
                    <span>
                      {exportResult.securityReport.removedFontsCount} font orfani eliminati ·{' '}
                    </span>
                  )}
                  {exportResult.securityReport.prunedGlyphMappingsCount > 0 && (
                    <span>
                      {exportResult.securityReport.prunedGlyphMappingsCount} mappature glifi/CMap epurate ·{' '}
                    </span>
                  )}
                  {exportResult.securityReport.removedOrphanObjectsCount > 0 && (
                    <span>
                      {exportResult.securityReport.removedOrphanObjectsCount} oggetti orfani rimossi ·{' '}
                    </span>
                  )}
                  {exportResult.securityReport.removedAnnotationsCount > 0 && (
                    <span>
                      {exportResult.securityReport.removedAnnotationsCount} annotazioni rimosse ·{' '}
                    </span>
                  )}
                  {exportResult.securityReport.rasterizedPagesCount > 0 && (
                    <span>
                      {exportResult.securityReport.rasterizedPagesCount} pagine rasterizzate senza layer nascosti ·{' '}
                    </span>
                  )}
                  <span>
                    {exportResult.securityReport.metadataScrubbed
                      ? 'Metadati/XMP/StructTree azzerati · '
                      : 'Copia 1:1 originale preservata · '}
                    {exportResult.securityReport.verifiedClean
                      ? 'Nessun testo cancellato rilevato nel file finale.'
                      : 'Verifica completata con fallback di sicurezza.'}
                  </span>
                </div>
              )}
            </div>
          )}

          {whatsAppStatus && (
            <div
              role={whatsAppStatus.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
                whatsAppStatus.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200'
              }`}
            >
              {whatsAppStatus.text}
            </div>
          )}

          {exportError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
            >
              {exportError}
            </div>
          )}
        </div>

        {/* Footer with size estimate & primary download button */}
        <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/80 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
            <div>
              <span>Pagine: </span>
              <strong className="font-mono text-slate-900 tabular-nums dark:text-slate-100">
                {selectedIndices.length}
              </strong>
            </div>
            <span aria-hidden="true">·</span>
            <div>
              <span>Stima: </span>
              <strong className="font-mono text-slate-900 tabular-nums dark:text-slate-100">
                ~{formatBytes(estimatedBytes)}
              </strong>
              <span className="ml-1 hidden font-mono text-[10px] text-slate-400 tabular-nums dark:text-slate-500 md:inline">
                (Orig. {formatBytes(originalPdfBytes.length)})
              </span>
            </div>
            {(isBypassActive || hasRuntimeOverride || !envEnforceLimits) && (
              <button
                type="button"
                onClick={toggleBypassMode}
                title={
                  isBypassActive
                    ? 'Disattiva il bypass admin per simulare un utente standard e testare il popup dei piani'
                    : 'Riattiva il bypass admin per esportare senza limiti'
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors whitespace-nowrap ${
                  isBypassActive
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                <ShieldCheck className="h-3 w-3 shrink-0" />
                <span>{isBypassActive ? 'Bypass admin' : 'Utente standard'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:shrink-0 sm:items-center sm:justify-end sm:gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center rounded-lg border border-slate-300/90 bg-white px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-slate-400/80 hover:bg-slate-50 hover:shadow-[0_2px_5px_-1px_rgba(15,23,42,0.08)] active:scale-[0.98] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:bg-slate-700 sm:w-auto whitespace-nowrap"
            >
              CHIUDI
            </button>
            <button
              type="button"
              disabled={isExporting || isPreviewing || selectedIndices.length === 0}
              onClick={handleOpenRealPreview}
              className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-all duration-150 hover:bg-blue-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60 sm:w-auto whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{isPreviewing ? 'APERTURA...' : 'ANTEPRIMA'}</span>
            </button>
            <WhatsAppSendControl
              label="WHATSAPP"
              className="w-full sm:w-auto"
              disabled={isExporting || isPreviewing || selectedIndices.length === 0}
              onBeforeSend={() =>
                tryConsumePersonalExport({
                  isTrialDocument,
                  documentName: `${config.filename}.${config.format}`,
                  actionLabel: buildExportActionLabel(),
                })
              }
              getFile={prepareFileForWhatsApp}
              onStatusChange={setWhatsAppStatus}
            />
            <button
              type="button"
              disabled={isExporting || isPreviewing || selectedIndices.length === 0}
              onClick={handleExport}
              className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 hover:shadow-[0_4px_12px_-2px_rgba(29,78,216,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{isExporting ? 'GENERAZIONE...' : 'SCARICA FILE'}</span>
            </button>
          </div>
        </div>
      </div>
      <OutputPreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onBeforeDownload={() =>
          tryConsumePersonalExport({
            isTrialDocument,
            documentName: previewFile?.filename ?? `${config.filename}.${config.format}`,
            actionLabel: buildExportActionLabel(),
          })
        }
        onDownloaded={(downloaded) => {
          if (!user) return;
          void recordActivity({
            serviceId: 'edit',
            fileName: downloaded.filename,
            actionLabel: buildExportActionLabel(),
            pageCount: selectedIndices.length,
            outputSizeBytes: downloaded.blob.size,
            fileBlob: downloaded.blob,
          }).catch((err) => {
            console.error('Registrazione attività anteprima Firestore non riuscita:', err);
          });
        }}
      />
    </div>
  );
};

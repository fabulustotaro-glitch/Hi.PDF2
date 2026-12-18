import {
  ArrowLeft,
  ArrowRightLeft,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  Loader2,
  Menu,
  Moon,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../contexts/ThemeContext';
import { SERVICE_LABELS, type SuiteServiceId, type ToolServiceId } from '../types/suite';
import { formatBytes } from '../utils/pdfExporter';
import { useAnchoredFloatingMenu } from '../utils/useViewportClamp';
import { AllServicesGridIcon, HiPdfLogoIcon } from './ServiceIcons';

export interface HeaderOpenDocumentItem {
  id: string;
  filename: string;
  pageCount: number;
  bytesLength: number;
  editsCount: number;
}

interface HeaderDocumentInfoMenuProps {
  activeService?: SuiteServiceId;
  activeServiceLabel?: string;
  activeDocumentId: string;
  documents: HeaderOpenDocumentItem[];
  filename: string;
  pageCount: number;
  bytesLength: number;
  editsCount: number;
  onSelectDocument: (id: string) => void;
  onRemoveDocument: (id: string) => void;
  onUploadPdf: () => void;
  onClearPdf: () => void;
}

/**
 * Logo-triggered "File" menu in <header> for document metadata, multi-PDF switching,
 * and file lifecycle actions across all Hi.PDF services.
 */
export const HeaderDocumentInfoMenu: React.FC<HeaderDocumentInfoMenuProps> = ({
  activeService = 'edit',
  activeServiceLabel,
  activeDocumentId,
  documents,
  filename,
  pageCount,
  bytesLength,
  editsCount,
  onSelectDocument,
  onRemoveDocument,
  onUploadPdf,
  onClearPdf,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { triggerRef, menuRef: dropdownRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(open, { align: 'left', fallbackWidth: 384 });

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, dropdownRef]);

  const hasMultipleDocs = documents.length > 1;
  const isEditorService = activeService === 'edit';
  const showDocumentList = hasMultipleDocs || (!isEditorService && documents.length > 0);
  // Avoid repeating the active document twice when the full multi-PDF list is already shown
  const showActiveSummary = Boolean(
    filename && !hasMultipleDocs && (isEditorService || activeDocumentId)
  );

  return (
    <div ref={containerRef} className="relative flex min-w-0 items-center gap-1.5 sm:gap-2.5">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={
          hasMultipleDocs
            ? `${documents.length} PDF caricati · Menu File e selezione documento`
            : `${filename || 'File'} · Menu File e proprietà documento`
        }
        className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-1.5 py-1 font-display text-[16px] font-bold tracking-tight transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap sm:gap-2 sm:px-2 sm:text-[19px] ${
          open
            ? 'bg-slate-100 text-slate-950 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-white dark:ring-slate-700'
            : 'text-slate-900 hover:bg-slate-100/80 dark:text-slate-100 dark:hover:bg-slate-800/80'
        }`}
      >
        <HiPdfLogoIcon className="h-8.5 w-8.5 shrink-0 sm:h-9.5 sm:w-9.5" />
        <span>Hi.PDF</span>
        {hasMultipleDocs && (
          <span
            title={`${documents.length} PDF caricati`}
            className="inline-flex h-6 min-w-[26px] items-center justify-center rounded-md bg-blue-100 px-1.5 font-mono text-[13px] font-extrabold leading-none text-blue-700 ring-1 ring-blue-200/90 tabular-nums dark:bg-blue-900/80 dark:text-blue-200 dark:ring-blue-700/80 sm:h-7 sm:min-w-[28px] sm:px-2 sm:text-[15px]"
          >
            {documents.length}
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform duration-150 dark:text-slate-400 ${
            open ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''
          }`}
        />
      </button>

      {isEditorService ? (
        filename ? (
          <>
            <span
              aria-hidden="true"
              className="hidden select-none text-slate-300 dark:text-slate-600 sm:inline"
            >
              /
            </span>
            <span
              title={filename}
              className="hidden max-w-[130px] truncate text-xs font-semibold text-slate-700 dark:text-slate-200 sm:inline md:max-w-[175px] lg:max-w-[165px] xl:max-w-[230px]"
            >
              {filename}
            </span>
          </>
        ) : activeServiceLabel ? (
          <>
            <span aria-hidden="true" className="select-none text-slate-300 dark:text-slate-600">
              /
            </span>
            <span className="truncate text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
              {activeServiceLabel}
            </span>
          </>
        ) : null
      ) : activeServiceLabel ? (
        <>
          <span aria-hidden="true" className="select-none text-slate-300 dark:text-slate-600">
            /
          </span>
          <span className="truncate text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
            {activeServiceLabel}
          </span>
        </>
      ) : null}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            role="menu"
            className="fixed z-[70] w-[min(23.5rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-[0_14px_34px_-8px_rgba(15,23,42,0.24)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_16px_36px_-8px_rgba(0,0,0,0.65)] sm:w-[25.5rem]"
          >
            {showActiveSummary && !showDocumentList && (
              <>
                <div className="flex items-start gap-3 border-b border-slate-100 pb-3 dark:border-slate-700/80">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs dark:bg-blue-500">
                    <FileText className="h-4.5 w-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                      {isEditorService ? 'Documento attivo' : `Attivo in ${activeServiceLabel ?? 'servizio'}`}
                    </p>
                    <p className="mt-0.5 break-words text-[13px] font-semibold leading-snug text-slate-900 dark:text-slate-100">
                      {filename}
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-slate-200/70 bg-slate-50/90 p-2.5 dark:border-slate-700/70 dark:bg-slate-900/70">
                  <div>
                    <span className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Pagine
                    </span>
                    <span className="font-mono text-[13px] font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {pageCount > 0 ? pageCount : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Peso
                    </span>
                    <span className="font-mono text-[13px] font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatBytes(bytesLength)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Modifiche
                    </span>
                    <span className="font-mono text-[13px] font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {editsCount}
                    </span>
                  </div>
                </div>
              </>
            )}

            {showDocumentList && (
              <div>
                <div className="mb-2.5 flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      PDF caricati
                    </span>
                    <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-slate-900 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums dark:bg-slate-100 dark:text-slate-900">
                      {documents.length}
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {isEditorService
                      ? 'Seleziona per aprire'
                      : `Usa in ${activeServiceLabel ?? 'servizio'}`}
                  </span>
                </div>

                <div className="max-h-[min(22rem,48vh)] space-y-2 overflow-y-auto pr-1">
                  {documents.map((doc, idx) => {
                    const isActive = doc.id === activeDocumentId;
                    const editsLabel =
                      doc.editsCount === 1 ? '1 modifica' : `${doc.editsCount} modifiche`;
                    return (
                      <div
                        key={doc.id}
                        className={`flex items-start gap-1 rounded-xl border p-1 transition-colors ${
                          isActive
                            ? 'border-blue-400/90 bg-blue-50/90 shadow-[0_1px_3px_rgba(37,99,235,0.12)] ring-1 ring-blue-500/20 dark:border-blue-500/70 dark:bg-blue-950/60 dark:ring-blue-400/20'
                            : 'border-slate-200/90 bg-slate-50/60 hover:border-blue-300 hover:bg-white dark:border-slate-700/90 dark:bg-slate-900/50 dark:hover:border-blue-500/60 dark:hover:bg-slate-700/50'
                        }`}
                      >
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={() => {
                            if (!isEditorService || !isActive) {
                              onSelectDocument(doc.id);
                            }
                            setOpen(false);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold tabular-nums ${
                              isActive
                                ? 'bg-blue-600 text-white shadow-xs dark:bg-blue-500'
                                : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {isActive ? <Check className="h-4 w-4 stroke-[2.5]" /> : idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start gap-1.5">
                              <p
                                title={doc.filename}
                                className={`min-w-0 flex-1 break-words line-clamp-2 text-[13px] font-semibold leading-snug ${
                                  isActive
                                    ? 'text-blue-950 dark:text-blue-50'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {doc.filename}
                              </p>
                              {isActive && (
                                <span className="mt-0.5 shrink-0 rounded bg-blue-600 px-1.5 py-0.5 text-[9.5px] font-bold uppercase leading-none tracking-wide text-white dark:bg-blue-500">
                                  Attivo
                                </span>
                              )}
                            </div>
                            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
                              <span className="font-mono">
                                {doc.pageCount > 0 ? `${doc.pageCount} pag.` : 'PDF'}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                ·
                              </span>
                              <span className="font-mono">{formatBytes(doc.bytesLength)}</span>
                              {doc.editsCount > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                  <span className="font-semibold text-blue-700 dark:text-blue-300">
                                    {editsLabel}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveDocument(doc.id);
                          }}
                          title={`Chiudi ${doc.filename}`}
                          aria-label={`Chiudi ${doc.filename}`}
                          className="mt-1.5 mr-1 inline-flex h-7.5 w-7.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-100 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:text-slate-500 dark:hover:bg-red-950/70 dark:hover:text-red-300"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-3 space-y-1 border-t border-slate-200/80 pt-2.5 dark:border-slate-700/80">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onUploadPdf();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/80"
              >
                <FolderOpen className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                <span>Carica altri PDF</span>
              </button>
              {isEditorService && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onClearPdf();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/60"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>{hasMultipleDocs ? 'Chiudi PDF attivo' : 'Elimina PDF'}</span>
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

interface HeaderCompactOverflowMenuProps {
  activeService: SuiteServiceId;
  previousService: SuiteServiceId | null;
  onNavigateBackService: () => void;
  onReturnToHome: () => void;
  onSwitchService?: (target: SuiteServiceId) => void;
  onReturnToMainEditor?: () => void;
  mainEditorFilename?: string | null;
  isPassingToService?: boolean;
  disabled?: boolean;
  hasLoadedEditorPdf: boolean;
}

/**
 * Organized dropdown menu for Mobile & Tablet (< lg) in top header,
 * dedicated strictly to service navigation, document handoff, and theme preference.
 */
export const HeaderCompactOverflowMenu: React.FC<HeaderCompactOverflowMenuProps> = ({
  activeService,
  previousService,
  onNavigateBackService,
  onReturnToHome,
  onSwitchService,
  onReturnToMainEditor,
  mainEditorFilename = null,
  isPassingToService = false,
  disabled = false,
  hasLoadedEditorPdf,
}) => {
  const [open, setOpen] = useState(false);
  const { isDark, toggleTheme } = useTheme();
  const menuRef = useRef<HTMLDivElement>(null);
  const { triggerRef, menuRef: dropdownRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(open, { align: 'right', fallbackWidth: 256 });

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        menuRef.current &&
        !menuRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, dropdownRef]);

  const showDirectReturnToMainEditor =
    activeService !== 'edit' &&
    Boolean(mainEditorFilename) &&
    Boolean(onReturnToMainEditor) &&
    previousService !== 'edit';

  return (
    <div ref={menuRef} className="relative flex shrink-0 items-center lg:hidden">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Menu navigazione e servizi"
        title="Menu navigazione e servizi"
        className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-2.5 ${
          open
            ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
            : 'border-slate-200/90 bg-slate-50/90 text-slate-700 hover:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        {isPassingToService ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
        ) : open ? (
          <X className="h-4 w-4 shrink-0" />
        ) : (
          <Menu className="h-4 w-4 shrink-0" />
        )}
        <span className="hidden text-[11px] font-semibold uppercase tracking-wide sm:inline">
          Menu
        </span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            className="fixed z-[70] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-[0_14px_34px_-8px_rgba(15,23,42,0.22)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_16px_36px_-8px_rgba(0,0,0,0.65)]"
          >
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Navigazione
          </div>

          {previousService && (
            <button
              type="button"
              disabled={isPassingToService}
              onClick={() => {
                setOpen(false);
                onNavigateBackService();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/60"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="block truncate">Torna a {SERVICE_LABELS[previousService]}</span>
                {previousService === 'edit' && mainEditorFilename && (
                  <span className="block truncate text-[10px] font-medium normal-case tracking-normal text-blue-600/80 dark:text-blue-300/80">
                    {mainEditorFilename}
                  </span>
                )}
              </div>
            </button>
          )}

          {showDirectReturnToMainEditor && (
            <button
              type="button"
              disabled={isPassingToService}
              onClick={() => {
                setOpen(false);
                onReturnToMainEditor?.();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/60"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="block truncate">Torna a Edita.PDF</span>
                <span className="block truncate text-[10px] font-medium normal-case tracking-normal text-blue-600/80 dark:text-blue-300/80">
                  {mainEditorFilename}
                </span>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onReturnToHome();
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-700/80"
          >
            <AllServicesGridIcon className="h-4 w-4 shrink-0" />
            <span>Tutti i servizi</span>
          </button>

          {onSwitchService && (
            <>
              <div aria-hidden="true" className="my-1 h-px bg-slate-100 dark:bg-slate-700" />
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {hasLoadedEditorPdf ? 'Passa documento a...' : 'Vai a servizio'}
              </div>
              {(['edit', 'templates', 'merge', 'compress', 'convert', 'security'] as SuiteServiceId[])
                .filter((svc) => svc !== activeService)
                .map((svc: SuiteServiceId | ToolServiceId) => (
                  <button
                    key={svc}
                    type="button"
                    disabled={isPassingToService}
                    onClick={() => {
                      setOpen(false);
                      onSwitchService(svc);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-slate-700/80"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span>{SERVICE_LABELS[svc]}</span>
                  </button>
                ))}
            </>
          )}

          <div aria-hidden="true" className="my-1 h-px bg-slate-100 dark:bg-slate-700" />

          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Preferenze
          </div>
          <button
            type="button"
            onClick={() => {
              toggleTheme();
              setOpen(false);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-700/80"
          >
            {isDark ? (
              <Sun className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : (
              <Moon className="h-3.5 w-3.5 shrink-0 text-slate-600" />
            )}
            <span>{isDark ? 'Passa a tema chiaro' : 'Passa a tema scuro'}</span>
          </button>
        </div>,
          document.body
        )}
    </div>
  );
};

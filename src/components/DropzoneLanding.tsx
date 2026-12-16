import { ArrowLeft, FileText, FileUp, Sparkles } from 'lucide-react';
import React, { useRef, useState } from 'react';
import {
  SERVICE_LABELS,
  type SuiteServiceId,
  type ToolServiceId,
} from '../types/suite';
import { ServiceHandoffMenu } from './ServiceHandoffMenu';
import { AllServicesGridIcon, EditaPdfIcon } from './ServiceIcons';

interface DropzoneLandingProps {
  onFileSelected: (file: File) => void;
  onFilesSelected?: (files: File[]) => void;
  onLoadSample: () => void;
  isLoading: boolean;
  errorMessage: string | null;
  previousService?: SuiteServiceId | null;
  onBackToPreviousService?: () => void;
  onReturnToHome?: () => void;
  onSelectService?: (target: ToolServiceId) => void;
}

export const DropzoneLanding: React.FC<DropzoneLandingProps> = ({
  onFileSelected,
  onFilesSelected,
  onLoadSample,
  isLoading,
  errorMessage,
  previousService,
  onBackToPreviousService,
  onReturnToHome,
  onSelectService,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dispatchPdfFiles = (rawFiles: FileList | null | undefined) => {
    if (!rawFiles || rawFiles.length === 0) return;
    const valid = Array.from(rawFiles).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (valid.length === 0) return;
    if (onFilesSelected) {
      onFilesSelected(valid);
    } else {
      onFileSelected(valid[0]);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    dispatchPdfFiles(e.dataTransfer.files);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    dispatchPdfFiles(e.target.files);
    e.target.value = '';
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-start overflow-x-hidden overflow-y-auto px-3.5 py-3.5 sm:px-6 sm:py-5 lg:justify-center lg:py-10">
      <div className="mx-auto mb-4 flex w-full max-w-2xl flex-col items-center text-center sm:mb-5 lg:mb-6">
        <div className="mb-2 flex w-full flex-wrap items-center justify-center gap-2.5 sm:mb-2.5 sm:gap-3 lg:mb-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <EditaPdfIcon className="h-10 w-10 shrink-0 sm:h-12 sm:w-12 lg:h-14 lg:w-14" />
            <span className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl lg:text-4xl">
              Edita.PDF
            </span>
          </div>
          {onReturnToHome && (
            <button
              type="button"
              disabled={isLoading}
              onClick={onReturnToHome}
              className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 lg:hidden whitespace-nowrap"
            >
              <AllServicesGridIcon className="h-3.5 w-3.5 shrink-0" />
              <span>TUTTI I SERVIZI</span>
            </button>
          )}
        </div>
        <h1
          className="font-display text-sm font-medium leading-snug tracking-tight text-slate-600 dark:text-slate-300 sm:text-base lg:text-lg"
          style={{ textWrap: 'balance' }}
        >
          Riconosci, modifica ed esporta i tuoi PDF con controllo totale della qualità.
        </h1>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`relative flex flex-col items-center justify-center rounded-xl border bg-white px-5 py-8 text-center transition-colors dark:bg-slate-800/90 sm:px-8 sm:py-11 ${
          isDragging
            ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/35'
            : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={handleInputChange}
          className="hidden"
          aria-label="Seleziona uno o più file PDF"
        />

        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 sm:h-13 sm:w-13">
          <FileUp className="h-6 w-6" />
        </div>

        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">
          {isLoading ? 'Analisi e riconoscimento pagine in corso...' : 'Trascina o carica qui il tuo PDF'}
        </h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
          Supporta PDF nativi multi-pagina e documenti scansionati tramite OCR integrato.
        </p>

        <div className="mt-5 flex w-full max-w-full flex-col items-stretch justify-center gap-2.5 sm:mt-6 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex max-w-full min-h-[44px] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 hover:shadow-[0_4px_12px_-2px_rgba(29,78,216,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span className="truncate">SELEZIONA FILE PDF</span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={onLoadSample}
            className="inline-flex max-w-full min-h-[44px] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300/90 bg-white px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-slate-400/80 hover:bg-slate-50 hover:text-slate-900 hover:shadow-[0_2px_6px_-1px_rgba(15,23,42,0.08)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:bg-slate-700 dark:hover:text-white dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
            <span className="truncate">APRI DOCUMENTO DI ESEMPIO</span>
          </button>
        </div>

        {(onSelectService || onReturnToHome || (previousService && onBackToPreviousService)) && (
          <div className="mt-5 flex w-full max-w-full flex-col items-stretch justify-center gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-700/70 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            {previousService && onBackToPreviousService && (
              <button
                type="button"
                disabled={isLoading}
                onClick={onBackToPreviousService}
                className="inline-flex w-full max-w-full min-h-[44px] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50/80 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80 sm:w-auto whitespace-nowrap"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" />
                <span className="truncate">TORNA A {SERVICE_LABELS[previousService]}</span>
              </button>
            )}

            {onSelectService && (
              <ServiceHandoffMenu
                currentService="edit"
                showDirectEditButton={false}
                matchPrimarySize
                disabled={isLoading}
                label="PASSA DOCUMENTO A"
                menuHeading="Passa ad altro servizio"
                buttonTitle="Passa a un altro servizio Hi.PDF"
                align="left"
                onSelectTarget={(target) => {
                  if (target !== 'edit') onSelectService(target);
                }}
              />
            )}

            {onReturnToHome && (
              <button
                type="button"
                disabled={isLoading}
                onClick={onReturnToHome}
                className="hidden min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 lg:inline-flex whitespace-nowrap"
              >
                <AllServicesGridIcon className="h-4 w-4 shrink-0" />
                <span>TUTTI I SERVIZI</span>
              </button>
            )}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 sm:mt-6"
          >
            {errorMessage}
          </div>
        )}
      </div>
    </main>
  );
};

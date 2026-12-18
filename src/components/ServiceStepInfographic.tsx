import {
  ArrowLeftRight,
  ArrowUpDown,
  ChevronRight,
  Download,
  FileArchive,
  FilePlus2,
  FileText,
  LayoutTemplate,
  Lock,
  Minimize2,
  PenLine,
  ScanText,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import React from 'react';
import type { SuiteServiceId } from './ServiceHubLanding';

interface ServiceStepInfographicProps {
  service: SuiteServiceId;
}

interface StepSpec {
  num: string;
  title: string;
  hint: string;
  Icon: React.FC<{ className?: string }>;
}

interface ThemeSpec {
  iconBox: string;
  numText: string;
  barBorder: string;
}

const THEMES: Record<SuiteServiceId, ThemeSpec> = {
  edit: {
    iconBox:
      'border-blue-200/80 bg-blue-50/75 text-blue-600 dark:border-blue-800/60 dark:bg-blue-950/55 dark:text-blue-400',
    numText: 'text-blue-600 dark:text-blue-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
  templates: {
    iconBox:
      'border-violet-200/80 bg-violet-50/75 text-violet-600 dark:border-violet-800/60 dark:bg-violet-950/55 dark:text-violet-400',
    numText: 'text-violet-600 dark:text-violet-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
  merge: {
    iconBox:
      'border-indigo-200/80 bg-indigo-50/75 text-indigo-600 dark:border-indigo-800/60 dark:bg-indigo-950/55 dark:text-indigo-400',
    numText: 'text-indigo-600 dark:text-indigo-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
  compress: {
    iconBox:
      'border-red-200/80 bg-red-50/75 text-red-600 dark:border-red-800/60 dark:bg-red-950/55 dark:text-red-400',
    numText: 'text-red-600 dark:text-red-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
  convert: {
    iconBox:
      'border-emerald-200/80 bg-emerald-50/75 text-emerald-600 dark:border-emerald-800/60 dark:bg-emerald-950/55 dark:text-emerald-400',
    numText: 'text-emerald-600 dark:text-emerald-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
  security: {
    iconBox:
      'border-amber-200/80 bg-amber-50/75 text-amber-600 dark:border-amber-800/60 dark:bg-amber-950/55 dark:text-amber-400',
    numText: 'text-amber-600 dark:text-amber-400',
    barBorder: 'border-slate-200/80 dark:border-slate-700/75',
  },
};

const STEPS_BY_SERVICE: Record<SuiteServiceId, StepSpec[]> = {
  edit: [
    { num: '01', title: 'Carica & Riconosci', hint: 'OCR/IMAGE manuale', Icon: ScanText },
    { num: '02', title: 'Modifica Testo', hint: 'Senza tracce', Icon: PenLine },
    { num: '03', title: 'Esporta Fedele', hint: 'PDF · DOCX', Icon: Download },
  ],
  templates: [
    { num: '01', title: 'Scegli il Master', hint: '30 modelli · 9 categorie', Icon: LayoutTemplate },
    { num: '02', title: 'Personalizza Testi', hint: 'Subito in Edita.PDF', Icon: PenLine },
    { num: '03', title: 'Esporta Pronto', hint: 'PDF ad alta resa', Icon: Download },
  ],
  merge: [
    { num: '01', title: 'Carica più PDF', hint: 'Coda file', Icon: FilePlus2 },
    { num: '02', title: 'Riordina & Ruota', hint: 'Ordine pagine', Icon: ArrowUpDown },
    { num: '03', title: 'Genera PDF Unico', hint: 'Unito.pdf', Icon: Download },
  ],
  compress: [
    { num: '01', title: 'Inserisci il PDF', hint: 'Analisi peso', Icon: FileText },
    { num: '02', title: 'Scegli il Profilo', hint: '108–180 DPI', Icon: SlidersHorizontal },
    { num: '03', title: 'Riduci il Peso', hint: 'PDF leggero', Icon: Minimize2 },
  ],
  convert: [
    { num: '01', title: 'Scegli Direzione', hint: 'PDF ↔ Altri', Icon: ArrowLeftRight },
    { num: '02', title: 'Imposta Formato', hint: 'PNG · DOCX · TXT', Icon: SlidersHorizontal },
    { num: '03', title: 'Scarica Pronto', hint: 'File o .zip', Icon: FileArchive },
  ],
  security: [
    { num: '01', title: 'Analizza il PDF', hint: 'Verifica locale', Icon: FileText },
    { num: '02', title: 'Blocca o Sblocca', hint: 'Password e permessi', Icon: Lock },
    { num: '03', title: 'Scarica Sicuro', hint: 'Cifratura 128-bit', Icon: ShieldCheck },
  ],
};

export const ServiceStepInfographic: React.FC<ServiceStepInfographicProps> = ({ service }) => {
  const steps = STEPS_BY_SERVICE[service];
  const theme = THEMES[service];

  return (
    <section
      key={service}
      aria-label="Flusso in 3 passaggi"
      className="mx-auto mb-3 w-full max-w-3xl sm:mb-4"
    >
      <div
        className={`rounded-xl border bg-white px-2.5 py-2 dark:bg-slate-800 sm:px-4 sm:py-2.5 ${theme.barBorder}`}
      >
        <div className="grid grid-cols-3 items-start gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center sm:gap-2.5">
          {steps.map((step, idx) => {
            const StepIcon = step.Icon;
            return (
              <React.Fragment key={step.num}>
                <div
                  style={{ animationDelay: `${idx * 35}ms` }}
                  className="animate-infographic-card flex min-w-0 flex-col items-center gap-1 text-center sm:flex-row sm:items-center sm:gap-2.5 sm:text-left"
                >
                  <div
                    style={{ animationDelay: `${idx * 35 + 25}ms` }}
                    className={`animate-infographic-schema flex h-6 w-6 shrink-0 items-center justify-center rounded-md border sm:h-7 sm:w-7 sm:rounded-lg ${theme.iconBox}`}
                  >
                    <StepIcon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-center gap-x-1 gap-y-0.5 sm:flex-nowrap sm:justify-start">
                      <span
                        className={`font-mono text-[9.5px] font-semibold tabular-nums sm:text-[10px] ${theme.numText}`}
                      >
                        {step.num}
                      </span>
                      <span className="font-display text-[10.5px] font-medium leading-tight text-slate-800 dark:text-slate-100 sm:truncate sm:text-xs">
                        {step.title}
                      </span>
                    </div>
                    <p className="hidden truncate text-[10.5px] leading-tight text-slate-500 dark:text-slate-400 sm:block">
                      {step.hint}
                    </p>
                  </div>
                </div>

                {idx < steps.length - 1 && (
                  <div
                    aria-hidden="true"
                    style={{ animationDelay: `${idx * 85 + 75}ms` }}
                    className="animate-infographic-arrow hidden items-center justify-center text-slate-300 dark:text-slate-600 sm:flex"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
};

import { ArrowDown, ArrowRight, ChevronDown, FileText, Lock, Sparkles, Trash2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ComprimiPdfIcon,
  ConvertiPdfIcon,
  EditaPdfIcon,
  HiPdfLogoIcon,
  ModelliPdfIcon,
  SicurezzaPdfIcon,
  UnisciPdfIcon,
} from './ServiceIcons';
import { AccountMenuButton } from './AccountMenuButton';
import { ThemeToggleButton } from './ThemeToggleButton';
import type { SuiteServiceId } from '../types/suite';
import { useAnchoredFloatingMenu } from '../utils/useViewportClamp';

export type { SuiteServiceId };

interface ServiceItem {
  id: SuiteServiceId;
  stepLabel: string;
  title: string;
  subtitle: string;
  description: string;
  badgeStyle: string;
  dotStyle: string;
  Icon: React.FC<{ className?: string }>;
}

const SUITE_SERVICES: ServiceItem[] = [
  {
    id: 'edit',
    stepLabel: 'Servizio 01',
    title: 'Edita.PDF',
    subtitle: 'Modifica testo, OCR ed esporta',
    description:
      'Seleziona o riscrivi blocchi di testo direttamente sulle pagine, applica il riconoscimento manuale OCR/IMAGE quando serve ed esporta nelle dimensioni originali.',
    badgeStyle: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
    dotStyle: 'bg-blue-600',
    Icon: EditaPdfIcon,
  },
  {
    id: 'templates',
    stepLabel: 'Servizio 02',
    title: 'Modelli.PDF',
    subtitle: '30 PDF Master pronti e modificabili',
    description:
      'Scegli tra 30 modelli PDF Master in 9 categorie (atti legali, fatture, dichiarazioni, CV, lettere, disdette, planner e auguri) e personalizza ogni campo in Edita.PDF.',
    badgeStyle: 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
    dotStyle: 'bg-violet-600',
    Icon: ModelliPdfIcon,
  },
  {
    id: 'merge',
    stepLabel: 'Servizio 03',
    title: 'Unisci.PDF',
    subtitle: 'Combina più documenti in un file',
    description:
      'Trascina più PDF insieme, riordina liberamente le pagine con un clic e genera un unico documento ordinato pronto da salvare o condividere.',
    badgeStyle: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    dotStyle: 'bg-indigo-600',
    Icon: UnisciPdfIcon,
  },
  {
    id: 'compress',
    stepLabel: 'Servizio 04',
    title: 'Comprimi.PDF',
    subtitle: 'Riduci il peso mantenendo la qualità',
    description:
      'Ottimizza immagini e risorse interne del PDF per ridurre sensibilmente i MB occupati, scegliendo il bilanciamento ideale tra leggerezza e nitidezza.',
    badgeStyle: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
    dotStyle: 'bg-red-500',
    Icon: ComprimiPdfIcon,
  },
  {
    id: 'convert',
    stepLabel: 'Servizio 05',
    title: 'Converti.PDF',
    subtitle: 'Trasforma formati da e verso PDF',
    description:
      'Esporta le tue pagine in PNG, JPEG, WebP, Word o testo, oppure converti documenti e immagini in PDF puliti direttamente dal browser.',
    badgeStyle: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    dotStyle: 'bg-emerald-600',
    Icon: ConvertiPdfIcon,
  },
  {
    id: 'security',
    stepLabel: 'Servizio 06',
    title: 'Sicurezza.PDF',
    subtitle: 'Blocca, proteggi o sblocca PDF',
    description:
      'Imposta una password di apertura, applica il blocco da scrittura, copia o stampa sui tuoi PDF, oppure sblocca documenti protetti nel browser.',
    badgeStyle: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    dotStyle: 'bg-amber-500',
    Icon: SicurezzaPdfIcon,
  },
];

const INFOGRAPHIC_SHELL =
  'flex w-full max-w-[332px] items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-700/80 dark:bg-slate-800/70 sm:max-w-[360px] sm:gap-3 sm:p-3 md:max-w-none lg:gap-3.5 lg:p-4';

const INFOGRAPHIC_INNER_CARD =
  'flex min-w-0 flex-1 rounded-lg border border-slate-200/90 bg-white p-2 shadow-2xs dark:border-slate-700 dark:bg-slate-900 sm:p-2.5 lg:p-3';

const INFOGRAPHIC_ICON_CLASS =
  'h-8 w-8 shrink-0 drop-shadow-xs transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] sm:h-9 sm:w-9 lg:h-12 lg:w-12';

const ServiceInfographic: React.FC<{ service: ServiceItem; revealed: boolean }> = ({ service, revealed }) => {
  const { id, Icon } = service;

  const containerMotion = revealed
    ? 'opacity-100 translate-y-0 scale-100'
    : 'opacity-0 translate-y-3 scale-[0.97]';

  const innerCardMotion = revealed
    ? 'opacity-100 translate-y-0 scale-100'
    : 'opacity-0 translate-y-2 scale-[0.98]';

  const iconMotion = revealed
    ? 'opacity-100 translate-y-0 scale-100'
    : 'opacity-0 translate-y-2 scale-90';

  if (id === 'edit') {
    return (
      <div
        className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
      >
        <div
          style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
          className={`${INFOGRAPHIC_INNER_CARD} flex-col gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[9.5px] font-semibold text-slate-400 dark:text-slate-500 lg:text-[10px]">
              Contratto.pdf
            </span>
            <span className="shrink-0 rounded bg-blue-50 px-1 py-0.5 font-mono text-[8.5px] font-semibold text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 lg:px-1.5 lg:text-[9px]">
              OCR
            </span>
          </div>
          <div className="relative rounded border border-dashed border-blue-500 bg-blue-50/50 px-1.5 py-1 dark:bg-blue-950/35 lg:px-2 lg:py-1.5">
            <span className="block text-[10px] font-semibold text-slate-800 dark:text-slate-100 lg:text-[11px]">
              Testo modificabile
            </span>
            <span className="absolute -top-1 -left-1 h-1.5 w-1.5 rounded-[2px] border border-blue-600 bg-white dark:bg-slate-900 lg:h-2 lg:w-2" />
            <span className="absolute -top-1 -right-1 h-1.5 w-1.5 rounded-[2px] border border-blue-600 bg-white dark:bg-slate-900 lg:h-2 lg:w-2" />
            <span className="absolute -bottom-1 -left-1 h-1.5 w-1.5 rounded-[2px] border border-blue-600 bg-white dark:bg-slate-900 lg:h-2 lg:w-2" />
            <span className="absolute -right-1 -bottom-1 h-1.5 w-1.5 rounded-[2px] border border-blue-600 bg-white dark:bg-slate-900 lg:h-2 lg:w-2" />
          </div>
          <div className="space-y-1 pt-0.5">
            <div className="h-1 w-4/5 rounded-full bg-slate-200/80 dark:bg-slate-700 lg:h-1.5" />
            <div className="h-1 w-3/5 rounded-full bg-slate-200/70 dark:bg-slate-700/80 lg:h-1.5" />
          </div>
        </div>
        <div
          style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
          className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
        >
          <Icon className={INFOGRAPHIC_ICON_CLASS} />
        </div>
      </div>
    );
  }

  if (id === 'templates') {
    return (
      <div
        className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
      >
        <div
          style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
          className={`${INFOGRAPHIC_INNER_CARD} flex-col gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 lg:text-[10px]">
              Fattura_Master.pdf
            </span>
            <span className="shrink-0 rounded bg-violet-50 px-1 py-0.5 font-mono text-[8.5px] font-semibold text-violet-700 dark:bg-violet-950/70 dark:text-violet-300 lg:px-1.5 lg:text-[9px]">
              MASTER
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border border-violet-200 bg-violet-50/70 px-1.5 py-1 text-[9px] font-semibold text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-200">
              Legale &amp; Fiscale
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[9px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              CV &amp; Planner
            </div>
          </div>
          <span className="text-[9px] text-slate-500 dark:text-slate-400 lg:text-[10px]">
            9 categorie modificabili in Edita.PDF
          </span>
        </div>
        <div
          style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
          className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
        >
          <Icon className={INFOGRAPHIC_ICON_CLASS} />
        </div>
      </div>
    );
  }

  if (id === 'merge') {
    return (
      <div
        className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
      >
        <div
          style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
          className={`${INFOGRAPHIC_INNER_CARD} items-center justify-between gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
        >
          <div className="flex flex-col gap-1 lg:gap-1.5">
            <div className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800 lg:gap-1.5 lg:px-2 lg:py-1">
              <FileText className="h-2.5 w-2.5 shrink-0 text-indigo-600 dark:text-indigo-400 lg:h-3 lg:w-3" />
              <span className="font-mono text-[9px] font-medium text-slate-700 dark:text-slate-200 lg:text-[10px]">
                Doc_1.pdf
              </span>
            </div>
            <div className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800 lg:gap-1.5 lg:px-2 lg:py-1">
              <FileText className="h-2.5 w-2.5 shrink-0 text-indigo-600 dark:text-indigo-400 lg:h-3 lg:w-3" />
              <span className="font-mono text-[9px] font-medium text-slate-700 dark:text-slate-200 lg:text-[10px]">
                Doc_2.pdf
              </span>
            </div>
          </div>
          <ArrowRight className="h-3 w-3 shrink-0 text-indigo-500 dark:text-indigo-400 lg:h-3.5 lg:w-3.5" />
          <div className="flex flex-col items-center rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-1.5 dark:border-indigo-800 dark:bg-indigo-950/60 lg:px-2.5 lg:py-2">
            <Sparkles className="mb-0.5 h-3 w-3 text-indigo-600 dark:text-indigo-400 lg:h-3.5 lg:w-3.5" />
            <span className="font-mono text-[9px] font-semibold text-indigo-800 dark:text-indigo-200 lg:text-[10px]">
              Unito.pdf
            </span>
          </div>
        </div>
        <div
          style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
          className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
        >
          <Icon className={INFOGRAPHIC_ICON_CLASS} />
        </div>
      </div>
    );
  }

  if (id === 'compress') {
    return (
      <div
        className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
      >
        <div
          style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
          className={`${INFOGRAPHIC_INNER_CARD} flex-col gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
        >
          <div className="flex items-center justify-between font-mono text-[9px] lg:text-[10px]">
            <span className="text-slate-400 line-through dark:text-slate-500">4.2 MB</span>
            <span className="rounded bg-red-50 px-1 py-0.5 font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300 lg:px-1.5">
              -84%
            </span>
            <span className="font-bold text-slate-900 dark:text-slate-100">680 KB</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 lg:h-2">
            <div className="h-full w-1/4 rounded-full bg-gradient-to-r from-red-400 to-red-600" />
          </div>
          <span className="text-[9px] text-slate-500 dark:text-slate-400 lg:text-[10px]">
            Qualità testo preservata
          </span>
        </div>
        <div
          style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
          className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
        >
          <Icon className={INFOGRAPHIC_ICON_CLASS} />
        </div>
      </div>
    );
  }

  if (id === 'convert') {
    return (
      <div
        className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
      >
        <div
          style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
          className={`${INFOGRAPHIC_INNER_CARD} items-center justify-between gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
        >
          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-1 font-mono text-[10px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 lg:px-2 lg:py-1.5 lg:text-[11px]">
            PDF
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-emerald-500 dark:text-emerald-400 lg:h-3.5 lg:w-3.5" />
          <div className="grid grid-cols-2 gap-1 font-mono text-[8.5px] font-semibold text-slate-700 dark:text-slate-200 lg:text-[9px]">
            <span className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-center dark:border-slate-700 dark:bg-slate-800 lg:px-1.5">
              DOCX
            </span>
            <span className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-center dark:border-slate-700 dark:bg-slate-800 lg:px-1.5">
              PNG
            </span>
            <span className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-center dark:border-slate-700 dark:bg-slate-800 lg:px-1.5">
              JPG
            </span>
            <span className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-center dark:border-slate-700 dark:bg-slate-800 lg:px-1.5">
              HTML
            </span>
          </div>
        </div>
        <div
          style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
          className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
        >
          <Icon className={INFOGRAPHIC_ICON_CLASS} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${INFOGRAPHIC_SHELL} transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${containerMotion}`}
    >
      <div
        style={{ transitionDelay: revealed ? '30ms' : '0ms' }}
        className={`${INFOGRAPHIC_INNER_CARD} flex-col gap-1.5 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] lg:gap-2 ${innerCardMotion}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-mono text-[9.5px] font-semibold text-slate-800 dark:text-slate-200 lg:text-[10px]">
            <Lock className="h-2.5 w-2.5 text-amber-600 dark:text-amber-400 lg:h-3 lg:w-3" />
            Sola lettura
          </span>
          <span className="rounded bg-amber-50 px-1 py-0.5 font-mono text-[8.5px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 lg:px-1.5 lg:text-[9px]">
            128-bit
          </span>
        </div>
        <div className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[9.5px] tracking-widest text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 lg:px-2 lg:py-1 lg:text-[10px]">
          ••••••••
        </div>
        <span className="text-[9px] text-slate-500 dark:text-slate-400 lg:text-[10px]">
          Password e blocco scrittura
        </span>
      </div>
      <div
        style={{ transitionDelay: revealed ? '55ms' : '0ms' }}
        className={`shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${iconMotion}`}
      >
        <Icon className={INFOGRAPHIC_ICON_CLASS} />
      </div>
    </div>
  );
};

interface TimelineServiceRowProps {
  service: ServiceItem;
  onSelectService: (service: SuiteServiceId) => void;
}

const TimelineServiceRow: React.FC<TimelineServiceRowProps> = ({ service, onSelectService }) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    if (typeof window.IntersectionObserver === 'undefined') return true;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  });

  useEffect(() => {
    if (revealed) return;
    const node = rowRef.current;
    if (!node || typeof window.IntersectionObserver === 'undefined') {
      setRevealed(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setRevealed(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.05, rootMargin: '80px 0px 80px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [revealed]);

  return (
    <div
      ref={rowRef}
      className="relative grid grid-cols-1 items-start gap-3 sm:gap-3.5 md:grid-cols-[1fr_minmax(0,256px)] md:grid-rows-[auto_1fr] md:gap-x-6 md:gap-y-2 lg:grid-cols-[1fr_minmax(0,304px)] lg:gap-x-10"
    >
      {/* Timeline square node */}
      <span
        aria-hidden="true"
        className={`absolute top-3 -left-[20px] h-2.5 w-2.5 rounded-[2px] ring-4 ring-[#F6F8FB] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] dark:ring-slate-900 sm:-left-[27px] lg:-left-[39px] ${
          revealed ? 'scale-100' : 'scale-75'
        } ${service.dotStyle}`}
      />

      {/* Service label + name always first */}
      <div
        className={`space-y-1 text-left transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] md:col-start-1 md:row-start-1 lg:space-y-1.5 ${
          revealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2.5'
        }`}
      >
        <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-semibold lg:text-[11px] ${service.badgeStyle}`}>
          {service.stepLabel}
        </span>
        <h3 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-xl lg:text-2xl">
          {service.title}
        </h3>
      </div>

      {/* Infographic placed right after the service name on mobile, and in the right column on desktop */}
      <div className="md:col-start-2 md:row-span-2 md:row-start-1 md:self-center">
        <ServiceInfographic service={service} revealed={revealed} />
      </div>

      {/* Description + action */}
      <div
        style={{ transitionDelay: revealed ? '45ms' : '0ms' }}
        className={`space-y-1.5 text-left transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] md:col-start-1 md:row-start-2 lg:space-y-2 ${
          revealed ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2.5'
        }`}
      >
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 sm:text-[13px] lg:text-sm">
          {service.description}
        </p>
        <div className="pt-0.5 lg:pt-1">
          <button
            type="button"
            onClick={() => onSelectService(service.id)}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-blue-700 transition-colors hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
          >
            <span>Apri {service.title}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

interface ServiceHubLandingProps {
  onSelectService: (service: SuiteServiceId) => void;
  onResumeEditor?: () => void;
  activeServiceStatuses?: Partial<Record<SuiteServiceId, string>>;
  onClearService?: (service: SuiteServiceId) => void;
  onClearAllServices?: () => void;
}

export const ServiceHubLanding: React.FC<ServiceHubLandingProps> = React.memo(({
  onSelectService,
  onResumeEditor,
  activeServiceStatuses,
  onClearService,
  onClearAllServices,
}) => {
  const detailsRef = useRef<HTMLElement>(null);
  const clearMenuRef = useRef<HTMLDivElement>(null);
  const [clearMenuOpen, setClearMenuOpen] = useState(false);
  const { triggerRef: clearTriggerRef, menuRef: clearDropdownRef } =
    useAnchoredFloatingMenu<HTMLButtonElement, HTMLDivElement>(clearMenuOpen, {
      align: 'center',
      fallbackWidth: 280,
    });

  const activeServicesList = SUITE_SERVICES.filter((svc) =>
    Boolean(activeServiceStatuses?.[svc.id])
  );

  useEffect(() => {
    if (!clearMenuOpen) return;
    if (activeServicesList.length === 0) {
      setClearMenuOpen(false);
      return;
    }
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inTrigger = Boolean(clearMenuRef.current && clearMenuRef.current.contains(target));
      const inDropdown = Boolean(clearDropdownRef.current && clearDropdownRef.current.contains(target));
      if (!inTrigger && !inDropdown) {
        setClearMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setClearMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [clearMenuOpen, activeServicesList.length, clearDropdownRef]);

  const scrollToDetails = () => {
    detailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <main className="relative flex-1 overflow-y-auto px-4 sm:px-6">
      <div className="mx-auto flex min-h-[100dvh] w-full flex-col">
        <header className="flex w-full shrink-0 items-center justify-between gap-3 pt-3.5 pb-2 sm:pt-5 sm:pb-3">
          <div className="inline-flex min-w-0 items-center gap-2 sm:gap-2.5">
            <HiPdfLogoIcon className="h-9.5 w-9.5 shrink-0 drop-shadow-[0_4px_10px_rgba(29,78,216,0.22)] sm:h-10.5 sm:w-10.5" />
            <span className="font-display text-[20px] font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[22px]">
              Hi.PDF
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggleButton className="min-h-[32px]" />
            <AccountMenuButton compactOnMobile className="min-h-[32px]" />
          </div>
        </header>

        {/* First Fold: Resume/Clear Actions + Headline + Service Cards Grid */}
        <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center py-4 sm:py-6 lg:py-8">
          {(onResumeEditor || (activeServicesList.length > 0 && onClearService)) && (
            <div className="mb-4 flex flex-wrap items-center justify-center gap-2 sm:mb-5">
              {onResumeEditor && (
                <button
                  type="button"
                  onClick={onResumeEditor}
                  className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200/90 bg-blue-50/90 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700 shadow-2xs transition-all duration-150 hover:border-blue-300 hover:bg-blue-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/90 sm:text-xs whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span>Riprendi documento aperto</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}

              {activeServicesList.length > 0 && onClearService && (
                <div ref={clearMenuRef} className="relative">
                  <button
                    ref={clearTriggerRef}
                    type="button"
                    aria-expanded={clearMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setClearMenuOpen((prev) => !prev)}
                    className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200/90 bg-red-50/85 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 shadow-2xs transition-all duration-150 hover:border-red-300 hover:bg-red-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:border-red-800/80 dark:bg-red-950/55 dark:text-red-300 dark:hover:border-red-700 dark:hover:bg-red-950/85 sm:text-xs whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Svuota Servizi</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                        clearMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {clearMenuOpen &&
                    typeof document !== 'undefined' &&
                    createPortal(
                      <div
                        ref={clearDropdownRef}
                        role="menu"
                        aria-label="Svuota servizi attivi"
                        className="fixed z-[70] w-[min(280px,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-lg ring-1 ring-slate-900/5 dark:border-slate-700 dark:bg-slate-800 dark:ring-black/30"
                      >
                        <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          Scegli il servizio da svuotare
                        </div>
                        <div className="space-y-0.5">
                          {activeServicesList.map((svc) => {
                            const SvcIcon = svc.Icon;
                            const statusNote = activeServiceStatuses?.[svc.id];
                            return (
                              <button
                                key={svc.id}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onClearService(svc.id);
                                  setClearMenuOpen(false);
                                }}
                                className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-red-50/80 dark:hover:bg-red-950/40"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <SvcIcon className="h-5 w-5 shrink-0" />
                                  <div className="min-w-0">
                                    <span className="block truncate font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                                      {svc.title}
                                    </span>
                                    {statusNote && (
                                      <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                                        {statusNote}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <Trash2 className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                              </button>
                            );
                          })}
                        </div>

                        {activeServicesList.length > 1 && onClearAllServices && (
                          <div className="mt-1 border-t border-slate-100 pt-1 dark:border-slate-700/80">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                onClearAllServices();
                                setClearMenuOpen(false);
                              }}
                              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/60"
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" />
                              <span>Svuota tutti i servizi</span>
                            </button>
                          </div>
                        )}
                      </div>,
                      document.body
                    )}
                </div>
              )}
            </div>
          )}

        <div className="mx-auto mb-5 max-w-lg text-center sm:mb-6 lg:mb-9">
          <h1
            className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl lg:text-3xl"
            style={{ textWrap: 'balance' }}
          >
            Tutti gli strumenti per i tuoi PDF
          </h1>
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-wrap justify-center gap-2.5 sm:max-w-xl sm:gap-3.5 md:max-w-2xl md:gap-4 lg:grid lg:max-w-6xl lg:grid-cols-3 lg:gap-4 xl:grid-cols-6">
          {SUITE_SERVICES.map(({ id, title, subtitle, Icon }, idx) => {
            const activeNote = activeServiceStatuses?.[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectService(id)}
                style={{ animationDelay: `${idx * 22}ms` }}
                className={`animate-infographic-card group flex w-[calc(50%-0.3125rem)] max-w-[168px] cursor-pointer flex-col items-center justify-center rounded-xl border bg-white px-3 py-4 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_12px_26px_-8px_rgba(15,23,42,0.09)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:bg-slate-800 dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:border-slate-600 dark:hover:bg-slate-800/95 dark:hover:shadow-[0_14px_28px_-8px_rgba(0,0,0,0.5)] dark:focus-visible:ring-offset-slate-900 sm:w-[calc(33.333%-0.6rem)] sm:max-w-[184px] sm:rounded-2xl sm:px-3.5 sm:py-5 md:w-[calc(33.333%-0.7rem)] md:max-w-[214px] md:px-4 md:py-5.5 lg:w-auto lg:max-w-none lg:px-4 lg:py-6 xl:px-3.5 xl:py-6 ${
                  activeNote
                    ? 'border-blue-300/90 ring-1 ring-blue-500/15 dark:border-blue-700/80 dark:ring-blue-500/20'
                    : 'border-slate-200/90 dark:border-slate-700/90'
                }`}
              >
                <div className="mb-2 flex items-center justify-center transition-transform duration-150 group-hover:scale-105 sm:mb-3 lg:mb-4">
                  <Icon className="h-10 w-10 sm:h-11 sm:w-11 md:h-12 md:w-12 lg:h-13 lg:w-13" />
                </div>
                <span className="font-display text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-base md:text-[17px] lg:text-[17px] whitespace-nowrap">
                  {title}
                </span>
                <span className="mt-1 hidden text-[11px] leading-snug text-slate-500 dark:text-slate-400 sm:block lg:text-xs">
                  {subtitle}
                </span>
                {activeNote && (
                  <span className="mt-1.5 text-[10px] font-semibold tracking-wide text-blue-700 dark:text-blue-400">
                    {activeNote}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Smooth scroll cue to lightweight service guide below */}
        <button
          type="button"
          onClick={scrollToDetails}
          className="mt-6 inline-flex cursor-pointer flex-col items-center gap-2 rounded-xl px-5 py-2.5 text-slate-600 transition-colors hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400 sm:mt-8 lg:mt-10"
        >
          <span className="text-sm font-semibold tracking-tight sm:text-base lg:text-[17px]">
            Come funziona
          </span>
          <ArrowDown className="h-5 w-5 text-blue-600 dark:text-blue-400 sm:h-6 sm:w-6" />
        </button>
        </section>
      </div>

      {/* Lightweight Editorial Timeline Describing Features & Services Below */}
      <section
        ref={detailsRef}
        aria-label="Come funziona"
        className="mx-auto w-full max-w-4xl border-t border-slate-200/80 py-9 dark:border-slate-800 sm:py-12 lg:py-20"
      >
        <div className="relative space-y-8 pl-5 sm:space-y-10 sm:pl-7 lg:space-y-16 lg:pl-10">
          {/* Subtle vertical timeline line starting from the explanation block */}
          <div
            aria-hidden="true"
            className="absolute top-3 bottom-3 left-[4px] w-0.5 rounded-full bg-gradient-to-b from-blue-500 via-slate-200 to-emerald-400 dark:via-slate-700 sm:left-[5px]"
          />

          <div className="relative">
            <span
              aria-hidden="true"
              className="absolute top-3 -left-[20px] h-2.5 w-2.5 rounded-[2px] bg-blue-600 ring-4 ring-[#F6F8FB] dark:ring-slate-900 sm:-left-[27px] lg:-left-[39px]"
            />

            <ol className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-2 sm:gap-3.5 lg:gap-4">
              <li className="rounded-xl border border-slate-200/90 bg-white/95 p-3.5 dark:border-slate-700/80 dark:bg-slate-800/85 sm:p-4">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                    01.
                  </span>
                  <h3 className="font-display text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-sm">
                    Testo modificabile con font preservato
                  </h3>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 sm:text-xs">
                  Selezione diretta del testo nativo e pulsante manuale OCR/IMAGE su richiesta per scansioni e immagini, preservando stile e font originali.
                </p>
              </li>

              <li className="rounded-xl border border-slate-200/90 bg-white/95 p-3.5 dark:border-slate-700/80 dark:bg-slate-800/85 sm:p-4">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                    02.
                  </span>
                  <h3 className="font-display text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-sm">
                    Riconoscimento e gestione immagini
                  </h3>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 sm:text-xs">
                  Individuazione separata delle immagini sulla pagina, con possibilità di spostarle, ridimensionarle o cancellarle senza rovinare il testo.
                </p>
              </li>

              <li className="rounded-xl border border-slate-200/90 bg-white/95 p-3.5 dark:border-slate-700/80 dark:bg-slate-800/85 sm:p-4">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                    03.
                  </span>
                  <h3 className="font-display text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-sm">
                    Esportazione originale o su misura
                  </h3>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 sm:text-xs">
                  Salvataggio del documento mantenendo esattamente le dimensioni originali delle pagine oppure scegliendo un formato personalizzato a piacere.
                </p>
              </li>

              <li className="rounded-xl border border-slate-200/90 bg-white/95 p-3.5 dark:border-slate-700/80 dark:bg-slate-800/85 sm:p-4">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                    04.
                  </span>
                  <h3 className="font-display text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-sm">
                    Modelli Master &amp; Switch rapido
                  </h3>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 sm:text-xs">
                  Parti da PDF Master già impostati con Modelli.PDF e passa liberamente tra Edita, Unisci, Comprimi, Converti e Sicurezza.
                </p>
              </li>
            </ol>
          </div>

          {SUITE_SERVICES.map((svc) => (
            <TimelineServiceRow key={svc.id} service={svc} onSelectService={onSelectService} />
          ))}
        </div>
      </section>
    </main>
  );
});

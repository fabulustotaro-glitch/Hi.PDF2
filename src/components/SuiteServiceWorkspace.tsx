import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  ZoomIn,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEntitlements } from '../contexts/EntitlementContext';
import { type RecordActivityInput, useFirebase } from '../contexts/FirebaseContext';
import { formatBytes } from '../utils/pdfExporter';
import {
  type PdfProtectionPermissions,
  type PdfSecurityInspection,
  inspectPdfSecurity,
  lockPdfBytes,
  unlockPdfBytes,
} from '../utils/pdfSecurity';
import {
  type CompressionProfile,
  type CompressPdfResult,
  type ConvertFilesResult,
  type ConvertTargetFormat,
  type InputFilePreviewMeta,
  type PdfQueueItem,
  compressPdfDocument,
  convertSuiteFiles,
  generateInputFilePreview,
  inspectPdfQueueItem,
  mergePdfQueue,
  stripExtension,
  triggerFileDownload,
} from '../utils/suiteTools';
import { MergeItemZoomModal } from './MergeItemZoomModal';
import { OutputPreviewModal, type PreviewOutputFile } from './OutputPreviewModal';
import { ServiceHandoffMenu } from './ServiceHandoffMenu';
import {
  AllServicesGridIcon,
  ComprimiPdfIcon,
  ConvertiPdfIcon,
  SicurezzaPdfIcon,
  UnisciPdfIcon,
} from './ServiceIcons';
import { WhatsAppSendControl, type WhatsAppStatusFeedback } from './WhatsAppSendControl';
import {
  type ConvertPresetId,
  SERVICE_LABELS,
  type SuiteServiceId,
  type SuiteWorkspacesState,
  type ToolServiceId,
} from '../types/suite';

interface SuiteServiceWorkspaceProps {
  service: ToolServiceId;
  suiteState: SuiteWorkspacesState;
  setSuiteState: React.Dispatch<React.SetStateAction<SuiteWorkspacesState>>;
  previousService?: SuiteServiceId | null;
  onBackToPreviousService?: () => void;
  handoffLoadingMessage?: string | null;
  onBackHome: () => void;
  onSelectService: (targetService: SuiteServiceId) => void;
  onPassFileToService: (targetService: SuiteServiceId, file: File) => void | Promise<void>;
}

const SERVICE_HEADERS: Record<
  ToolServiceId,
  {
    title: string;
    headline: string;
    subtitle: string;
    accept: string;
    multiple: boolean;
    dropTitle: string;
    dropHint: string;
    buttonLabel: string;
    primaryBtnClass: string;
    dragBorderClass: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  merge: {
    title: 'Unisci.PDF',
    headline: 'Combina più PDF in un unico documento ordinato.',
    subtitle: 'Carica i file, riordina la sequenza esatta delle pagine e scarica subito nel browser.',
    accept: 'application/pdf,.pdf',
    multiple: true,
    dropTitle: 'Trascina o seleziona più file PDF',
    dropHint: 'Puoi aggiungere documenti uno alla volta o selezionarne più di uno insieme.',
    buttonLabel: 'SELEZIONA FILE PDF',
    primaryBtnClass:
      'bg-gradient-to-b from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-700 focus-visible:ring-indigo-600 dark:focus-visible:ring-offset-slate-900 shadow-[0_1px_2px_rgba(79,70,229,0.28),inset_0_1px_0_rgba(255,255,255,0.18)]',
    dragBorderClass: 'border-indigo-600 bg-indigo-50/40 dark:border-indigo-500 dark:bg-indigo-950/30',
    Icon: UnisciPdfIcon,
  },
  compress: {
    title: 'Comprimi.PDF',
    headline: 'Riduci il peso dei tuoi PDF mantenendo testi leggibili.',
    subtitle: 'Scegli il profilo di ottimizzazione tra leggerezza massima e alta nitidezza.',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da comprimere',
    dropHint: 'Ideale per scansioni, allegati email e PDF ricchi di immagini ad alta risoluzione.',
    buttonLabel: 'SELEZIONA FILE PDF',
    primaryBtnClass:
      'bg-gradient-to-b from-red-600 to-red-700 hover:from-red-500 hover:to-red-700 focus-visible:ring-red-600 dark:focus-visible:ring-offset-slate-900 shadow-[0_1px_2px_rgba(220,38,38,0.28),inset_0_1px_0_rgba(255,255,255,0.18)]',
    dragBorderClass: 'border-red-600 bg-red-50/40 dark:border-red-500 dark:bg-red-950/30',
    Icon: ComprimiPdfIcon,
  },
  convert: {
    title: 'Converti.PDF',
    headline: 'Trasforma PDF in immagini o documenti, oppure immagini in PDF.',
    subtitle: 'Conversione diretta lato client verso PNG, JPEG, WebP, DOCX, TXT o da immagini a PDF.',
    accept: 'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp',
    multiple: true,
    dropTitle: 'Trascina o carica un PDF oppure immagini PNG/JPG/WebP',
    dropHint: 'Un PDF diventa immagini/DOCX/TXT; una o più immagini vengono unite in un PDF pulito.',
    buttonLabel: 'SELEZIONA PDF O IMMAGINI',
    primaryBtnClass:
      'bg-gradient-to-b from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-700 focus-visible:ring-emerald-600 dark:focus-visible:ring-offset-slate-900 shadow-[0_1px_2px_rgba(5,150,105,0.28),inset_0_1px_0_rgba(255,255,255,0.18)]',
    dragBorderClass: 'border-emerald-600 bg-emerald-50/40 dark:border-emerald-500 dark:bg-emerald-950/30',
    Icon: ConvertiPdfIcon,
  },
  security: {
    title: 'Sicurezza.PDF',
    headline: 'Blocca, proteggi da scrittura o sblocca i tuoi PDF.',
    subtitle: 'Imposta password di apertura, attiva la modalità sola lettura oppure rimuovi le protezioni.',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da proteggere o sbloccare',
    dropHint: 'Analisi ed elaborazione crittografica eseguite interamente nel tuo browser.',
    buttonLabel: 'SELEZIONA FILE PDF',
    primaryBtnClass:
      'bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-600 focus-visible:ring-amber-600 dark:focus-visible:ring-offset-slate-900 shadow-[0_1px_2px_rgba(217,119,6,0.28),inset_0_1px_0_rgba(255,255,255,0.2)]',
    dragBorderClass: 'border-amber-500 bg-amber-50/40 dark:border-amber-500 dark:bg-amber-950/30',
    Icon: SicurezzaPdfIcon,
  },
};

const SERVICE_PROGRESS_STYLES: Record<
  ToolServiceId,
  {
    boxClass: string;
    dotClass: string;
    labelClass: string;
    barClass: string;
  }
> = {
  merge: {
    boxClass:
      'border-indigo-200/80 bg-indigo-50/45 dark:border-indigo-800/60 dark:bg-indigo-950/30',
    dotClass: 'bg-indigo-600 dark:bg-indigo-400',
    labelClass: 'text-indigo-800 dark:text-indigo-200',
    barClass: 'bg-gradient-to-r from-indigo-500 to-indigo-600',
  },
  compress: {
    boxClass: 'border-red-200/80 bg-red-50/45 dark:border-red-800/60 dark:bg-red-950/30',
    dotClass: 'bg-red-600 dark:bg-red-400',
    labelClass: 'text-red-800 dark:text-red-200',
    barClass: 'bg-gradient-to-r from-red-500 to-red-600',
  },
  convert: {
    boxClass:
      'border-emerald-200/80 bg-emerald-50/45 dark:border-emerald-800/60 dark:bg-emerald-950/30',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    labelClass: 'text-emerald-800 dark:text-emerald-200',
    barClass: 'bg-gradient-to-r from-emerald-500 to-emerald-600',
  },
  security: {
    boxClass:
      'border-amber-200/80 bg-amber-50/45 dark:border-amber-800/60 dark:bg-amber-950/30',
    dotClass: 'bg-amber-500 dark:bg-amber-400',
    labelClass: 'text-amber-800 dark:text-amber-200',
    barClass: 'bg-gradient-to-r from-amber-500 to-amber-600',
  },
};

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function isImageFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp' ||
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp')
  );
}

function isTextOrHtmlFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type === 'text/plain' ||
    file.type === 'text/html' ||
    name.endsWith('.txt') ||
    name.endsWith('.html') ||
    name.endsWith('.htm')
  );
}

type ConvertDirection = 'from-pdf' | 'to-pdf';

interface ConvertPreset {
  id: ConvertPresetId;
  direction: ConvertDirection;
  label: string;
  shortTag: string;
  desc: string;
  targetFormat: ConvertTargetFormat;
  accept: string;
  multiple: boolean;
  dropTitle: string;
  dropHint: string;
  buttonLabel: string;
}

const CONVERT_PRESETS: ConvertPreset[] = [
  {
    id: 'pdf-to-png',
    direction: 'from-pdf',
    label: 'PDF → PNG',
    shortTag: 'PDF → PNG',
    desc: 'Immagini nitide senza perdita',
    targetFormat: 'png',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in PNG',
    dropHint: 'Genera un file PNG per documento singolo oppure un archivio .zip per più pagine.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'pdf-to-jpeg',
    direction: 'from-pdf',
    label: 'PDF → JPEG',
    shortTag: 'PDF → JPEG',
    desc: 'Immagini leggere ad alta compatibilità',
    targetFormat: 'jpeg',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in JPEG',
    dropHint: 'Ideale per esportare pagine leggere e pronte per la condivisione.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'pdf-to-webp',
    direction: 'from-pdf',
    label: 'PDF → WebP',
    shortTag: 'PDF → WebP',
    desc: 'Immagini moderne ottimizzate web',
    targetFormat: 'webp',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in WebP',
    dropHint: 'Formato web ad alta compressione e qualità visiva pulita.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'pdf-to-docx',
    direction: 'from-pdf',
    label: 'PDF → DOCX (Word)',
    shortTag: 'PDF → DOCX',
    desc: 'Documento Word modificabile',
    targetFormat: 'docx',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in Word DOCX',
    dropHint: 'Estrae il contenuto delle pagine in un documento .docx strutturato.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'pdf-to-html',
    direction: 'from-pdf',
    label: 'PDF → HTML',
    shortTag: 'PDF → HTML',
    desc: 'Pagina web pulita e leggibile',
    targetFormat: 'html',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in HTML',
    dropHint: 'Esporta tutte le pagine del documento in un file HTML autonomo.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'pdf-to-txt',
    direction: 'from-pdf',
    label: 'PDF → TXT',
    shortTag: 'PDF → TXT',
    desc: 'Solo testo puro estratto',
    targetFormat: 'txt',
    accept: 'application/pdf,.pdf',
    multiple: false,
    dropTitle: 'Trascina o carica il PDF da convertire in TXT',
    dropHint: 'Estrae rapidamente tutto il testo delle pagine in formato .txt.',
    buttonLabel: 'Seleziona file PDF',
  },
  {
    id: 'images-to-pdf',
    direction: 'to-pdf',
    label: 'Immagini (PNG/JPG/WebP) → PDF',
    shortTag: 'Immagini → PDF',
    desc: 'Più foto in un PDF unico',
    targetFormat: 'pdf',
    accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp',
    multiple: true,
    dropTitle: 'Trascina o carica immagini PNG, JPG o WebP',
    dropHint: 'Combina una o più immagini in un unico file PDF nelle proporzioni reali.',
    buttonLabel: 'Seleziona immagini',
  },
  {
    id: 'png-to-pdf',
    direction: 'to-pdf',
    label: 'PNG → PDF',
    shortTag: 'PNG → PDF',
    desc: 'Immagini PNG in PDF',
    targetFormat: 'pdf',
    accept: 'image/png,.png',
    multiple: true,
    dropTitle: 'Trascina o carica immagini PNG da trasformare in PDF',
    dropHint: 'Puoi selezionare uno o più file PNG contemporaneamente.',
    buttonLabel: 'Seleziona file PNG',
  },
  {
    id: 'jpeg-to-pdf',
    direction: 'to-pdf',
    label: 'JPG / JPEG → PDF',
    shortTag: 'JPG → PDF',
    desc: 'Foto JPEG in PDF',
    targetFormat: 'pdf',
    accept: 'image/jpeg,.jpg,.jpeg',
    multiple: true,
    dropTitle: 'Trascina o carica foto JPG/JPEG da trasformare in PDF',
    dropHint: 'Puoi selezionare una o più foto JPEG in un unico PDF.',
    buttonLabel: 'Seleziona file JPG',
  },
  {
    id: 'webp-to-pdf',
    direction: 'to-pdf',
    label: 'WebP → PDF',
    shortTag: 'WebP → PDF',
    desc: 'Immagini WebP in PDF',
    targetFormat: 'pdf',
    accept: 'image/webp,.webp',
    multiple: true,
    dropTitle: 'Trascina o carica immagini WebP da trasformare in PDF',
    dropHint: 'Converte immagini WebP in pagine PDF pulite senza passaggi esterni.',
    buttonLabel: 'Seleziona file WebP',
  },
  {
    id: 'txt-to-pdf',
    direction: 'to-pdf',
    label: 'TXT → PDF',
    shortTag: 'TXT → PDF',
    desc: 'Testo semplice impaginato A4',
    targetFormat: 'pdf',
    accept: 'text/plain,.txt',
    multiple: true,
    dropTitle: 'Trascina o carica file di testo .TXT',
    dropHint: 'Impagina automaticamente il contenuto testuale in pagine PDF A4 ordinate.',
    buttonLabel: 'Seleziona file TXT',
  },
  {
    id: 'html-to-pdf',
    direction: 'to-pdf',
    label: 'HTML → PDF',
    shortTag: 'HTML → PDF',
    desc: 'Contenuto HTML in PDF A4',
    targetFormat: 'pdf',
    accept: 'text/html,.html,.htm',
    multiple: true,
    dropTitle: 'Trascina o carica pagine .HTML',
    dropHint: 'Estrae il contenuto leggibile dall’HTML e lo salva in formato PDF.',
    buttonLabel: 'Seleziona file HTML',
  },
];

const COMPRESSION_PROFILES: {
  id: CompressionProfile;
  label: string;
  spec: string;
  desc: string;
}[] = [
  { id: 'light', label: 'Leggera', spec: '180 DPI', desc: 'Massima nitidezza testi e grafici' },
  { id: 'balanced', label: 'Bilanciata', spec: '144 DPI', desc: 'Ottimo equilibrio peso e qualità' },
  { id: 'compact', label: 'Compatta', spec: '108 DPI', desc: 'Peso minimo per invio rapido' },
];

const inputPreviewCache = new WeakMap<File, InputFilePreviewMeta>();

export const SuiteServiceWorkspace: React.FC<SuiteServiceWorkspaceProps> = ({
  service,
  suiteState,
  setSuiteState,
  previousService,
  onBackToPreviousService,
  handoffLoadingMessage,
  onBackHome,
  onSelectService,
  onPassFileToService,
}) => {
  const { recordActivity } = useFirebase();
  const { tryConsumePersonalExport } = useEntitlements();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Transient UI-only modals & drag state
  const [mergeZoomItemId, setMergeZoomItemId] = useState<string | null>(null);
  const [inputZoomPreview, setInputZoomPreview] = useState<{
    file: PreviewOutputFile;
    badgeLabel?: string;
  } | null>(null);
  const [, setPreviewCacheTick] = useState(0);
  const [draggedMergeId, setDraggedMergeId] = useState<string | null>(null);
  const [dragOverMergeId, setDragOverMergeId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewOutputFile | null>(null);
  const [previewActivityMeta, setPreviewActivityMeta] = useState<Omit<
    RecordActivityInput,
    'fileName' | 'outputSizeBytes' | 'fileBlob'
  > | null>(null);
  const [showLockPasswords, setShowLockPasswords] = useState(false);
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [whatsAppStatus, setWhatsAppStatus] = useState<WhatsAppStatusFeedback | null>(null);

  useEffect(() => {
    setWhatsAppStatus(null);
    setInputZoomPreview(null);
  }, [service]);

  // Persistent state slices (preserved across service navigation)
  const { queue: mergeQueue, result: mergeResult } = suiteState.merge;
  const {
    file: compressFile,
    profile: compressProfile,
    result: compressResult,
    recorded: compressRecorded,
  } = suiteState.compress;
  const {
    presetId: convertPresetId,
    files: convertFiles,
    sourceKind: convertSourceKind,
    result: convertResult,
  } = suiteState.convert;
  const {
    file: securityFile,
    bytes: securityBytes,
    info: securityInfo,
    mode: securityMode,
    userPassword,
    ownerPassword,
    unlockPassword,
    protectWrite,
    allowPrinting,
    allowCopying,
    allowAnnotations,
    result: securityResult,
  } = suiteState.security;

  const setMergeQueue = (
    updater: PdfQueueItem[] | ((prev: PdfQueueItem[]) => PdfQueueItem[])
  ) => {
    setSuiteState((prev) => ({
      ...prev,
      merge: {
        ...prev.merge,
        queue: typeof updater === 'function' ? updater(prev.merge.queue) : updater,
      },
    }));
  };

  const setMergeResult = (
    next: SuiteWorkspacesState['merge']['result']
  ) => {
    setSuiteState((prev) => ({
      ...prev,
      merge: { ...prev.merge, result: next },
    }));
  };

  const setCompressFile = (next: PdfQueueItem | null) => {
    setSuiteState((prev) => ({
      ...prev,
      compress: { ...prev.compress, file: next },
    }));
  };

  const setCompressProfile = (next: CompressionProfile) => {
    setSuiteState((prev) => ({
      ...prev,
      compress: { ...prev.compress, profile: next },
    }));
  };

  const setCompressResult = (next: CompressPdfResult | null) => {
    setSuiteState((prev) => ({
      ...prev,
      compress: { ...prev.compress, result: next },
    }));
  };

  const setCompressRecorded = (next: boolean) => {
    setSuiteState((prev) => ({
      ...prev,
      compress: { ...prev.compress, recorded: next },
    }));
  };

  const setConvertPresetId = (next: ConvertPresetId) => {
    setSuiteState((prev) => ({
      ...prev,
      convert: { ...prev.convert, presetId: next },
    }));
  };

  const setConvertFiles = (updater: File[] | ((prev: File[]) => File[])) => {
    setSuiteState((prev) => ({
      ...prev,
      convert: {
        ...prev.convert,
        files: typeof updater === 'function' ? updater(prev.convert.files) : updater,
      },
    }));
  };

  const setConvertSourceKind = (next: 'pdf' | 'images' | 'text' | null) => {
    setSuiteState((prev) => ({
      ...prev,
      convert: { ...prev.convert, sourceKind: next },
    }));
  };

  const setConvertResult = (
    next: SuiteWorkspacesState['convert']['result']
  ) => {
    setSuiteState((prev) => ({
      ...prev,
      convert: { ...prev.convert, result: next },
    }));
  };

  const patchSecurity = (patch: Partial<SuiteWorkspacesState['security']>) => {
    setSuiteState((prev) => ({
      ...prev,
      security: { ...prev.security, ...patch },
    }));
  };

  const setSecurityFile = (next: File | null) => patchSecurity({ file: next });
  const setSecurityBytes = (next: Uint8Array | null) => patchSecurity({ bytes: next });
  const setSecurityInfo = (next: PdfSecurityInspection | null) => patchSecurity({ info: next });
  const setSecurityMode = (next: 'lock' | 'unlock') => patchSecurity({ mode: next });
  const setUserPassword = (next: string) => patchSecurity({ userPassword: next });
  const setOwnerPassword = (next: string) => patchSecurity({ ownerPassword: next });
  const setUnlockPassword = (next: string) => patchSecurity({ unlockPassword: next });
  const setProtectWrite = (next: boolean) => patchSecurity({ protectWrite: next });
  const setAllowPrinting = (next: boolean) => patchSecurity({ allowPrinting: next });
  const setAllowCopying = (next: boolean) => patchSecurity({ allowCopying: next });
  const setAllowAnnotations = (next: boolean) => patchSecurity({ allowAnnotations: next });
  const setSecurityResult = (next: SuiteWorkspacesState['security']['result']) =>
    patchSecurity({ result: next });

  const activeConvertPreset = useMemo(
    () => CONVERT_PRESETS.find((p) => p.id === convertPresetId) ?? CONVERT_PRESETS[0],
    [convertPresetId]
  );

  const convertFormat = activeConvertPreset.targetFormat;

  const selectConvertPreset = (nextId: ConvertPresetId) => {
    const nextPreset = CONVERT_PRESETS.find((p) => p.id === nextId);
    if (!nextPreset) return;
    setSuiteState((prev) => {
      const srcKind = prev.convert.sourceKind;
      let nextFiles = prev.convert.files;
      let nextSourceKind = srcKind;
      if (srcKind) {
        const isCompatible =
          (nextPreset.direction === 'from-pdf' && srcKind === 'pdf') ||
          (nextPreset.direction === 'to-pdf' && srcKind !== 'pdf');
        if (!isCompatible) {
          nextFiles = [];
          nextSourceKind = null;
        }
      }
      return {
        ...prev,
        convert: {
          presetId: nextId,
          files: nextFiles,
          sourceKind: nextSourceKind,
          result: null,
        },
      };
    });
    setErrorMessage(null);
  };

  useEffect(() => {
    setIsDragging(false);
    setIsBusy(false);
    setProgressText(null);
    setProgressPercent(null);
    setErrorMessage(null);
    setPreviewFile(null);
    setPreviewActivityMeta(null);
    setMergeZoomItemId(null);
    setDraggedMergeId(null);
    setDragOverMergeId(null);
  }, [service]);

  // Generate and cache thumbnail previews for loaded Converti.PDF & Sicurezza.PDF files
  useEffect(() => {
    const targets: File[] = [...convertFiles];
    if (securityFile && !securityInfo?.needsOpenPassword) {
      targets.push(securityFile);
    }
    const pending = targets.filter((f) => !inputPreviewCache.has(f));
    if (pending.length === 0) return;

    let cancelled = false;
    void Promise.all(
      pending.map(async (file) => {
        const metaInfo = await generateInputFilePreview(file);
        inputPreviewCache.set(file, metaInfo);
        if (!cancelled) {
          setPreviewCacheTick((t) => t + 1);
        }
      })
    );

    return () => {
      cancelled = true;
    };
  }, [convertFiles, securityFile, securityInfo?.needsOpenPassword]);

  const openInputFileZoom = (file: File, badgeLabel?: string) => {
    setInputZoomPreview({
      file: { blob: file, filename: file.name },
      badgeLabel,
    });
  };

  const moveConvertFile = (index: number, delta: -1 | 1) => {
    setConvertResult(null);
    setConvertFiles((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  };

  const removeConvertFile = (index: number) => {
    setConvertResult(null);
    setErrorMessage(null);
    setConvertFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) {
        setConvertSourceKind(null);
      }
      return next;
    });
  };

  const mergeZoomItem = useMemo(
    () => mergeQueue.find((item) => item.id === mergeZoomItemId) ?? null,
    [mergeQueue, mergeZoomItemId]
  );
  const mergeZoomIndex = useMemo(
    () => mergeQueue.findIndex((item) => item.id === mergeZoomItemId),
    [mergeQueue, mergeZoomItemId]
  );

  const meta = SERVICE_HEADERS[service];
  const HeaderIcon = meta.Icon;

  const totalMergePages = useMemo(
    () => mergeQueue.reduce((sum, item) => sum + item.pageCount, 0),
    [mergeQueue]
  );

  const totalMergeBytes = useMemo(
    () => mergeQueue.reduce((sum, item) => sum + item.bytesLength, 0),
    [mergeQueue]
  );

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setErrorMessage(null);

    if (service === 'merge') {
      const pdfs = incoming.filter(isPdfFile);
      if (pdfs.length === 0) {
        setErrorMessage('Seleziona uno o più file in formato PDF.');
        return;
      }
      setIsBusy(true);
      setProgressText('Caricamento PDF in corso...');
      setProgressPercent(null);
      try {
        const inspected = await Promise.all(pdfs.map(inspectPdfQueueItem));
        setMergeQueue((prev) => [...prev, ...inspected]);
        setMergeResult(null);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Impossibile leggere uno dei PDF caricati.'
        );
      } finally {
        setIsBusy(false);
        setProgressText(null);
        setProgressPercent(null);
      }
      return;
    }

    if (service === 'compress') {
      const firstPdf = incoming.find(isPdfFile);
      if (!firstPdf) {
        setErrorMessage('Seleziona un file PDF valido da comprimere.');
        return;
      }
      setIsBusy(true);
      setProgressText('Analisi del documento in corso...');
      setProgressPercent(null);
      try {
        const info = await inspectPdfQueueItem(firstPdf);
        setCompressFile(info);
        setCompressResult(null);
        setCompressRecorded(false);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Impossibile aprire questo PDF.');
      } finally {
        setIsBusy(false);
        setProgressText(null);
        setProgressPercent(null);
      }
      return;
    }

    if (service === 'security') {
      const firstPdf = incoming.find(isPdfFile);
      if (!firstPdf) {
        setErrorMessage('Seleziona un file PDF valido da proteggere o sbloccare.');
        return;
      }
      setIsBusy(true);
      setProgressText('Verifica sicurezza PDF in corso...');
      setProgressPercent(null);
      try {
        const bytes = new Uint8Array(await firstPdf.arrayBuffer());
        const inspection = await inspectPdfSecurity(bytes);
        setSecurityFile(firstPdf);
        setSecurityBytes(bytes);
        setSecurityInfo(inspection);
        setSecurityMode(inspection.isEncrypted ? 'unlock' : 'lock');
        setSecurityResult(null);
        setUnlockPassword('');
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Impossibile analizzare il file PDF.'
        );
      } finally {
        setIsBusy(false);
        setProgressText(null);
        setProgressPercent(null);
      }
      return;
    }

    // service === 'convert'
    const pdfs = incoming.filter(isPdfFile);
    const images = incoming.filter(isImageFile);
    const textFiles = incoming.filter(isTextOrHtmlFile);

    if (pdfs.length > 0) {
      setConvertFiles([pdfs[0]]);
      setConvertSourceKind('pdf');
      if (activeConvertPreset.direction !== 'from-pdf') {
        setConvertPresetId('pdf-to-png');
      }
      setConvertResult(null);
      return;
    }

    if (images.length > 0) {
      setConvertFiles((prev) =>
        convertSourceKind === 'images' ? [...prev, ...images] : images
      );
      setConvertSourceKind('images');
      if (
        activeConvertPreset.direction !== 'to-pdf' ||
        activeConvertPreset.id === 'txt-to-pdf' ||
        activeConvertPreset.id === 'html-to-pdf'
      ) {
        const firstLower = images[0].name.toLowerCase();
        if (firstLower.endsWith('.png') && images.every((f) => f.name.toLowerCase().endsWith('.png'))) {
          setConvertPresetId('png-to-pdf');
        } else if (
          (firstLower.endsWith('.jpg') || firstLower.endsWith('.jpeg')) &&
          images.every((f) => /\.(jpe?g)$/i.test(f.name))
        ) {
          setConvertPresetId('jpeg-to-pdf');
        } else if (firstLower.endsWith('.webp') && images.every((f) => f.name.toLowerCase().endsWith('.webp'))) {
          setConvertPresetId('webp-to-pdf');
        } else {
          setConvertPresetId('images-to-pdf');
        }
      }
      setConvertResult(null);
      return;
    }

    if (textFiles.length > 0) {
      setConvertFiles((prev) =>
        convertSourceKind === 'text' ? [...prev, ...textFiles] : textFiles
      );
      setConvertSourceKind('text');
      const isHtml = /\.(html?)$/i.test(textFiles[0].name) || textFiles[0].type === 'text/html';
      setConvertPresetId(isHtml ? 'html-to-pdf' : 'txt-to-pdf');
      setConvertResult(null);
      return;
    }

    setErrorMessage(
      'Formato non supportato: carica PDF, PNG, JPG, WebP, TXT o HTML.'
    );
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      void handleFilesAdded(e.dataTransfer.files);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) {
      void handleFilesAdded(e.target.files);
    }
    e.target.value = '';
  };

  const moveMergeItem = (index: number, delta: -1 | 1) => {
    setMergeResult(null);
    setMergeQueue((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  };

  const reorderMergeItem = (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setMergeResult(null);
    setMergeQueue((prev) => {
      const fromIndex = prev.findIndex((item) => item.id === sourceId);
      const toIndex = prev.findIndex((item) => item.id === targetId);
      if (fromIndex < 0 || toIndex < 0) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const rotateMergeItem = (id: string) => {
    setMergeResult(null);
    setMergeQueue((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, rotation: (item.rotation + 90) % 360 } : item
      )
    );
  };

  const duplicateMergeItem = (id: string) => {
    setMergeResult(null);
    setMergeQueue((prev) => {
      const idx = prev.findIndex((item) => item.id === id);
      if (idx < 0) return prev;
      const source = prev[idx];
      const copyItem: PdfQueueItem = {
        ...source,
        id: `merge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copyItem);
      return next;
    });
  };

  const removeMergeItem = (id: string) => {
    setMergeResult(null);
    setMergeQueue((prev) => prev.filter((item) => item.id !== id));
    if (mergeZoomItemId === id) {
      setMergeZoomItemId(null);
    }
  };

  const buildCompressActionLabel = (result: CompressPdfResult): string => {
    const profLabel =
      COMPRESSION_PROFILES.find((p) => p.id === compressProfile)?.label ?? 'Bilanciata';
    const savedPct =
      result.originalSize > 0
        ? Math.round(((result.originalSize - result.compressedSize) / result.originalSize) * 100)
        : 0;
    return savedPct > 0
      ? `Compresso (${profLabel} · -${savedPct}%)`
      : `Compresso (${profLabel})`;
  };

  const handleRunMerge = async () => {
    if (mergeQueue.length < 2) {
      setErrorMessage('Aggiungi almeno 2 file PDF per poterli unire.');
      return;
    }
    const pendingMergeName = `${stripExtension(mergeQueue[0].file.name)}_unito.pdf`;
    if (
      !tryConsumePersonalExport({
        documentName: pendingMergeName,
        actionLabel: 'Unione PDF pronta per il download',
      })
    ) {
      return;
    }
    setErrorMessage(null);
    setMergeResult(null);
    setIsBusy(true);
    setProgressText('Unione PDF in corso...');
    setProgressPercent(0);
    try {
      const mergedBytes = await mergePdfQueue(mergeQueue, (cur, tot) => {
        setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100));
      });
      const base = stripExtension(mergeQueue[0].file.name);
      const outName = `${base}_unito.pdf`;
      const mergedBlob = new Blob([new Uint8Array(mergedBytes)], { type: 'application/pdf' });
      triggerFileDownload(mergedBlob, outName);
      const totalPages = mergeQueue.reduce((sum, item) => sum + item.pageCount, 0);
      let recordedInAccount = false;
      try {
        await recordActivity({
          serviceId: 'merge',
          fileName: outName,
          actionLabel: `Uniti ${mergeQueue.length} PDF`,
          pageCount: totalPages,
          outputSizeBytes: mergedBytes.length,
          fileBlob: mergedBlob,
        });
        recordedInAccount = true;
      } catch (err) {
        console.error('Registrazione attività unione non riuscita:', err);
      }
      setMergeResult({
        blob: mergedBlob,
        filename: outName,
        bytesLength: mergedBytes.length,
        pageCount: totalPages,
        inputCount: mergeQueue.length,
        recordedInAccount,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Errore durante l’unione dei PDF.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handlePreviewMerge = async () => {
    if (mergeQueue.length < 2) {
      setErrorMessage('Aggiungi almeno 2 file PDF per aprire l’anteprima dell’unione.');
      return;
    }
    setErrorMessage(null);
    setIsBusy(true);
    setProgressText('Generazione anteprima in corso...');
    setProgressPercent(0);
    try {
      const mergedBytes = await mergePdfQueue(mergeQueue, (cur, tot) => {
        setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100));
      });
      const base = stripExtension(mergeQueue[0].file.name);
      const totalPages = mergeQueue.reduce((sum, item) => sum + item.pageCount, 0);
      setPreviewActivityMeta({
        serviceId: 'merge',
        actionLabel: `Uniti ${mergeQueue.length} PDF`,
        pageCount: totalPages,
      });
      setPreviewFile({
        blob: new Blob([new Uint8Array(mergedBytes)], { type: 'application/pdf' }),
        filename: `${base}_unito.pdf`,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Errore durante la preparazione dell’anteprima.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handleRunCompress = async () => {
    if (!compressFile) return;
    setErrorMessage(null);
    setCompressRecorded(false);
    setIsBusy(true);
    setProgressText('Compressione PDF in corso...');
    setProgressPercent(0);
    try {
      const result = await compressPdfDocument(compressFile.file, compressProfile, (cur, tot) => {
        setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100));
      });
      setCompressResult(result);
      const compressedBlob = new Blob([new Uint8Array(result.bytes)], { type: 'application/pdf' });
      try {
        await recordActivity({
          serviceId: 'compress',
          fileName: `${stripExtension(compressFile.file.name)}_compresso.pdf`,
          actionLabel: buildCompressActionLabel(result),
          pageCount: compressFile.pageCount,
          outputSizeBytes: result.bytes.length,
          fileBlob: compressedBlob,
        });
        setCompressRecorded(true);
      } catch (err) {
        console.error('Registrazione attività compressione non riuscita:', err);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Errore durante la compressione del PDF.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handleDownloadCompressed = async () => {
    if (!compressFile || !compressResult) return;
    const base = stripExtension(compressFile.file.name);
    const outName = `${base}_compresso.pdf`;
    if (
      !tryConsumePersonalExport({
        documentName: outName,
        actionLabel: buildCompressActionLabel(compressResult),
      })
    ) {
      return;
    }
    const compressedBlob = new Blob([new Uint8Array(compressResult.bytes)], {
      type: 'application/pdf',
    });
    triggerFileDownload(compressedBlob, outName);
    if (!compressRecorded) {
      try {
        await recordActivity({
          serviceId: 'compress',
          fileName: outName,
          actionLabel: buildCompressActionLabel(compressResult),
          pageCount: compressFile.pageCount,
          outputSizeBytes: compressResult.bytes.length,
          fileBlob: compressedBlob,
        });
        setCompressRecorded(true);
      } catch (err) {
        console.error('Registrazione attività download compresso non riuscita:', err);
      }
    }
  };

  const handleRunConvert = async () => {
    if (convertFiles.length === 0) return;
    setErrorMessage(null);
    setIsBusy(true);
    setProgressText('Conversione in corso...');
    setProgressPercent(0);
    try {
      const res = await convertSuiteFiles(convertFiles, convertFormat, (cur, tot) => {
        setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100));
      });
      let recordedInAccount = false;
      try {
        await recordActivity({
          serviceId: 'convert',
          fileName: res.filename,
          actionLabel: `Convertito (${activeConvertPreset.shortTag})`,
          pageCount: res.outputCount,
          outputSizeBytes: res.blob.size,
          fileBlob: res.blob,
        });
        recordedInAccount = true;
      } catch (err) {
        console.error('Registrazione attività conversione non riuscita:', err);
      }
      setConvertResult({ ...res, recordedInAccount });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Errore durante la conversione dei file.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handleDownloadConverted = () => {
    if (!convertResult) return;
    if (
      !tryConsumePersonalExport({
        documentName: convertResult.filename,
        actionLabel: 'File convertito pronto per il download',
      })
    ) {
      return;
    }
    triggerFileDownload(convertResult.blob, convertResult.filename);
  };

  const buildLockPermissions = (): PdfProtectionPermissions => ({
    allowPrinting,
    allowCopying: protectWrite ? allowCopying : true,
    allowModifying: !protectWrite,
    allowAnnotations: protectWrite ? allowAnnotations : true,
  });

  const handleRunSecurityLock = async () => {
    if (!securityFile || !securityBytes) return;
    setErrorMessage(null);
    const permissions = buildLockPermissions();

    if (!userPassword.trim() && !ownerPassword.trim() && !protectWrite) {
      setErrorMessage('Inserisci una password o attiva la protezione da scrittura.');
      return;
    }

    setIsBusy(true);
    setProgressText('Protezione PDF in corso...');
    setProgressPercent(0);
    try {
      const lockedBytes = await lockPdfBytes(
        securityBytes,
        {
          userPassword: userPassword.trim(),
          ownerPassword: ownerPassword.trim(),
          permissions,
        },
        (cur, tot) => {
          setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100));
        }
      );
      const outName = `${stripExtension(securityFile.name)}_protetto.pdf`;
      const lockedBlob = new Blob([new Uint8Array(lockedBytes)], { type: 'application/pdf' });
      let recordedInAccount = false;
      try {
        await recordActivity({
          serviceId: 'security',
          fileName: outName,
          actionLabel: 'PDF protetto 128-bit',
          pageCount: securityInfo?.pageCount ?? 1,
          outputSizeBytes: lockedBytes.length,
          fileBlob: lockedBlob,
        });
        recordedInAccount = true;
      } catch (err) {
        console.error('Registrazione attività sicurezza non riuscita:', err);
      }
      setSecurityResult({
        bytes: lockedBytes,
        filename: outName,
        actionLabel: 'PDF protetto con successo',
        recordedInAccount,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Impossibile proteggere questo PDF.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handleRunSecurityUnlock = async () => {
    if (!securityFile || !securityBytes) return;
    if (securityInfo?.needsOpenPassword && !unlockPassword) {
      setErrorMessage('Inserisci la password di apertura del PDF per sbloccarlo.');
      return;
    }
    setErrorMessage(null);
    setIsBusy(true);
    setProgressText('Sblocco PDF in corso...');
    setProgressPercent(0);
    try {
      const unlockedBytes = await unlockPdfBytes(
        securityBytes,
        unlockPassword,
        (cur, tot) => setProgressPercent(Math.round((cur / Math.max(1, tot)) * 100))
      );
      const outName = `${stripExtension(securityFile.name)}_sbloccato.pdf`;
      const unlockedBlob = new Blob([new Uint8Array(unlockedBytes)], { type: 'application/pdf' });
      let recordedInAccount = false;
      try {
        await recordActivity({
          serviceId: 'security',
          fileName: outName,
          actionLabel: 'PDF sbloccato',
          pageCount: securityInfo?.pageCount ?? 1,
          outputSizeBytes: unlockedBytes.length,
          fileBlob: unlockedBlob,
        });
        recordedInAccount = true;
      } catch (err) {
        console.error('Registrazione attività sblocco non riuscita:', err);
      }
      setSecurityResult({
        bytes: unlockedBytes,
        filename: outName,
        actionLabel: 'PDF sbloccato e libero da vincoli',
        recordedInAccount,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Impossibile sbloccare il file PDF.'
      );
    } finally {
      setIsBusy(false);
      setProgressText(null);
      setProgressPercent(null);
    }
  };

  const handleDownloadSecurityResult = () => {
    if (!securityResult) return;
    if (
      !tryConsumePersonalExport({
        documentName: securityResult.filename,
        actionLabel: 'PDF aggiornato pronto per il download',
      })
    ) {
      return;
    }
    triggerFileDownload(securityResult.bytes, securityResult.filename, 'application/pdf');
  };

  const hasActiveLoadedState =
    (service === 'merge' && mergeQueue.length > 0) ||
    (service === 'compress' && Boolean(compressFile)) ||
    (service === 'convert' && convertFiles.length > 0) ||
    (service === 'security' && Boolean(securityFile && securityInfo));

  const compressionSavedPercent = useMemo(() => {
    if (!compressResult || compressResult.originalSize <= 0) return 0;
    const diff = compressResult.originalSize - compressResult.compressedSize;
    return Math.round((diff / compressResult.originalSize) * 100);
  }, [compressResult]);

  const progressStyle = SERVICE_PROGRESS_STYLES[service];

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-start overflow-x-hidden overflow-y-auto px-3.5 py-3.5 sm:px-6 sm:py-5 lg:justify-center lg:py-10">
      <input
        ref={inputRef}
        type="file"
        accept={service === 'convert' ? activeConvertPreset.accept : meta.accept}
        multiple={service === 'convert' ? activeConvertPreset.multiple : meta.multiple}
        onChange={handleInputChange}
        className="hidden"
        aria-label={service === 'convert' ? activeConvertPreset.buttonLabel : meta.buttonLabel}
      />

      {/* Intestazione compatta del servizio */}
      <div className="mx-auto mb-4 flex w-full max-w-2xl flex-col items-center text-center sm:mb-5 lg:mb-6">
        <div className="mb-2 flex w-full flex-wrap items-center justify-center gap-2.5 sm:mb-2.5 sm:gap-3 lg:mb-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <HeaderIcon className="h-10 w-10 shrink-0 sm:h-12 sm:w-12 lg:h-14 lg:w-14" />
            <span className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl lg:text-4xl">
              {meta.title}
            </span>
          </div>
          <button
            type="button"
            disabled={isBusy || Boolean(handoffLoadingMessage)}
            onClick={onBackHome}
            className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 lg:hidden whitespace-nowrap"
          >
            <AllServicesGridIcon className="h-3.5 w-3.5 shrink-0" />
            <span>TUTTI I SERVIZI</span>
          </button>
        </div>
        <h1
          className="font-display text-sm font-medium leading-snug tracking-tight text-slate-600 dark:text-slate-300 sm:text-base lg:text-lg"
          style={{ textWrap: 'balance' }}
        >
          {meta.headline}
        </h1>
      </div>

      {/* Barra file attivo e azioni rapide sopra le infografiche */}
      {hasActiveLoadedState && (
        <div className="relative z-20 mb-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs dark:border-slate-700 dark:bg-slate-800/90 sm:mb-3 sm:px-6 sm:py-3.5">
          {service === 'merge' && (
            <div className="flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center lg:justify-start lg:text-left">
                <Layers className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base">
                  Coda documenti da unire ({mergeQueue.length})
                </h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  · {totalMergePages} pagine · {formatBytes(totalMergeBytes)}
                </span>
              </div>
              <div className="mx-auto grid w-full max-w-md grid-cols-2 items-stretch gap-2 sm:max-w-lg lg:mx-0 lg:flex lg:w-auto lg:max-w-none lg:items-center">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">AGGIUNGI PDF</span>
                </button>
                {mergeQueue.length === 1 && (
                  <ServiceHandoffMenu
                    currentService="merge"
                    disabled={isBusy}
                    fullWidthInGrid
                    onSelectTarget={(target) => {
                      void onPassFileToService(target, mergeQueue[0].file);
                    }}
                  />
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setMergeQueue([]);
                    setMergeResult(null);
                    setMergeZoomItemId(null);
                    setErrorMessage(null);
                  }}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">ELIMINA PDF</span>
                </button>
              </div>
            </div>
          )}

          {service === 'compress' && compressFile && (
            <div className="flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 max-w-full items-center justify-center gap-3 lg:justify-start">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-400">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {compressFile.file.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {compressFile.pageCount} pagine · Peso attuale{' '}
                    {formatBytes(compressFile.bytesLength)}
                  </p>
                </div>
              </div>
              <div className="mx-auto grid w-full max-w-md grid-cols-2 items-stretch gap-2 sm:max-w-lg lg:mx-0 lg:flex lg:w-auto lg:max-w-none lg:items-center">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">CAMBIA PDF</span>
                </button>
                <ServiceHandoffMenu
                  currentService="compress"
                  disabled={isBusy}
                  fullWidthInGrid
                  onSelectTarget={(target) => {
                    void onPassFileToService(target, compressFile.file);
                  }}
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setCompressFile(null);
                    setCompressResult(null);
                    setCompressRecorded(false);
                    setErrorMessage(null);
                  }}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">ELIMINA PDF</span>
                </button>
              </div>
            </div>
          )}

          {service === 'convert' && convertFiles.length > 0 && (
            <div className="flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 max-w-full items-center justify-center gap-3 lg:justify-start">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {convertSourceKind === 'images' ? (
                    <ImageIcon className="h-5 w-5" />
                  ) : (
                    <FileText className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {convertFiles.length === 1
                      ? convertFiles[0].name
                      : `${convertFiles.length} file selezionati`}
                  </p>
                  <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Conversione selezionata: {activeConvertPreset.label}
                    {convertFiles.length === 1 ? ` · ${formatBytes(convertFiles[0].size)}` : ''}
                  </p>
                </div>
              </div>
              <div className="mx-auto grid w-full max-w-md grid-cols-2 items-stretch gap-2 sm:max-w-lg lg:mx-0 lg:flex lg:w-auto lg:max-w-none lg:items-center">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    {convertSourceKind !== 'pdf' ? 'AGGIUNGI FILE' : 'CAMBIA FILE'}
                  </span>
                </button>
                {convertSourceKind === 'pdf' && convertFiles[0] && (
                  <ServiceHandoffMenu
                    currentService="convert"
                    disabled={isBusy}
                    fullWidthInGrid
                    onSelectTarget={(target) => {
                      void onPassFileToService(target, convertFiles[0]);
                    }}
                  />
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setConvertFiles([]);
                    setConvertSourceKind(null);
                    setConvertResult(null);
                    setErrorMessage(null);
                  }}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    {convertSourceKind === 'pdf' ? 'ELIMINA PDF' : 'ELIMINA FILE'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {service === 'security' && securityFile && securityInfo && (
            <div className="flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 max-w-full items-center justify-center gap-3 lg:justify-start">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                  {securityInfo.isEncrypted ? (
                    <Lock className="h-5 w-5" />
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {securityFile.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {securityInfo.pageCount ? `${securityInfo.pageCount} pagine · ` : ''}
                    {formatBytes(securityFile.size)} ·{' '}
                    <span
                      className={
                        securityInfo.isEncrypted
                          ? 'font-semibold text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }
                    >
                      {securityInfo.needsOpenPassword
                        ? 'Protetto con password apertura'
                        : securityInfo.hasWriteProtection
                          ? 'Protetto da scrittura / permessi'
                          : 'Nessuna protezione attiva'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="mx-auto grid w-full max-w-md grid-cols-2 items-stretch gap-2 sm:max-w-lg lg:mx-0 lg:flex lg:w-auto lg:max-w-none lg:items-center">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">CAMBIA PDF</span>
                </button>
                {!securityInfo.needsOpenPassword && (
                  <ServiceHandoffMenu
                    currentService="security"
                    disabled={isBusy}
                    fullWidthInGrid
                    onSelectTarget={(target) => {
                      void onPassFileToService(target, securityFile);
                    }}
                  />
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setSecurityFile(null);
                    setSecurityBytes(null);
                    setSecurityInfo(null);
                    setSecurityResult(null);
                    setUserPassword('');
                    setOwnerPassword('');
                    setUnlockPassword('');
                    setErrorMessage(null);
                  }}
                  className="inline-flex w-full min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80 whitespace-nowrap sm:px-3 sm:text-xs lg:w-auto lg:min-h-[36px] lg:px-3"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">ELIMINA PDF</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modulo Caricamento (prima delle opzioni di conversione quando nessun file è ancora caricato) */}
      {!hasActiveLoadedState && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border bg-white px-5 py-8 text-center transition-colors dark:bg-slate-800/90 sm:px-8 sm:py-11 ${
            service === 'convert' ? 'mb-4 ' : ''
          }${
            isDragging
              ? meta.dragBorderClass
              : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
          }`}
        >
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 sm:h-13 sm:w-13">
            <FileUp className="h-6 w-6" />
          </div>

          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">
            {handoffLoadingMessage
              ? handoffLoadingMessage
              : isBusy && progressText
                ? progressText
                : service === 'convert'
                  ? activeConvertPreset.dropTitle
                  : meta.dropTitle}
          </h2>
          <p className="mt-1.5 max-w-lg text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            {service === 'convert' ? activeConvertPreset.dropHint : meta.dropHint}
          </p>

          {isBusy && progressText && (
            <div className="mt-4 w-full max-w-sm">
              <div className={`rounded-lg border px-3.5 py-2.5 ${progressStyle.boxClass}`}>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium">
                  <span className={`inline-flex items-center gap-2 ${progressStyle.labelClass}`}>
                    <span className={`h-1.5 w-1.5 animate-pulse rounded-full ${progressStyle.dotClass}`} />
                    <span>{progressText}</span>
                  </span>
                  {progressPercent !== null && (
                    <span className={`font-mono text-[11px] font-semibold tabular-nums ${progressStyle.labelClass}`}>
                      {progressPercent}%
                    </span>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/80">
                  {progressPercent !== null ? (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ease-out ${progressStyle.barClass}`}
                      style={{ width: `${Math.min(100, Math.max(8, progressPercent))}%` }}
                    />
                  ) : (
                    <div className={`h-full w-2/5 rounded-full animate-hipdf-progress ${progressStyle.barClass}`} />
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="mt-5 flex w-full max-w-full flex-col items-stretch justify-center gap-2.5 sm:mt-6 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <button
              type="button"
              disabled={isBusy || Boolean(handoffLoadingMessage)}
              onClick={() => inputRef.current?.click()}
              className={`inline-flex max-w-full min-h-[44px] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 ${meta.primaryBtnClass}`}
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {service === 'convert' ? activeConvertPreset.buttonLabel : meta.buttonLabel}
              </span>
            </button>
          </div>

          <div className="mt-5 flex w-full max-w-full flex-col items-stretch justify-center gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-700/70 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            {previousService && onBackToPreviousService && (
              <button
                type="button"
                disabled={isBusy || Boolean(handoffLoadingMessage)}
                onClick={onBackToPreviousService}
                className="inline-flex w-full max-w-full min-h-[44px] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50/80 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80 sm:w-auto whitespace-nowrap"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" />
                <span className="truncate">TORNA A {SERVICE_LABELS[previousService]}</span>
              </button>
            )}

            <ServiceHandoffMenu
              currentService={service}
              showDirectEditButton={false}
              matchPrimarySize
              disabled={isBusy || Boolean(handoffLoadingMessage)}
              label="PASSA DOCUMENTO A"
              menuHeading="Passa ad altro servizio"
              buttonTitle="Passa a un altro servizio Hi.PDF"
              align="left"
              onSelectTarget={(target) => onSelectService(target)}
            />

            <button
              type="button"
              disabled={isBusy || Boolean(handoffLoadingMessage)}
              onClick={onBackHome}
              className="hidden min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 lg:inline-flex whitespace-nowrap"
            >
              <AllServicesGridIcon className="h-4 w-4 shrink-0" />
              <span>TUTTI I SERVIZI</span>
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 sm:mt-6"
            >
              {errorMessage}
            </div>
          )}
        </div>
      )}

      {/* Selettore completo conversione bidirezionale sempre visibile in Converti.PDF */}
      {service === 'convert' && (
        <section
          aria-label="Opzioni di conversione da PDF a formati e viceversa"
          className={`rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-800/90 sm:p-4 ${
            hasActiveLoadedState ? 'mb-4' : ''
          }`}
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div
              role="tablist"
              aria-label="Direzione conversione"
              className="grid w-full grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-900 lg:inline-flex lg:w-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeConvertPreset.direction === 'from-pdf'}
                disabled={isBusy}
                onClick={() => {
                  if (activeConvertPreset.direction !== 'from-pdf') {
                    selectConvertPreset('pdf-to-png');
                  }
                }}
                className={`inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors sm:px-3 sm:text-xs ${
                  activeConvertPreset.direction === 'from-pdf'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">DA PDF A FORMATO</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeConvertPreset.direction === 'to-pdf'}
                disabled={isBusy}
                onClick={() => {
                  if (activeConvertPreset.direction !== 'to-pdf') {
                    selectConvertPreset('images-to-pdf');
                  }
                }}
                className={`inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors sm:px-3 sm:text-xs ${
                  activeConvertPreset.direction === 'to-pdf'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">DA FORMATO A PDF</span>
              </button>
            </div>

            <div className="flex w-full min-w-0 items-center gap-2 lg:w-auto">
              <label
                htmlFor="convert-preset-dropdown"
                className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 sm:text-xs whitespace-nowrap"
              >
                CONVERSIONE:
              </label>
              <select
                id="convert-preset-dropdown"
                disabled={isBusy}
                value={convertPresetId}
                onChange={(e) => selectConvertPreset(e.target.value as ConvertPresetId)}
                className="min-h-[38px] w-full min-w-0 flex-1 truncate cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 lg:min-h-[36px] lg:w-auto lg:flex-initial"
              >
                <optgroup label="Da PDF verso altri formati">
                  {CONVERT_PRESETS.filter((p) => p.direction === 'from-pdf').map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Da altri formati a PDF">
                  {CONVERT_PRESETS.filter((p) => p.direction === 'to-pdf').map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {CONVERT_PRESETS.filter((p) => p.direction === activeConvertPreset.direction).map(
              (preset) => {
                const selected = preset.id === convertPresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => selectConvertPreset(preset.id)}
                    className={`flex cursor-pointer flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'border-emerald-600 bg-emerald-50/65 dark:border-emerald-500 dark:bg-emerald-950/45'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700 dark:bg-slate-900/70 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`font-mono text-[11px] font-bold uppercase tracking-wide ${
                        selected
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {preset.shortTag}
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {preset.desc}
                    </span>
                  </button>
                );
              }
            )}
          </div>
        </section>
      )}

      {/* Area Lavoro del Servizio */}
      {hasActiveLoadedState && (
        <div
          onDragOver={(e) => {
            if (draggedMergeId || e.dataTransfer.types.includes('application/x-hipdf-merge-id')) {
              return;
            }
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            if (draggedMergeId || e.dataTransfer.getData('application/x-hipdf-merge-id')) {
              setDraggedMergeId(null);
              setDragOverMergeId(null);
              return;
            }
            handleDrop(e);
          }}
          className={`rounded-xl border bg-white p-4 transition-colors dark:bg-slate-800/90 sm:p-6 ${
            isDragging ? meta.dragBorderClass : 'border-slate-200 dark:border-slate-700'
          }`}
        >
          {/* Workspace attivo: UNISCI.PDF */}
          {service === 'merge' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {mergeQueue.map((item, idx) => {
                  const isRotatedSideways = item.rotation % 180 !== 0;
                  const isDropTarget =
                    dragOverMergeId === item.id && draggedMergeId && draggedMergeId !== item.id;
                  return (
                    <div
                      key={item.id}
                      draggable={!isBusy}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-hipdf-merge-id', item.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDraggedMergeId(item.id);
                      }}
                      onDragOver={(e) => {
                        if (!draggedMergeId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (dragOverMergeId !== item.id) {
                          setDragOverMergeId(item.id);
                        }
                      }}
                      onDrop={(e) => {
                        const sourceId =
                          e.dataTransfer.getData('application/x-hipdf-merge-id') || draggedMergeId;
                        if (!sourceId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        reorderMergeItem(sourceId, item.id);
                        setDraggedMergeId(null);
                        setDragOverMergeId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedMergeId(null);
                        setDragOverMergeId(null);
                      }}
                      className={`group flex flex-col rounded-xl border bg-slate-50/70 p-2.5 transition-all dark:bg-slate-900/75 ${
                        isDropTarget
                          ? 'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-500/25 dark:border-indigo-400 dark:bg-indigo-950/40'
                          : draggedMergeId === item.id
                            ? 'border-indigo-300 opacity-60 dark:border-indigo-700'
                            : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
                      }`}
                    >
                      {/* Top badge bar */}
                      <div className="mb-2 flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1">
                          <span
                            title="Trascina per cambiare posizione"
                            className="inline-flex h-6 cursor-grab items-center gap-0.5 rounded-md bg-indigo-600 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums active:cursor-grabbing"
                          >
                            <GripVertical className="h-3 w-3 opacity-80" />
                            <span>#{idx + 1}</span>
                          </span>
                          {item.rotation !== 0 && (
                            <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700 tabular-nums dark:bg-indigo-950/70 dark:text-indigo-300">
                              {item.rotation}°
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                          {item.pageCount}p · {formatBytes(item.bytesLength)}
                        </span>
                      </div>

                      {/* Piccola anteprima cliccabile per Zoom (foglio bianco fedele) */}
                      <button
                        type="button"
                        onClick={() => setMergeZoomItemId(item.id)}
                        title="Clicca per zoomare anteprima"
                        className="relative flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-slate-200/90 bg-white p-2 transition-colors hover:border-indigo-300 dark:border-slate-700 dark:hover:border-indigo-500"
                      >
                        {item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt={`Anteprima ${item.file.name}`}
                            style={{ transform: `rotate(${item.rotation}deg)` }}
                            className={`rounded-2xs object-contain shadow-xs transition-transform duration-150 ${
                              isRotatedSideways
                                ? 'max-h-[120px] max-w-[120px]'
                                : 'max-h-36 max-w-full'
                            }`}
                          />
                        ) : (
                          <FileText className="h-9 w-9 text-slate-400" />
                        )}
                        <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <ZoomIn className="h-3 w-3" />
                          <span>ZOOM</span>
                        </span>
                      </button>

                      {/* Nome file */}
                      <p
                        title={item.file.name}
                        className="mt-2 truncate px-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {item.file.name}
                      </p>

                      {/* Azioni: Zoom, Ruota, Duplica, Posizione (< >), Elimina */}
                      <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200/80 pt-2 dark:border-slate-700/80">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setMergeZoomItemId(item.id)}
                            title="Zoom anteprima"
                            aria-label={`Zoom ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
                          >
                            <ZoomIn className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => rotateMergeItem(item.id)}
                            title="Ruota 90°"
                            aria-label={`Ruota ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => duplicateMergeItem(item.id)}
                            title="Duplica PDF"
                            aria-label={`Duplica ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
                          >
                            <CopyPlus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0 || isBusy}
                            onClick={() => moveMergeItem(idx, -1)}
                            title="Sposta prima"
                            aria-label={`Sposta prima ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeQueue.length - 1 || isBusy}
                            onClick={() => moveMergeItem(idx, 1)}
                            title="Sposta dopo"
                            aria-label={`Sposta dopo ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => removeMergeItem(item.id)}
                            title="Elimina"
                            aria-label={`Elimina ${item.file.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-red-800 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {mergeResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-950 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-200">
                  <span className="min-w-0 break-words">
                    Unione completata: <strong>{mergeResult.filename}</strong> ({mergeResult.inputCount} PDF ·{' '}
                    {mergeResult.pageCount} pag · {formatBytes(mergeResult.bytesLength)})
                    {mergeResult.recordedInAccount
                      ? ' · Registrato nelle attività recenti dell’account.'
                      : ''}
                  </span>
                  <div className="flex max-w-full flex-wrap items-center gap-1.5">
                    <WhatsAppSendControl
                      compact
                      label="WHATSAPP"
                      disabled={isBusy}
                      getFile={async () => ({
                        blob: mergeResult.blob,
                        filename: mergeResult.filename,
                        skipDownloadFallback: true,
                      })}
                      onStatusChange={setWhatsAppStatus}
                    />
                    <ServiceHandoffMenu
                      currentService="merge"
                      disabled={isBusy}
                      directEditLabel="APRI UNITO IN EDITA.PDF"
                      onSelectTarget={(target) => {
                        const outFile = new File([mergeResult.blob], mergeResult.filename, {
                          type: 'application/pdf',
                        });
                        void onPassFileToService(target, outFile);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(mergeResult.blob, mergeResult.filename, 'application/pdf')
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-800 dark:text-indigo-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" />
                      <span>SCARICA</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col items-stretch gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-center text-[11px] text-slate-500 dark:text-slate-400 sm:text-left">
                  {mergeQueue.length < 2
                    ? 'Aggiungi almeno un secondo PDF per abilitare l’unione.'
                    : `Verrà generato 1 file PDF con ${totalMergePages} pagine nell’ordine sopra.`}
                </span>
                <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:shrink-0 sm:items-center sm:justify-end">
                  <button
                    type="button"
                    disabled={mergeQueue.length < 2 || isBusy}
                    onClick={handlePreviewMerge}
                    className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 text-[11px] font-semibold uppercase tracking-wide text-indigo-700 transition-all hover:bg-indigo-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950/80 sm:w-auto whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">ANTEPRIMA</span>
                  </button>
                  <button
                    type="button"
                    disabled={mergeQueue.length < 2 || isBusy}
                    onClick={handleRunMerge}
                    className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{isBusy ? 'UNIONE...' : 'UNISCI E SCARICA'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Workspace attivo: COMPRIMI.PDF */}
          {service === 'compress' && compressFile && (
            <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[240px_1fr]">
              {/* Anteprima file stile Unisci.PDF */}
              <div className="group flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 transition-all hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/75 dark:hover:border-slate-600">
                <div className="mb-2 flex items-center justify-between gap-1.5">
                  <span className="inline-flex h-6 items-center rounded-md bg-red-600 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums">
                    #1
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                    {compressFile.pageCount}p · {formatBytes(compressFile.bytesLength)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => openInputFileZoom(compressFile.file, '#1')}
                  title="Clicca per zoomare anteprima"
                  className="relative flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-slate-200/90 bg-white p-2 transition-colors hover:border-red-300 dark:border-slate-700 dark:hover:border-red-500"
                >
                  {compressFile.previewUrl ? (
                    <img
                      src={compressFile.previewUrl}
                      alt={`Anteprima ${compressFile.file.name}`}
                      className="max-h-36 max-w-full rounded-2xs object-contain shadow-xs transition-transform duration-150"
                    />
                  ) : (
                    <FileText className="h-9 w-9 text-slate-400" />
                  )}
                  <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white opacity-0 transition-opacity group-hover:opacity-100">
                    <ZoomIn className="h-3 w-3" />
                    <span>ZOOM</span>
                  </span>
                </button>

                <p
                  title={compressFile.file.name}
                  className="mt-2 truncate px-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                >
                  {compressFile.file.name}
                </p>

                <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200/80 pt-2 dark:border-slate-700/80">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openInputFileZoom(compressFile.file, '#1')}
                    title="Zoom anteprima"
                    aria-label={`Zoom ${compressFile.file.name}`}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-red-500 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setCompressFile(null);
                      setCompressResult(null);
                      setCompressRecorded(false);
                      setErrorMessage(null);
                    }}
                    title="Elimina PDF"
                    aria-label={`Elimina ${compressFile.file.name}`}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-red-800 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="min-w-0 space-y-5">
                <div>
                  <label className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    <span>PROFILO DI COMPRESSIONE</span>
                  </label>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {COMPRESSION_PROFILES.map((prof) => {
                      const selected = compressProfile === prof.id;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setCompressProfile(prof.id);
                            setCompressResult(null);
                            setCompressRecorded(false);
                          }}
                          className={`flex cursor-pointer flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                            selected
                              ? 'border-red-600 bg-red-50/50 dark:border-red-500 dark:bg-red-950/45'
                              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/70 dark:hover:border-slate-600'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                              {prof.label}
                            </span>
                            <span
                              className={`font-mono text-[11px] font-semibold ${
                                selected
                                  ? 'text-red-700 dark:text-red-300'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {prof.spec}
                            </span>
                          </div>
                          <span className="mt-1 text-xs text-slate-600 dark:text-slate-400">{prof.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {compressResult && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-900/70">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        Originale: <strong>{formatBytes(compressResult.originalSize)}</strong>
                      </span>
                      <span className="rounded bg-red-100 px-2 py-0.5 font-bold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                        {compressionSavedPercent > 0
                          ? `-${compressionSavedPercent}% di spazio risparmiato`
                          : 'Già ottimizzato al minimo'}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        Compresso: {formatBytes(compressResult.compressedSize)}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-red-500 to-red-600 transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              8,
                              Math.round(
                                (compressResult.compressedSize /
                                  Math.max(1, compressResult.originalSize)) *
                                  100
                              )
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    {compressResult.usedVectorFallback && (
                      <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                        Il file originale era già puramente vettoriale: è stata applicata la
                        ricompattazione dei flussi interni senza perdere nitidezza.
                      </p>
                    )}
                    {compressRecorded && (
                      <p className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        Registrato nelle attività recenti dell’account.
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-700/80">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Vuoi continuare a lavorare sul PDF compresso?
                      </span>
                      <ServiceHandoffMenu
                        currentService="compress"
                        disabled={isBusy}
                        directEditLabel="APRI COMPRESSO IN EDITA.PDF"
                        label="PASSA COMPRESSO A..."
                        onSelectTarget={(target) => {
                          const outName = `${stripExtension(compressFile.file.name)}_compresso.pdf`;
                          const outFile = new File(
                            [new Uint8Array(compressResult.bytes)],
                            outName,
                            { type: 'application/pdf' }
                          );
                          void onPassFileToService(target, outFile);
                        }}
                      />
                    </div>
                  </div>
                )}

                <div
                  className={
                    compressResult
                      ? 'grid w-full grid-cols-2 gap-1.5 sm:ml-auto sm:flex sm:w-auto sm:items-center sm:justify-end'
                      : 'flex w-full justify-end'
                  }
                >
                  {compressResult ? (
                    <>
                      <WhatsAppSendControl
                        label="WHATSAPP"
                        className="w-full sm:w-auto"
                        disabled={isBusy}
                        onBeforeSend={() =>
                          tryConsumePersonalExport({
                            documentName: `${stripExtension(compressFile.file.name)}_compresso.pdf`,
                            actionLabel: buildCompressActionLabel(compressResult),
                          })
                        }
                        getFile={async () => {
                          const base = stripExtension(compressFile.file.name);
                          const outName = `${base}_compresso.pdf`;
                          const compressedBlob = new Blob([new Uint8Array(compressResult.bytes)], {
                            type: 'application/pdf',
                          });
                          return {
                            blob: compressedBlob,
                            filename: outName,
                            skipDownloadFallback: false,
                          };
                        }}
                        onStatusChange={setWhatsAppStatus}
                        onSentSuccess={async ({ blob, filename }) => {
                          if (!compressRecorded) {
                            try {
                              await recordActivity({
                                serviceId: 'compress',
                                fileName: filename,
                                actionLabel: buildCompressActionLabel(compressResult),
                                pageCount: compressFile.pageCount,
                                outputSizeBytes: compressResult.bytes.length,
                                fileBlob: blob,
                              });
                              setCompressRecorded(true);
                            } catch (err) {
                              console.error('Registrazione attività WhatsApp compresso non riuscita:', err);
                            }
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={handleDownloadCompressed}
                        className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">SCARICA PDF</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRunCompress}
                      className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                    >
                      <Check className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{isBusy ? 'COMPRESSIONE...' : 'COMPRIMI PDF ORA'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Workspace attivo: CONVERTI.PDF */}
          {service === 'convert' && convertFiles.length > 0 && (
            <div className="space-y-4">
              <div
                className={
                  convertFiles.length === 1
                    ? 'grid grid-cols-1 items-start gap-5 md:grid-cols-[240px_1fr]'
                    : 'space-y-4'
                }
              >
                <div
                  className={
                    convertFiles.length === 1
                      ? 'w-full'
                      : 'grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
                  }
                >
                  {convertFiles.map((fileItem, idx) => {
                    const previewInfo = inputPreviewCache.get(fileItem);
                    const metaText = previewInfo?.pageCount
                      ? `${previewInfo.pageCount}p · ${formatBytes(fileItem.size)}`
                      : previewInfo?.widthPx && previewInfo?.heightPx
                        ? `${previewInfo.widthPx}×${previewInfo.heightPx} · ${formatBytes(fileItem.size)}`
                        : formatBytes(fileItem.size);

                    return (
                      <div
                        key={`${fileItem.name}_${fileItem.size}_${fileItem.lastModified}_${idx}`}
                        className="group flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 transition-all hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/75 dark:hover:border-slate-600"
                      >
                        <div className="mb-2 flex items-center justify-between gap-1.5">
                          <span className="inline-flex h-6 items-center rounded-md bg-emerald-600 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="truncate font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                            {metaText}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => openInputFileZoom(fileItem, `#${idx + 1}`)}
                          title="Clicca per zoomare anteprima"
                          className="relative flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-slate-200/90 bg-white p-2 transition-colors hover:border-emerald-300 dark:border-slate-700 dark:hover:border-emerald-500"
                        >
                          {previewInfo?.previewUrl ? (
                            <img
                              src={previewInfo.previewUrl}
                              alt={`Anteprima ${fileItem.name}`}
                              className="max-h-36 max-w-full rounded-2xs object-contain shadow-xs transition-transform duration-150"
                            />
                          ) : previewInfo?.textExcerpt ? (
                            <div className="h-full w-full overflow-hidden rounded-2xs p-1.5 text-left font-mono text-[9px] leading-relaxed text-slate-600">
                              {previewInfo.textExcerpt}
                            </div>
                          ) : isImageFile(fileItem) ? (
                            <ImageIcon className="h-9 w-9 text-slate-400" />
                          ) : (
                            <FileText className="h-9 w-9 text-slate-400" />
                          )}
                          <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white opacity-0 transition-opacity group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            <span>ZOOM</span>
                          </span>
                        </button>

                        <p
                          title={fileItem.name}
                          className="mt-2 truncate px-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        >
                          {fileItem.name}
                        </p>

                        <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200/80 pt-2 dark:border-slate-700/80">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openInputFileZoom(fileItem, `#${idx + 1}`)}
                            title="Zoom anteprima"
                            aria-label={`Zoom ${fileItem.name}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-emerald-500 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-300"
                          >
                            <ZoomIn className="h-3.5 w-3.5" />
                          </button>

                          <div className="flex items-center gap-1">
                            {convertFiles.length > 1 && (
                              <>
                                <button
                                  type="button"
                                  disabled={idx === 0 || isBusy}
                                  onClick={() => moveConvertFile(idx, -1)}
                                  title="Sposta prima"
                                  aria-label={`Sposta prima ${fileItem.name}`}
                                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                                >
                                  <ArrowLeft className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === convertFiles.length - 1 || isBusy}
                                  onClick={() => moveConvertFile(idx, 1)}
                                  title="Sposta dopo"
                                  aria-label={`Sposta dopo ${fileItem.name}`}
                                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                                >
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => removeConvertFile(idx)}
                              title="Elimina"
                              aria-label={`Elimina ${fileItem.name}`}
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-red-800 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="min-w-0 space-y-4">
                  {convertResult && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words">
                          Conversione completata: <strong>{convertResult.filename}</strong>
                        </span>
                        <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 tabular-nums dark:bg-emerald-900/70 dark:text-emerald-200">
                          {formatBytes(convertResult.blob.size)}
                        </span>
                      </div>
                      {convertResult.recordedInAccount && (
                        <p className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                          Registrato nelle attività recenti dell’account.
                        </p>
                      )}
                      {convertResult.filename.toLowerCase().endsWith('.pdf') && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200/80 pt-2.5 dark:border-emerald-800/70">
                          <span className="text-[11px] font-medium text-emerald-800/90 dark:text-emerald-300/90">
                            Vuoi continuare a lavorare sul PDF convertito?
                          </span>
                          <ServiceHandoffMenu
                            currentService="convert"
                            disabled={isBusy}
                            directEditLabel="APRI CONVERTITO IN EDITA.PDF"
                            label="PASSA CONVERTITO A..."
                            onSelectTarget={(target) => {
                              const outFile = new File([convertResult.blob], convertResult.filename, {
                                type: 'application/pdf',
                              });
                              void onPassFileToService(target, outFile);
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-center text-[11px] text-slate-500 dark:text-slate-400 sm:text-left">
                      {activeConvertPreset.desc} ({activeConvertPreset.shortTag})
                    </span>
                    <div
                      className={
                        convertResult
                          ? 'grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:shrink-0 sm:items-center sm:justify-end'
                          : 'flex w-full justify-end sm:w-auto sm:shrink-0'
                      }
                    >
                      {convertResult ? (
                        <>
                          <WhatsAppSendControl
                            label="WHATSAPP"
                            className="w-full sm:w-auto"
                            disabled={isBusy}
                            onBeforeSend={() =>
                              tryConsumePersonalExport({
                                documentName: convertResult.filename,
                                actionLabel: 'File convertito pronto per il download',
                              })
                            }
                            getFile={async () => ({
                              blob: convertResult.blob,
                              filename: convertResult.filename,
                              skipDownloadFallback: false,
                            })}
                            onStatusChange={setWhatsAppStatus}
                          />
                          <button
                            type="button"
                            onClick={handleDownloadConverted}
                            className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {convertResult.filename.toLowerCase().endsWith('.pdf')
                                ? 'SCARICA PDF'
                                : 'SCARICA FILE'}
                            </span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleRunConvert}
                          className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                        >
                          <Check className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {isBusy
                              ? 'CONVERSIONE...'
                              : `CONVERTI (${activeConvertPreset.shortTag.toUpperCase()})`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Workspace attivo: SICUREZZA.PDF */}
          {service === 'security' && securityFile && securityInfo && (() => {
            const securityPreview = inputPreviewCache.get(securityFile);
            return (
            <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[240px_1fr]">
              {/* Anteprima file stile Unisci.PDF */}
              <div className="group flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 transition-all hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/75 dark:hover:border-slate-600">
                <div className="mb-2 flex items-center justify-between gap-1.5">
                  <span className="inline-flex h-6 items-center rounded-md bg-amber-600 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums">
                    #1
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                    {securityInfo.pageCount ? `${securityInfo.pageCount}p · ` : ''}
                    {formatBytes(securityFile.size)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => openInputFileZoom(securityFile, '#1')}
                  title="Clicca per zoomare anteprima"
                  className="relative flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-slate-200/90 bg-white p-2 transition-colors hover:border-amber-300 dark:border-slate-700 dark:hover:border-amber-500"
                >
                  {securityPreview?.previewUrl ? (
                    <img
                      src={securityPreview.previewUrl}
                      alt={`Anteprima ${securityFile.name}`}
                      className="max-h-36 max-w-full rounded-2xs object-contain shadow-xs transition-transform duration-150"
                    />
                  ) : securityInfo.needsOpenPassword ? (
                    <div className="flex flex-col items-center gap-1.5 text-center">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-600">
                        <Lock className="h-5 w-5" />
                      </div>
                      <span className="font-mono text-[10px] font-semibold text-amber-800">
                        PDF protetto da password
                      </span>
                    </div>
                  ) : (
                    <FileText className="h-9 w-9 text-slate-400" />
                  )}
                  <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white opacity-0 transition-opacity group-hover:opacity-100">
                    <ZoomIn className="h-3 w-3" />
                    <span>ZOOM</span>
                  </span>
                </button>

                <p
                  title={securityFile.name}
                  className="mt-2 truncate px-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                >
                  {securityFile.name}
                </p>

                <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200/80 pt-2 dark:border-slate-700/80">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openInputFileZoom(securityFile, '#1')}
                    title="Zoom anteprima"
                    aria-label={`Zoom ${securityFile.name}`}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-amber-500 dark:hover:bg-amber-950/60 dark:hover:text-amber-300"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setSecurityFile(null);
                      setSecurityBytes(null);
                      setSecurityInfo(null);
                      setSecurityResult(null);
                      setUserPassword('');
                      setOwnerPassword('');
                      setUnlockPassword('');
                      setErrorMessage(null);
                    }}
                    title="Elimina PDF"
                    aria-label={`Elimina ${securityFile.name}`}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-red-800 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="min-w-0 space-y-5">
              {securityInfo.permissionsSummary.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200">
                  <span className="font-semibold">Restrizioni rilevate: </span>
                  {securityInfo.permissionsSummary.join(' · ')}
                </div>
              )}

              {/* Switch Blocca / Sblocca */}
              <div
                role="tablist"
                aria-label="Modalità Sicurezza PDF"
                className="flex w-full flex-col gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-900 sm:inline-flex sm:w-auto sm:flex-row sm:gap-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={securityMode === 'lock'}
                  disabled={isBusy || securityInfo.needsOpenPassword}
                  onClick={() => {
                    setSecurityMode('lock');
                    setSecurityResult(null);
                    setErrorMessage(null);
                  }}
                  title={
                    securityInfo.needsOpenPassword
                      ? 'Sblocca prima questo PDF protetto da password'
                      : 'Blocca e proteggi da scrittura'
                  }
                  className={`inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:px-3.5 sm:whitespace-nowrap ${
                    securityMode === 'lock'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">BLOCCA E PROTEGGI DA SCRITTURA</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={securityMode === 'unlock'}
                  disabled={isBusy}
                  onClick={() => {
                    setSecurityMode('unlock');
                    setSecurityResult(null);
                    setErrorMessage(null);
                  }}
                  className={`inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold uppercase tracking-wide transition-colors sm:px-3.5 sm:whitespace-nowrap ${
                    securityMode === 'unlock'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Unlock className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">SBLOCCA PDF</span>
                </button>
              </div>

              {securityMode === 'lock' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label
                          htmlFor="sec-user-pwd"
                          className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Password di apertura (opzionale)
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowLockPasswords((v) => !v)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          {showLockPasswords ? (
                            <EyeOff className="h-3 w-3" />
                          ) : (
                            <Eye className="h-3 w-3" />
                          )}
                          <span>{showLockPasswords ? 'NASCONDI' : 'MOSTRA'}</span>
                        </button>
                      </div>
                      <input
                        id="sec-user-pwd"
                        type={showLockPasswords ? 'text' : 'password'}
                        value={userPassword}
                        onChange={(e) => {
                          setUserPassword(e.target.value);
                          setSecurityResult(null);
                        }}
                        placeholder="Richiesta per aprire il file..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="sec-owner-pwd"
                        className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Password permessi / scrittura (opzionale)
                      </label>
                      <input
                        id="sec-owner-pwd"
                        type={showLockPasswords ? 'text' : 'password'}
                        value={ownerPassword}
                        onChange={(e) => {
                          setOwnerPassword(e.target.value);
                          setSecurityResult(null);
                        }}
                        placeholder="Se vuota viene generata in automatico..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  {/* Permessi scrittura & restrizioni */}
                  <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-900/70">
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <div>
                        <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Proteggi da scrittura e modifica (Sola lettura)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Impedisce la modifica dei testi, delle pagine e della struttura del PDF.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={protectWrite}
                        onChange={(e) => {
                          setProtectWrite(e.target.checked);
                          setSecurityResult(null);
                        }}
                        className="h-4 w-4 accent-amber-600"
                      />
                    </label>

                    <div className="grid grid-cols-1 gap-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-700/80 sm:grid-cols-3">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={allowPrinting}
                          onChange={(e) => {
                            setAllowPrinting(e.target.checked);
                            setSecurityResult(null);
                          }}
                          className="h-4 w-4 accent-amber-600"
                        />
                        <span>Consenti stampa</span>
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          disabled={!protectWrite}
                          checked={protectWrite ? allowCopying : true}
                          onChange={(e) => {
                            setAllowCopying(e.target.checked);
                            setSecurityResult(null);
                          }}
                          className="h-4 w-4 accent-amber-600 disabled:opacity-45"
                        />
                        <span>Consenti copia testo</span>
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          disabled={!protectWrite}
                          checked={protectWrite ? allowAnnotations : true}
                          onChange={(e) => {
                            setAllowAnnotations(e.target.checked);
                            setSecurityResult(null);
                          }}
                          className="h-4 w-4 accent-amber-600 disabled:opacity-45"
                        />
                        <span>Consenti commenti/moduli</span>
                      </label>
                    </div>
                  </div>

                  {securityResult && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                      <span className="min-w-0 break-words">
                        {securityResult.actionLabel}: <strong>{securityResult.filename}</strong> (
                        {formatBytes(securityResult.bytes.length)})
                        {securityResult.recordedInAccount
                          ? ' · Registrato nelle attività recenti dell’account.'
                          : ''}
                      </span>
                      <ServiceHandoffMenu
                        currentService="security"
                        disabled={isBusy}
                        directEditLabel="APRI IN EDITA.PDF"
                        onSelectTarget={(target) => {
                          const outFile = new File(
                            [new Uint8Array(securityResult.bytes)],
                            securityResult.filename,
                            { type: 'application/pdf' }
                          );
                          void onPassFileToService(target, outFile);
                        }}
                      />
                    </div>
                  )}

                  <div
                    className={
                      securityResult
                        ? 'grid w-full grid-cols-2 gap-1.5 sm:ml-auto sm:flex sm:w-auto sm:items-center sm:justify-end'
                        : 'flex w-full justify-end'
                    }
                  >
                    {securityResult ? (
                      <>
                        <WhatsAppSendControl
                          label="WHATSAPP"
                          className="w-full sm:w-auto"
                          disabled={isBusy}
                          onBeforeSend={() =>
                            tryConsumePersonalExport({
                              documentName: securityResult.filename,
                              actionLabel: 'PDF protetto pronto per il download',
                            })
                          }
                          getFile={async () => ({
                            blob: new Blob([new Uint8Array(securityResult.bytes)], {
                              type: 'application/pdf',
                            }),
                            filename: securityResult.filename,
                            skipDownloadFallback: false,
                          })}
                          onStatusChange={setWhatsAppStatus}
                        />
                        <button
                          type="button"
                          onClick={handleDownloadSecurityResult}
                          className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">SCARICA PDF</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRunSecurityLock}
                        className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {isBusy ? 'PROTEZIONE...' : 'PROTEGGI'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-900/70">
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {securityInfo.needsOpenPassword
                        ? 'Questo PDF richiede una password per essere aperto. Inseriscila qui sotto per generare una copia completamente sbloccata.'
                        : securityInfo.hasWriteProtection
                          ? 'Questo PDF ha restrizioni di sola lettura / scrittura attive. Puoi rimuoverle con un clic oppure inserire una eventuale password proprietario.'
                          : 'Questo documento non risulta cifrato: puoi comunque rigenerare una copia pulita priva di qualsiasi vincolo.'}
                    </p>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label
                          htmlFor="sec-unlock-pwd"
                          className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          {securityInfo.needsOpenPassword
                            ? 'Password del PDF (obbligatoria)'
                            : 'Password del PDF (opzionale)'}
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowUnlockPassword((v) => !v)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          {showUnlockPassword ? (
                            <EyeOff className="h-3 w-3" />
                          ) : (
                            <Eye className="h-3 w-3" />
                          )}
                          <span>{showUnlockPassword ? 'NASCONDI' : 'MOSTRA'}</span>
                        </button>
                      </div>
                      <input
                        id="sec-unlock-pwd"
                        type={showUnlockPassword ? 'text' : 'password'}
                        value={unlockPassword}
                        onChange={(e) => {
                          setUnlockPassword(e.target.value);
                          setSecurityResult(null);
                        }}
                        placeholder={
                          securityInfo.needsOpenPassword
                            ? 'Inserisci la password per sbloccare...'
                            : 'Lascia vuoto se il file si apre già...'
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  {securityResult && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                      <span className="min-w-0 break-words">
                        {securityResult.actionLabel}: <strong>{securityResult.filename}</strong> (
                        {formatBytes(securityResult.bytes.length)})
                        {securityResult.recordedInAccount
                          ? ' · Registrato nelle attività recenti dell’account.'
                          : ''}
                      </span>
                      <ServiceHandoffMenu
                        currentService="security"
                        disabled={isBusy}
                        directEditLabel="APRI IN EDITA.PDF"
                        onSelectTarget={(target) => {
                          const outFile = new File(
                            [new Uint8Array(securityResult.bytes)],
                            securityResult.filename,
                            { type: 'application/pdf' }
                          );
                          void onPassFileToService(target, outFile);
                        }}
                      />
                    </div>
                  )}

                  <div
                    className={
                      securityResult
                        ? 'grid w-full grid-cols-2 gap-1.5 sm:ml-auto sm:flex sm:w-auto sm:items-center sm:justify-end'
                        : 'flex w-full justify-end'
                    }
                  >
                    {securityResult ? (
                      <>
                        <WhatsAppSendControl
                          label="WHATSAPP"
                          className="w-full sm:w-auto"
                          disabled={isBusy}
                          onBeforeSend={() =>
                            tryConsumePersonalExport({
                              documentName: securityResult.filename,
                              actionLabel: 'PDF sbloccato pronto per il download',
                            })
                          }
                          getFile={async () => ({
                            blob: new Blob([new Uint8Array(securityResult.bytes)], {
                              type: 'application/pdf',
                            }),
                            filename: securityResult.filename,
                            skipDownloadFallback: false,
                          })}
                          onStatusChange={setWhatsAppStatus}
                        />
                        <button
                          type="button"
                          onClick={handleDownloadSecurityResult}
                          className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">SCARICA PDF</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRunSecurityUnlock}
                        className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 text-[11px] font-semibold uppercase tracking-wide text-white transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto whitespace-nowrap ${meta.primaryBtnClass}`}
                      >
                        <Unlock className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {isBusy ? 'SBLOCCO...' : 'SBLOCCA'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}
              </div>
            </div>
            );
          })()}

          {isBusy && progressText && (
            <div
              role="status"
              aria-live="polite"
              className={`mt-4 rounded-lg border px-4 py-3 ${progressStyle.boxClass}`}
            >
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
                <span className={`inline-flex items-center gap-2 ${progressStyle.labelClass}`}>
                  <span className={`h-2 w-2 animate-pulse rounded-full ${progressStyle.dotClass}`} />
                  <span>{progressText}</span>
                </span>
                {progressPercent !== null && (
                  <span className={`font-mono text-[11px] font-semibold tabular-nums ${progressStyle.labelClass}`}>
                    {progressPercent}%
                  </span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/80">
                {progressPercent !== null ? (
                  <div
                    className={`h-full rounded-full transition-all duration-300 ease-out ${progressStyle.barClass}`}
                    style={{ width: `${Math.min(100, Math.max(8, progressPercent))}%` }}
                  />
                ) : (
                  <div className={`h-full w-2/5 rounded-full animate-hipdf-progress ${progressStyle.barClass}`} />
                )}
              </div>
            </div>
          )}

          {whatsAppStatus && (
            <div
              role={whatsAppStatus.kind === 'error' ? 'alert' : 'status'}
              className={`mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium ${
                whatsAppStatus.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200'
              }`}
            >
              {whatsAppStatus.text}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
            >
              {errorMessage}
            </div>
          )}
        </div>
      )}
      <OutputPreviewModal
        file={previewFile}
        onBeforeDownload={() =>
          tryConsumePersonalExport({
            documentName: previewFile?.filename,
            actionLabel: previewActivityMeta?.actionLabel,
          })
        }
        onClose={() => {
          setPreviewFile(null);
          setPreviewActivityMeta(null);
        }}
        onDownloaded={async (downloaded) => {
          if (!previewActivityMeta) return;
          if (previewActivityMeta.serviceId === 'compress' && compressRecorded) return;
          try {
            await recordActivity({
              ...previewActivityMeta,
              fileName: downloaded.filename,
              outputSizeBytes: downloaded.blob.size,
              fileBlob: downloaded.blob,
            });
            if (previewActivityMeta.serviceId === 'compress') {
              setCompressRecorded(true);
            }
          } catch (err) {
            console.error('Registrazione attività anteprima non riuscita:', err);
          }
        }}
      />
      <OutputPreviewModal
        file={inputZoomPreview?.file ?? null}
        mode="input"
        badgeLabel={inputZoomPreview?.badgeLabel}
        onClose={() => setInputZoomPreview(null)}
      />
      <MergeItemZoomModal
        item={mergeZoomItem}
        positionIndex={mergeZoomIndex}
        onClose={() => setMergeZoomItemId(null)}
        onRotate={rotateMergeItem}
        onDuplicate={duplicateMergeItem}
        onRemove={removeMergeItem}
      />
    </main>
  );
};

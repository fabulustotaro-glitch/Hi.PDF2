import type { PdfSecurityInspection } from '../utils/pdfSecurity';
import type {
  CompressionProfile,
  CompressPdfResult,
  ConvertFilesResult,
  PdfQueueItem,
} from '../utils/suiteTools';

export type SuiteServiceId = 'edit' | 'templates' | 'merge' | 'compress' | 'convert' | 'security';
export type ToolServiceId = Exclude<SuiteServiceId, 'edit' | 'templates'>;

export const SERVICE_LABELS: Record<SuiteServiceId, string> = {
  edit: 'Edita.PDF',
  templates: 'Modelli.PDF',
  merge: 'Unisci.PDF',
  compress: 'Comprimi.PDF',
  convert: 'Converti.PDF',
  security: 'Sicurezza.PDF',
};

export interface SharedSessionPdfItem {
  id: string;
  filename: string;
  pageCount: number;
  bytesLength: number;
  editsCount: number;
}

export type ConvertDirection = 'from-pdf' | 'to-pdf';
export type ConvertPresetId =
  | 'pdf-to-png'
  | 'pdf-to-jpeg'
  | 'pdf-to-webp'
  | 'pdf-to-docx'
  | 'pdf-to-html'
  | 'pdf-to-txt'
  | 'images-to-pdf'
  | 'png-to-pdf'
  | 'jpeg-to-pdf'
  | 'webp-to-pdf'
  | 'txt-to-pdf'
  | 'html-to-pdf';

export interface MergeResultSummary {
  blob: Blob;
  filename: string;
  bytesLength: number;
  pageCount: number;
  inputCount: number;
  recordedInAccount: boolean;
}

export interface MergeWorkspaceState {
  queue: PdfQueueItem[];
  result: MergeResultSummary | null;
}

export interface CompressWorkspaceState {
  file: PdfQueueItem | null;
  profile: CompressionProfile;
  result: CompressPdfResult | null;
  recorded: boolean;
}

export interface ConvertWorkspaceState {
  presetId: ConvertPresetId;
  files: File[];
  sourceKind: 'pdf' | 'images' | 'text' | null;
  result: (ConvertFilesResult & { recordedInAccount?: boolean }) | null;
}

export interface SecurityResultSummary {
  bytes: Uint8Array;
  filename: string;
  actionLabel: string;
  recordedInAccount?: boolean;
}

export interface SecurityWorkspaceState {
  file: File | null;
  bytes: Uint8Array | null;
  info: PdfSecurityInspection | null;
  mode: 'lock' | 'unlock';
  userPassword: string;
  ownerPassword: string;
  unlockPassword: string;
  protectWrite: boolean;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowAnnotations: boolean;
  result: SecurityResultSummary | null;
}

export interface SuiteWorkspacesState {
  merge: MergeWorkspaceState;
  compress: CompressWorkspaceState;
  convert: ConvertWorkspaceState;
  security: SecurityWorkspaceState;
}

export function createInitialSuiteWorkspacesState(): SuiteWorkspacesState {
  return {
    merge: {
      queue: [],
      result: null,
    },
    compress: {
      file: null,
      profile: 'balanced',
      result: null,
      recorded: false,
    },
    convert: {
      presetId: 'pdf-to-png',
      files: [],
      sourceKind: null,
      result: null,
    },
    security: {
      file: null,
      bytes: null,
      info: null,
      mode: 'lock',
      userPassword: '',
      ownerPassword: '',
      unlockPassword: '',
      protectWrite: true,
      allowPrinting: true,
      allowCopying: false,
      allowAnnotations: false,
      result: null,
    },
  };
}

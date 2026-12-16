import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

if (typeof window !== 'undefined' && typeof pdfWorkerUrl === 'string') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

function getPdfJsAssetDirUrl(subpath: 'wasm/' | 'iccs/' | 'cmaps/' | 'standard_fonts/'): string {
  if (typeof window !== 'undefined' && window.location) {
    const rawBase = import.meta.env.BASE_URL || '/';
    const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
    const rootUrl = new URL(normalizedBase, window.location.origin);
    return new URL(`pdfjs/${subpath}`, rootUrl).href;
  }
  return `/pdfjs/${subpath}`;
}

/**
 * Restituisce i parametri completi per pdfjsLib.getDocument abilitando tutti i decoder
 * necessari per immagini JPEG2000 (OpenJPEG), JBIG2/CCITT (JBIG2 WASM), profili ICC/CMYK (QCMS),
 * CMap CJK e font standard, così ogni pagina e immagine viene decodificata fedelmente.
 */
export function buildPdfJsDocumentParams(
  params: DocumentInitParameters
): DocumentInitParameters {
  const isBrowser = typeof window !== 'undefined';
  return {
    ...params,
    ...(isBrowser
      ? {
          wasmUrl: getPdfJsAssetDirUrl('wasm/'),
          iccUrl: getPdfJsAssetDirUrl('iccs/'),
          cMapUrl: getPdfJsAssetDirUrl('cmaps/'),
          cMapPacked: true,
          standardFontDataUrl: getPdfJsAssetDirUrl('standard_fonts/'),
          useWasm: true,
          useWorkerFetch: true,
          enableXfa: true,
        }
      : {}),
  };
}

/**
 * Calcola una scala di rendering sicura entro i limiti di memoria del canvas browser,
 * prevenendo canvas bianchi su PDF scansionati ad altissima risoluzione o grande formato.
 */
export function computeSafePreviewScale(
  pageWidthPt: number,
  pageHeightPt: number,
  desiredScale: number,
  isCompactViewport = false
): number {
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const maxDim = isCompactViewport ? 4096 : 8192;
  const maxPixels = isCompactViewport ? 12_000_000 : 32_000_000;
  const dimScale = Math.min(maxDim / safeW, maxDim / safeH);
  const areaScale = Math.sqrt(maxPixels / (safeW * safeH));
  return Math.max(0.15, Math.min(desiredScale, dimScale, areaScale));
}

export function isRenderingCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: string }).name) : '';
  const msg = err instanceof Error ? err.message : '';
  return name === 'RenderingCancelledException' || /cancelled/i.test(msg);
}

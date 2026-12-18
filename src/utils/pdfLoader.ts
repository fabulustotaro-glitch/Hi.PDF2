import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { FontFamilyKind, PdfImageRegion, PdfPageModel, TextBlock, TextBlockOrientation } from '../types/pdf';
import {
  normalizePdfFontName,
  registerDocumentPdfFontFamily,
  registerPdfFontBinary,
  registerPdfFontGlyphMap,
} from './fontStyle';
import {
  pdfJsImageDataToCanvas,
  renderOrientedPdfImageToDataUrl,
} from './pdfImageExtractor';
import { buildPdfJsDocumentParams } from './pdfjsConfig';
import {
  buildTextOnlyPdfBytes,
  buildTextlessPdfBytes,
  type PdfImageRedactionZone,
} from './pdfStreamRedactor';

if (typeof pdfWorkerUrl === 'string' && pdfWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export function generateId(prefix = 'blk'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

// Metadati interni per coordinare ordine di disegno (Z-order nativo vs immagini), testo invisibile (3 Tr / 7 Tr)
// e orientamento di testi CAD ruotati senza alterare le interfacce pubbliche in src/types/pdf.ts.
const blockStreamOpIndexMap = new Map<string, number>();
const imageStreamOpIndexMap = new Map<string, number>();
const invisibleTrBlockIds = new Set<string>();
const blockOrientationMetaMap = new Map<
  string,
  { ux: number; uy: number; dxFromBoxX: number; dyFromBoxY: number }
>();
export type DeferredVectorPathCmd =
  | { op: 'M' | 'L'; x: number; y: number }
  | { op: 'C'; cp1x: number; cp1y: number; cp2x: number; cp2y: number; x: number; y: number }
  | { op: 'Q'; cpx: number; cpy: number; x: number; y: number }
  | { op: 'Z' };

export interface DeferredVectorSubpathDraw {
  cmds: DeferredVectorPathCmd[];
  isFill: boolean;
  isStroke: boolean;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
}

interface DeferredVectorLineParams {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  mode: 'fill' | 'stroke' | 'path';
  color: string;
  strokeWidth?: number;
  segments?: Array<[number, number, number, number]>;
  fillRects?: Array<[number, number, number, number]>;
  dashArray?: number[];
  dashPhase?: number;
  subpaths?: DeferredVectorSubpathDraw[];
}
const deferredVectorLineParamsMap = new Map<string, DeferredVectorLineParams>();
const imageMaskFillColorMap = new Map<string, string>();

export function clearPdfStreamLayerMetadata(): void {
  blockStreamOpIndexMap.clear();
  imageStreamOpIndexMap.clear();
  invisibleTrBlockIds.clear();
  blockOrientationMetaMap.clear();
  deferredVectorLineParamsMap.clear();
  imageMaskFillColorMap.clear();
}

export function getImageMaskFillColor(imageId: string): string | undefined {
  return imageMaskFillColorMap.get(imageId);
}

export function renderDeferredVectorLineDataUrl(imageId: string): {
  imageDataUrl?: string;
  pixelWidth: number;
  pixelHeight: number;
} | null {
  const params = deferredVectorLineParamsMap.get(imageId);
  if (!params) return null;
  deferredVectorLineParamsMap.delete(imageId);
  return renderVectorLineDataUrl(params);
}

export function getBlockOrientationMeta(
  blockId: string
): TextBlockOrientation | undefined {
  return blockOrientationMetaMap.get(blockId);
}

export function getEffectiveBlockOrientation(
  block: Pick<TextBlock, 'id' | 'orientation'>
): TextBlockOrientation | undefined {
  return block.orientation ?? blockOrientationMetaMap.get(block.id);
}

export function registerBlockOrientationMeta(
  blockId: string,
  meta: TextBlockOrientation
): void {
  blockOrientationMetaMap.set(blockId, { ...meta });
}

export function rotateBlockOrientationMeta90CW(
  blockId: string,
  oldBoxHeight: number
): void {
  const cur = blockOrientationMetaMap.get(blockId);
  if (!cur) return;
  const nextUx = Number((-cur.uy).toFixed(4));
  const nextUy = Number(cur.ux.toFixed(4));
  blockOrientationMetaMap.set(blockId, {
    ux: nextUx,
    uy: nextUy,
    dxFromBoxX: oldBoxHeight - cur.dyFromBoxY,
    dyFromBoxY: cur.dxFromBoxX,
  });
}

export function rotateBlockOrientation90CWOnBlock(
  block: Pick<TextBlock, 'id' | 'y' | 'baselineY' | 'fontSize' | 'exactFontSize' | 'orientation'>,
  oldBoxHeight: number
): TextBlockOrientation {
  const effFont = block.exactFontSize ?? block.fontSize;
  const fallbackDy =
    typeof block.baselineY === 'number' && Number.isFinite(block.baselineY)
      ? Math.max(0, Math.min(oldBoxHeight, block.baselineY - block.y))
      : Math.min(oldBoxHeight, effFont * 0.82);
  const cur = getEffectiveBlockOrientation(block) ?? {
    ux: 1,
    uy: 0,
    dxFromBoxX: 0,
    dyFromBoxY: fallbackDy,
  };
  const nextUx = Number((-cur.uy).toFixed(4));
  const nextUy = Number(cur.ux.toFixed(4));
  const rotated: TextBlockOrientation = {
    ux: Math.abs(nextUx) < 1e-4 ? 0 : nextUx,
    uy: Math.abs(nextUy) < 1e-4 ? 0 : nextUy,
    dxFromBoxX: Number((oldBoxHeight - cur.dyFromBoxY).toFixed(3)),
    dyFromBoxY: Number(cur.dxFromBoxX.toFixed(3)),
  };
  blockOrientationMetaMap.set(block.id, rotated);
  return rotated;
}

export function rescaleBlockOrientationForBounds(
  prevBlock: TextBlock,
  newWidth: number,
  newHeight: number,
  newFontSize: number
): TextBlockOrientation | undefined {
  const orient = getEffectiveBlockOrientation(prevBlock);
  if (!orient) return undefined;
  const oldW = Math.max(0.5, prevBlock.width);
  const oldH = Math.max(0.5, prevBlock.height);
  const oldFont = Math.max(0.5, prevBlock.exactFontSize ?? prevBlock.fontSize);
  const sizeRatio = newFontSize > 0.5 ? newFontSize / oldFont : 1;

  let nextDx: number;
  if (orient.ux < -0.1) {
    const fromRight = Math.max(0, oldW - orient.dxFromBoxX);
    nextDx = Math.max(0, newWidth - fromRight * sizeRatio);
  } else if (Math.abs(orient.ux) <= 0.1 && orient.uy > 0.1) {
    const fromRight = Math.max(0, oldW - orient.dxFromBoxX);
    nextDx = Math.max(0, newWidth - fromRight * sizeRatio);
  } else {
    nextDx = Math.min(newWidth, Math.max(0, orient.dxFromBoxX * sizeRatio));
  }

  let nextDy: number;
  if (orient.uy < -0.1) {
    const fromBottom = Math.max(0, oldH - orient.dyFromBoxY);
    nextDy = Math.max(0, newHeight - fromBottom * sizeRatio);
  } else if (Math.abs(orient.uy) <= 0.1 && orient.ux < -0.1) {
    const fromBottom = Math.max(0, oldH - orient.dyFromBoxY);
    nextDy = Math.max(0, newHeight - fromBottom * sizeRatio);
  } else {
    nextDy = Math.min(newHeight, Math.max(0, orient.dyFromBoxY * sizeRatio));
  }

  const updated: TextBlockOrientation = {
    ux: orient.ux,
    uy: orient.uy,
    dxFromBoxX: Number(nextDx.toFixed(3)),
    dyFromBoxY: Number(nextDy.toFixed(3)),
  };
  blockOrientationMetaMap.set(prevBlock.id, updated);
  return updated;
}

export function isBlockInvisibleRenderingMode(blockId: string): boolean {
  return invisibleTrBlockIds.has(blockId);
}

export function isBlockDrawnBeforeImage(blockId: string, imageId: string): boolean {
  const bIdx = blockStreamOpIndexMap.get(blockId);
  const iIdx = imageStreamOpIndexMap.get(imageId);
  return bIdx !== undefined && iIdx !== undefined && bIdx < iIdx;
}

export function getPageTextRenderingMeta(blockId: string): {
  opIndex?: number;
  isInvisibleTr: boolean;
} {
  return {
    opIndex: blockStreamOpIndexMap.get(blockId),
    isInvisibleTr: invisibleTrBlockIds.has(blockId),
  };
}

let sharedMeasureCanvas: HTMLCanvasElement | null = null;
let sharedMeasureCtx: CanvasRenderingContext2D | null = null;

function getSharedMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedMeasureCtx) {
    sharedMeasureCanvas = document.createElement('canvas');
    sharedMeasureCtx = sharedMeasureCanvas.getContext('2d');
  }
  return sharedMeasureCtx;
}

interface PdfJsFontObj {
  name?: string;
  loadedName?: string;
  data?: Uint8Array | null;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  isSerifFont?: boolean;
  isMonospace?: boolean;
  missingFile?: boolean;
  disableFontFace?: boolean;
  isType3Font?: boolean;
  fallbackName?: string;
  cssFontInfo?: { fontFamily?: string; fontWeight?: string; italicAngle?: string };
  systemFontInfo?: { css?: string; baseFontName?: string; loadedName?: string };
}

function resolveFontProps(
  fontName: string,
  styles: Record<string, { fontFamily?: string }> | undefined,
  fontObj: PdfJsFontObj | null
): {
  fontFamily: FontFamilyKind;
  isBold: boolean;
  isItalic: boolean;
  pdfFontName?: string;
  pdfLoadedName?: string;
  pdfFallbackName?: string;
  pdfCssWeight: number;
  pdfCssStyle: 'normal' | 'italic';
  pdfBaseFontName?: string;
  pdfSystemCss?: string;
  pdfSystemLoadedName?: string;
  originalFontLabel?: string;
  hasEmbeddedFontFace: boolean;
} {
  const styleObj = styles?.[fontName];
  const rawPdfName =
    fontObj?.name || fontObj?.systemFontInfo?.baseFontName || fontObj?.cssFontInfo?.fontFamily || '';
  const cleanLabel = rawPdfName.replace(/^[A-Z]{6}\+/, '').trim();
  const normalized = normalizePdfFontName(cleanLabel);
  const combined = `${fontName} ${cleanLabel} ${fontObj?.fallbackName ?? ''} ${styleObj?.fontFamily ?? ''} ${fontObj?.cssFontInfo?.fontFamily ?? ''}`.toLowerCase();

  const combinedNoSansSerif = combined.replace(/sans[-\s]?serif/g, ' ');
  let fontFamily: FontFamilyKind = 'sans';
  if (
    fontObj?.isMonospace ||
    normalized.detectedKind === 'mono' ||
    /(?:mono|courier|consola|menlo|monaco|inconsolata|jetbrains|fira\s?code|ocr[- ]?[ab]|cmtt|lmtt)/.test(
      combined
    )
  ) {
    fontFamily = 'mono';
  } else if (normalized.detectedKind === 'sans') {
    fontFamily = 'sans';
  } else if (
    fontObj?.isSerifFont ||
    normalized.detectedKind === 'serif' ||
    /(?:serif|times|georgia|garamond|palatino|cambria|caladea|baskerville|bodoni|charter|minion|caslon|book antiqua|cmr|cmbx|cmti|lmroman)/.test(
      combinedNoSansSerif
    )
  ) {
    fontFamily = 'serif';
  }

  const cssWeightNum = parseInt(String(fontObj?.cssFontInfo?.fontWeight ?? ''), 10);
  const cssItalicAngle = parseFloat(String(fontObj?.cssFontInfo?.italicAngle ?? '0'));

  const isBold = Boolean(
    fontObj?.bold ||
      fontObj?.black ||
      normalized.detectedBold ||
      (!Number.isNaN(cssWeightNum) && cssWeightNum >= 600) ||
      /(?:bold|black|heavy|semibold|demibold|demi|extrabold|ultrabold|[-_,](?:bd|b)(?:$|[-_,0-9]))/.test(
        combined
      )
  );

  const isItalic = Boolean(
    fontObj?.italic ||
      normalized.detectedItalic ||
      (!Number.isNaN(cssItalicAngle) && Math.abs(cssItalicAngle) >= 2) ||
      /(?:italic|oblique|slant|[-_,](?:it|obl)(?:$|[-_,0-9]))/.test(combined)
  );

  // Esatti modificatori CSS usati da PDF.js CanvasGraphics (fontObj.black / bold / italic)
  const pdfCssWeight =
    !Number.isNaN(cssWeightNum) && cssWeightNum > 0
      ? cssWeightNum
      : fontObj
        ? fontObj.black
          ? 900
          : fontObj.bold
            ? 700
            : 400
        : isBold
          ? 700
          : 400;

  const pdfCssStyle: 'normal' | 'italic' =
    !Number.isNaN(cssItalicAngle) && Math.abs(cssItalicAngle) >= 2
      ? 'italic'
      : fontObj
        ? fontObj.italic
          ? 'italic'
          : 'normal'
        : isItalic
          ? 'italic'
          : 'normal';

  const hasEmbeddedFontFace = Boolean(
    fontObj &&
      !fontObj.missingFile &&
      !fontObj.disableFontFace &&
      !fontObj.isType3Font &&
      (fontObj.loadedName || fontObj.cssFontInfo?.fontFamily)
  );

  // PDF.js registra il FontFace con cssFontInfo.fontFamily se presente, altrimenti con loadedName
  const cssInfoFamily = fontObj?.cssFontInfo?.fontFamily?.replace(/^["']|["']$/g, '').trim();
  const pdfLoadedName = fontObj?.loadedName || undefined;
  const pdfSystemLoadedName = fontObj?.systemFontInfo?.loadedName || undefined;
  const pdfFallbackName = fontObj?.fallbackName || styleObj?.fontFamily || undefined;
  const pdfFontName = cssInfoFamily || pdfLoadedName || fontName || undefined;
  const pdfBaseFontName = cleanLabel || undefined;
  const pdfSystemCss = fontObj?.systemFontInfo?.css || undefined;
  const originalFontLabel =
    normalized.displayName ||
    cleanLabel ||
    fontObj?.cssFontInfo?.fontFamily ||
    (fontFamily === 'serif' ? 'Times New Roman' : fontFamily === 'mono' ? 'Courier New' : 'Helvetica');

  const familyBucketBase = pdfBaseFontName || normalized.displayName || cleanLabel;
  if (familyBucketBase) {
    if (hasEmbeddedFontFace && pdfFontName) {
      registerDocumentPdfFontFamily(familyBucketBase, pdfCssWeight, pdfCssStyle, pdfFontName);
    }
    if (hasEmbeddedFontFace && pdfLoadedName) {
      registerDocumentPdfFontFamily(familyBucketBase, pdfCssWeight, pdfCssStyle, pdfLoadedName);
    }
    if (pdfSystemLoadedName) {
      registerDocumentPdfFontFamily(familyBucketBase, pdfCssWeight, pdfCssStyle, pdfSystemLoadedName);
    }
  }

  if (fontObj?.data && fontObj.data.byteLength >= 64 && !fontObj.isType3Font && !fontObj.missingFile) {
    registerPdfFontBinary(
      [pdfLoadedName, fontName, pdfSystemLoadedName, pdfFontName],
      fontObj.data,
      {
        baseName: familyBucketBase || undefined,
        weight: pdfCssWeight,
        style: pdfCssStyle,
        isBold,
        isItalic,
      }
    );
  }

  return {
    fontFamily,
    isBold,
    isItalic,
    pdfFontName,
    pdfLoadedName,
    pdfFallbackName,
    pdfCssWeight,
    pdfCssStyle,
    pdfBaseFontName,
    pdfSystemCss,
    pdfSystemLoadedName,
    originalFontLabel,
    hasEmbeddedFontFace,
  };
}

export async function hydratePdfJsPageFontBinaries(
  page: pdfjsLib.PDFPageProxy
): Promise<void> {
  try {
    const opList = await page.getOperatorList();
    if (!opList || !Array.isArray(opList.fnArray)) return;
    const OPS = pdfjsLib.OPS;
    const seenFontKeys = new Set<string>();
    let currentFontNames: string[] = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i] as unknown[];
      if (fn === OPS.setFont) {
        const fontKey = typeof args?.[0] === 'string' ? args[0] : '';
        if (!fontKey) {
          currentFontNames = [];
          continue;
        }
        let fObj: PdfJsFontObj | null = null;
        if (page.commonObjs.has(fontKey)) {
          try {
            fObj = page.commonObjs.get(fontKey) as PdfJsFontObj;
          } catch {
            fObj = null;
          }
        }
        const names = new Set<string>();
        if (fObj?.loadedName) names.add(fObj.loadedName);
        names.add(fontKey);
        if (fObj?.systemFontInfo?.loadedName) names.add(fObj.systemFontInfo.loadedName);
        const cssFam = fObj?.cssFontInfo?.fontFamily?.replace(/^["']|["']$/g, '').trim();
        if (cssFam) names.add(cssFam);
        currentFontNames = Array.from(names);

        if (!seenFontKeys.has(fontKey)) {
          seenFontKeys.add(fontKey);
          if (fObj) {
            resolveFontProps(fontKey, undefined, fObj);
          }
        }
      } else if (
        currentFontNames.length > 0 &&
        (fn === OPS.showText ||
          fn === OPS.showSpacedText ||
          fn === OPS.nextLineShowText ||
          fn === OPS.nextLineSetSpacingShowText)
      ) {
        const glyphs =
          fn === OPS.nextLineSetSpacingShowText ? args?.[2] : args?.[0];
        if (Array.isArray(glyphs)) {
          for (const g of glyphs) {
            if (!g || typeof g !== 'object') continue;
            const glyph = g as { fontChar?: unknown; unicode?: unknown; isInFont?: unknown };
            if (glyph.isInFont === false) continue;
            const unicode = typeof glyph.unicode === 'string' ? glyph.unicode : '';
            const fontChar = typeof glyph.fontChar === 'string' ? glyph.fontChar : '';
            if (!unicode || !fontChar || /^\s+$/.test(unicode)) continue;
            for (const fName of currentFontNames) {
              registerPdfFontGlyphMap(fName, unicode, fontChar);
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
}

interface RawSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  baseX: number;
  baselineY: number;
  fontSize: number;
  fontScaleX?: number;
  isRotated: boolean;
  ux: number;
  uy: number;
  alongStart: number;
  alongEnd: number;
  perpCoord: number;
  hadExplicitSpaceBefore?: boolean;
  fontFamily: FontFamilyKind;
  isBold: boolean;
  isItalic: boolean;
  pdfFontName?: string;
  pdfLoadedName?: string;
  pdfFallbackName?: string;
  pdfCssWeight: number;
  pdfCssStyle: 'normal' | 'italic';
  pdfBaseFontName?: string;
  pdfSystemCss?: string;
  pdfSystemLoadedName?: string;
  originalFontLabel?: string;
  hasEmbeddedFontFace: boolean;
  opIndex?: number;
  isInvisibleTr?: boolean;
}

interface VerticalSeparator {
  x: number;
  y0: number;
  y1: number;
}

interface HorizontalSeparator {
  y: number;
  x0: number;
  x1: number;
}

interface VectorSeparators {
  vertical: VerticalSeparator[];
  horizontal: HorizontalSeparator[];
}

interface TextOpRecord {
  vx: number;
  vy: number;
  ux: number;
  uy: number;
  opIndex: number;
  trMode: number;
  isInvisible: boolean;
}

function isNearWhiteCssColor(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim().toLowerCase();
  if (s === '#ffffff' || s === '#fff') return true;
  if (/^#[0-9a-f]{6}$/.test(s)) {
    const r = parseInt(s.slice(1, 3), 16);
    const g = parseInt(s.slice(3, 5), 16);
    const b = parseInt(s.slice(5, 7), 16);
    return r >= 248 && g >= 248 && b >= 248;
  }
  return false;
}

function lowerBoundBy<T>(arr: T[], target: number, getter: (item: T) => number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (getter(arr[mid]) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function hasVerticalSeparatorInBand(
  separators: VectorSeparators,
  x0: number,
  x1: number,
  y0: number,
  y1: number
): boolean {
  const verts = separators.vertical;
  if (verts.length === 0 || x1 < x0 || y1 < y0) return false;
  const start = lowerBoundBy(verts, x0, (v) => v.x);
  for (let i = start; i < verts.length; i++) {
    const v = verts[i];
    if (v.x > x1) break;
    if (v.y1 >= y0 && v.y0 <= y1) {
      return true;
    }
  }
  return false;
}

function hasHorizontalSeparatorInBand(
  separators: VectorSeparators,
  y0: number,
  y1: number,
  x0: number,
  x1: number
): boolean {
  const horiz = separators.horizontal;
  if (horiz.length === 0 || y1 < y0 || x1 < x0) return false;
  const start = lowerBoundBy(horiz, y0, (h) => h.y);
  for (let i = start; i < horiz.length; i++) {
    const h = horiz[i];
    if (h.y > y1) break;
    if (h.x1 >= x0 && h.x0 <= x1) {
      return true;
    }
  }
  return false;
}

function segmentsCross2D(
  ax0: number,
  ay0: number,
  ax1: number,
  ay1: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number
): boolean {
  const dxa = ax1 - ax0;
  const dya = ay1 - ay0;
  const dxb = bx1 - bx0;
  const dyb = by1 - by0;
  const denom = dxa * dyb - dya * dxb;
  if (Math.abs(denom) < 1e-6) return false;
  const t = ((bx0 - ax0) * dyb - (by0 - ay0) * dxb) / denom;
  const u = ((bx0 - ax0) * dya - (by0 - ay0) * dxa) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function hasAnySeparatorCrossingSegment(
  separators: VectorSeparators,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const minX = Math.min(x0, x1) - 1;
  const maxX = Math.max(x0, x1) + 1;
  const minY = Math.min(y0, y1) - 1;
  const maxY = Math.max(y0, y1) + 1;

  const vStart = lowerBoundBy(separators.vertical, minX, (v) => v.x);
  for (let i = vStart; i < separators.vertical.length; i++) {
    const v = separators.vertical[i];
    if (v.x > maxX) break;
    if (v.y1 >= minY && v.y0 <= maxY && segmentsCross2D(x0, y0, x1, y1, v.x, v.y0, v.x, v.y1)) {
      return true;
    }
  }

  const hStart = lowerBoundBy(separators.horizontal, minY, (h) => h.y);
  for (let i = hStart; i < separators.horizontal.length; i++) {
    const h = separators.horizontal[i];
    if (h.y > maxY) break;
    if (h.x1 >= minX && h.x0 <= maxX && segmentsCross2D(x0, y0, x1, y1, h.x0, h.y, h.x1, h.y)) {
      return true;
    }
  }
  return false;
}

function extractVectorSeparatorsAndTextOrder(
  opList: { fnArray: number[]; argsArray: unknown[] } | null,
  viewport: { width: number; height: number; transform: number[] }
): { separators: VectorSeparators; textOps: TextOpRecord[] } {
  const vertical: VerticalSeparator[] = [];
  const horizontal: HorizontalSeparator[] = [];
  const textOps: TextOpRecord[] = [];
  if (!opList || !Array.isArray(opList.fnArray)) {
    return { separators: { vertical, horizontal }, textOps };
  }

  const OPS = pdfjsLib.OPS;
  const DRAW_MOVE_TO = 0;
  const DRAW_LINE_TO = 1;
  const DRAW_CURVE_TO = 2;
  const DRAW_QUAD_TO = 3;
  const DRAW_CLOSE_PATH = 4;

  const STROKE_OPS = new Set<number>([
    OPS.stroke,
    OPS.closeStroke,
    OPS.fillStroke,
    OPS.eoFillStroke,
    OPS.closeFillStroke,
    OPS.closeEOFillStroke,
  ]);
  const FILL_OPS = new Set<number>([
    OPS.fill,
    OPS.eoFill,
    OPS.fillStroke,
    OPS.eoFillStroke,
    OPS.closeFillStroke,
    OPS.closeEOFillStroke,
  ]);

  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  let trMode = 0;
  let strokeColorTransparent = false;
  let fillColorTransparent = false;
  let strokeAlphaTransparent = false;
  let fillAlphaTransparent = false;
  let fillIsNearWhite = false;
  let textMatrix: number[] = [1, 0, 0, 1, 0, 0];
  let textX = 0;
  let textY = 0;
  let textLineX = 0;
  let textLineY = 0;
  let leading = 0;

  const stateStack: Array<{
    ctm: number[];
    trMode: number;
    strokeColorTransparent: boolean;
    fillColorTransparent: boolean;
    strokeAlphaTransparent: boolean;
    fillAlphaTransparent: boolean;
    fillIsNearWhite: boolean;
  }> = [];

  const isMatrixLike6 = (val: unknown): val is ArrayLike<number> =>
    Boolean(val && typeof val === 'object' && typeof (val as ArrayLike<number>).length === 'number' && (val as ArrayLike<number>).length >= 6);

  const pushSubpathBox = (
    minVx: number,
    minVy: number,
    maxVx: number,
    maxVy: number,
    isFill: boolean
  ) => {
    const bw = maxVx - minVx;
    const bh = maxVy - minVy;
    if (bw < 0.2 && bh < 0.2) return;
    if (isFill) {
      if (bw >= 8 && bh > 0 && bh <= 4.5) {
        horizontal.push({
          y: (minVy + maxVy) * 0.5,
          x0: Math.max(0, minVx),
          x1: Math.min(viewport.width, maxVx),
        });
      } else if (bh >= 6 && bw > 0 && bw <= 4.5) {
        vertical.push({
          x: (minVx + maxVx) * 0.5,
          y0: Math.max(0, minVy),
          y1: Math.min(viewport.height, maxVy),
        });
      } else if (
        !fillIsNearWhite &&
        bw >= 12 &&
        bh >= 8 &&
        !(bw >= viewport.width * 0.9 && bh >= viewport.height * 0.9)
      ) {
        // I bordi esterni di un riquadro/cella pieno fungono da separatori tra interno ed esterno
        const cx0 = Math.max(0, minVx);
        const cx1 = Math.min(viewport.width, maxVx);
        const cy0 = Math.max(0, minVy);
        const cy1 = Math.min(viewport.height, maxVy);
        vertical.push({ x: cx0, y0: cy0, y1: cy1 });
        vertical.push({ x: cx1, y0: cy0, y1: cy1 });
        horizontal.push({ y: cy0, x0: cx0, x1: cx1 });
        horizontal.push({ y: cy1, x0: cx0, x1: cx1 });
      }
    }
  };

  const recordTextOrigin = (opIndex: number) => {
    const combinedTm = pdfjsLib.Util.transform(ctm, textMatrix);
    const uxUser = combinedTm[4] + combinedTm[0] * textX + combinedTm[2] * textY;
    const uyUser = combinedTm[5] + combinedTm[1] * textX + combinedTm[3] * textY;
    const vx = viewport.transform[0] * uxUser + viewport.transform[2] * uyUser + viewport.transform[4];
    const vy = viewport.transform[1] * uxUser + viewport.transform[3] * uyUser + viewport.transform[5];
    const dirTransform = pdfjsLib.Util.transform(viewport.transform, combinedTm);
    const dirMag = Math.hypot(dirTransform[0], dirTransform[1]) || 1;
    const ux = dirTransform[0] / dirMag;
    const uy = dirTransform[1] / dirMag;
    const isInvisible =
      trMode === 3 ||
      trMode === 7 ||
      (trMode === 0 && (fillColorTransparent || fillAlphaTransparent)) ||
      (trMode === 1 && (strokeColorTransparent || strokeAlphaTransparent)) ||
      (trMode === 2 &&
        (fillColorTransparent || fillAlphaTransparent) &&
        (strokeColorTransparent || strokeAlphaTransparent));
    textOps.push({ vx, vy, ux, uy, opIndex, trMode, isInvisible });
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[];

    if (fn === OPS.save) {
      stateStack.push({
        ctm: [...ctm],
        trMode,
        strokeColorTransparent,
        fillColorTransparent,
        strokeAlphaTransparent,
        fillAlphaTransparent,
        fillIsNearWhite,
      });
    } else if (fn === OPS.restore) {
      const prev = stateStack.pop();
      if (prev) {
        ctm = prev.ctm;
        trMode = prev.trMode;
        strokeColorTransparent = prev.strokeColorTransparent;
        fillColorTransparent = prev.fillColorTransparent;
        strokeAlphaTransparent = prev.strokeAlphaTransparent;
        fillAlphaTransparent = prev.fillAlphaTransparent;
        fillIsNearWhite = prev.fillIsNearWhite;
      } else {
        ctm = [1, 0, 0, 1, 0, 0];
      }
    } else if (fn === OPS.transform && isMatrixLike6(args)) {
      ctm = pdfjsLib.Util.transform(ctm, Array.from(args).slice(0, 6));
    } else if (fn === OPS.paintFormXObjectBegin) {
      stateStack.push({
        ctm: [...ctm],
        trMode,
        strokeColorTransparent,
        fillColorTransparent,
        strokeAlphaTransparent,
        fillAlphaTransparent,
        fillIsNearWhite,
      });
      if (isMatrixLike6(args?.[0])) {
        ctm = pdfjsLib.Util.transform(ctm, Array.from(args[0]).slice(0, 6));
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      const prev = stateStack.pop();
      if (prev) {
        ctm = prev.ctm;
        trMode = prev.trMode;
        strokeColorTransparent = prev.strokeColorTransparent;
        fillColorTransparent = prev.fillColorTransparent;
        strokeAlphaTransparent = prev.strokeAlphaTransparent;
        fillAlphaTransparent = prev.fillAlphaTransparent;
        fillIsNearWhite = prev.fillIsNearWhite;
      } else {
        ctm = [1, 0, 0, 1, 0, 0];
      }
    } else if (fn === OPS.setStrokeTransparent) {
      strokeColorTransparent = true;
    } else if (fn === OPS.setFillTransparent) {
      fillColorTransparent = true;
    } else if (
      fn === OPS.setStrokeRGBColor ||
      fn === OPS.setStrokeGray ||
      fn === OPS.setStrokeCMYKColor ||
      fn === OPS.setStrokeColor ||
      fn === OPS.setStrokeColorN
    ) {
      strokeColorTransparent = false;
    } else if (
      fn === OPS.setFillRGBColor ||
      fn === OPS.setFillGray ||
      fn === OPS.setFillCMYKColor ||
      fn === OPS.setFillColor ||
      fn === OPS.setFillColorN
    ) {
      fillColorTransparent = false;
      fillIsNearWhite = fn === OPS.setFillRGBColor && isNearWhiteCssColor(args?.[0]);
    } else if (fn === OPS.setGState && Array.isArray(args?.[0])) {
      for (const entry of args[0] as unknown[]) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [key, val] = entry;
        if (key === 'CA' && typeof val === 'number') {
          strokeAlphaTransparent = val <= 0.01;
        } else if (key === 'ca' && typeof val === 'number') {
          fillAlphaTransparent = val <= 0.01;
        }
      }
    } else if (fn === OPS.setTextRenderingMode) {
      trMode = typeof args?.[0] === 'number' ? Math.round(args[0]) : 0;
    } else if (fn === OPS.beginText) {
      textMatrix = [1, 0, 0, 1, 0, 0];
      textX = 0;
      textY = 0;
      textLineX = 0;
      textLineY = 0;
    } else if (fn === OPS.setLeading) {
      leading = typeof args?.[0] === 'number' ? args[0] : leading;
    } else if (fn === OPS.setTextMatrix && isMatrixLike6(args?.[0])) {
      textMatrix = Array.from(args[0]).slice(0, 6);
      textX = 0;
      textY = 0;
      textLineX = 0;
      textLineY = 0;
    } else if (fn === OPS.moveText && args && args.length >= 2) {
      textLineX += Number(args[0]) || 0;
      textLineY += Number(args[1]) || 0;
      textX = textLineX;
      textY = textLineY;
    } else if (fn === OPS.setLeadingMoveText && args && args.length >= 2) {
      const lx = Number(args[0]) || 0;
      const ly = Number(args[1]) || 0;
      leading = -ly;
      textLineX += lx;
      textLineY += ly;
      textX = textLineX;
      textY = textLineY;
    } else if (fn === OPS.nextLine) {
      textLineY -= leading;
      textX = textLineX;
      textY = textLineY;
    } else if (
      fn === OPS.showText ||
      fn === OPS.showSpacedText ||
      fn === OPS.nextLineShowText ||
      fn === OPS.nextLineSetSpacingShowText
    ) {
      if (fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) {
        textLineY -= leading;
        textX = textLineX;
        textY = textLineY;
      }
      recordTextOrigin(i);
    } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
      const paintOp = typeof args[0] === 'number' ? args[0] : -1;
      const isStroke = STROKE_OPS.has(paintOp) && !strokeColorTransparent && !strokeAlphaTransparent;
      const isFill = FILL_OPS.has(paintOp) && !fillColorTransparent && !fillAlphaTransparent;
      if (!isStroke && !isFill) continue;

      const dataContainer = args[1] as unknown[];
      const coords = Array.isArray(dataContainer) ? dataContainer[0] : null;
      if (!coords || typeof (coords as { length?: number }).length !== 'number') continue;
      const drawData = coords as ArrayLike<number>;
      if (drawData.length === 0) continue;

      const m = pdfjsLib.Util.transform(viewport.transform, ctm);
      let curVx = 0;
      let curVy = 0;
      let subStartVx = 0;
      let subStartVy = 0;
      let hasCurrent = false;
      let subMinX = Infinity;
      let subMinY = Infinity;
      let subMaxX = -Infinity;
      let subMaxY = -Infinity;

      const resetSubBounds = () => {
        subMinX = Infinity;
        subMinY = Infinity;
        subMaxX = -Infinity;
        subMaxY = -Infinity;
      };
      const expandSubBounds = (vx: number, vy: number) => {
        if (vx < subMinX) subMinX = vx;
        if (vx > subMaxX) subMaxX = vx;
        if (vy < subMinY) subMinY = vy;
        if (vy > subMaxY) subMaxY = vy;
      };
      const emitStraightSeg = (ax: number, ay: number, bx: number, by: number) => {
        if (!isStroke) return;
        const dx = Math.abs(bx - ax);
        const dy = Math.abs(by - ay);
        if (dx <= 1.6 && dy >= 6) {
          vertical.push({
            x: (ax + bx) * 0.5,
            y0: Math.max(0, Math.min(ay, by)),
            y1: Math.min(viewport.height, Math.max(ay, by)),
          });
        } else if (dy <= 1.6 && dx >= 6) {
          horizontal.push({
            y: (ay + by) * 0.5,
            x0: Math.max(0, Math.min(ax, bx)),
            x1: Math.min(viewport.width, Math.max(ax, bx)),
          });
        }
      };

      let k = 0;
      while (k < drawData.length) {
        const dOp = drawData[k++];
        if (dOp === DRAW_MOVE_TO && k + 1 < drawData.length) {
          if (hasCurrent && isFill && subMinX < Infinity) {
            pushSubpathBox(subMinX, subMinY, subMaxX, subMaxY, true);
          }
          const x = drawData[k++];
          const y = drawData[k++];
          curVx = m[0] * x + m[2] * y + m[4];
          curVy = m[1] * x + m[3] * y + m[5];
          subStartVx = curVx;
          subStartVy = curVy;
          hasCurrent = true;
          resetSubBounds();
          expandSubBounds(curVx, curVy);
        } else if (dOp === DRAW_LINE_TO && k + 1 < drawData.length) {
          const x = drawData[k++];
          const y = drawData[k++];
          const nx = m[0] * x + m[2] * y + m[4];
          const ny = m[1] * x + m[3] * y + m[5];
          if (hasCurrent) {
            emitStraightSeg(curVx, curVy, nx, ny);
          }
          curVx = nx;
          curVy = ny;
          hasCurrent = true;
          expandSubBounds(nx, ny);
        } else if (dOp === DRAW_CURVE_TO && k + 5 < drawData.length) {
          const cx1 = drawData[k++];
          const cy1 = drawData[k++];
          const cx2 = drawData[k++];
          const cy2 = drawData[k++];
          const x = drawData[k++];
          const y = drawData[k++];
          expandSubBounds(m[0] * cx1 + m[2] * cy1 + m[4], m[1] * cx1 + m[3] * cy1 + m[5]);
          expandSubBounds(m[0] * cx2 + m[2] * cy2 + m[4], m[1] * cx2 + m[3] * cy2 + m[5]);
          curVx = m[0] * x + m[2] * y + m[4];
          curVy = m[1] * x + m[3] * y + m[5];
          expandSubBounds(curVx, curVy);
          hasCurrent = true;
        } else if (dOp === DRAW_QUAD_TO && k + 3 < drawData.length) {
          const cx = drawData[k++];
          const cy = drawData[k++];
          const x = drawData[k++];
          const y = drawData[k++];
          expandSubBounds(m[0] * cx + m[2] * cy + m[4], m[1] * cx + m[3] * cy + m[5]);
          curVx = m[0] * x + m[2] * y + m[4];
          curVy = m[1] * x + m[3] * y + m[5];
          expandSubBounds(curVx, curVy);
          hasCurrent = true;
        } else if (dOp === DRAW_CLOSE_PATH) {
          if (hasCurrent) {
            emitStraightSeg(curVx, curVy, subStartVx, subStartVy);
            curVx = subStartVx;
            curVy = subStartVy;
          }
        } else {
          break;
        }
      }

      if (hasCurrent && isFill && subMinX < Infinity) {
        pushSubpathBox(subMinX, subMinY, subMaxX, subMaxY, true);
      }
    }
  }

  vertical.sort((a, b) => a.x - b.x || a.y0 - b.y0);
  horizontal.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  return { separators: { vertical, horizontal }, textOps };
}

function parsePdfColorToHex(fn: number, args: unknown[] | undefined, OPS: typeof pdfjsLib.OPS): string | null {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (r: number, g: number, b: number) =>
    `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g).toString(16).padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`;

  if (fn === OPS.setStrokeRGBColor || fn === OPS.setFillRGBColor) {
    if (typeof args?.[0] === 'string') return args[0].trim();
    if (args && args.length >= 3 && typeof args[0] === 'number' && typeof args[1] === 'number' && typeof args[2] === 'number') {
      const scale = Math.max(args[0], args[1], args[2]) <= 1.01 ? 255 : 1;
      return toHex(args[0] * scale, args[1] * scale, args[2] * scale);
    }
    return null;
  }
  if (fn === OPS.setStrokeGray || fn === OPS.setFillGray) {
    if (typeof args?.[0] === 'number' && Number.isFinite(args[0])) {
      const g = args[0] <= 1.01 ? args[0] * 255 : args[0];
      return toHex(g, g, g);
    }
    return null;
  }
  if (fn === OPS.setStrokeCMYKColor || fn === OPS.setFillCMYKColor) {
    if (args && args.length >= 4) {
      const c = Number(args[0]) || 0;
      const m = Number(args[1]) || 0;
      const y = Number(args[2]) || 0;
      const k = Number(args[3]) || 0;
      const r = 255 * (1 - c) * (1 - k);
      const g = 255 * (1 - m) * (1 - k);
      const b = 255 * (1 - y) * (1 - k);
      return toHex(r, g, b);
    }
    return null;
  }
  if (typeof args?.[0] === 'string' && args[0].trim().startsWith('#')) {
    return args[0].trim();
  }
  return null;
}

function renderVectorLineDataUrl(params: DeferredVectorLineParams): {
  imageDataUrl?: string;
  pixelWidth: number;
  pixelHeight: number;
} {
  if (typeof document === 'undefined' || params.rw <= 0 || params.rh <= 0) {
    return { pixelWidth: 0, pixelHeight: 0 };
  }
  const longSide = Math.max(params.rw, params.rh);
  const shortSide = Math.min(params.rw, params.rh);
  const longScale = Math.min(4, Math.max(2, Math.floor(1800 / Math.max(1, longSide))));
  const isAxisAlignedThin =
    params.mode !== 'path' &&
    shortSide <= 12 &&
    longSide >= shortSide * 2.5 &&
    (!params.segments ||
      params.segments.every(
        ([ax, ay, bx, by]) => Math.abs(bx - ax) < 0.75 || Math.abs(by - ay) < 0.75
      ));
  const thinScale = isAxisAlignedThin
    ? Math.min(24, Math.max(longScale, Math.ceil(16 / Math.max(0.25, shortSide))))
    : longScale;
  const scaleX = isAxisAlignedThin && params.rw < params.rh ? thinScale : longScale;
  const scaleY = isAxisAlignedThin && params.rh <= params.rw ? thinScale : longScale;

  const outW = Math.max(2, Math.round(params.rw * scaleX));
  const outH = Math.max(2, Math.round(params.rh * scaleY));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    return { pixelWidth: 0, pixelHeight: 0 };
  }

  try {
    ctx.clearRect(0, 0, outW, outH);
    if (params.mode === 'path' && params.subpaths && params.subpaths.length > 0) {
      for (const sp of params.subpaths) {
        ctx.beginPath();
        for (const cmd of sp.cmds) {
          if (cmd.op === 'M') {
            ctx.moveTo((cmd.x - params.rx) * scaleX, (cmd.y - params.ry) * scaleY);
          } else if (cmd.op === 'L') {
            ctx.lineTo((cmd.x - params.rx) * scaleX, (cmd.y - params.ry) * scaleY);
          } else if (cmd.op === 'C') {
            ctx.bezierCurveTo(
              (cmd.cp1x - params.rx) * scaleX,
              (cmd.cp1y - params.ry) * scaleY,
              (cmd.cp2x - params.rx) * scaleX,
              (cmd.cp2y - params.ry) * scaleY,
              (cmd.x - params.rx) * scaleX,
              (cmd.y - params.ry) * scaleY
            );
          } else if (cmd.op === 'Q') {
            ctx.quadraticCurveTo(
              (cmd.cpx - params.rx) * scaleX,
              (cmd.cpy - params.ry) * scaleY,
              (cmd.x - params.rx) * scaleX,
              (cmd.y - params.ry) * scaleY
            );
          } else if (cmd.op === 'Z') {
            ctx.closePath();
          }
        }
        if (sp.isFill) {
          ctx.fillStyle = sp.fillColor || params.color || '#0f172a';
          ctx.fill();
        }
        if (sp.isStroke) {
          ctx.strokeStyle = sp.strokeColor || params.color || '#0f172a';
          ctx.lineWidth = Math.max(0.8, (sp.strokeWidth ?? params.strokeWidth ?? 1) * longScale);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
      }
    } else if (params.mode === 'fill') {
      ctx.fillStyle = params.color || '#0f172a';
      if (params.fillRects && params.fillRects.length > 0) {
        for (const [fx, fy, fw, fh] of params.fillRects) {
          ctx.fillRect(
            (fx - params.rx) * scaleX,
            (fy - params.ry) * scaleY,
            Math.max(1, fw * scaleX),
            Math.max(1, fh * scaleY)
          );
        }
      } else {
        ctx.fillRect(0, 0, outW, outH);
      }
    } else if (params.segments && params.segments.length > 0) {
      const strokeScale =
        isAxisAlignedThin && params.rw >= params.rh
          ? scaleY
          : isAxisAlignedThin
            ? scaleX
            : longScale;
      ctx.strokeStyle = params.color || '#0f172a';
      ctx.lineWidth = Math.max(1, (params.strokeWidth ?? 1) * strokeScale);
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      if (params.dashArray && params.dashArray.length > 0 && ctx.setLineDash) {
        ctx.setLineDash(params.dashArray.map((d) => Math.max(0.5, d * longScale)));
        ctx.lineDashOffset = (params.dashPhase ?? 0) * longScale;
      }
      ctx.beginPath();
      for (const [ax, ay, bx, by] of params.segments) {
        ctx.moveTo((ax - params.rx) * scaleX, (ay - params.ry) * scaleY);
        ctx.lineTo((bx - params.rx) * scaleX, (by - params.ry) * scaleY);
      }
      ctx.stroke();
    }
    return {
      imageDataUrl: canvas.toDataURL('image/png'),
      pixelWidth: outW,
      pixelHeight: outH,
    };
  } catch {
    return { pixelWidth: 0, pixelHeight: 0 };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Estrae fedelmente i riquadri di tutte le immagini (XObject, inline image, image mask, repeat)
 * e delle linee vettoriali/regole presenti nella pagina PDF tracciando lo stack PDF.js.
 */
function extractImageRegionsFromOperatorList(
  opList: { fnArray: number[]; argsArray: unknown[] } | null,
  viewport: { width: number; height: number; transform: number[] }
): { regions: PdfImageRegion[]; maxNativeImageDpi?: number } {
  if (!opList || !Array.isArray(opList.fnArray)) return { regions: [] };
  const OPS = pdfjsLib.OPS;
  const rawRegions: PdfImageRegion[] = [];
  let maxDetectedDpi = 0;

  const DRAW_MOVE_TO = 0;
  const DRAW_LINE_TO = 1;
  const DRAW_CURVE_TO = 2;
  const DRAW_QUAD_TO = 3;
  const DRAW_CLOSE_PATH = 4;

  const STROKE_OPS = new Set<number>([
    OPS.stroke,
    OPS.closeStroke,
    OPS.fillStroke,
    OPS.eoFillStroke,
    OPS.closeFillStroke,
    OPS.closeEOFillStroke,
  ]);
  const FILL_OPS = new Set<number>([
    OPS.fill,
    OPS.eoFill,
    OPS.fillStroke,
    OPS.eoFillStroke,
    OPS.closeFillStroke,
    OPS.closeEOFillStroke,
  ]);

  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  let strokeColor = '#0f172a';
  let fillColor = '#0f172a';
  let strokeColorTransparent = false;
  let fillColorTransparent = false;
  let strokeAlphaTransparent = false;
  let fillAlphaTransparent = false;
  let lineWidth = 1;
  let dashArray: number[] = [];
  let dashPhase = 0;

  const isMatrixLike6 = (val: unknown): val is ArrayLike<number> =>
    Boolean(val && typeof val === 'object' && typeof (val as ArrayLike<number>).length === 'number' && (val as ArrayLike<number>).length >= 6);

  const stack: Array<{
    ctm: number[];
    strokeColor: string;
    fillColor: string;
    strokeColorTransparent: boolean;
    fillColorTransparent: boolean;
    strokeAlphaTransparent: boolean;
    fillAlphaTransparent: boolean;
    lineWidth: number;
    dashArray: number[];
    dashPhase: number;
  }> = [];

  interface VectorLineCandidate {
    rx: number;
    ry: number;
    rw: number;
    rh: number;
    lengthPt: number;
    opIndex: number;
    pdfUserRect: { minX: number; minY: number; maxX: number; maxY: number };
    mode: 'fill' | 'stroke';
    color: string;
    strokeWidth?: number;
    segments?: Array<[number, number, number, number]>;
    fillRects?: Array<[number, number, number, number]>;
    dashArray?: number[];
    dashPhase?: number;
  }
  interface VectorDashPart {
    rx: number;
    ry: number;
    rw: number;
    rh: number;
    ax: number;
    ay: number;
    bx: number;
    by: number;
    midX: number;
    midY: number;
    thickness: number;
    orient: 'h' | 'v' | 'dot';
    opIndex: number;
    pdfUserRect: { minX: number; minY: number; maxX: number; maxY: number };
    mode: 'fill' | 'stroke';
    color: string;
    strokeWidth: number;
  }
  interface VectorGraphicPart {
    rx: number;
    ry: number;
    rw: number;
    rh: number;
    opIndex: number;
    pdfUserRect: { minX: number; minY: number; maxX: number; maxY: number };
    subpath: DeferredVectorSubpathDraw;
    hasCurve: boolean;
  }
  const vectorLineCandidates: VectorLineCandidate[] = [];
  const dashPartBuffer: VectorDashPart[] = [];
  const vectorGraphicParts: VectorGraphicPart[] = [];
  const glyphStrokeNoisePoints: Array<{ x: number; y: number }> = [];

  const pushTransformedUnitSquare = (
    matrixCtm: number[],
    kind: PdfImageRegion['kind'],
    pixelWidth = 0,
    pixelHeight = 0,
    extra?: {
      pdfObjId?: string;
      inlineImageRaw?: unknown;
      maskFillColor?: string;
      opIndex?: number;
    }
  ) => {
    const uPts = [
      [matrixCtm[4], matrixCtm[5]],
      [matrixCtm[0] + matrixCtm[4], matrixCtm[1] + matrixCtm[5]],
      [matrixCtm[2] + matrixCtm[4], matrixCtm[3] + matrixCtm[5]],
      [
        matrixCtm[0] + matrixCtm[2] + matrixCtm[4],
        matrixCtm[1] + matrixCtm[3] + matrixCtm[5],
      ],
    ];
    const uXs = uPts.map((p) => p[0]);
    const uYs = uPts.map((p) => p[1]);
    const pdfUserRect = {
      minX: Math.min(...uXs),
      minY: Math.min(...uYs),
      maxX: Math.max(...uXs),
      maxY: Math.max(...uYs),
    };

    const m = pdfjsLib.Util.transform(viewport.transform, matrixCtm);
    const corners = [
      [m[4], m[5]],
      [m[0] + m[4], m[1] + m[5]],
      [m[2] + m[4], m[3] + m[5]],
      [m[0] + m[2] + m[4], m[1] + m[3] + m[5]],
    ];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const x0 = Math.max(0, Math.min(...xs));
    const y0 = Math.max(0, Math.min(...ys));
    const x1 = Math.min(viewport.width, Math.max(...xs));
    const y1 = Math.min(viewport.height, Math.max(...ys));
    const w = x1 - x0;
    const h = y1 - y0;

    if (pixelWidth > 0 && pixelHeight > 0) {
      const axisU = Math.hypot(m[0], m[1]);
      const axisV = Math.hypot(m[2], m[3]);
      if (axisU > 1 && axisV > 1) {
        const dpiU = (pixelWidth / axisU) * 72;
        const dpiV = (pixelHeight / axisV) * 72;
        const effectiveDpi = Math.max(dpiU, dpiV);
        if (Number.isFinite(effectiveDpi) && effectiveDpi > maxDetectedDpi) {
          maxDetectedDpi = effectiveDpi;
        }
      }
    }

    // Esclude micro-maschere decorative o glifi bitmap < 4pt (per mask >= 10pt)
    const minDim = kind === 'mask' ? 10 : 4;
    if (w < minDim || h < minDim) return;

    const isDup = rawRegions.some(
      (r) =>
        Math.abs(r.x - x0) < 1.5 &&
        Math.abs(r.y - y0) < 1.5 &&
        Math.abs(r.width - w) < 1.5 &&
        Math.abs(r.height - h) < 1.5
    );
    if (!isDup) {
      const rx = Number(x0.toFixed(2));
      const ry = Number(y0.toFixed(2));
      const rw = Number(w.toFixed(2));
      const rh = Number(h.toFixed(2));
      const origRect = { x: rx, y: ry, width: rw, height: rh };
      const transformMatrix: [number, number, number, number, number, number] = [
        m[0],
        m[1],
        m[2],
        m[3],
        m[4],
        m[5],
      ];

      let imageDataUrl: string | undefined;
      if (extra?.inlineImageRaw) {
        const rawCanvas = pdfJsImageDataToCanvas(extra.inlineImageRaw, extra.maskFillColor);
        if (rawCanvas) {
          imageDataUrl = renderOrientedPdfImageToDataUrl(rawCanvas, transformMatrix, origRect);
          rawCanvas.width = 0;
          rawCanvas.height = 0;
        }
      }

      const id = generateId('img');
      if (typeof extra?.opIndex === 'number') {
        imageStreamOpIndexMap.set(id, extra.opIndex);
      }
      if (extra?.maskFillColor) {
        imageMaskFillColorMap.set(id, extra.maskFillColor);
      }

      rawRegions.push({
        id,
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        kind,
        originalRect: origRect,
        pdfUserRect,
        pdfObjId: extra?.pdfObjId,
        transformMatrix,
        pixelWidth: pixelWidth > 0 ? Math.round(pixelWidth) : undefined,
        pixelHeight: pixelHeight > 0 ? Math.round(pixelHeight) : undefined,
        imageDataUrl,
        extraRotation: 0,
        isModified: false,
        isDeleted: false,
      });
    }
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[];

    if (fn === OPS.save) {
      stack.push({
        ctm: [...ctm],
        strokeColor,
        fillColor,
        strokeColorTransparent,
        fillColorTransparent,
        strokeAlphaTransparent,
        fillAlphaTransparent,
        lineWidth,
        dashArray: [...dashArray],
        dashPhase,
      });
    } else if (fn === OPS.restore) {
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        strokeColor = prev.strokeColor;
        fillColor = prev.fillColor;
        strokeColorTransparent = prev.strokeColorTransparent;
        fillColorTransparent = prev.fillColorTransparent;
        strokeAlphaTransparent = prev.strokeAlphaTransparent;
        fillAlphaTransparent = prev.fillAlphaTransparent;
        lineWidth = prev.lineWidth;
        dashArray = prev.dashArray;
        dashPhase = prev.dashPhase;
      } else {
        ctm = [1, 0, 0, 1, 0, 0];
      }
    } else if (fn === OPS.transform && isMatrixLike6(args)) {
      ctm = pdfjsLib.Util.transform(ctm, Array.from(args).slice(0, 6));
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push({
        ctm: [...ctm],
        strokeColor,
        fillColor,
        strokeColorTransparent,
        fillColorTransparent,
        strokeAlphaTransparent,
        fillAlphaTransparent,
        lineWidth,
        dashArray: [...dashArray],
        dashPhase,
      });
      if (isMatrixLike6(args?.[0])) {
        ctm = pdfjsLib.Util.transform(ctm, Array.from(args[0]).slice(0, 6));
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        strokeColor = prev.strokeColor;
        fillColor = prev.fillColor;
        strokeColorTransparent = prev.strokeColorTransparent;
        fillColorTransparent = prev.fillColorTransparent;
        strokeAlphaTransparent = prev.strokeAlphaTransparent;
        fillAlphaTransparent = prev.fillAlphaTransparent;
        lineWidth = prev.lineWidth;
        dashArray = prev.dashArray;
        dashPhase = prev.dashPhase;
      } else {
        ctm = [1, 0, 0, 1, 0, 0];
      }
    } else if (fn === OPS.setStrokeTransparent) {
      strokeColorTransparent = true;
    } else if (fn === OPS.setFillTransparent) {
      fillColorTransparent = true;
    } else if (
      fn === OPS.setStrokeRGBColor ||
      fn === OPS.setStrokeGray ||
      fn === OPS.setStrokeCMYKColor ||
      fn === OPS.setStrokeColor ||
      fn === OPS.setStrokeColorN
    ) {
      strokeColorTransparent = false;
      const parsed = parsePdfColorToHex(fn, args, OPS);
      if (parsed) strokeColor = parsed;
    } else if (
      fn === OPS.setFillRGBColor ||
      fn === OPS.setFillGray ||
      fn === OPS.setFillCMYKColor ||
      fn === OPS.setFillColor ||
      fn === OPS.setFillColorN
    ) {
      fillColorTransparent = false;
      const parsed = parsePdfColorToHex(fn, args, OPS);
      if (parsed) fillColor = parsed;
    } else if (fn === OPS.setLineWidth) {
      if (typeof args?.[0] === 'number' && Number.isFinite(args[0])) {
        lineWidth = Math.max(0.1, args[0]);
      }
    } else if (fn === OPS.setDash) {
      if (Array.isArray(args?.[0])) {
        dashArray = (args[0] as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
      } else {
        dashArray = [];
      }
      dashPhase = typeof args?.[1] === 'number' && Number.isFinite(args[1]) ? args[1] : 0;
    } else if (fn === OPS.setGState && Array.isArray(args?.[0])) {
      for (const entry of args[0] as unknown[]) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [key, val] = entry;
        if (key === 'LW' && typeof val === 'number' && Number.isFinite(val)) {
          lineWidth = Math.max(0.1, val);
        } else if (key === 'D' && Array.isArray(val)) {
          dashArray = Array.isArray(val[0])
            ? val[0].map(Number).filter((n) => Number.isFinite(n) && n >= 0)
            : [];
          dashPhase = typeof val[1] === 'number' && Number.isFinite(val[1]) ? val[1] : 0;
        } else if (key === 'CA' && typeof val === 'number') {
          strokeAlphaTransparent = val <= 0.01;
        } else if (key === 'ca' && typeof val === 'number') {
          fillAlphaTransparent = val <= 0.01;
        }
      }
    } else if (fn === OPS.paintImageXObject) {
      const objId = typeof args?.[0] === 'string' ? args[0] : undefined;
      const pxW = typeof args?.[1] === 'number' ? args[1] : 0;
      const pxH = typeof args?.[2] === 'number' ? args[2] : 0;
      pushTransformedUnitSquare(ctm, 'xobject', pxW, pxH, { pdfObjId: objId, opIndex: i });
    } else if (fn === OPS.paintInlineImageXObject) {
      const imgData = args?.[0] as { width?: number; height?: number } | undefined;
      pushTransformedUnitSquare(ctm, 'inline', imgData?.width ?? 0, imgData?.height ?? 0, {
        inlineImageRaw: imgData,
        opIndex: i,
      });
    } else if (fn === OPS.paintImageMaskXObject || fn === OPS.paintSolidColorImageMask) {
      if (!fillColorTransparent && !fillAlphaTransparent) {
        const rawArg = args?.[0];
        const objId = typeof rawArg === 'string' ? rawArg : undefined;
        const maskObj =
          rawArg && typeof rawArg === 'object'
            ? ((rawArg as { imgData?: unknown }).imgData ?? rawArg) as {
                width?: number;
                height?: number;
              }
            : undefined;
        pushTransformedUnitSquare(
          ctm,
          'mask',
          maskObj?.width ?? 0,
          maskObj?.height ?? 0,
          {
            pdfObjId: objId,
            inlineImageRaw: maskObj,
            maskFillColor: fillColor || '#0f172a',
            opIndex: i,
          }
        );
      }
    } else if (
      (fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat) &&
      Array.isArray(args) &&
      args.length >= 4
    ) {
      const objId = typeof args?.[0] === 'string' ? args[0] : undefined;
      const scaleX = typeof args[1] === 'number' ? args[1] : 1;
      const scaleY = typeof args[2] === 'number' ? args[2] : 1;
      const positions = args[3] as ArrayLike<number> | null | undefined;
      const kind: PdfImageRegion['kind'] =
        fn === OPS.paintImageMaskXObjectRepeat ? 'mask' : 'xobject';
      if (positions && typeof positions.length === 'number') {
        for (let p = 0; p + 1 < positions.length; p += 2) {
          const px = Number(positions[p]) || 0;
          const py = Number(positions[p + 1]) || 0;
          const tileCtm = pdfjsLib.Util.transform(ctm, [scaleX, 0, 0, scaleY, px, py]);
          pushTransformedUnitSquare(tileCtm, kind, 0, 0, {
            pdfObjId: objId,
            maskFillColor: kind === 'mask' ? fillColor || '#0f172a' : undefined,
            opIndex: i,
          });
        }
      }
    } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
      const paintOp = typeof args[0] === 'number' ? args[0] : -1;
      const isStroke =
        STROKE_OPS.has(paintOp) &&
        !strokeColorTransparent &&
        !strokeAlphaTransparent &&
        !isNearWhiteCssColor(strokeColor);
      const isFill =
        FILL_OPS.has(paintOp) &&
        !fillColorTransparent &&
        !fillAlphaTransparent &&
        !isNearWhiteCssColor(fillColor);
      if (!isStroke && !isFill) continue;

      const dataContainer = args[1] as unknown[];
      const coords = Array.isArray(dataContainer) ? dataContainer[0] : null;
      if (!coords || typeof (coords as { length?: number }).length !== 'number') continue;
      const drawData = coords as ArrayLike<number>;
      if (drawData.length === 0) continue;

      const m = pdfjsLib.Util.transform(viewport.transform, ctm);
      const det = Math.abs(m[0] * m[3] - m[1] * m[2]);
      const ctmScale = det > 1e-6 ? Math.sqrt(det) : Math.hypot(m[0], m[1]) || 1;
      const effStrokeW = Math.max(0.4, Math.min(10, lineWidth * ctmScale));
      const scaledDashArray =
        dashArray.length > 0 ? dashArray.map((d) => d * ctmScale) : undefined;
      const scaledDashPhase = dashArray.length > 0 ? dashPhase * ctmScale : undefined;

      interface SubpathTrace {
        vPts: Array<[number, number]>;
        uPts: Array<[number, number]>;
        cmds: DeferredVectorPathCmd[];
        hasCurve: boolean;
        isClosed: boolean;
      }
      const subpaths: SubpathTrace[] = [];
      let curSub: SubpathTrace | null = null;
      const implicitClose =
        paintOp === OPS.closeStroke ||
        paintOp === OPS.closeFillStroke ||
        paintOp === OPS.closeEOFillStroke;

      const pushCoord = (x: number, y: number, sub: SubpathTrace): [number, number] => {
        const ux = ctm[0] * x + ctm[2] * y + ctm[4];
        const uy = ctm[1] * x + ctm[3] * y + ctm[5];
        const vx = m[0] * x + m[2] * y + m[4];
        const vy = m[1] * x + m[3] * y + m[5];
        sub.uPts.push([ux, uy]);
        sub.vPts.push([vx, vy]);
        return [vx, vy];
      };

      let k = 0;
      while (k < drawData.length) {
        const dOp = drawData[k++];
        if (dOp === DRAW_MOVE_TO && k + 1 < drawData.length) {
          curSub = { vPts: [], uPts: [], cmds: [], hasCurve: false, isClosed: false };
          subpaths.push(curSub);
          const [vx, vy] = pushCoord(drawData[k++], drawData[k++], curSub);
          curSub.cmds.push({ op: 'M', x: vx, y: vy });
        } else if (dOp === DRAW_LINE_TO && k + 1 < drawData.length) {
          if (!curSub) {
            curSub = { vPts: [], uPts: [], cmds: [], hasCurve: false, isClosed: false };
            subpaths.push(curSub);
          }
          const [vx, vy] = pushCoord(drawData[k++], drawData[k++], curSub);
          curSub.cmds.push({ op: 'L', x: vx, y: vy });
        } else if (dOp === DRAW_CURVE_TO && k + 5 < drawData.length) {
          const cx1 = drawData[k++];
          const cy1 = drawData[k++];
          const cx2 = drawData[k++];
          const cy2 = drawData[k++];
          const x = drawData[k++];
          const y = drawData[k++];
          if (curSub) {
            curSub.hasCurve = true;
            const [vc1x, vc1y] = pushCoord(cx1, cy1, curSub);
            const [vc2x, vc2y] = pushCoord(cx2, cy2, curSub);
            const [vx, vy] = pushCoord(x, y, curSub);
            curSub.cmds.push({
              op: 'C',
              cp1x: vc1x,
              cp1y: vc1y,
              cp2x: vc2x,
              cp2y: vc2y,
              x: vx,
              y: vy,
            });
          }
        } else if (dOp === DRAW_QUAD_TO && k + 3 < drawData.length) {
          const cx = drawData[k++];
          const cy = drawData[k++];
          const x = drawData[k++];
          const y = drawData[k++];
          if (curSub) {
            curSub.hasCurve = true;
            const [vcx, vcy] = pushCoord(cx, cy, curSub);
            const [vx, vy] = pushCoord(x, y, curSub);
            curSub.cmds.push({ op: 'Q', cpx: vcx, cpy: vcy, x: vx, y: vy });
          }
        } else if (dOp === DRAW_CLOSE_PATH) {
          if (curSub) {
            curSub.isClosed = true;
            curSub.cmds.push({ op: 'Z' });
          }
        } else {
          break;
        }
      }
      if (implicitClose && curSub) {
        curSub.isClosed = true;
        curSub.cmds.push({ op: 'Z' });
      }

      const addLineCandidate = (cand: VectorLineCandidate) => {
        if (cand.rw <= 0.1 || cand.rh <= 0.1 || cand.lengthPt < 14) return;
        const dup = vectorLineCandidates.some(
          (c) =>
            Math.abs(c.rx - cand.rx) < 1.4 &&
            Math.abs(c.ry - cand.ry) < 1.4 &&
            Math.abs(c.rw - cand.rw) < 1.4 &&
            Math.abs(c.rh - cand.rh) < 1.4
        );
        if (!dup) {
          vectorLineCandidates.push(cand);
        }
      };

      for (const sub of subpaths) {
        if (sub.vPts.length < 2) continue;
        if (sub.hasCurve) {
          let cMinX = Infinity;
          let cMinY = Infinity;
          let cMaxX = -Infinity;
          let cMaxY = -Infinity;
          for (const [vx, vy] of sub.vPts) {
            if (vx < cMinX) cMinX = vx;
            if (vx > cMaxX) cMaxX = vx;
            if (vy < cMinY) cMinY = vy;
            if (vy > cMaxY) cMaxY = vy;
          }
          let uMinX = Infinity;
          let uMinY = Infinity;
          let uMaxX = -Infinity;
          let uMaxY = -Infinity;
          for (const [ux, uy] of sub.uPts) {
            if (ux < uMinX) uMinX = ux;
            if (ux > uMaxX) uMaxX = ux;
            if (uy < uMinY) uMinY = uy;
            if (uy > uMaxY) uMaxY = uy;
          }
          const cx0 = Math.max(0, cMinX);
          const cy0 = Math.max(0, cMinY);
          const cx1 = Math.min(viewport.width, cMaxX);
          const cy1 = Math.min(viewport.height, cMaxY);
          const cw = cx1 - cx0;
          const ch = cy1 - cy0;
          if (cw <= 18 && ch <= 18) {
            glyphStrokeNoisePoints.push({ x: (cMinX + cMaxX) * 0.5, y: (cMinY + cMaxY) * 0.5 });
          }
          if (
            cw >= 14 &&
            ch >= 14 &&
            !(cw >= viewport.width * 0.9 && ch >= viewport.height * 0.9) &&
            vectorGraphicParts.length < 400
          ) {
            vectorGraphicParts.push({
              rx: cx0,
              ry: cy0,
              rw: cw,
              rh: ch,
              opIndex: i,
              pdfUserRect: { minX: uMinX, minY: uMinY, maxX: uMaxX, maxY: uMaxY },
              hasCurve: true,
              subpath: {
                cmds: sub.cmds,
                isFill,
                isStroke,
                fillColor,
                strokeColor,
                strokeWidth: effStrokeW,
              },
            });
          }
          continue;
        }
        let minVx = Infinity;
        let minVy = Infinity;
        let maxVx = -Infinity;
        let maxVy = -Infinity;
        for (const [vx, vy] of sub.vPts) {
          if (vx < minVx) minVx = vx;
          if (vx > maxVx) maxVx = vx;
          if (vy < minVy) minVy = vy;
          if (vy > maxVy) maxVy = vy;
        }
        let minUx = Infinity;
        let minUy = Infinity;
        let maxUx = -Infinity;
        let maxUy = -Infinity;
        for (const [ux, uy] of sub.uPts) {
          if (ux < minUx) minUx = ux;
          if (ux > maxUx) maxUx = ux;
          if (uy < minUy) minUy = uy;
          if (uy > maxUy) maxUy = uy;
        }

        const cx0 = Math.max(0, minVx);
        const cy0 = Math.max(0, minVy);
        const cx1 = Math.min(viewport.width, maxVx);
        const cy1 = Math.min(viewport.height, maxVy);
        const bw = cx1 - cx0;
        const bh = cy1 - cy0;
        if (bw >= viewport.width * 0.96 && bh >= viewport.height * 0.96) continue;

        // 1. Rettangoli/barre sottili pieni (es. linee verdi di separazione o trattini pieni)
        if (
          isFill &&
          ((bw >= 14 && bh >= 0.25 && bh <= 6.5 && bw >= bh * 3) ||
            (bh >= 14 && bw >= 0.25 && bw <= 6.5 && bh >= bw * 3))
        ) {
          addLineCandidate({
            rx: Number(cx0.toFixed(2)),
            ry: Number(cy0.toFixed(2)),
            rw: Number(bw.toFixed(2)),
            rh: Number(bh.toFixed(2)),
            lengthPt: Math.max(bw, bh),
            opIndex: i,
            pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
            mode: 'fill',
            color: fillColor,
          });
          continue;
        }

        if (
          isFill &&
          Math.min(bw, bh) >= 0.25 &&
          Math.min(bw, bh) <= 6.5 &&
          Math.max(bw, bh) >= 0.6 &&
          Math.max(bw, bh) < 14
        ) {
          const orient: 'h' | 'v' | 'dot' =
            bw >= bh * 1.25 ? 'h' : bh >= bw * 1.25 ? 'v' : 'dot';
          dashPartBuffer.push({
            rx: cx0,
            ry: cy0,
            rw: bw,
            rh: bh,
            ax: cx0,
            ay: (cy0 + cy1) * 0.5,
            bx: cx1,
            by: (cy0 + cy1) * 0.5,
            midX: (cx0 + cx1) * 0.5,
            midY: (cy0 + cy1) * 0.5,
            thickness: Math.min(bw, bh),
            orient,
            opIndex: i,
            pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
            mode: 'fill',
            color: fillColor,
            strokeWidth: Math.min(bw, bh),
          });
          continue;
        }

        // 2. Linee vettoriali tracciate con stroke
        if (isStroke && effStrokeW <= 8) {
          if (isFill && bw > 8 && bh > 8) continue;
          if (sub.isClosed && sub.vPts.length >= 4 && bw > 10 && bh > 10) continue;

          const halfW = effStrokeW * 0.5;
          // Singolo segmento o linea collineare (orizzontale/verticale/diagonale)
          if (
            sub.vPts.length === 2 ||
            (sub.vPts.length === 3 &&
              Math.hypot(
                sub.vPts[0][0] - sub.vPts[2][0],
                sub.vPts[0][1] - sub.vPts[2][1]
              ) < 0.6)
          ) {
            const [ax, ay] = sub.vPts[0];
            const [bx, by] = sub.vPts[1];
            const segLen = Math.hypot(bx - ax, by - ay);
            if (segLen >= 14) {
              const rx = Math.max(0, Math.min(ax, bx) - (Math.abs(bx - ax) < 1 ? halfW : 0.2));
              const ry = Math.max(0, Math.min(ay, by) - (Math.abs(by - ay) < 1 ? halfW : 0.2));
              const rx1 = Math.min(
                viewport.width,
                Math.max(ax, bx) + (Math.abs(bx - ax) < 1 ? halfW : 0.2)
              );
              const ry1 = Math.min(
                viewport.height,
                Math.max(ay, by) + (Math.abs(by - ay) < 1 ? halfW : 0.2)
              );
              addLineCandidate({
                rx: Number(rx.toFixed(2)),
                ry: Number(ry.toFixed(2)),
                rw: Number(Math.max(0.4, rx1 - rx).toFixed(2)),
                rh: Number(Math.max(0.4, ry1 - ry).toFixed(2)),
                lengthPt: segLen,
                opIndex: i,
                pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
                mode: 'stroke',
                color: strokeColor,
                strokeWidth: effStrokeW,
                segments: [[ax, ay, bx, by]],
                dashArray: scaledDashArray ? [...scaledDashArray] : undefined,
                dashPhase: scaledDashPhase,
              });
            } else if (segLen >= 0.5 && effStrokeW <= 6.5) {
              const dx = Math.abs(bx - ax);
              const dy = Math.abs(by - ay);
              if (dy <= 0.75 || dx <= 0.75) {
                const orient: 'h' | 'v' | 'dot' =
                  dx >= 2.2 && dy <= 0.75 ? 'h' : dy >= 2.2 && dx <= 0.75 ? 'v' : 'dot';
                const rx = Math.max(0, Math.min(ax, bx) - (dx < 1 ? halfW : 0.1));
                const ry = Math.max(0, Math.min(ay, by) - (dy < 1 ? halfW : 0.1));
                const rx1 = Math.min(viewport.width, Math.max(ax, bx) + (dx < 1 ? halfW : 0.1));
                const ry1 = Math.min(viewport.height, Math.max(ay, by) + (dy < 1 ? halfW : 0.1));
                dashPartBuffer.push({
                  rx,
                  ry,
                  rw: Math.max(0.4, rx1 - rx),
                  rh: Math.max(0.4, ry1 - ry),
                  ax,
                  ay,
                  bx,
                  by,
                  midX: (ax + bx) * 0.5,
                  midY: (ay + by) * 0.5,
                  thickness: effStrokeW,
                  orient,
                  opIndex: i,
                  pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
                  mode: 'stroke',
                  color: strokeColor,
                  strokeWidth: effStrokeW,
                });
              } else {
                glyphStrokeNoisePoints.push({ x: (ax + bx) * 0.5, y: (ay + by) * 0.5 });
              }
            }
          } else if (bh <= 2 && bw >= 14) {
            const midY = (cy0 + cy1) * 0.5;
            const ry = Math.max(0, midY - halfW);
            const ry1 = Math.min(viewport.height, midY + halfW);
            addLineCandidate({
              rx: Number(cx0.toFixed(2)),
              ry: Number(ry.toFixed(2)),
              rw: Number(bw.toFixed(2)),
              rh: Number(Math.max(0.4, ry1 - ry).toFixed(2)),
              lengthPt: bw,
              opIndex: i,
              pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
              mode: 'stroke',
              color: strokeColor,
              strokeWidth: effStrokeW,
              segments: [[cx0, midY, cx1, midY]],
              dashArray: scaledDashArray ? [...scaledDashArray] : undefined,
              dashPhase: scaledDashPhase,
            });
          } else if (bw <= 2 && bh >= 14) {
            const midX = (cx0 + cx1) * 0.5;
            const rx = Math.max(0, midX - halfW);
            const rx1 = Math.min(viewport.width, midX + halfW);
            addLineCandidate({
              rx: Number(rx.toFixed(2)),
              ry: Number(cy0.toFixed(2)),
              rw: Number(Math.max(0.4, rx1 - rx).toFixed(2)),
              rh: Number(bh.toFixed(2)),
              lengthPt: bh,
              opIndex: i,
              pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
              mode: 'stroke',
              color: strokeColor,
              strokeWidth: effStrokeW,
              segments: [[midX, cy0, midX, cy1]],
              dashArray: scaledDashArray ? [...scaledDashArray] : undefined,
              dashPhase: scaledDashPhase,
            });
          } else if (bw <= 18 && bh <= 18) {
            glyphStrokeNoisePoints.push({ x: (cx0 + cx1) * 0.5, y: (cy0 + cy1) * 0.5 });
          } else if (!sub.isClosed && sub.vPts.length <= 5) {
            for (let s = 0; s < sub.vPts.length - 1; s++) {
              const [ax, ay] = sub.vPts[s];
              const [bx, by] = sub.vPts[s + 1];
              const segLen = Math.hypot(bx - ax, by - ay);
              if (segLen < 14) {
                if (segLen >= 0.5) {
                  glyphStrokeNoisePoints.push({ x: (ax + bx) * 0.5, y: (ay + by) * 0.5 });
                }
                continue;
              }
              const rx = Math.max(0, Math.min(ax, bx) - (Math.abs(bx - ax) < 1 ? halfW : 0.2));
              const ry = Math.max(0, Math.min(ay, by) - (Math.abs(by - ay) < 1 ? halfW : 0.2));
              const rx1 = Math.min(
                viewport.width,
                Math.max(ax, bx) + (Math.abs(bx - ax) < 1 ? halfW : 0.2)
              );
              const ry1 = Math.min(
                viewport.height,
                Math.max(ay, by) + (Math.abs(by - ay) < 1 ? halfW : 0.2)
              );
              addLineCandidate({
                rx: Number(rx.toFixed(2)),
                ry: Number(ry.toFixed(2)),
                rw: Number(Math.max(0.4, rx1 - rx).toFixed(2)),
                rh: Number(Math.max(0.4, ry1 - ry).toFixed(2)),
                lengthPt: segLen,
                opIndex: i,
                pdfUserRect: { minX: minUx, minY: minUy, maxX: maxUx, maxY: maxUy },
                mode: 'stroke',
                color: strokeColor,
                strokeWidth: effStrokeW,
                segments: [[ax, ay, bx, by]],
                dashArray: scaledDashArray ? [...scaledDashArray] : undefined,
                dashPhase: scaledDashPhase,
              });
            }
          }
        }
      }
    }
  }

  // Raggruppa sequenze di trattini o punti vettoriali collineari in un unico tratteggio selezionabile/eliminabile
  if (dashPartBuffer.length >= 2) {
    const usedDashIndices = new Set<number>();

    const clusterDashAxis = (axis: 'h' | 'v') => {
      const indices: number[] = [];
      for (let idx = 0; idx < dashPartBuffer.length; idx++) {
        if (usedDashIndices.has(idx)) continue;
        const p = dashPartBuffer[idx];
        if (p.orient === axis || p.orient === 'dot') {
          indices.push(idx);
        }
      }
      if (indices.length < 2) return;

      indices.sort((ia, ib) => {
        const a = dashPartBuffer[ia];
        const b = dashPartBuffer[ib];
        const posA = axis === 'h' ? a.midY : a.midX;
        const posB = axis === 'h' ? b.midY : b.midX;
        if (Math.abs(posA - posB) > 1.5) return posA - posB;
        return axis === 'h' ? a.rx - b.rx : a.ry - b.ry;
      });

      const trackVisited = new Set<number>();
      for (let s = 0; s < indices.length; s++) {
        const seedIdx = indices[s];
        if (trackVisited.has(seedIdx) || usedDashIndices.has(seedIdx)) continue;
        const seed = dashPartBuffer[seedIdx];
        const seedCoord = axis === 'h' ? seed.midY : seed.midX;

        const track: number[] = [seedIdx];
        for (let t = s + 1; t < indices.length; t++) {
          const candIdx = indices[t];
          if (trackVisited.has(candIdx) || usedDashIndices.has(candIdx)) continue;
          const cand = dashPartBuffer[candIdx];
          if (cand.mode !== seed.mode || cand.color !== seed.color) continue;
          if (Math.abs(cand.thickness - seed.thickness) > 2.2) continue;
          const candCoord = axis === 'h' ? cand.midY : cand.midX;
          if (Math.abs(candCoord - seedCoord) <= 1.6) {
            track.push(candIdx);
          }
        }
        if (track.length < 2) continue;
        track.sort((ia, ib) =>
          axis === 'h'
            ? dashPartBuffer[ia].rx - dashPartBuffer[ib].rx
            : dashPartBuffer[ia].ry - dashPartBuffer[ib].ry
        );

        let runStart = 0;
        while (runStart < track.length) {
          let runEnd = runStart;
          let prevEnd =
            axis === 'h'
              ? dashPartBuffer[track[runStart]].rx + dashPartBuffer[track[runStart]].rw
              : dashPartBuffer[track[runStart]].ry + dashPartBuffer[track[runStart]].rh;

          while (runEnd + 1 < track.length) {
            const nxt = dashPartBuffer[track[runEnd + 1]];
            const nxtStart = axis === 'h' ? nxt.rx : nxt.ry;
            const nxtEnd = axis === 'h' ? nxt.rx + nxt.rw : nxt.ry + nxt.rh;
            if (nxtStart - prevEnd <= 14) {
              runEnd++;
              prevEnd = Math.max(prevEnd, nxtEnd);
            } else {
              break;
            }
          }

          const runIndices = track.slice(runStart, runEnd + 1);
          runStart = runEnd + 1;
          if (runIndices.length < 2) continue;

          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          let uMinX = Infinity;
          let uMinY = Infinity;
          let uMaxX = -Infinity;
          let uMaxY = -Infinity;
          let hasNonDot = false;
          for (const ri of runIndices) {
            const p = dashPartBuffer[ri];
            if (p.orient !== 'dot') hasNonDot = true;
            if (p.rx < minX) minX = p.rx;
            if (p.ry < minY) minY = p.ry;
            if (p.rx + p.rw > maxX) maxX = p.rx + p.rw;
            if (p.ry + p.rh > maxY) maxY = p.ry + p.rh;
            if (p.pdfUserRect.minX < uMinX) uMinX = p.pdfUserRect.minX;
            if (p.pdfUserRect.minY < uMinY) uMinY = p.pdfUserRect.minY;
            if (p.pdfUserRect.maxX > uMaxX) uMaxX = p.pdfUserRect.maxX;
            if (p.pdfUserRect.maxY > uMaxY) uMaxY = p.pdfUserRect.maxY;
          }

          if (!hasNonDot && runIndices.length < 3) continue;
          const rw = maxX - minX;
          const rh = maxY - minY;
          const span = axis === 'h' ? rw : rh;
          const thin = axis === 'h' ? rh : rw;
          if (span < 14 || thin > 8 || span < thin * 2.5) continue;

          // Scarta falsi allineamenti composti da tratti di glifi SHX/vettoriali (es. barre di E, F, H, L, T)
          const bx0 = minX - (axis === 'h' ? 2 : 5);
          const bx1 = maxX + (axis === 'h' ? 2 : 5);
          const by0 = minY - (axis === 'h' ? 5 : 2);
          const by1 = maxY + (axis === 'h' ? 5 : 2);
          let crossClutter = 0;
          for (const gp of glyphStrokeNoisePoints) {
            if (gp.x >= bx0 && gp.x <= bx1 && gp.y >= by0 && gp.y <= by1) {
              crossClutter++;
              if (crossClutter >= Math.max(2, Math.floor(runIndices.length * 0.6))) break;
            }
          }
          if (crossClutter >= Math.max(2, Math.floor(runIndices.length * 0.6))) {
            continue;
          }

          if (runIndices.length <= 4) {
            let minPartLen = Infinity;
            let maxPartLen = 0;
            for (const ri of runIndices) {
              const p = dashPartBuffer[ri];
              const l = axis === 'h' ? p.rw : p.rh;
              if (l < minPartLen) minPartLen = l;
              if (l > maxPartLen) maxPartLen = l;
            }
            if (crossClutter >= 1 && maxPartLen / Math.max(0.4, minPartLen) > 4.0) {
              continue;
            }
          }

          for (const ri of runIndices) {
            usedDashIndices.add(ri);
            trackVisited.add(ri);
          }

          const first = dashPartBuffer[runIndices[0]];
          const dup = vectorLineCandidates.some(
            (c) =>
              Math.abs(c.rx - minX) < 1.5 &&
              Math.abs(c.ry - minY) < 1.5 &&
              Math.abs(c.rw - rw) < 1.5 &&
              Math.abs(c.rh - rh) < 1.5
          );
          if (!dup) {
            vectorLineCandidates.push({
              rx: Number(minX.toFixed(2)),
              ry: Number(minY.toFixed(2)),
              rw: Number(Math.max(0.4, rw).toFixed(2)),
              rh: Number(Math.max(0.4, rh).toFixed(2)),
              lengthPt: span,
              opIndex: first.opIndex,
              pdfUserRect: { minX: uMinX, minY: uMinY, maxX: uMaxX, maxY: uMaxY },
              mode: first.mode,
              color: first.color,
              strokeWidth: first.strokeWidth,
              segments:
                first.mode === 'stroke'
                  ? runIndices.map((ri) => {
                      const d = dashPartBuffer[ri];
                      return [d.ax, d.ay, d.bx, d.by] as [number, number, number, number];
                    })
                  : undefined,
              fillRects:
                first.mode === 'fill'
                  ? runIndices.map((ri) => {
                      const d = dashPartBuffer[ri];
                      return [d.rx, d.ry, d.rw, d.rh] as [number, number, number, number];
                    })
                  : undefined,
            });
          }
        }
      }
    };

    clusterDashAxis('h');
    clusterDashAxis('v');
  }

  if (vectorLineCandidates.length > 0) {
    const cappedLines =
      vectorLineCandidates.length > 84
        ? [...vectorLineCandidates].sort((a, b) => b.lengthPt - a.lengthPt).slice(0, 84)
        : vectorLineCandidates;

    for (const cand of cappedLines) {
      const overlapsExisting = rawRegions.some(
        (r) =>
          Math.abs(r.x - cand.rx) < 1.5 &&
          Math.abs(r.y - cand.ry) < 1.5 &&
          Math.abs(r.width - cand.rw) < 1.5 &&
          Math.abs(r.height - cand.rh) < 1.5
      );
      if (overlapsExisting) continue;

      const origRect = { x: cand.rx, y: cand.ry, width: cand.rw, height: cand.rh };
      const id = generateId('line');
      imageStreamOpIndexMap.set(id, cand.opIndex);
      deferredVectorLineParamsMap.set(id, {
        rx: cand.rx,
        ry: cand.ry,
        rw: cand.rw,
        rh: cand.rh,
        mode: cand.mode,
        color: cand.color,
        strokeWidth: cand.strokeWidth,
        segments: cand.segments,
        fillRects: cand.fillRects,
        dashArray: cand.dashArray,
        dashPhase: cand.dashPhase,
      });

      rawRegions.push({
        id,
        x: cand.rx,
        y: cand.ry,
        width: cand.rw,
        height: cand.rh,
        kind: 'segmented',
        isSegmentedSubImage: false,
        originalRect: origRect,
        pdfUserRect: cand.pdfUserRect,
        pixelWidth: undefined,
        pixelHeight: undefined,
        imageDataUrl: undefined,
        extraRotation: 0,
        isModified: false,
        isDeleted: false,
      });
    }
  }

  // Raggruppa forme vettoriali curve (loghi, timbri, icone, diagrammi) evitando le righe di testo vettorializzato
  if (vectorGraphicParts.length > 0) {
    const usedPart = new Array<boolean>(vectorGraphicParts.length).fill(false);
    const maxGap = 6;
    const pageArea = Math.max(1, viewport.width * viewport.height);

    for (let i = 0; i < vectorGraphicParts.length; i++) {
      if (usedPart[i]) continue;
      const seed = vectorGraphicParts[i];
      usedPart[i] = true;
      const cluster = [seed];
      let minX = seed.rx;
      let minY = seed.ry;
      let maxX = seed.rx + seed.rw;
      let maxY = seed.ry + seed.rh;

      let expanded = true;
      while (expanded) {
        expanded = false;
        for (let j = 0; j < vectorGraphicParts.length; j++) {
          if (usedPart[j]) continue;
          const cand = vectorGraphicParts[j];
          const cx0 = cand.rx;
          const cy0 = cand.ry;
          const cx1 = cand.rx + cand.rw;
          const cy1 = cand.ry + cand.rh;
          if (
            cx0 <= maxX + maxGap &&
            cx1 >= minX - maxGap &&
            cy0 <= maxY + maxGap &&
            cy1 >= minY - maxGap
          ) {
            const nextW = Math.max(maxX, cx1) - Math.min(minX, cx0);
            const nextH = Math.max(maxY, cy1) - Math.min(minY, cy0);
            if ((nextW * nextH) / pageArea > 0.65) continue;
            usedPart[j] = true;
            cluster.push(cand);
            minX = Math.min(minX, cx0);
            minY = Math.min(minY, cy0);
            maxX = Math.max(maxX, cx1);
            maxY = Math.max(maxY, cy1);
            expanded = true;
          }
        }
      }

      const rw = Number((maxX - minX).toFixed(2));
      const rh = Number((maxY - minY).toFixed(2));
      if (rw < 14 || rh < 14) continue;
      if (rw >= viewport.width * 0.85 && rh >= viewport.height * 0.85) continue;

      const rx = Number(minX.toFixed(2));
      const ry = Number(minY.toFixed(2));
      let uMinX = Infinity;
      let uMinY = Infinity;
      let uMaxX = -Infinity;
      let uMaxY = -Infinity;
      let maxOpIdx = -1;
      for (const item of cluster) {
        if (item.pdfUserRect.minX < uMinX) uMinX = item.pdfUserRect.minX;
        if (item.pdfUserRect.minY < uMinY) uMinY = item.pdfUserRect.minY;
        if (item.pdfUserRect.maxX > uMaxX) uMaxX = item.pdfUserRect.maxX;
        if (item.pdfUserRect.maxY > uMaxY) uMaxY = item.pdfUserRect.maxY;
        if (item.opIndex > maxOpIdx) maxOpIdx = item.opIndex;
      }

      const overlapsExisting = rawRegions.some((r) => {
        const ox = Math.max(0, Math.min(rx + rw, r.x + r.width) - Math.max(rx, r.x));
        const oy = Math.max(0, Math.min(ry + rh, r.y + r.height) - Math.max(ry, r.y));
        const ov = ox * oy;
        const rArea = Math.max(1, r.width * r.height);
        const cArea = Math.max(1, rw * rh);
        return ov / Math.min(rArea, cArea) >= 0.48;
      });
      if (overlapsExisting) continue;

      const id = generateId('line');
      imageStreamOpIndexMap.set(id, maxOpIdx);
      deferredVectorLineParamsMap.set(id, {
        rx,
        ry,
        rw,
        rh,
        mode: 'path',
        color: cluster[0].subpath.fillColor || cluster[0].subpath.strokeColor || '#0f172a',
        subpaths: cluster.map((c) => c.subpath),
      });

      rawRegions.push({
        id,
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        kind: 'segmented',
        isSegmentedSubImage: false,
        originalRect: { x: rx, y: ry, width: rw, height: rh },
        pdfUserRect: { minX: uMinX, minY: uMinY, maxX: uMaxX, maxY: uMaxY },
        pixelWidth: undefined,
        pixelHeight: undefined,
        imageDataUrl: undefined,
        extraRotation: 0,
        isModified: false,
        isDeleted: false,
      });
    }
  }

  return {
    regions: rawRegions,
    maxNativeImageDpi:
      maxDetectedDpi > 0 ? Math.min(600, Math.max(72, Math.ceil(maxDetectedDpi))) : undefined,
  };
}

export async function loadTextlessPdfDocument(
  originalBytes: Uint8Array,
  imageRedactionsByPageIndex?: Map<number, PdfImageRedactionZone[]>,
  targetPageIndices?: Set<number>
): Promise<pdfjsLib.PDFDocumentProxy | null> {
  try {
    const textlessBytes = await buildTextlessPdfBytes(
      originalBytes,
      imageRedactionsByPageIndex,
      targetPageIndices
    );
    const task = pdfjsLib.getDocument(
      buildPdfJsDocumentParams({
        data: textlessBytes.slice(),
      })
    );
    return await task.promise;
  } catch {
    return null;
  }
}

export async function loadTextOnlyPdfDocument(
  originalBytes: Uint8Array
): Promise<pdfjsLib.PDFDocumentProxy | null> {
  try {
    const textOnlyBytes = await buildTextOnlyPdfBytes(originalBytes);
    const task = pdfjsLib.getDocument(
      buildPdfJsDocumentParams({
        data: textOnlyBytes.slice(),
      })
    );
    return await task.promise;
  } catch {
    return null;
  }
}

function buildPageBoxMeta(page: pdfjsLib.PDFPageProxy, viewport: { width: number; height: number }) {
  const userUnit =
    typeof page.userUnit === 'number' && Number.isFinite(page.userUnit) && page.userUnit > 0
      ? page.userUnit
      : 1;
  const viewBox = Array.isArray(page.view) && page.view.length === 4 ? page.view : null;
  const fallbackBox = viewBox
    ? {
        x: viewBox[0],
        y: viewBox[1],
        width: Math.max(1, viewBox[2] - viewBox[0]),
        height: Math.max(1, viewBox[3] - viewBox[1]),
      }
    : { x: 0, y: 0, width: viewport.width / userUnit, height: viewport.height / userUnit };

  return {
    userUnit,
    box: { ...fallbackBox },
  };
}

export async function parsePdfPageModel(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  fixedPageId?: string
): Promise<PdfPageModel> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const { userUnit, box } = buildPageBoxMeta(page, viewport);

  // Trigger font loading into page.commonObjs and extract text + images concurrently
  const [opList, textContent] = await Promise.all([
    page.getOperatorList().catch(() => null),
    page.getTextContent(),
  ]);

  let detectedImages: PdfImageRegion[] = [];
  let maxNativeImageDpi: number | undefined;
  let vectorSeparators: VectorSeparators = { vertical: [], horizontal: [] };
  let textOps: TextOpRecord[] = [];
  if (opList) {
    try {
      const extracted = extractImageRegionsFromOperatorList(opList, viewport);
      detectedImages = extracted.regions;
      maxNativeImageDpi = extracted.maxNativeImageDpi;
    } catch {
      detectedImages = [];
    }

    try {
      const sepResult = extractVectorSeparatorsAndTextOrder(opList, viewport);
      vectorSeparators = sepResult.separators;
      textOps = sepResult.textOps;
    } catch {
      vectorSeparators = { vertical: [], horizontal: [] };
      textOps = [];
    }

    // Estrae la mappa unicode -> fontChar reale dall'operatorList PDF.js per preservare
    // i glifi PUA dei subset incorporati (Word, Google Docs, Canva, LaTeX, pdf-lib)
    if (Array.isArray(opList.fnArray)) {
      const OPS = pdfjsLib.OPS;
      let currentFontNames: string[] = [];

      const recordGlyphList = (glyphs: unknown) => {
        if (!Array.isArray(glyphs) || currentFontNames.length === 0) return;
        for (const g of glyphs) {
          if (!g || typeof g !== 'object') continue;
          const glyph = g as { fontChar?: unknown; unicode?: unknown; isInFont?: unknown };
          if (glyph.isInFont === false) continue;
          const unicode = typeof glyph.unicode === 'string' ? glyph.unicode : '';
          const fontChar = typeof glyph.fontChar === 'string' ? glyph.fontChar : '';
          if (!unicode || !fontChar || /^\s+$/.test(unicode)) continue;
          for (const fName of currentFontNames) {
            registerPdfFontGlyphMap(fName, unicode, fontChar);
          }
        }
      };

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        const args = opList.argsArray[i] as unknown[];
        if (fn === OPS.setFont) {
          const fontKey = typeof args?.[0] === 'string' ? args[0] : '';
          let fObj: PdfJsFontObj | null = null;
          if (fontKey && page.commonObjs.has(fontKey)) {
            try {
              fObj = page.commonObjs.get(fontKey) as PdfJsFontObj;
            } catch {
              fObj = null;
            }
          }
          const names = new Set<string>();
          if (fObj?.loadedName) names.add(fObj.loadedName);
          if (fontKey) names.add(fontKey);
          if (fObj?.systemFontInfo?.loadedName) names.add(fObj.systemFontInfo.loadedName);
          const cssFam = fObj?.cssFontInfo?.fontFamily?.replace(/^["']|["']$/g, '').trim();
          if (cssFam) names.add(cssFam);
          currentFontNames = Array.from(names);
          if (fObj) {
            resolveFontProps(fontKey, undefined, fObj);
          }
        } else if (
          fn === OPS.showText ||
          fn === OPS.showSpacedText ||
          fn === OPS.nextLineShowText ||
          fn === OPS.nextLineSetSpacingShowText
        ) {
          if (Array.isArray(args?.[0])) {
            recordGlyphList(args[0]);
          } else if (fn === OPS.nextLineSetSpacingShowText && Array.isArray(args?.[2])) {
            recordGlyphList(args[2]);
          }
        }
      }
    }
  }

  const styles = textContent.styles as Record<string, { fontFamily?: string; vertical?: boolean }>;
  const rawSpans: RawSpan[] = [];
  const measureCtx = getSharedMeasureContext();
  const pageFontPropsCache = new Map<string, ReturnType<typeof resolveFontProps>>();

  const clampRectToPage = (rect: { x: number; y: number; width: number; height: number }) => {
    const x = Math.max(0, Math.min(viewport.width, rect.x));
    const y = Math.max(0, Math.min(viewport.height, rect.y));
    const maxW = Math.max(0, viewport.width - x);
    const maxH = Math.max(0, viewport.height - y);
    const width = Math.max(0, Math.min(maxW, rect.width));
    const height = Math.max(0, Math.min(maxH, rect.height));
    return { x, y, width, height };
  };

  let hadExplicitSpace = false;
  for (const item of textContent.items) {
    if (!('str' in item)) continue;
    const normalizedItemStr = item.str
      ? item.str.normalize('NFC').replace(/[\u00A0\u2007\u202F]/g, ' ')
      : '';
    if (!normalizedItemStr || normalizedItemStr.trim().length === 0) {
      if (normalizedItemStr.length > 0) {
        hadExplicitSpace = true;
      } else if ('hasEOL' in item && (item as { hasEOL?: boolean }).hasEOL) {
        hadExplicitSpace = false;
      }
      continue;
    }
    const itemHadSpaceBefore = hadExplicitSpace || /^\s/.test(normalizedItemStr);
    hadExplicitSpace = /\s$/.test(normalizedItemStr);

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const runScale = Math.hypot(tx[0], tx[1]);
    const upScale = Math.hypot(tx[2], tx[3]);
    const rawFontSize = upScale > 0.01 ? upScale : runScale > 0.01 ? runScale : 10;
    // Preserva la dimensione reale anche per etichette tecniche molto piccole (es. 1.5–3.5pt in planimetrie)
    const fontSize = Math.max(0.75, rawFontSize);
    const rawScaleX = upScale > 0.001 && runScale > 0.001 ? runScale / upScale : 1;
    const fontScaleX =
      Math.abs(rawScaleX - 1) > 0.004 && rawScaleX >= 0.35 && rawScaleX <= 2.5
        ? Number(rawScaleX.toFixed(4))
        : undefined;
    const baseX = tx[4];
    const baselineY = tx[5];

    const styleInfo = styles?.[item.fontName];
    const isVerticalWriting = Boolean(styleInfo?.vertical);
    const rawAdvanceUnscaled = isVerticalWriting ? item.height || item.width : item.width;
    const rawAdvance = rawAdvanceUnscaled ? rawAdvanceUnscaled * userUnit : 0;
    const minAdvanceFloor = Math.max(0.35, fontSize * 0.28);
    const totalWidth =
      rawAdvance && rawAdvance > 0
        ? Math.max(rawAdvance, minAdvanceFloor)
        : Math.max(
            minAdvanceFloor,
            fontSize * 0.52 * Math.max(1, normalizedItemStr.trim().length * 0.85)
          );

    const safeRun = runScale > 0.0001 ? runScale : 1;
    const rawUx = runScale > 0.0001 ? tx[0] / safeRun : 1;
    const rawUy = runScale > 0.0001 ? tx[1] / safeRun : 0;
    const safeUp = upScale > 0.0001 ? upScale : 1;
    const rawVx = upScale > 0.0001 ? tx[2] / safeUp : 0;
    const rawVy = upScale > 0.0001 ? tx[3] / safeUp : -1;

    // Per scrittura verticale CJK il verso di avanzamento è ruotato di +90°
    const ux = isVerticalWriting ? -rawUy : rawUx;
    const uy = isVerticalWriting ? rawUx : rawUy;
    const vx = isVerticalWriting ? -rawVy : rawVx;
    const vy = isVerticalWriting ? rawVx : rawVy;
    const isRotated = isVerticalWriting || Math.abs(uy) > 0.02 || ux < 0.98 || vy > -0.85;

    const rawStr = normalizedItemStr;

    const computeOrientedBBox = (startRatio: number, endRatio: number, segText: string) => {
      const trimmedSeg = segText.trim();
      const hasDescenders =
        /[gjpqyç,;()[\]{}|_Q§„¸˛\u0105\u0119\u012F\u0173\u015F\u0163]/.test(trimmedSeg);
      const hasAccentedCaps =
        /[À-ÖØ-Þ\u0100-\u017F]/.test(trimmedSeg) &&
        /[A-ZÀ-ÖØ-Þ]/.test(trimmedSeg.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) &&
        /[\u0300-\u036f]/.test(trimmedSeg.normalize('NFD'));
      const hasAscendersOrCaps =
        /[A-ZÀ-ÖØ-Þ0-9bdfhijklt!?"'()[\]{}/|\\@#$%^&*+=~§°€£$•«»“”‘’¿¡\u00C0-\u024F\u1E00-\u1EFF]/.test(
          trimmedSeg
        ) || /[\u0300-\u036f]/.test(trimmedSeg.normalize('NFD'));

      const rawItemHeightUnscaled = isVerticalWriting ? item.width : item.height;
      const rawItemHeight = rawItemHeightUnscaled ? rawItemHeightUnscaled * userUnit : 0;
      const effectiveItemHeight =
        rawItemHeight && rawItemHeight > 0
          ? Math.min(fontSize * 1.12, Math.max(fontSize * 0.72, rawItemHeight))
          : fontSize;

      const ascender = hasAccentedCaps
        ? Math.max(fontSize * 0.98, effectiveItemHeight * 0.94)
        : hasAscendersOrCaps
          ? Math.max(fontSize * 0.86, effectiveItemHeight * 0.85)
          : fontSize * 0.68;
      const descender = hasDescenders ? fontSize * 0.27 : fontSize * 0.11;

      const sDist = startRatio * totalWidth;
      const minSegAdvance = Math.max(0.35, Math.min(1.5, fontSize * 0.28));
      const eDist = Math.max(sDist + minSegAdvance, endRatio * totalWidth);
      const sx = baseX + ux * sDist;
      const sy = baselineY + uy * sDist;
      const ex = baseX + ux * eDist;
      const ey = baselineY + uy * eDist;

      const c1x = sx + vx * ascender;
      const c1y = sy + vy * ascender;
      const c2x = ex + vx * ascender;
      const c2y = ey + vy * ascender;
      const c3x = ex - vx * descender;
      const c3y = ey - vy * descender;
      const c4x = sx - vx * descender;
      const c4y = sy - vy * descender;

      const minX = Math.max(0, Math.min(viewport.width, Math.min(c1x, c2x, c3x, c4x)));
      const maxX = Math.max(minX, Math.min(viewport.width, Math.max(c1x, c2x, c3x, c4x)));
      const minY = Math.max(0, Math.min(viewport.height, Math.min(c1y, c2y, c3y, c4y)));
      const maxY = Math.max(minY, Math.min(viewport.height, Math.max(c1y, c2y, c3y, c4y)));

      const minBoxDim = Math.max(0.35, Math.min(1.1, fontSize * 0.24));
      const clamped = clampRectToPage({
        x: minX,
        y: minY,
        width: Math.max(minBoxDim, maxX - minX),
        height: Math.max(minBoxDim, maxY - minY),
      });

      return {
        ...clamped,
        segBaseX: sx,
        segBaselineY: sy,
        alongStart: ux * sx + uy * sy,
        alongEnd: ux * ex + uy * ey,
        perpCoord: -uy * sx + ux * sy,
      };
    };

    const fontKey = item.fontName || '';
    let fontProps = pageFontPropsCache.get(fontKey);
    if (!fontProps) {
      let fontObj: PdfJsFontObj | null = null;
      if (fontKey && page.commonObjs.has(fontKey)) {
        try {
          fontObj = page.commonObjs.get(fontKey) as PdfJsFontObj;
        } catch {
          fontObj = null;
        }
      }
      fontProps = resolveFontProps(fontKey, styles, fontObj);
      pageFontPropsCache.set(fontKey, fontProps);
    }

    const measureSegmentRatios = (startIndex: number, endIndex: number): [number, number] => {
      if (rawStr.length === 0) return [0, 1];
      if (startIndex === 0 && endIndex >= rawStr.length) return [0, 1];
      if (fontProps.fontFamily === 'mono') {
        return [startIndex / rawStr.length, Math.min(1, endIndex / rawStr.length)];
      }
      if (measureCtx) {
        const familyStack = fontProps.pdfSystemCss
          ? fontProps.pdfSystemCss
          : fontProps.pdfLoadedName && fontProps.pdfFallbackName
            ? `"${fontProps.pdfLoadedName}", ${fontProps.pdfFallbackName}`
            : fontProps.fontFamily === 'serif'
              ? `"${fontProps.originalFontLabel || 'Times New Roman'}", "Times New Roman", serif`
              : `"${fontProps.originalFontLabel || 'Helvetica'}", Helvetica, Arial, sans-serif`;
        measureCtx.font = `${fontProps.pdfCssStyle} ${fontProps.pdfCssWeight} ${fontSize}px ${familyStack}`;
        const fullW = measureCtx.measureText(rawStr).width;
        if (fullW > 0.5) {
          const sW = measureCtx.measureText(rawStr.slice(0, startIndex)).width;
          const eW = measureCtx.measureText(rawStr.slice(0, endIndex)).width;
          return [Math.max(0, sW / fullW), Math.min(1, eW / fullW)];
        }
      }
      const charWeight = (ch: string) => {
        if (/\s/.test(ch)) return 0.38;
        if (/[ilIj|!.,:;'\`"]/.test(ch)) return 0.46;
        if (/[MWmw@%&]/.test(ch)) return 1.24;
        if (/[A-ZÀ-ÖØ-Þ]/.test(ch)) return 1.08;
        return 0.94;
      };
      let totalWeight = 0;
      for (const ch of rawStr) totalWeight += charWeight(ch);
      totalWeight = Math.max(totalWeight, 1);
      let startW = 0;
      for (let idx = 0; idx < startIndex && idx < rawStr.length; idx++) {
        startW += charWeight(rawStr[idx]);
      }
      let endW = startW;
      for (let idx = startIndex; idx < endIndex && idx < rawStr.length; idx++) {
        endW += charWeight(rawStr[idx]);
      }
      return [startW / totalWeight, Math.min(1, endW / totalWeight)];
    };

    let matchedOpIndex: number | undefined;
    let matchedInvisibleTr = false;
    if (textOps.length > 0) {
      const maxDist = Math.max(4, fontSize * 1.45);
      const maxPerpDist = Math.max(2.6, fontSize * 0.45);
      let bestScore = Infinity;
      for (const tOp of textOps) {
        const d = Math.hypot(tOp.vx - baseX, tOp.vy - baselineY);
        if (d <= maxDist) {
          const score = d + (tOp.isInvisible ? 1.5 : 0);
          if (score < bestScore) {
            bestScore = score;
            matchedOpIndex = tOp.opIndex;
            matchedInvisibleTr = tOp.isInvisible;
          }
          continue;
        }
        // Gestisce più showText/showSpacedText sulla stessa riga dopo un singolo Tm/Td
        const dirDot = ux * tOp.ux + uy * tOp.uy;
        if (dirDot >= 0.94) {
          const dx = baseX - tOp.vx;
          const dy = baselineY - tOp.vy;
          const alongDist = dx * ux + dy * uy;
          const perpDist = Math.abs(-dx * uy + dy * ux);
          if (perpDist <= maxPerpDist && alongDist >= -8 && alongDist <= totalWidth + 420) {
            const score = 10 + perpDist * 3 + alongDist * 0.04 + (tOp.isInvisible ? 1.5 : 0);
            if (score < bestScore) {
              bestScore = score;
              matchedOpIndex = tOp.opIndex;
              matchedInvisibleTr = tOp.isInvisible;
            }
          }
        }
      }
    }

    // Separa segmenti divisi da tab o 2+ spazi consecutivi così sigle/codici adiacenti (es. "APD1  APC3") non si fondano,
    // e controlla ulteriormente se una linea di separazione verticale attraversa l'interno di una frase multi-parola
    const rawSegmentMatches = rawStr.matchAll(/\S+(?: \S+)*/g);
    const resolvedSegments: Array<{ segStr: string; startIdx: number; endIdx: number; firstInItem: boolean }> = [];
    let isFirstSegmentOfItem = true;
    for (const match of rawSegmentMatches) {
      const segStr = match[0];
      const baseStartIdx = match.index ?? 0;
      const baseEndIdx = baseStartIdx + segStr.length;

      if (!isRotated && vectorSeparators.vertical.length > 0 && segStr.includes(' ')) {
        const [fullS, fullE] = measureSegmentRatios(baseStartIdx, baseEndIdx);
        const fullBox = computeOrientedBBox(fullS, fullE, segStr);
        const bandY0 = fullBox.y + fullBox.height * 0.15;
        const bandY1 = fullBox.y + fullBox.height * 0.85;
        const hasCross = hasVerticalSeparatorInBand(
          vectorSeparators,
          fullBox.x + 1,
          fullBox.x + fullBox.width - 1,
          bandY0,
          bandY1
        );
        if (hasCross) {
          const wordMatches = Array.from(segStr.matchAll(/\S+/g));
          let curChunkStart = baseStartIdx + (wordMatches[0]?.index ?? 0);
          let curChunkEnd = curChunkStart + (wordMatches[0]?.[0].length ?? segStr.length);
          let prevWordBox = computeOrientedBBox(
            ...measureSegmentRatios(curChunkStart, curChunkEnd),
            wordMatches[0]?.[0] ?? segStr
          );

          for (let wi = 1; wi < wordMatches.length; wi++) {
            const wm = wordMatches[wi];
            const wStart = baseStartIdx + (wm.index ?? 0);
            const wEnd = wStart + wm[0].length;
            const wBox = computeOrientedBBox(...measureSegmentRatios(wStart, wEnd), wm[0]);
            const crossed = hasVerticalSeparatorInBand(
              vectorSeparators,
              prevWordBox.x + prevWordBox.width - 0.5,
              wBox.x + 0.5,
              bandY0,
              bandY1
            );
            if (crossed) {
              resolvedSegments.push({
                segStr: rawStr.slice(curChunkStart, curChunkEnd),
                startIdx: curChunkStart,
                endIdx: curChunkEnd,
                firstInItem: isFirstSegmentOfItem,
              });
              isFirstSegmentOfItem = false;
              curChunkStart = wStart;
            }
            curChunkEnd = wEnd;
            prevWordBox = wBox;
          }
          resolvedSegments.push({
            segStr: rawStr.slice(curChunkStart, curChunkEnd),
            startIdx: curChunkStart,
            endIdx: curChunkEnd,
            firstInItem: isFirstSegmentOfItem,
          });
          isFirstSegmentOfItem = false;
          continue;
        }
      }

      resolvedSegments.push({
        segStr,
        startIdx: baseStartIdx,
        endIdx: baseEndIdx,
        firstInItem: isFirstSegmentOfItem,
      });
      isFirstSegmentOfItem = false;
    }

    let emittedAny = false;
    for (const seg of resolvedSegments) {
      const [startRatio, endRatio] = measureSegmentRatios(seg.startIdx, seg.endIdx);
      const boxRect = computeOrientedBBox(startRatio, endRatio, seg.segStr);

      rawSpans.push({
        str: seg.segStr,
        x: boxRect.x,
        y: boxRect.y,
        width: boxRect.width,
        height: boxRect.height,
        baseX: boxRect.segBaseX,
        baselineY: boxRect.segBaselineY,
        fontSize,
        fontScaleX,
        isRotated,
        ux,
        uy,
        alongStart: boxRect.alongStart,
        alongEnd: boxRect.alongEnd,
        perpCoord: boxRect.perpCoord,
        hadExplicitSpaceBefore: seg.firstInItem ? itemHadSpaceBefore : true,
        opIndex: matchedOpIndex,
        isInvisibleTr: matchedInvisibleTr,
        ...fontProps,
      });
      emittedAny = true;
    }

    if (!emittedAny) {
      const boxRect = computeOrientedBBox(0, 1, rawStr);
      rawSpans.push({
        str: rawStr.trim(),
        x: boxRect.x,
        y: boxRect.y,
        width: boxRect.width,
        height: boxRect.height,
        baseX: boxRect.segBaseX,
        baselineY: boxRect.segBaselineY,
        fontSize,
        fontScaleX,
        isRotated,
        ux,
        uy,
        alongStart: boxRect.alongStart,
        alongEnd: boxRect.alongEnd,
        perpCoord: boxRect.perpCoord,
        hadExplicitSpaceBefore: itemHadSpaceBefore,
        opIndex: matchedOpIndex,
        isInvisibleTr: matchedInvisibleTr,
        ...fontProps,
      });
    }
  }

  // Separa gli span orizzontali da quelli ruotati per evitare che etichette verticali spezzino le righe orizzontali
  const horizontalSpans = rawSpans.filter((s) => !s.isRotated);
  const rotatedSpans = rawSpans.filter((s) => s.isRotated);

  horizontalSpans.sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  const baselineRows: Array<{ spans: RawSpan[]; avgBaselineY: number }> = [];
  for (const span of horizontalSpans) {
    const lastRow = baselineRows[baselineRows.length - 1];
    if (lastRow) {
      const refSpan = lastRow.spans[0];
      const minRowFont = Math.min(refSpan.fontSize, span.fontSize);
      const tol = Math.max(0.45, Math.min(4.2, minRowFont * 0.24));
      if (Math.abs(span.baselineY - lastRow.avgBaselineY) <= tol) {
        const count = lastRow.spans.length;
        lastRow.avgBaselineY = (lastRow.avgBaselineY * count + span.baselineY) / (count + 1);
        lastRow.spans.push(span);
        continue;
      }
    }
    baselineRows.push({ spans: [span], avgBaselineY: span.baselineY });
  }

  const orderedSpans: RawSpan[] = [];
  for (const row of baselineRows) {
    row.spans.sort((a, b) => a.x - b.x || a.baselineY - b.baselineY);
    orderedSpans.push(...row.spans);
  }

  // Raggruppa gli span ruotati lungo la rispettiva baseline orientata (stesso angolo e offset perpendicolare)
  rotatedSpans.sort(
    (a, b) =>
      Math.atan2(a.uy, a.ux) - Math.atan2(b.uy, b.ux) ||
      a.perpCoord - b.perpCoord ||
      a.alongStart - b.alongStart
  );
  const rotatedRows: Array<{ spans: RawSpan[]; ux: number; uy: number; avgPerp: number }> = [];
  for (const span of rotatedSpans) {
    let matchedRow: (typeof rotatedRows)[number] | null = null;
    for (let r = rotatedRows.length - 1; r >= 0; r--) {
      const candRow = rotatedRows[r];
      if (Math.abs(candRow.ux - span.ux) > 0.04 || Math.abs(candRow.uy - span.uy) > 0.04) {
        continue;
      }
      const minRowFont = Math.min(candRow.spans[0].fontSize, span.fontSize);
      const tol = Math.max(0.45, Math.min(4.2, minRowFont * 0.24));
      if (Math.abs(span.perpCoord - candRow.avgPerp) <= tol) {
        matchedRow = candRow;
        break;
      }
    }
    if (matchedRow) {
      const count = matchedRow.spans.length;
      matchedRow.avgPerp = (matchedRow.avgPerp * count + span.perpCoord) / (count + 1);
      matchedRow.spans.push(span);
    } else {
      rotatedRows.push({ spans: [span], ux: span.ux, uy: span.uy, avgPerp: span.perpCoord });
    }
  }
  for (const rRow of rotatedRows) {
    rRow.spans.sort((a, b) => a.alongStart - b.alongStart || a.perpCoord - b.perpCoord);
    orderedSpans.push(...rRow.spans);
  }

  const isShortAcronymOrNumericCode = (s: string) => {
    const trimmed = s.trim();
    if (!trimmed || trimmed.length > 14) return false;
    const hasDigitOrSep = /[0-9._/\-]/.test(trimmed);
    if (hasDigitOrSep && /^[A-Z0-9À-ÖØ-Þ][A-Z0-9À-ÖØ-Þa-z._/\-:,°Øø+]*$/.test(trimmed)) {
      return true;
    }
    return /^[A-ZÀ-ÖØ-Þ]{2,4}$/.test(trimmed);
  };

  const pageId = fixedPageId ?? `page_${pageNumber}_${Math.random().toString(36).slice(2, 7)}`;
  const mergedBlocks: Array<
    TextBlock & {
      _isRotated?: boolean;
      _ux: number;
      _uy: number;
      _baseX: number;
      _baselineY: number;
      _alongStart: number;
      _alongEnd: number;
      _perpCoord: number;
    }
  > = [];

  const hasSeparatorBetweenSpans = (
    prev: (typeof mergedBlocks)[number],
    span: RawSpan
  ): boolean => {
    if (vectorSeparators.vertical.length === 0 && vectorSeparators.horizontal.length === 0) {
      return false;
    }
    if (span.isRotated || prev._isRotated) {
      const pCx = prev.x + prev.width * 0.5;
      const pCy = prev.y + prev.height * 0.5;
      const sCx = span.x + span.width * 0.5;
      const sCy = span.y + span.height * 0.5;
      return hasAnySeparatorCrossingSegment(vectorSeparators, pCx, pCy, sCx, sCy);
    }

    const tol = Math.max(0.6, Math.min(2.4, Math.min(prev.fontSize, span.fontSize) * 0.25));
    const prevRight = prev.x + prev.width;
    const gapX0 = Math.min(prevRight, span.x) - tol;
    const gapX1 = Math.max(prevRight, span.x) + tol;
    const bandY0 = Math.min(prev.y, span.y) + Math.min(prev.height, span.height) * 0.18;
    const bandY1 = Math.max(prev.y + prev.height, span.y + span.height) - Math.min(prev.height, span.height) * 0.18;

    if (
      bandY1 >= bandY0 &&
      hasVerticalSeparatorInBand(vectorSeparators, gapX0, gapX1, bandY0, bandY1)
    ) {
      return true;
    }

    if (Math.abs(prev.baselineY - span.baselineY) > 0.8) {
      const bMinY = Math.min(prev.baselineY, span.baselineY);
      const bMaxY = Math.max(prev.baselineY, span.baselineY);
      const spanX0 = Math.min(prev.x, span.x);
      const spanX1 = Math.max(prev.x + prev.width, span.x + span.width);
      if (hasHorizontalSeparatorInBand(vectorSeparators, bMinY, bMaxY, spanX0, spanX1)) {
        return true;
      }
    }
    return false;
  };

  for (const span of orderedSpans) {
    // Deduplica eventuali span identici sovrapposti sulla stessa riga (anche ruotati, es. doppio layer CAD / ombra)
    let duplicateTarget: (typeof mergedBlocks)[number] | null = null;
    for (let k = mergedBlocks.length - 1; k >= Math.max(0, mergedBlocks.length - 6); k--) {
      const cand = mergedBlocks[k];
      const sameOrientation =
        Boolean(cand._isRotated) === span.isRotated &&
        Math.abs(cand._ux - span.ux) <= 0.04 &&
        Math.abs(cand._uy - span.uy) <= 0.04;
      const minPairFont = Math.min(cand.fontSize, span.fontSize);
      const perpDiff = span.isRotated
        ? Math.abs(cand._perpCoord - span.perpCoord)
        : Math.abs(cand.baselineY - span.baselineY);
      const interX = Math.max(
        0,
        Math.min(cand.x + cand.width, span.x + span.width) - Math.max(cand.x, span.x)
      );
      const interY = Math.max(
        0,
        Math.min(cand.y + cand.height, span.y + span.height) - Math.max(cand.y, span.y)
      );
      const interArea = interX * interY;
      const minArea = Math.max(0.25, Math.min(cand.width * cand.height, span.width * span.height));

      if (
        sameOrientation &&
        cand.text.trim() === span.str.trim() &&
        perpDiff <= Math.max(0.45, minPairFont * 0.2) &&
        Math.abs((cand.exactFontSize ?? cand.fontSize) - span.fontSize) <=
          Math.max(0.4, Math.min(1.5, minPairFont * 0.2)) &&
        interArea >= minArea * 0.55
      ) {
        duplicateTarget = cand;
        break;
      }
    }

    if (duplicateTarget) {
      const unionRect = clampRectToPage({
        x: Math.min(duplicateTarget.x, span.x),
        y: Math.min(duplicateTarget.y, span.y),
        width:
          Math.max(duplicateTarget.x + duplicateTarget.width, span.x + span.width) -
          Math.min(duplicateTarget.x, span.x),
        height:
          Math.max(duplicateTarget.y + duplicateTarget.height, span.y + span.height) -
          Math.min(duplicateTarget.y, span.y),
      });
      duplicateTarget.x = unionRect.x;
      duplicateTarget.y = unionRect.y;
      duplicateTarget.width = unionRect.width;
      duplicateTarget.height = unionRect.height;
      duplicateTarget._alongStart = Math.min(duplicateTarget._alongStart, span.alongStart);
      duplicateTarget._alongEnd = Math.max(duplicateTarget._alongEnd, span.alongEnd);
      duplicateTarget.isBold = duplicateTarget.isBold || span.isBold;
      duplicateTarget.maskRect = { ...unionRect };
      if (!span.isInvisibleTr) {
        invisibleTrBlockIds.delete(duplicateTarget.id);
      }
      if (typeof span.opIndex === 'number') {
        const prevOp = blockStreamOpIndexMap.get(duplicateTarget.id);
        if (prevOp === undefined || span.opIndex > prevOp) {
          blockStreamOpIndexMap.set(duplicateTarget.id, span.opIndex);
        }
      }
      continue;
    }

    const prev = mergedBlocks[mergedBlocks.length - 1];
    const minPairFont = prev ? Math.min(prev.exactFontSize ?? prev.fontSize, span.fontSize) : span.fontSize;
    const maxFont = prev ? Math.max(prev.exactFontSize ?? prev.fontSize, span.fontSize) : span.fontSize;
    const sameOrientation = Boolean(
      prev &&
        Boolean(prev._isRotated) === span.isRotated &&
        Math.abs(prev._ux - span.ux) <= 0.04 &&
        Math.abs(prev._uy - span.uy) <= 0.04
    );
    const gap = !prev
      ? Infinity
      : span.isRotated
        ? span.alongStart - prev._alongEnd
        : span.x - (prev.x + prev.width);
    const perpOffset = !prev
      ? Infinity
      : span.isRotated
        ? Math.abs(prev._perpCoord - span.perpCoord)
        : Math.abs(prev.baselineY - span.baselineY);
    const sameExactFont = Boolean(
      prev &&
        prev.pdfFontName === span.pdfFontName &&
        prev.pdfCssWeight === span.pdfCssWeight &&
        prev.pdfCssStyle === span.pdfCssStyle
    );
    const sameFamilySibling = Boolean(
      prev &&
        !sameExactFont &&
        prev.originalFontLabel &&
        span.originalFontLabel &&
        prev.originalFontLabel.toLowerCase() === span.originalFontLabel.toLowerCase() &&
        prev.pdfCssWeight === span.pdfCssWeight &&
        prev.pdfCssStyle === span.pdfCssStyle
    );

    const prevTrim = prev ? prev.text.trim() : '';
    const nextTrim = span.str.trim();
    const continuesBrokenCode =
      /[-./:_]$/.test(prevTrim) || /^[-./:_]/.test(nextTrim);
    const bothAreStandaloneCodes =
      prevTrim.length >= 2 &&
      nextTrim.length >= 2 &&
      !continuesBrokenCode &&
      isShortAcronymOrNumericCode(prevTrim) &&
      isShortAcronymOrNumericCode(nextTrim);
    const oneIsCodeOrNumber =
      !continuesBrokenCode &&
      (isShortAcronymOrNumericCode(prevTrim) || isShortAcronymOrNumericCode(nextTrim));

    const maxHorizontalGapExact = bothAreStandaloneCodes
      ? maxFont * 0.16
      : continuesBrokenCode
        ? maxFont * 0.24
        : oneIsCodeOrNumber
          ? maxFont * 0.36
          : maxFont * 0.44;
    const maxHorizontalGapSibling = bothAreStandaloneCodes
      ? maxFont * 0.12
      : oneIsCodeOrNumber
        ? maxFont * 0.24
        : maxFont * 0.28;

    const sizeTol = Math.max(0.35, Math.min(1.1, minPairFont * 0.16));
    const baselineTol =
      minPairFont < 6
        ? Math.max(0.35, minPairFont * 0.2)
        : Math.max(0.45, Math.min(3.8, minPairFont * 0.24));
    const backwardStartOk = prev
      ? span.isRotated
        ? span.alongStart >= prev._alongStart - Math.max(0.6, minPairFont * 0.22)
        : span.x >= prev.x - Math.max(0.6, minPairFont * 0.22)
      : false;
    const sameTrVisibility = prev
      ? invisibleTrBlockIds.has(prev.id) === Boolean(span.isInvisibleTr)
      : false;

    const canMerge =
      prev &&
      sameOrientation &&
      sameTrVisibility &&
      perpOffset <= baselineTol &&
      Math.abs((prev.exactFontSize ?? prev.fontSize) - span.fontSize) <= sizeTol &&
      Math.abs((prev.fontScaleX ?? 1) - (span.fontScaleX ?? 1)) <= 0.025 &&
      prev.fontFamily === span.fontFamily &&
      prev.isBold === span.isBold &&
      prev.isItalic === span.isItalic &&
      backwardStartOk &&
      (sameExactFont
        ? gap >= -minPairFont * 0.35 && gap <= maxHorizontalGapExact
        : sameFamilySibling
          ? gap >= -minPairFont * 0.22 && gap <= maxHorizontalGapSibling
          : false) &&
      !hasSeparatorBetweenSpans(prev, span);

    if (canMerge) {
      const needsSpace =
        (gap > minPairFont * 0.14 ||
          (Boolean(span.hadExplicitSpaceBefore) &&
            gap > -Math.max(0.35, minPairFont * 0.08) &&
            !continuesBrokenCode)) &&
        !prev.text.endsWith(' ') &&
        !span.str.startsWith(' ');
      const joined = prev.text + (needsSpace ? ' ' : '') + span.str;
      const mergedLeft = Math.min(prev.x, span.x);
      const mergedTop = Math.min(prev.y, span.y);
      const mergedRight = Math.max(prev.x + prev.width, span.x + span.width);
      const mergedBottom = Math.max(prev.y + prev.height, span.y + span.height);
      const clampedMerged = clampRectToPage({
        x: mergedLeft,
        y: mergedTop,
        width: mergedRight - mergedLeft,
        height: mergedBottom - mergedTop,
      });

      prev.text = joined;
      prev.originalText = joined;
      prev.x = clampedMerged.x;
      prev.y = clampedMerged.y;
      prev.width = clampedMerged.width;
      prev.height = clampedMerged.height;
      prev._alongStart = Math.min(prev._alongStart, span.alongStart);
      prev._alongEnd = Math.max(prev._alongEnd, span.alongEnd);
      prev.maskRect = { ...clampedMerged };
      if (typeof span.opIndex === 'number') {
        const prevOp = blockStreamOpIndexMap.get(prev.id);
        if (prevOp === undefined || span.opIndex > prevOp) {
          blockStreamOpIndexMap.set(prev.id, span.opIndex);
        }
      }
    } else {
      const clampedRect = clampRectToPage({
        x: span.x,
        y: span.y,
        width: span.width,
        height: span.height,
      });
      const newId = generateId('txt');
      if (typeof span.opIndex === 'number') {
        blockStreamOpIndexMap.set(newId, span.opIndex);
      }
      if (span.isInvisibleTr) {
        invisibleTrBlockIds.add(newId);
      }
      mergedBlocks.push({
        id: newId,
        pageId,
        x: clampedRect.x,
        y: clampedRect.y,
        width: clampedRect.width,
        height: clampedRect.height,
        baselineY: span.baselineY,
        originalText: span.str,
        text: span.str,
        fontSize:
          span.fontSize < 6
            ? Number(span.fontSize.toFixed(2))
            : Number(span.fontSize.toFixed(1)),
        exactFontSize: span.fontSize,
        fontScaleX: span.fontScaleX,
        fontFamily: span.fontFamily,
        isBold: span.isBold,
        isItalic: span.isItalic,
        pdfFontName: span.pdfFontName,
        pdfLoadedName: span.pdfLoadedName,
        pdfFallbackName: span.pdfFallbackName,
        pdfCssWeight: span.pdfCssWeight,
        pdfCssStyle: span.pdfCssStyle,
        pdfBaseFontName: span.pdfBaseFontName,
        pdfSystemCss: span.pdfSystemCss,
        pdfSystemLoadedName: span.pdfSystemLoadedName,
        originalFontLabel: span.originalFontLabel,
        hasEmbeddedFontFace: span.hasEmbeddedFontFace,
        originalIsBold: span.isBold,
        originalIsItalic: span.isItalic,
        useOriginalFont: true,
        color: '#0f172a',
        backgroundColor: '#ffffff',
        isDeleted: false,
        isModified: false,
        source: 'native',
        maskRect: { ...clampedRect },
        _isRotated: span.isRotated,
        _ux: span.ux,
        _uy: span.uy,
        _baseX: span.baseX,
        _baselineY: span.baselineY,
        _alongStart: span.alongStart,
        _alongEnd: span.alongEnd,
        _perpCoord: span.perpCoord,
      });
    }
  }

  for (const blk of mergedBlocks) {
    if (blk._isRotated) {
      const orientMeta: TextBlockOrientation = {
        ux: blk._ux,
        uy: blk._uy,
        dxFromBoxX: blk._baseX - blk.x,
        dyFromBoxY: blk._baselineY - blk.y,
      };
      blk.orientation = orientMeta;
      blockOrientationMetaMap.set(blk.id, orientMeta);
    }
  }

  const cleanMergedBlocks: TextBlock[] = mergedBlocks.map(
    ({ _isRotated, _ux, _uy, _baseX, _baselineY, _alongStart, _alongEnd, _perpCoord, ...rest }) => rest
  );
  const nativeTextValid =
    cleanMergedBlocks.length > 0 && !hasGarbledNativeText(cleanMergedBlocks);

  return {
    id: pageId,
    originalPageIndex: pageNumber - 1,
    width: viewport.width,
    height: viewport.height,
    exactWidthPt: viewport.width,
    exactHeightPt: viewport.height,
    originalMediaBox: { ...box },
    originalCropBox: { ...box },
    originalVisibleBox: { ...box },
    hasExplicitCropBox: false,
    userUnit,
    extraRotation: 0,
    intrinsicRotation: page.rotate || 0,
    blocks: cleanMergedBlocks,
    images: detectedImages,
    imagesSegmented: false,
    maxNativeImageDpi,
    ocrExecuted: false,
    hasNativeText: nativeTextValid,
    isLazyPending: false,
  };
}

export async function loadPdfDocument(
  bytes: Uint8Array,
  options?: { initialPagesLimit?: number }
): Promise<{
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pages: PdfPageModel[];
  pendingPages: Array<{ pageId: string; pageNumber: number }>;
}> {
  // Pass a copy so pdfjs worker transfer never detaches caller's buffer;
  // fontExtraProperties ensures original font names & FontFace data stay accessible
  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({
      data: bytes.slice(),
      fontExtraProperties: true,
    })
  );
  const pdfDoc = await loadingTask.promise;

  const limit = options?.initialPagesLimit ?? 1;
  const immediateCount = Math.min(pdfDoc.numPages, Math.max(1, limit));

  // Analizza immediatamente solo la prima pagina così il viewer apre e renderizza istantaneamente
  const immediatePromises: Array<Promise<PdfPageModel>> = [];
  for (let i = 1; i <= immediateCount; i++) {
    immediatePromises.push(parsePdfPageModel(pdfDoc, i));
  }
  const pages: PdfPageModel[] = await Promise.all(immediatePromises);
  const pendingPages: Array<{ pageId: string; pageNumber: number }> = [];

  if (pdfDoc.numPages > immediateCount) {
    const refTemplate = pages[0];
    for (let i = immediateCount + 1; i <= pdfDoc.numPages; i++) {
      const pageId = `page_${i}_${Math.random().toString(36).slice(2, 7)}`;
      pendingPages.push({ pageId, pageNumber: i });
      pages.push({
        id: pageId,
        originalPageIndex: i - 1,
        width: refTemplate.width,
        height: refTemplate.height,
        exactWidthPt: refTemplate.exactWidthPt,
        exactHeightPt: refTemplate.exactHeightPt,
        originalMediaBox: { ...refTemplate.originalMediaBox },
        originalCropBox: { ...refTemplate.originalCropBox },
        originalVisibleBox: refTemplate.originalVisibleBox
          ? { ...refTemplate.originalVisibleBox }
          : undefined,
        hasExplicitCropBox: false,
        userUnit: refTemplate.userUnit,
        extraRotation: 0,
        intrinsicRotation: refTemplate.intrinsicRotation,
        blocks: [],
        images: [],
        imagesSegmented: false,
        ocrExecuted: false,
        hasNativeText: true,
        isLazyPending: true,
      });
    }
  }

  return { pdfDoc, pages, pendingPages };
}

export async function hydratePendingPdfPages(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pendingPages: Array<{ pageId: string; pageNumber: number }>,
  onBatchReady: (parsedBatch: PdfPageModel[]) => void,
  isCancelled: () => boolean,
  batchSize = 4
): Promise<PdfPageModel[]> {
  const allParsed: PdfPageModel[] = [];
  if (pendingPages.length === 0) return allParsed;

  // Lascia completare il primo paint di Pagina 1 prima di idratare le pagine successive in background
  await new Promise((resolve) => window.setTimeout(resolve, 8));

  for (let start = 0; start < pendingPages.length; start += batchSize) {
    if (isCancelled()) break;
    const chunk = pendingPages.slice(start, start + batchSize);
    const parsed = await Promise.all(
      chunk.map((item) => parsePdfPageModel(pdfDoc, item.pageNumber, item.pageId))
    );
    if (isCancelled()) break;
    allParsed.push(...parsed);
    onBatchReady(parsed);
    // Cede brevemente il thread tra i batch così scrolling, selezione e rendering restano immediati
    await new Promise((resolve) => window.setTimeout(resolve, 4));
  }
  return allParsed;
}

/**
 * Returns true if native blocks appear broken/unmapped (replacement glyphs, Private Use Area,
 * or non-printable symbols instead of readable text), indicating OCR should run automatically.
 */
export function hasGarbledNativeText(blocks: TextBlock[]): boolean {
  if (blocks.length === 0) return false;
  let totalChars = 0;
  let hardGarbledChars = 0;
  let boxFallbackChars = 0;
  let activeBlocks = 0;
  let heavilyGarbledBlocks = 0;

  for (const b of blocks) {
    if (b.isDeleted) continue;
    const stripped = b.text.replace(/\s+/g, '');
    if (!stripped) continue;
    activeBlocks++;

    let blockHardGarbled = 0;
    let blockBoxFallback = 0;
    let blockReadableAlnum = 0;

    for (let i = 0; i < stripped.length; i++) {
      const code = stripped.charCodeAt(i);
      totalChars++;
      const isControl = code < 0x20 || (code >= 0x7f && code <= 0x9f);
      const isPua = code >= 0xe000 && code <= 0xf8ff;
      const isLoneSurrogate =
        (code >= 0xd800 &&
          code <= 0xdbff &&
          (i + 1 >= stripped.length ||
            stripped.charCodeAt(i + 1) < 0xdc00 ||
            stripped.charCodeAt(i + 1) > 0xdfff)) ||
        (code >= 0xdc00 &&
          code <= 0xdfff &&
          (i === 0 || stripped.charCodeAt(i - 1) < 0xd800 || stripped.charCodeAt(i - 1) > 0xdbff));

      if (code === 0xfffd || isPua || isControl || isLoneSurrogate) {
        hardGarbledChars++;
        blockHardGarbled++;
      } else if (code === 0x25a1 || code === 0x25af) {
        blockBoxFallback++;
      } else if (/[A-Za-z0-9À-ÖØ-öø-ÿ]/.test(stripped[i])) {
        blockReadableAlnum++;
      }
    }

    // Conteggia glifi rettangolo vuoto (□/▯) come corrotti solo se il blocco non contiene vero testo leggibile
    const countBoxesAsGarbled =
      blockBoxFallback >= 2 || (blockBoxFallback > 0 && blockReadableAlnum === 0);
    if (countBoxesAsGarbled) {
      boxFallbackChars += blockBoxFallback;
    }

    const blockEffectiveGarbled =
      blockHardGarbled + (countBoxesAsGarbled ? blockBoxFallback : 0);
    if (blockEffectiveGarbled / stripped.length >= 0.5) {
      heavilyGarbledBlocks++;
    }
  }

  if (totalChars === 0) return false;
  const effectiveGarbled = hardGarbledChars + boxFallbackChars;
  if (effectiveGarbled / totalChars >= 0.35) return true;
  if (effectiveGarbled >= 3 && effectiveGarbled / totalChars >= 0.25) return true;
  if (activeBlocks >= 2 && heavilyGarbledBlocks / activeBlocks >= 0.35 && effectiveGarbled >= 4) {
    return true;
  }
  return false;
}

/**
 * Samples the median/dominant background color right around a bounding box
 * on a rendered PDF canvas so text erasure blends seamlessly with the page surface.
 */
export function sampleBackgroundColorFromCanvas(
  canvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number
): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return '#ffffff';

  const padX = Math.max(2, Math.round(3 * scale));
  const sx = Math.max(0, Math.floor(rect.x * scale) - padX);
  const sy = Math.max(0, Math.floor(rect.y * scale));
  const ex = Math.min(canvas.width, Math.ceil((rect.x + rect.width) * scale) + padX);
  const ey = Math.min(canvas.height, Math.ceil((rect.y + rect.height) * scale));
  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);

  const img = ctx.getImageData(sx, sy, sw, sh).data;
  const bins = new Map<string, Array<[number, number, number]>>();
  const stepX = Math.max(1, Math.floor(sw / 28));
  const stepY = Math.max(1, Math.floor(sh / 14));

  for (let y = 0; y < sh; y += stepY) {
    for (let x = 0; x < sw; x += stepX) {
      const idx = (y * sw + x) * 4;
      if (img[idx + 3] < 128) continue;
      const r = img[idx];
      const g = img[idx + 1];
      const b = img[idx + 2];
      const key = `${r >> 3},${g >> 3},${b >> 3}`;
      let list = bins.get(key);
      if (!list) {
        list = [];
        bins.set(key, list);
      }
      list.push([r, g, b]);
    }
  }

  let bestList: Array<[number, number, number]> = [];
  for (const list of bins.values()) {
    if (list.length > bestList.length) bestList = list;
  }
  if (bestList.length === 0) return '#ffffff';

  const rs = bestList.map((p) => p[0]).sort((a, b) => a - b);
  const gs = bestList.map((p) => p[1]).sort((a, b) => a - b);
  const bs = bestList.map((p) => p[2]).sort((a, b) => a - b);
  const mid = Math.floor(bestList.length / 2);
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(rs[mid])}${toHex(gs[mid])}${toHex(bs[mid])}`;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [15, 23, 42];
}

export function ensureReadableTextColor(textColor: string, backgroundColor: string): string {
  const [tr, tg, tb] = parseHexRgb(textColor);
  const [br, bg, bb] = parseHexRgb(backgroundColor);
  const textLum = 0.299 * tr + 0.587 * tg + 0.114 * tb;
  const bgLum = 0.299 * br + 0.587 * bg + 0.114 * bb;
  const rgbDist = Math.abs(tr - br) + Math.abs(tg - bg) + Math.abs(tb - bb);

  if (Math.abs(textLum - bgLum) < 48 && rgbDist < 120) {
    return bgLum > 128 ? '#0f172a' : '#ffffff';
  }
  return textColor;
}

export function sampleTextAndBackgroundColors(
  canvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number
): { backgroundColor: string; textColor: string } {
  const backgroundColor = sampleBackgroundColorFromCanvas(canvas, rect, scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { backgroundColor, textColor: ensureReadableTextColor('#0f172a', backgroundColor) };

  const [bgR, bgG, bgB] = parseHexRgb(backgroundColor);

  const pxX = Math.max(0, Math.floor(rect.x * scale));
  const pxY = Math.max(0, Math.floor(rect.y * scale));
  const pxW = Math.min(canvas.width - pxX, Math.max(1, Math.floor(rect.width * scale)));
  const pxH = Math.min(canvas.height - pxY, Math.max(1, Math.floor(rect.height * scale)));

  if (pxW <= 0 || pxH <= 0) {
    return { backgroundColor, textColor: ensureReadableTextColor('#0f172a', backgroundColor) };
  }

  const data = ctx.getImageData(pxX, pxY, pxW, pxH).data;
  let bestDist = 0;
  let bestR = bgR > 128 ? 15 : 255;
  let bestG = bgG > 128 ? 23 : 255;
  let bestB = bgB > 128 ? 42 : 255;

  const step = Math.max(1, Math.floor((pxW * pxH) / 1600));
  for (let p = 0; p < pxW * pxH; p += step) {
    const idx = p * 4;
    if (data[idx + 3] < 128) continue;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
    if (dist > bestDist) {
      bestDist = dist;
      bestR = r;
      bestG = g;
      bestB = b;
    }
  }

  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const rawTextColor =
    bestDist > 75
      ? `#${toHex(bestR)}${toHex(bestG)}${toHex(bestB)}`
      : bgLum > 128
        ? '#0f172a'
        : '#ffffff';

  return {
    backgroundColor,
    textColor: ensureReadableTextColor(rawTextColor, backgroundColor),
  };
}

/**
 * Creates a realistic 3-page Italian PDF document in memory so users can test
 * text recognition, selection, deletion, editing, and quality export immediately.
 */
export async function createSamplePdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const mono = await doc.embedFont(StandardFonts.Courier);

  // Page 1
  const p1 = doc.addPage([595.28, 841.89]); // A4
  p1.drawRectangle({ x: 0, y: 760, width: 595.28, height: 82, color: rgb(0.06, 0.09, 0.16) });
  p1.drawText('RELAZIONE TECNICA TRIMESTRALE', {
    x: 48,
    y: 800,
    size: 18,
    font: sansBold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('Documento dimostrativo modificabile · Q4 2026', {
    x: 48,
    y: 778,
    size: 11,
    font: sans,
    color: rgb(0.78, 0.83, 0.91),
  });

  p1.drawText('1. Sintesi Esecutiva', {
    x: 48,
    y: 715,
    size: 15,
    font: sansBold,
    color: rgb(0.06, 0.09, 0.16),
  });
  // Green structural line right under the heading baseline
  p1.drawRectangle({
    x: 48,
    y: 710.5,
    width: 499,
    height: 1.8,
    color: rgb(0.09, 0.64, 0.29),
  });

  const p1Lines = [
    'Questo documento PDF contiene blocchi di testo vettoriale pronti per essere',
    'selezionati, modificati o cancellati direttamente nel browser.',
    'Fai clic su qualsiasi riga per ispezionarla oppure doppio clic per editarla.',
  ];
  p1Lines.forEach((line, idx) => {
    p1.drawText(line, {
      x: 48,
      y: 685 - idx * 20,
      size: 11.5,
      font: sans,
      color: rgb(0.2, 0.25, 0.33),
    });
  });

  // Soft tinted summary box
  p1.drawRectangle({
    x: 48,
    y: 510,
    width: 499,
    height: 100,
    color: rgb(0.94, 0.96, 0.99),
    borderColor: rgb(0.8, 0.85, 0.92),
    borderWidth: 1,
  });
  p1.drawText('Dati Principali di Progetto', {
    x: 64,
    y: 584,
    size: 12.5,
    font: sansBold,
    color: rgb(0.11, 0.3, 0.85),
  });
  p1.drawText('Responsabile: Ing. Marco Bellini', {
    x: 64,
    y: 560,
    size: 11,
    font: sans,
    color: rgb(0.15, 0.2, 0.28),
  });
  p1.drawText('Codice Commessa: PRJ-2026-884', {
    x: 64,
    y: 540,
    size: 11,
    font: mono,
    color: rgb(0.15, 0.2, 0.28),
  });
  p1.drawText('Stato Approvazione: In Revisione Finale', {
    x: 64,
    y: 520,
    size: 11,
    font: sans,
    color: rgb(0.15, 0.2, 0.28),
  });

  p1.drawText('Tabella Riepilogo Costi (Valori modificabili)', {
    x: 48,
    y: 465,
    size: 13.5,
    font: sansBold,
    color: rgb(0.06, 0.09, 0.16),
  });

  const rows = [
    ['Voce di Spesa', 'Reparto', 'Importo EUR'],
    ['Infrastruttura Cloud', 'Sistemi', '4.250,00'],
    ['Licenze Software', 'Operazioni', '1.890,00'],
    ['Consulenza Tecnica', 'Ingegneria', '3.400,00'],
    ['Totale Trimestrale', 'Consolidato', '9.540,00'],
  ];
  rows.forEach((row, rIdx) => {
    const y = 430 - rIdx * 28;
    if (rIdx === 0) {
      p1.drawRectangle({ x: 48, y: y - 7, width: 499, height: 24, color: rgb(0.93, 0.94, 0.96) });
    } else {
      // Green horizontal separator line right below row text
      p1.drawRectangle({ x: 48, y: y - 4.5, width: 499, height: 1.2, color: rgb(0.09, 0.64, 0.29) });
    }
    const f = rIdx === 0 || rIdx === rows.length - 1 ? sansBold : sans;
    p1.drawText(row[0], { x: 58, y, size: 10.5, font: f, color: rgb(0.09, 0.13, 0.2) });
    p1.drawText(row[1], { x: 270, y, size: 10.5, font: f, color: rgb(0.25, 0.3, 0.38) });
    p1.drawText(row[2], { x: 455, y, size: 10.5, font: mono, color: rgb(0.09, 0.13, 0.2) });
  });

  p1.drawText('Pagina 1 di 3 · Documento generato per test di modifica PDF', {
    x: 48,
    y: 42,
    size: 9.5,
    font: sans,
    color: rgb(0.45, 0.5, 0.58),
  });

  // Page 2
  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawText('2. Clausole Contrattuali e Note Legali', {
    x: 48,
    y: 780,
    size: 16,
    font: serif,
    color: rgb(0.06, 0.09, 0.16),
  });
  const p2Lines = [
    'Articolo 1 - Oggetto della fornitura e requisiti di qualita.',
    'Il fornitore garantisce la piena conformita dei file consegnati agli standard',
    'di archiviazione digitale e leggibilita tipografica richiesti dal cliente.',
    '',
    'Articolo 2 - Riservatezza e rimozione dei dati sensibili.',
    'Eventuali informazioni riservate possono essere rimosse in modo definitivo',
    'utilizzando la modalita di esportazione PDF appiattita ad alta risoluzione.',
    '',
    'Nota interna da cancellare: Sconto straordinario del 15% applicato.',
  ];
  p2Lines.forEach((line, idx) => {
    if (!line) return;
    p2.drawText(line, {
      x: 48,
      y: 740 - idx * 24,
      size: 12,
      font: idx === p2Lines.length - 1 ? sansBold : serif,
      color: idx === p2Lines.length - 1 ? rgb(0.75, 0.15, 0.15) : rgb(0.15, 0.18, 0.24),
    });
  });

  p2.drawText('Pagina 2 di 3 · Sezione Contrattuale', {
    x: 48,
    y: 42,
    size: 9.5,
    font: sans,
    color: rgb(0.45, 0.5, 0.58),
  });

  // Page 3
  const p3 = doc.addPage([595.28, 841.89]);
  p3.drawText('3. Specifiche di Esportazione e Qualita', {
    x: 48,
    y: 780,
    size: 16,
    font: sansBold,
    color: rgb(0.06, 0.09, 0.16),
  });
  const p3Lines = [
    'Puoi esportare il risultato finale nei seguenti formati:',
    '- PDF Vettoriale: mantiene il testo selezionabile e le modifiche leggere.',
    '- PDF Appiattito / Sicuro: fonde le modifiche nei pixel alla risoluzione DPI scelta.',
    '- PNG / JPEG / WebP: immagini singole o archivio ZIP multi-pagina.',
    '- DOCX / TXT / HTML: estrazione strutturata di tutto il testo aggiornato.',
  ];
  p3Lines.forEach((line, idx) => {
    p3.drawText(line, {
      x: 48,
      y: 738 - idx * 26,
      size: 11.5,
      font: sans,
      color: rgb(0.18, 0.23, 0.32),
    });
  });
  p3.drawText('Pagina 3 di 3 · Fine Documento', {
    x: 48,
    y: 42,
    size: 9.5,
    font: sans,
    color: rgb(0.45, 0.5, 0.58),
  });

  return doc.save();
}

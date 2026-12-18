import { createWorker, type Worker } from 'tesseract.js';
import type * as pdfjsLib from 'pdfjs-dist';
import type { PdfPageModel, TextBlock } from '../types/pdf';
import { computeSafePreviewScale } from './pdfjsConfig';
import {
  generateId,
  hasGarbledNativeText,
  registerBlockOrientationMeta,
  sampleTextAndBackgroundColors,
} from './pdfLoader';

export type OcrLanguage = 'ita+eng' | 'ita' | 'eng';

/**
 * Determines whether a page should undergo automatic OCR text recognition on load:
 * - Scanned / image-only / flattened PDFs (0 native text blocks)
 * - Outlined/vectorized font PDFs (text converted to curves)
 * - Broken ToUnicode/Type3 glyph PDFs (garbled PUA / replacement symbols)
 * - Hybrid scanned PDFs with only tiny native headers/footers/watermarks alongside large image content
 */
export function pageNeedsAutoTextRecognition(page: PdfPageModel): boolean {
  if (page.ocrExecuted) return false;
  const activeNative = page.blocks.filter(
    (b) => !b.isDeleted && b.source === 'native' && b.text.trim().length > 0
  );
  if (activeNative.length === 0 || !page.hasNativeText || hasGarbledNativeText(activeNative)) {
    return true;
  }

  let charCount = 0;
  let garbledBlockCount = 0;
  let shortFragmentCount = 0;
  let textArea = 0;

  for (const b of activeNative) {
    const stripped = b.text.replace(/\s+/g, '');
    charCount += stripped.length;
    textArea += Math.max(0, b.width) * Math.max(0, b.height);
    if (stripped.length <= 2) {
      shortFragmentCount++;
    }
    if (hasGarbledNativeText([b])) {
      garbledBlockCount++;
    }
  }

  // Testo nativo parzialmente corrotto (alcuni font/blocchi rotti su pagina ibrida)
  if (
    garbledBlockCount >= 2 ||
    (garbledBlockCount >= 1 && garbledBlockCount / activeNative.length >= 0.12)
  ) {
    return true;
  }

  const pageArea = Math.max(1, page.width * page.height);
  const activeImages = (page.images ?? []).filter((img) => !img.isDeleted);
  const rasterImages = activeImages.filter(
    (img) => !img.id.startsWith('line_') && !img.id.startsWith('seg_line_')
  );
  const imageArea = rasterImages.reduce((acc, img) => acc + img.width * img.height, 0);
  const imageCoverage = imageArea / pageArea;
  const textCoverage = textArea / pageArea;
  const avgCharsPerBlock = charCount / activeNative.length;

  // Su tavole tecniche / AutoCAD con testo nativo integro e nessuna immagine raster rilevante
  // non forzare l'OCR solo perché molte quote sono brevi ("120", "Ø8", "A", "B").
  if (
    activeNative.length >= 6 &&
    garbledBlockCount === 0 &&
    charCount >= 18 &&
    imageCoverage < 0.08
  ) {
    return false;
  }

  if (charCount < 24) return true;
  if (activeNative.length <= 4 && charCount < 48 && imageCoverage >= 0.3) {
    return true;
  }
  if (
    imageCoverage >= 0.25 &&
    ((charCount < 90 && textCoverage < 0.035) ||
      (activeNative.length <= 8 && charCount < 140 && imageCoverage >= 0.4))
  ) {
    return true;
  }
  if (
    activeNative.length >= 4 &&
    (avgCharsPerBlock < 2.2 || shortFragmentCount / activeNative.length >= 0.65) &&
    (imageCoverage >= 0.12 || charCount < 80)
  ) {
    return true;
  }

  return false;
}

export async function renderPageCanvasForAnalysis(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageModel: PdfPageModel,
  desiredScale = 2.2,
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null
): Promise<{
  canvas: HTMLCanvasElement;
  textlessCanvas: HTMLCanvasElement | null;
  scale: number;
}> {
  const page = await pdfDoc.getPage(pageModel.originalPageIndex + 1);
  const totalRotation =
    (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
  const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
  const isCompactDevice =
    typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const sparseOrNoNativeText = !pageModel.hasNativeText || pageModel.blocks.length < 10;
  const isLargeSheet = Math.max(baseVp.width, baseVp.height) > 900;
  const effectiveDesired = Math.max(
    desiredScale,
    isCompactDevice ? 2.2 : sparseOrNoNativeText ? 3.0 : 2.5
  );
  const rawSafeScale = computeSafePreviewScale(
    baseVp.width,
    baseVp.height,
    effectiveDesired,
    isCompactDevice
  );
  const analysisDimCap = isCompactDevice
    ? sparseOrNoNativeText
      ? 2400
      : 2100
    : sparseOrNoNativeText && isLargeSheet
      ? 3800
      : sparseOrNoNativeText
        ? 3400
        : 3000;
  const analysisAreaCap = isCompactDevice
    ? sparseOrNoNativeText
      ? 4_500_000
      : 3_600_000
    : sparseOrNoNativeText && isLargeSheet
      ? 10_500_000
      : sparseOrNoNativeText
        ? 7_800_000
        : 5_600_000;
  const dimScale = Math.min(
    analysisDimCap / Math.max(1, baseVp.width),
    analysisDimCap / Math.max(1, baseVp.height)
  );
  const areaScale = Math.sqrt(analysisAreaCap / Math.max(1, baseVp.width * baseVp.height));
  const scale = Math.max(0.35, Math.min(rawSafeScale, dimScale, areaScale));
  const viewport = page.getViewport({ scale, rotation: totalRotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Impossibile inizializzare il canvas di analisi.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  let textlessCanvas: HTMLCanvasElement | null = null;
  if (textlessPdfDoc && pageModel.hasNativeText) {
    try {
      const tlPage = await textlessPdfDoc.getPage(pageModel.originalPageIndex + 1);
      const tlCanvas = document.createElement('canvas');
      tlCanvas.width = canvas.width;
      tlCanvas.height = canvas.height;
      const tlCtx = tlCanvas.getContext('2d', { willReadFrequently: true });
      if (tlCtx) {
        tlCtx.fillStyle = '#ffffff';
        tlCtx.fillRect(0, 0, tlCanvas.width, tlCanvas.height);
        await tlPage.render({
          canvasContext: tlCtx,
          viewport,
          canvas: tlCanvas,
          annotationMode: 0,
        }).promise;
        textlessCanvas = tlCanvas;
      }
    } catch {
      textlessCanvas = null;
    }
  }

  return { canvas, textlessCanvas, scale };
}

function rectsOverlapRatio(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ox * oy;
  const minArea = Math.max(1, Math.min(a.width * a.height, b.width * b.height));
  return inter / minArea;
}

function isLikelyOcrNoise(text: string, confidence: number): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Scarta falsi glifi generati da linee/bordi/simboli grafici/punteggiatura isolata
  if (
    /^[|│┃¦‖_─━═\-–—▀▁▂▃▄▅▆▇█▉▊▋▌▍▎▏▐░▒▓■□▪▫▬▲△▼▽◆◇○●◎★☆•·\[\]{}()<>.,:;'"`~^*+=\\\/]+$/.test(
      trimmed
    )
  ) {
    return true;
  }

  const alnumOnly = trimmed.replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ]/g, '');
  if (alnumOnly.length === 0) {
    // Consenti singoli simboli tecnici essenziali (€, $, %, Ø, °) con buona confidenza
    return !(trimmed.length === 1 && /[€$%°Øø±]/.test(trimmed) && confidence >= 32);
  }

  if (trimmed.length === 1) {
    if (/^[l|I!1]$/.test(trimmed) && confidence < 42) return true;
    if (/^[0-9]$/.test(trimmed)) return confidence < 12;
    if (/^[A-Za-zÀ-ÖØ-öø-ÿ]$/.test(trimmed)) return confidence < 20;
    return confidence < 16;
  }

  // Preserva sigle tecniche, codici alfanumerici (APD1, APC3, SAP, LED) e numeri con trattini/punti (A-1, 12.5, 3/2)
  const isTechnicalCodeOrNumber =
    alnumOnly.length >= 2 &&
    /^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ._/\-,:°Øø+%]*$/.test(trimmed) &&
    (/[0-9]/.test(alnumOnly) || /^[A-ZÀ-ÖØ-Þ]{2,10}$/.test(alnumOnly) || /[-._/]/.test(trimmed));

  if (isTechnicalCodeOrNumber) {
    return confidence < 8;
  }

  if (trimmed.length >= 4 && alnumOnly.length / trimmed.length < 0.3 && confidence < 45) {
    return true;
  }

  if (trimmed.length <= 2 && confidence < 20) return true;
  if (confidence < 16 && alnumOnly.length < 3) return true;
  return false;
}

function isCodeOrAcronymToken(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/[0-9]/.test(t)) return true;
  if (t.length <= 10 && /^[A-Z0-9À-ÖØ-Þ._/\-:+%Øø]+$/.test(t)) return true;
  return false;
}

interface BboxRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TesseractWordExt {
  text: string;
  confidence?: number;
  bbox: BboxRect;
  is_bold?: boolean;
  is_italic?: boolean;
  is_monospace?: boolean;
  is_serif?: boolean;
  font_name?: string;
  symbols?: Array<{
    text: string;
    confidence?: number;
    bbox: BboxRect;
  }>;
}

function estimateStripPaperLuminance(data: Uint8ClampedArray, totalPixels: number): number {
  if (totalPixels <= 0) return 255;
  const step = Math.max(1, Math.floor(totalPixels / 120));
  const lums: number[] = [];
  for (let i = 0; i < totalPixels; i += step) {
    const idx = i * 4;
    if (data[idx + 3] < 64) continue;
    lums.push(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
  }
  if (lums.length === 0) return 255;
  lums.sort((a, b) => a - b);
  return lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.82))];
}

function hasRasterVerticalDividerInStrip(
  ctx: CanvasRenderingContext2D | null,
  canvasW: number,
  canvasH: number,
  xLeft: number,
  xRight: number,
  yTop: number,
  yBottom: number,
  wordHeight: number
): boolean {
  if (!ctx || canvasW <= 0 || canvasH <= 0) return false;
  const padY = Math.max(4, Math.round(wordHeight * 0.36));
  const sx = Math.max(0, Math.floor(xLeft));
  const ex = Math.min(canvasW, Math.ceil(xRight));
  const sy = Math.max(0, Math.floor(yTop - padY));
  const ey = Math.min(canvasH, Math.ceil(yBottom + padY));
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 2 || sh < 8 || sw > Math.max(240, wordHeight * 12)) return false;

  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const paperLum = estimateStripPaperLuminance(data, sw * sh);
  const darkCutoff = Math.max(32, paperLum - 38);

  const isInkPx = (lx: number, ly: number): boolean => {
    const idx = (ly * sw + lx) * 4;
    if (data[idx + 3] < 96) return false;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    return lum <= darkCutoff;
  };

  // Traccia ogni colonna candidata con tolleranza ±1px per leggere inclinazioni di scansione
  for (let lx = 0; lx < sw; lx++) {
    let hitRows = 0;
    let longestRun = 0;
    let currentRun = 0;
    let upperExtHits = 0;
    let lowerExtHits = 0;
    const extRows = Math.max(2, Math.floor(padY * 0.65));

    for (let ly = 0; ly < sh; ly++) {
      const hit =
        isInkPx(lx, ly) ||
        (lx > 0 && isInkPx(lx - 1, ly)) ||
        (lx + 1 < sw && isInkPx(lx + 1, ly));
      if (hit) {
        hitRows++;
        currentRun++;
        if (currentRun > longestRun) longestRun = currentRun;
        if (ly < extRows) upperExtHits++;
        if (ly >= sh - extRows) lowerExtHits++;
      } else {
        currentRun = 0;
      }
    }

    const verticalCoverage = hitRows / sh;
    const runCoverage = longestRun / sh;
    const extendsOutsideGlyphs = upperExtHits >= 1 && lowerExtHits >= 1;
    if (
      (verticalCoverage >= 0.78 && runCoverage >= 0.65) ||
      (verticalCoverage >= 0.66 && extendsOutsideGlyphs)
    ) {
      return true;
    }
  }

  return false;
}

function isDividerGlyphArtifactWord(
  ctx: CanvasRenderingContext2D | null,
  canvasW: number,
  canvasH: number,
  word: TesseractWordExt,
  lineHeight: number
): boolean {
  const t = word.text.trim();
  if (/^[|│┃¦‖]+$/.test(t)) return true;
  if (t.length !== 1 || !/[Il!1\]\[]/.test(t)) return false;

  const w = Math.max(1, word.bbox.x1 - word.bbox.x0);
  const h = Math.max(1, word.bbox.y1 - word.bbox.y0);
  if (h / w < 3.4 && h <= lineHeight * 1.15) return false;

  return hasRasterVerticalDividerInStrip(
    ctx,
    canvasW,
    canvasH,
    word.bbox.x0 - 1,
    word.bbox.x1 + 1,
    word.bbox.y0,
    word.bbox.y1,
    Math.max(8, lineHeight)
  );
}

function splitWordByRasterDividersOrWideGaps(
  word: TesseractWordExt,
  ctx: CanvasRenderingContext2D | null,
  canvasW: number,
  canvasH: number,
  wordHeight: number
): TesseractWordExt[] {
  const syms = word.symbols;
  if (!syms || syms.length < 2) return [word];

  const avgSymW =
    syms.reduce((sum, s) => sum + Math.max(1, s.bbox.x1 - s.bbox.x0), 0) / syms.length;
  const groups: Array<typeof syms> = [[syms[0]]];

  for (let i = 1; i < syms.length; i++) {
    const prevS = syms[i - 1];
    const currS = syms[i];
    const sGap = currS.bbox.x0 - prevS.bbox.x1;

    const splitByRule =
      sGap >= 1.5 &&
      hasRasterVerticalDividerInStrip(
        ctx,
        canvasW,
        canvasH,
        prevS.bbox.x1 - 1,
        currS.bbox.x0 + 1,
        Math.min(prevS.bbox.y0, currS.bbox.y0),
        Math.max(prevS.bbox.y1, currS.bbox.y1),
        wordHeight
      );
    const splitByWideGap = sGap > Math.max(wordHeight * 1.05, avgSymW * 1.9, 8);

    if (splitByRule || splitByWideGap) {
      groups.push([currS]);
    } else {
      groups[groups.length - 1].push(currS);
    }
  }

  if (groups.length <= 1) return [word];

  return groups
    .map((grp) => {
      const text = grp.map((s) => s.text).join('').trim();
      if (!text) return null;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let confSum = 0;
      let confCnt = 0;
      for (const s of grp) {
        x0 = Math.min(x0, s.bbox.x0);
        y0 = Math.min(y0, s.bbox.y0);
        x1 = Math.max(x1, s.bbox.x1);
        y1 = Math.max(y1, s.bbox.y1);
        if (typeof s.confidence === 'number') {
          confSum += s.confidence;
          confCnt++;
        }
      }
      return {
        ...word,
        text,
        confidence: confCnt > 0 ? confSum / confCnt : word.confidence,
        bbox: { x0, y0, x1, y1 },
        symbols: grp,
      } as TesseractWordExt;
    })
    .filter((w): w is TesseractWordExt => Boolean(w));
}

function inferOcrFontFamily(words: TesseractWordExt[], joinedText: string): 'sans' | 'serif' | 'mono' {
  for (const w of words) {
    const fname = (w.font_name ?? '').toLowerCase();
    if (w.is_monospace || /(?:mono|courier|consol|ocr[- ]?[ab]|fixed|typewriter)/.test(fname)) {
      return 'mono';
    }
    if (w.is_serif || /(?:serif|times|roman|garamond|palatino|georgia|cambria)/.test(fname)) {
      return 'serif';
    }
  }

  // Euristica di passo costante per sigle/codici tabulari quando Tesseract non espone font_name
  const advances: number[] = [];
  for (const w of words) {
    if (!w.symbols || w.symbols.length < 3) continue;
    for (let i = 0; i < w.symbols.length; i++) {
      const s = w.symbols[i];
      if (!/[A-Za-z0-9]/.test(s.text)) continue;
      const wPx = s.bbox.x1 - s.bbox.x0;
      if (wPx > 2) advances.push(wPx);
    }
  }
  if (advances.length >= 4 && /[0-9]/.test(joinedText)) {
    const mean = advances.reduce((a, b) => a + b, 0) / advances.length;
    const maxDev = Math.max(...advances.map((v) => Math.abs(v - mean)));
    if (mean > 2 && maxDev / mean <= 0.16) {
      return 'mono';
    }
  }

  return 'sans';
}

function refineOcrSegmentInkBounds(
  ctx: CanvasRenderingContext2D | null,
  canvasW: number,
  canvasH: number,
  bbox: BboxRect
): BboxRect {
  if (!ctx || canvasW <= 0 || canvasH <= 0) return bbox;
  const sx = Math.max(0, Math.floor(bbox.x0));
  const sy = Math.max(0, Math.floor(bbox.y0));
  const ex = Math.min(canvasW, Math.ceil(bbox.x1));
  const ey = Math.min(canvasH, Math.ceil(bbox.y1));
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 3 || sh < 4 || sw * sh > 220_000) return bbox;

  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const paperLum = estimateStripPaperLuminance(data, sw * sh);
  const inkThresh = Math.max(28, paperLum - 34);

  let topInk = 0;
  while (topInk < sh - 2) {
    let rowInk = 0;
    for (let x = 0; x < sw; x++) {
      const idx = (topInk * sw + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum <= inkThresh) rowInk++;
    }
    // Scarta eventuali bordi orizzontali continui (> 88% larghezza) o righe completamente vuote sui margini
    if (rowInk === 0 || (topInk <= 2 && rowInk >= sw * 0.88)) {
      topInk++;
    } else {
      break;
    }
  }

  let botInk = sh - 1;
  while (botInk > topInk + 1) {
    let rowInk = 0;
    for (let x = 0; x < sw; x++) {
      const idx = (botInk * sw + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum <= inkThresh) rowInk++;
    }
    if (rowInk === 0 || (botInk >= sh - 3 && rowInk >= sw * 0.88)) {
      botInk--;
    } else {
      break;
    }
  }

  return {
    x0: bbox.x0,
    y0: sy + topInk,
    x1: bbox.x1,
    y1: sy + botInk + 1,
  };
}

export async function createOcrWorker(
  language: OcrLanguage = 'ita+eng',
  onProgress?: (progress: number) => void
): Promise<Worker> {
  return createWorker(language, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });
}

type RotCW = 0 | 90 | 180 | 270;

interface OcrSegment {
  text: string;
  confidence: number;
  bbox: BboxRect;
  isBold: boolean;
  isItalic: boolean;
  fontFamily: 'sans' | 'serif' | 'mono';
  lineBaselineY?: number;
}

interface OcrPassResult {
  rotCW: RotCW;
  rotW: number;
  rotH: number;
  segments: OcrSegment[];
  validWordCount: number;
  highConfWordCount: number;
  validAlnumChars: number;
  avgConf: number;
  score: number;
}

function createRotatedCanvas(src: HTMLCanvasElement, rotCW: RotCW): HTMLCanvasElement {
  const out = document.createElement('canvas');
  const w = src.width;
  const h = src.height;
  if (rotCW === 90 || rotCW === 270) {
    out.width = h;
    out.height = w;
  } else {
    out.width = w;
    out.height = h;
  }
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  if (rotCW === 0) {
    ctx.drawImage(src, 0, 0);
  } else if (rotCW === 90) {
    ctx.translate(h, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 0, 0);
  } else if (rotCW === 180) {
    ctx.translate(w, h);
    ctx.rotate(Math.PI);
    ctx.drawImage(src, 0, 0);
  } else {
    ctx.translate(0, w);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(src, 0, 0);
  }
  return out;
}

/**
 * Builds a clean OCR-only canvas copy with long continuous thin horizontal/vertical table borders
 * and CAD frame lines suppressed to paper white while keeping touching or crossing glyph strokes intact.
 */
function buildLineCleanOcrCanvas(
  src: HTMLCanvasElement,
  scale: number
): { cleanCanvas: HTMLCanvasElement; didClean: boolean; inkCount: number } {
  const w = src.width;
  const h = src.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const srcCtx = src.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !srcCtx || w < 32 || h < 32) {
    if (outCtx) outCtx.drawImage(src, 0, 0);
    return { cleanCanvas: out, didClean: false, inkCount: 0 };
  }

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;
  const paperLum = estimateStripPaperLuminance(data, total);
  const inkCutoff = Math.max(28, paperLum - 36);

  const ink = new Uint8Array(total);
  let inkCount = 0;
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    if (data[idx + 3] < 64) continue;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    if (lum <= inkCutoff) {
      ink[i] = 1;
      inkCount++;
    }
  }

  if (inkCount < 40) {
    outCtx.putImageData(imgData, 0, 0);
    return { cleanCanvas: out, didClean: false, inkCount };
  }

  const minRuleLenPx = Math.max(42, Math.round(scale * 20));
  const maxThickPx = Math.max(3, Math.ceil(scale * 1.45));
  const eraseMask = new Uint8Array(total);
  let eraseCount = 0;

  // 1. Horizontal thin straight rules (preserving pixels where perpendicular glyph stroke exceeds maxThickPx)
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let x = 0;
    while (x < w) {
      if (!ink[rowOff + x]) {
        x++;
        continue;
      }
      let endX = x + 1;
      while (endX < w && ink[rowOff + endX]) endX++;
      const runLen = endX - x;
      if (runLen >= minRuleLenPx) {
        let thinCols = 0;
        const colToErase = new Uint8Array(runLen);
        for (let lx = 0; lx < runLen; lx++) {
          const cx = x + lx;
          let top = y;
          while (top > 0 && y - top <= maxThickPx && ink[(top - 1) * w + cx]) top--;
          let bot = y;
          while (bot + 1 < h && bot - y <= maxThickPx && ink[(bot + 1) * w + cx]) bot++;
          if (bot - top + 1 <= maxThickPx) {
            thinCols++;
            colToErase[lx] = 1;
          }
        }
        if (thinCols >= runLen * 0.45) {
          for (let lx = 0; lx < runLen; lx++) {
            if (!colToErase[lx]) continue;
            const p = rowOff + x + lx;
            if (!eraseMask[p]) {
              eraseMask[p] = 1;
              eraseCount++;
            }
          }
        }
      }
      x = endX;
    }
  }

  // 2. Vertical thin straight rules
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!ink[y * w + x]) {
        y++;
        continue;
      }
      let endY = y + 1;
      while (endY < h && ink[endY * w + x]) endY++;
      const runLen = endY - y;
      if (runLen >= minRuleLenPx) {
        let thinRows = 0;
        const rowToErase = new Uint8Array(runLen);
        for (let ly = 0; ly < runLen; ly++) {
          const cy = y + ly;
          const rowOff = cy * w;
          let left = x;
          while (left > 0 && x - left <= maxThickPx && ink[rowOff + left - 1]) left--;
          let right = x;
          while (right + 1 < w && right - x <= maxThickPx && ink[rowOff + right + 1]) right++;
          if (right - left + 1 <= maxThickPx) {
            thinRows++;
            rowToErase[ly] = 1;
          }
        }
        if (thinRows >= runLen * 0.45) {
          for (let ly = 0; ly < runLen; ly++) {
            if (!rowToErase[ly]) continue;
            const p = (y + ly) * w + x;
            if (!eraseMask[p]) {
              eraseMask[p] = 1;
              eraseCount++;
            }
          }
        }
      }
      y = endY;
    }
  }

  if (eraseCount >= 60) {
    const fillVal = Math.min(255, Math.max(245, Math.round(paperLum)));
    for (let i = 0; i < total; i++) {
      if (!eraseMask[i]) continue;
      const idx = i * 4;
      data[idx] = fillVal;
      data[idx + 1] = fillVal;
      data[idx + 2] = fillVal;
      data[idx + 3] = 255;
    }
    outCtx.putImageData(imgData, 0, 0);
    return { cleanCanvas: out, didClean: true, inkCount: Math.max(0, inkCount - eraseCount) };
  }

  outCtx.putImageData(imgData, 0, 0);
  return { cleanCanvas: out, didClean: false, inkCount };
}

/**
 * Extracts only dark/colored header or banner bands (luminance <= 130) that contain
 * light foreground text (luminance >= 185) and inverts them onto white paper so OCR
 * recovers white-on-dark titles without scanning empty light regions.
 */
function buildInvertedBannerOcrCanvas(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const w = src.width;
  const h = src.height;
  const srcCtx = src.getContext('2d', { willReadFrequently: true });
  if (!srcCtx || w < 32 || h < 32) return null;

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const srcPx = imgData.data;
  const darkRowMask = new Uint8Array(h);
  const stepX = Math.max(1, Math.floor(w / 160));
  let activeDarkRows = 0;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let darkCount = 0;
    let brightCount = 0;
    let sampled = 0;
    for (let x = 0; x < w; x += stepX) {
      const idx = (rowOff + x) * 4;
      if (srcPx[idx + 3] < 64) continue;
      const lum = 0.299 * srcPx[idx] + 0.587 * srcPx[idx + 1] + 0.114 * srcPx[idx + 2];
      sampled++;
      if (lum <= 130) darkCount++;
      else if (lum >= 185) brightCount++;
    }
    if (sampled >= 8 && darkCount >= sampled * 0.22 && brightCount >= 2) {
      darkRowMask[y] = 1;
      activeDarkRows++;
    }
  }

  if (activeDarkRows < 10) return null;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    out.width = 0;
    out.height = 0;
    return null;
  }

  const outData = outCtx.createImageData(w, h);
  const dst = outData.data;
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    if (!darkRowMask[y]) {
      for (let x = 0; x < w; x++) {
        const idx = (rowOff + x) * 4;
        dst[idx] = 255;
        dst[idx + 1] = 255;
        dst[idx + 2] = 255;
        dst[idx + 3] = 255;
      }
      continue;
    }

    for (let x = 0; x < w; x++) {
      const idx = (rowOff + x) * 4;
      const lum = 0.299 * srcPx[idx] + 0.587 * srcPx[idx + 1] + 0.114 * srcPx[idx + 2];
      // Invert bright ink inside dark regions to crisp dark text on white
      const inv = lum >= 145 ? Math.max(0, Math.min(255, Math.round((255 - lum) * 1.4))) : 255;
      dst[idx] = inv;
      dst[idx + 1] = inv;
      dst[idx + 2] = inv;
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outData, 0, 0);
  return out;
}

/**
 * Enhances low-contrast gray or faded scanned text for clearer Tesseract decoding.
 */
function buildBoostedContrastOcrCanvas(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const w = src.width;
  const h = src.height;
  const srcCtx = src.getContext('2d', { willReadFrequently: true });
  if (!srcCtx || w < 32 || h < 32) return null;

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const total = w * h;
  const paperLum = estimateStripPaperLuminance(d, total);
  const lowLum = Math.max(10, paperLum - 125);
  const highLum = Math.max(lowLum + 20, paperLum - 14);
  const span = highLum - lowLum;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
    const mapped = Math.max(0, Math.min(255, Math.round(((lum - lowLum) / span) * 255)));
    d[idx] = mapped;
    d[idx + 1] = mapped;
    d[idx + 2] = mapped;
    d[idx + 3] = 255;
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    out.width = 0;
    out.height = 0;
    return null;
  }
  outCtx.putImageData(imgData, 0, 0);
  return out;
}

function mapRotatedBboxToOrigPx(
  bbox: BboxRect,
  rotCW: RotCW,
  origW: number,
  origH: number
): BboxRect {
  if (rotCW === 90) {
    return {
      x0: bbox.y0,
      y0: origH - bbox.x1,
      x1: bbox.y1,
      y1: origH - bbox.x0,
    };
  }
  if (rotCW === 270) {
    return {
      x0: origW - bbox.y1,
      y0: bbox.x0,
      x1: origW - bbox.y0,
      y1: bbox.x1,
    };
  }
  if (rotCW === 180) {
    return {
      x0: origW - bbox.x1,
      y0: origH - bbox.y1,
      x1: origW - bbox.x0,
      y1: origH - bbox.y0,
    };
  }
  return bbox;
}

async function runOcrPassOnCanvas(
  worker: Worker,
  passCanvas: HTMLCanvasElement,
  rotCW: RotCW
): Promise<OcrPassResult> {
  const result = await worker.recognize(passCanvas, {}, { blocks: true });
  const lines =
    result.data.blocks?.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)) ?? [];
  const ctx = passCanvas.getContext('2d', { willReadFrequently: true });
  const segments: OcrSegment[] = [];

  for (const line of lines) {
    const rawWords = ((line.words ?? []) as TesseractWordExt[]).filter(
      (w) => w.text && w.text.trim().length > 0
    );
    const lineH = Math.max(4, line.bbox.y1 - line.bbox.y0);
    const lineBaseline = (
      line as { baseline?: { x0: number; y0: number; x1: number; y1: number } }
    ).baseline;
    const evalLineBaselineAt = (cx: number): number | undefined => {
      if (!lineBaseline) return undefined;
      const dx = lineBaseline.x1 - lineBaseline.x0;
      const t = Math.abs(dx) > 1 ? Math.max(0, Math.min(1, (cx - lineBaseline.x0) / dx)) : 0.5;
      return lineBaseline.y0 + (lineBaseline.y1 - lineBaseline.y0) * t;
    };

    const expandedTokens: Array<{ word: TesseractWordExt; isDividerArtifact: boolean }> = [];
    for (const w of rawWords) {
      if (isDividerGlyphArtifactWord(ctx, passCanvas.width, passCanvas.height, w, lineH)) {
        expandedTokens.push({ word: w, isDividerArtifact: true });
      } else {
        const subWords = splitWordByRasterDividersOrWideGaps(
          w,
          ctx,
          passCanvas.width,
          passCanvas.height,
          Math.max(6, w.bbox.y1 - w.bbox.y0)
        );
        for (const sw of subWords) {
          expandedTokens.push({ word: sw, isDividerArtifact: false });
        }
      }
    }

    if (expandedTokens.length >= 1) {
      let currentGroup: TesseractWordExt[] = [];
      const flushGroup = () => {
        if (currentGroup.length === 0) return;
        const joined = currentGroup
          .map((w) => w.text.trim())
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!joined) return;
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        let confSum = 0;
        let confCount = 0;
        let boldCount = 0;
        let italicCount = 0;
        for (const w of currentGroup) {
          x0 = Math.min(x0, w.bbox.x0);
          y0 = Math.min(y0, w.bbox.y0);
          x1 = Math.max(x1, w.bbox.x1);
          y1 = Math.max(y1, w.bbox.y1);
          if (typeof w.confidence === 'number') {
            confSum += w.confidence;
            confCount++;
          }
          if (w.is_bold) boldCount++;
          if (w.is_italic) italicCount++;
        }
        const refinedBbox = refineOcrSegmentInkBounds(ctx, passCanvas.width, passCanvas.height, {
          x0,
          y0,
          x1,
          y1,
        });
        segments.push({
          text: joined,
          confidence:
            confCount > 0
              ? confSum / confCount
              : typeof line.confidence === 'number'
                ? line.confidence
                : 60,
          bbox: refinedBbox,
          isBold: boldCount > 0 && boldCount >= currentGroup.length * 0.5,
          isItalic: italicCount > 0 && italicCount >= currentGroup.length * 0.5,
          fontFamily: inferOcrFontFamily(currentGroup, joined),
          lineBaselineY: evalLineBaselineAt((refinedBbox.x0 + refinedBbox.x1) / 2),
        });
      };

      for (const tok of expandedTokens) {
        if (tok.isDividerArtifact) {
          flushGroup();
          currentGroup = [];
          continue;
        }
        const currW = tok.word;
        if (currentGroup.length === 0) {
          currentGroup = [currW];
          continue;
        }

        const prevW = currentGroup[currentGroup.length - 1];
        const hGap = currW.bbox.x0 - prevW.bbox.x1;
        const prevH = Math.max(4, prevW.bbox.y1 - prevW.bbox.y0);
        const currH = Math.max(4, currW.bbox.y1 - currW.bbox.y0);
        const wordH = Math.max(prevH, currH);
        const avgCharW = Math.max(
          wordH * 0.35,
          Math.min(
            wordH * 0.85,
            ((prevW.bbox.x1 - prevW.bbox.x0) / Math.max(1, prevW.text.trim().length) +
              (currW.bbox.x1 - currW.bbox.x0) / Math.max(1, currW.text.trim().length)) *
              0.5
          )
        );

        const prevCy = (prevW.bbox.y0 + prevW.bbox.y1) / 2;
        const currCy = (currW.bbox.y0 + currW.bbox.y1) / 2;
        const verticalStepSplit = Math.abs(currCy - prevCy) > Math.min(prevH, currH) * 0.58;

        const codeOrNumNeighbor =
          isCodeOrAcronymToken(prevW.text) || isCodeOrAcronymToken(currW.text);
        const maxGapAllowed = codeOrNumNeighbor
          ? Math.max(wordH * 0.68, avgCharW * 1.35, 5)
          : Math.max(wordH * 0.98, avgCharW * 1.65, 6);

        const rasterDividerSplit =
          hGap >= 1 &&
          hasRasterVerticalDividerInStrip(
            ctx,
            passCanvas.width,
            passCanvas.height,
            prevW.bbox.x1 - 1,
            currW.bbox.x0 + 1,
            Math.min(prevW.bbox.y0, currW.bbox.y0),
            Math.max(prevW.bbox.y1, currW.bbox.y1),
            wordH
          );

        if (verticalStepSplit || rasterDividerSplit || hGap > maxGapAllowed) {
          flushGroup();
          currentGroup = [currW];
        } else {
          currentGroup.push(currW);
        }
      }
      flushGroup();
    } else {
      const cleaned = line.text.replace(/\s+/g, ' ').trim();
      const firstWord = line.words?.[0] as TesseractWordExt | undefined;
      const refinedBbox = refineOcrSegmentInkBounds(ctx, passCanvas.width, passCanvas.height, line.bbox);
      segments.push({
        text: cleaned,
        confidence: typeof line.confidence === 'number' ? line.confidence : 60,
        bbox: refinedBbox,
        isBold: Boolean(firstWord?.is_bold),
        isItalic: Boolean(firstWord?.is_italic),
        fontFamily: firstWord ? inferOcrFontFamily([firstWord], cleaned) : 'sans',
        lineBaselineY: evalLineBaselineAt((refinedBbox.x0 + refinedBbox.x1) / 2),
      });
    }
  }

  let validWordCount = 0;
  let highConfWordCount = 0;
  let validAlnumChars = 0;
  let confSum = 0;
  let score = 0;
  for (const seg of segments) {
    if (isLikelyOcrNoise(seg.text, seg.confidence)) continue;
    const clutterCount = (seg.text.match(/[|│\[\]{}<>~^_*\\]/g) ?? []).length;
    const clutterFactor = clutterCount > 0 ? Math.max(0.2, 1 - clutterCount * 0.25) : 1;
    const tokens = seg.text.split(/\s+/);
    for (const tok of tokens) {
      const alnum = tok.replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ]/g, '');
      if (alnum.length === 0) continue;
      if (seg.confidence >= 30 && (alnum.length >= 2 || /^[0-9A-Za-z]$/.test(alnum))) {
        validWordCount++;
        validAlnumChars += alnum.length;
        confSum += seg.confidence;
        const hasRealWord = /[A-Za-zÀ-ÖØ-öø-ÿ]{3,}/.test(alnum);
        if (hasRealWord && seg.confidence >= 52) {
          highConfWordCount++;
        }
        const confWeight = Math.pow(Math.max(0.15, seg.confidence / 100), 1.45);
        score += alnum.length * confWeight * (hasRealWord ? 2.4 : 1.0) * clutterFactor;
      }
    }
  }

  return {
    rotCW,
    rotW: passCanvas.width,
    rotH: passCanvas.height,
    segments,
    validWordCount,
    highConfWordCount,
    validAlnumChars,
    avgConf: validWordCount > 0 ? confSum / validWordCount : 0,
    score,
  };
}

/**
 * Recognizes editable text lines from an already-rendered high-resolution page canvas
 * using a supplied Tesseract worker, automatically detecting 0/90/180/270 degree page
 * & schematic text orientations, suppressing thin CAD/table borders during OCR, sampling
 * accurate ink & background colors, and deduplicating against valid native text blocks.
 */
export async function recognizeTextFromCanvasWithWorker(
  worker: Worker,
  canvas: HTMLCanvasElement,
  scale: number,
  pageModel: PdfPageModel
): Promise<TextBlock[]> {
  const validNativeBlocks = pageModel.hasNativeText
    ? pageModel.blocks.filter(
        (b) => !b.isDeleted && b.source !== 'ocr' && !hasGarbledNativeText([b])
      )
    : [];

  const suppressedRects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    bg: string;
  }> = [];
  const preservedActiveRects: Array<{ x: number; y: number; width: number; height: number }> = [];

  for (const b of pageModel.blocks) {
    const isEraseMask = b.originalText === '' && b.text === '';
    if (b.isDeleted || isEraseMask) {
      const bg = b.backgroundColor || '#ffffff';
      if (b.maskRect.width > 0 && b.maskRect.height > 0) {
        suppressedRects.push({ ...b.maskRect, bg });
      }
      if (b.width > 0 && b.height > 0) {
        suppressedRects.push({ x: b.x, y: b.y, width: b.width, height: b.height, bg });
      }
      continue;
    }
    if (b.isModified || b.source === 'added') {
      if (b.width > 0 && b.height > 0) {
        preservedActiveRects.push({ x: b.x, y: b.y, width: b.width, height: b.height });
      }
      if (b.source !== 'added' && b.maskRect.width > 0 && b.maskRect.height > 0) {
        suppressedRects.push({ ...b.maskRect, bg: b.backgroundColor || '#ffffff' });
      }
    }
  }

  const { cleanCanvas, inkCount } = buildLineCleanOcrCanvas(canvas, scale);
  if (suppressedRects.length > 0) {
    const cleanCtx = cleanCanvas.getContext('2d', { willReadFrequently: true });
    if (cleanCtx) {
      const pxPad = Math.min(2, Math.max(0.5, scale * 0.65));
      for (const sr of suppressedRects) {
        cleanCtx.fillStyle = sr.bg || '#ffffff';
        cleanCtx.fillRect(
          Math.max(0, sr.x * scale - pxPad),
          Math.max(0, sr.y * scale - pxPad),
          sr.width * scale + pxPad * 2,
          sr.height * scale + pxPad * 2
        );
      }
    }
  }

  try {
    const pass0 = await runOcrPassOnCanvas(worker, cleanCanvas, 0);
    const passes: OcrPassResult[] = [pass0];

    // If initial pass shows weak confidence or sparse words, run a stretched-contrast pass on faint gray scans
    if (pass0.avgConf < 54 || pass0.validWordCount < 14) {
      const contrastCanvas = buildBoostedContrastOcrCanvas(cleanCanvas);
      if (contrastCanvas) {
        try {
          const contrastPass = await runOcrPassOnCanvas(worker, contrastCanvas, 0);
          passes.push(contrastPass);
        } finally {
          contrastCanvas.width = 0;
          contrastCanvas.height = 0;
        }
      }
    }

    const bestUpright = [...passes].sort((a, b) => b.score - a.score)[0];
    const strongUpright =
      bestUpright.highConfWordCount >= 10 &&
      bestUpright.validWordCount >= 14 &&
      bestUpright.validAlnumChars >= 65 &&
      bestUpright.avgConf >= 58;
    const needsOrientationProbe =
      !strongUpright &&
      (bestUpright.highConfWordCount < 8 ||
        bestUpright.validWordCount < 12 ||
        bestUpright.validAlnumChars < 50 ||
        (inkCount > 12000 && bestUpright.validAlnumChars < 160) ||
        bestUpright.avgConf < 54);

    if (needsOrientationProbe) {
      const c270 = createRotatedCanvas(cleanCanvas, 270);
      let pass270: OcrPassResult;
      try {
        pass270 = await runOcrPassOnCanvas(worker, c270, 270);
      } finally {
        c270.width = 0;
        c270.height = 0;
      }
      passes.push(pass270);

      const c90 = createRotatedCanvas(cleanCanvas, 90);
      let pass90: OcrPassResult;
      try {
        pass90 = await runOcrPassOnCanvas(worker, c90, 90);
      } finally {
        c90.width = 0;
        c90.height = 0;
      }
      passes.push(pass90);

      const bestSoFar = Math.max(bestUpright.score, pass270.score, pass90.score);
      if (Math.max(pass270.score, pass90.score) < Math.max(30, bestUpright.score * 1.25) && bestSoFar < 120) {
        const c180 = createRotatedCanvas(cleanCanvas, 180);
        try {
          const pass180 = await runOcrPassOnCanvas(worker, c180, 180);
          passes.push(pass180);
        } finally {
          c180.width = 0;
          c180.height = 0;
        }
      }
    }

    passes.sort((a, b) => b.score - a.score);
    const primaryPass = passes[0];

    // Recover bright/white text rendered inside dark banners/headers/badges
    const invertedPassSegments: OcrSegment[] = [];
    if (primaryPass.rotCW === 0 || primaryPass.rotCW === 180) {
      const invCanvas = buildInvertedBannerOcrCanvas(cleanCanvas);
      if (invCanvas) {
        try {
          const invPass = await runOcrPassOnCanvas(worker, invCanvas, 0);
          for (const seg of invPass.segments) {
            if (seg.confidence >= 42) {
              invertedPassSegments.push(seg);
            }
          }
        } finally {
          invCanvas.width = 0;
          invCanvas.height = 0;
        }
      }
    }

    const parseHexRgb = (hex: string): [number, number, number] | null => {
      const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
      if (!m) return null;
      const n = parseInt(m[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };

    const detectOcrTypographyFromCanvas = (
      rect: { x: number; y: number; width: number; height: number },
      textColorHex: string,
      bgColorHex: string,
      text: string,
      rotCW: RotCW,
      tesseractBold: boolean,
      tesseractItalic: boolean
    ): { isBold: boolean; isItalic: boolean; cssWeight: number } => {
      const fallbackWeight = tesseractBold ? 700 : 400;
      const textRgb = parseHexRgb(textColorHex);
      const bgRgb = parseHexRgb(bgColorHex);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx || !textRgb || !bgRgb) {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }

      const dr = textRgb[0] - bgRgb[0];
      const dg = textRgb[1] - bgRgb[1];
      const db = textRgb[2] - bgRgb[2];
      const distSq = dr * dr + dg * dg + db * db;
      if (distSq < 24 * 24) {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }

      const px0 = Math.max(0, Math.floor(rect.x * scale));
      const py0 = Math.max(0, Math.floor(rect.y * scale));
      const px1 = Math.min(canvas.width, Math.ceil((rect.x + rect.width) * scale));
      const py1 = Math.min(canvas.height, Math.ceil((rect.y + rect.height) * scale));
      const cw = px1 - px0;
      const ch = py1 - py0;
      if (cw < 4 || ch < 4) {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }

      const maxSampleW = Math.min(cw, 480);
      const maxSampleH = Math.min(ch, 240);
      let imgData: ImageData;
      try {
        imgData = ctx.getImageData(px0, py0, maxSampleW, maxSampleH);
      } catch {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }
      const data = imgData.data;

      // Read pixels in reading-oriented coordinates (u = reading axis, v = cross/height axis)
      const isVertical = rotCW === 90 || rotCW === 270;
      const uLen = isVertical ? maxSampleH : maxSampleW;
      const vLen = isVertical ? maxSampleW : maxSampleH;

      const isInkAt = (u: number, v: number): boolean => {
        const lx = isVertical ? v : u;
        const ly = isVertical ? u : v;
        const idx = (ly * maxSampleW + lx) * 4;
        if (data[idx + 3] < 96) return false;
        const proj =
          ((data[idx] - bgRgb[0]) * dr +
            (data[idx + 1] - bgRgb[1]) * dg +
            (data[idx + 2] - bgRgb[2]) * db) /
          distSq;
        return proj >= 0.52;
      };

      // Measure actual glyph ink height along cross-axis
      const inkRowCounts = new Int32Array(vLen);
      let totalInk = 0;
      for (let v = 0; v < vLen; v++) {
        let count = 0;
        for (let u = 0; u < uLen; u++) {
          if (isInkAt(u, v)) count++;
        }
        inkRowCounts[v] = count;
        totalInk += count;
      }

      if (totalInk < 12) {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }

      let vMin = -1;
      let vMax = -1;
      const rowNoiseThresh = Math.max(1, Math.floor(uLen * 0.008));
      for (let v = 0; v < vLen; v++) {
        if (inkRowCounts[v] >= rowNoiseThresh) {
          if (vMin === -1) vMin = v;
          vMax = v;
        }
      }
      if (vMin === -1 || vMax - vMin + 1 < 6) {
        return { isBold: tesseractBold, isItalic: tesseractItalic, cssWeight: fallbackWeight };
      }

      const glyphInkH = vMax - vMin + 1;
      const stripped = text.replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ]/g, '');
      const hasLower = /[a-zà-öø-ÿ]/.test(stripped);
      const hasDescender = /[gjpqy]/.test(stripped);
      const hasAscender = /[bdfhkltA-Z0-9À-Ö]/.test(stripped);

      // Normalize ink height to approximate cap-height so ratios match across ALL-CAPS, mixed-case, and descenders
      let capH = glyphInkH;
      if (hasLower && hasDescender) {
        capH = glyphInkH * 0.78;
      } else if (hasLower && !hasAscender) {
        capH = glyphInkH * 1.32;
      }

      // Measure stem stroke run-lengths in the central vertical band (avoiding top/bottom crossbars & serifs)
      const bandStart = Math.max(vMin, Math.floor(vMin + glyphInkH * 0.24));
      const bandEnd = Math.min(vMax, Math.ceil(vMin + glyphInkH * 0.72));
      const maxValidStem = Math.max(2, capH * 0.44);
      const stemRuns: number[] = [];

      for (let v = bandStart; v <= bandEnd; v++) {
        if (inkRowCounts[v] > uLen * 0.78) continue;
        let run = 0;
        for (let u = 0; u < uLen; u++) {
          if (isInkAt(u, v)) {
            run++;
          } else if (run > 0) {
            if (run >= 1 && run <= maxValidStem) {
              stemRuns.push(run);
            }
            run = 0;
          }
        }
        if (run >= 1 && run <= maxValidStem) {
          stemRuns.push(run);
        }
      }

      let cssWeight = fallbackWeight;
      let isBold = tesseractBold;

      if (stemRuns.length >= 6 && capH >= 7) {
        stemRuns.sort((a, b) => a - b);
        const medianStem = stemRuns[Math.floor(stemRuns.length * 0.5)];
        const ratio = medianStem / capH;

        if (ratio >= 0.255) {
          cssWeight = 900;
          isBold = true;
        } else if (ratio >= 0.205) {
          cssWeight = 800;
          isBold = true;
        } else if (ratio >= 0.16) {
          cssWeight = 700;
          isBold = true;
        } else if (ratio >= 0.135) {
          cssWeight = 600;
          isBold = true;
        } else if (ratio >= 0.112) {
          cssWeight = 500;
          isBold = false;
        } else {
          cssWeight = 400;
          isBold = false;
        }

        if (tesseractBold && cssWeight === 400 && ratio >= 0.095) {
          cssWeight = 600;
          isBold = true;
        }
      }

      // Conservative slant check: only infer italic if not already flagged by Tesseract AND strongly slanted across components
      let isItalic = tesseractItalic;
      if (!isItalic && rotCW === 0 && glyphInkH >= 14 && stripped.length >= 4) {
        const topV = Math.floor(vMin + glyphInkH * 0.18);
        const botV = Math.min(vMax, Math.floor(vMin + glyphInkH * 0.78));
        const spanV = botV - topV;
        if (spanV >= 8) {
          let activeCols = 0;
          const colOccupied = new Uint8Array(uLen);
          for (let u = 0; u < uLen; u++) {
            for (let v = vMin; v <= vMax; v++) {
              if (isInkAt(u, v)) {
                colOccupied[u] = 1;
                activeCols++;
                break;
              }
            }
          }
          if (activeCols >= 12) {
            const slopes: number[] = [];
            let u = 0;
            while (u < uLen) {
              while (u < uLen && !colOccupied[u]) u++;
              const startU = u;
              while (u < uLen && colOccupied[u]) u++;
              const compW = u - startU;
              if (compW < 3 || compW > glyphInkH * 1.15) continue;
              let topSum = 0;
              let topCnt = 0;
              let botSum = 0;
              let botCnt = 0;
              for (let x = startU; x < u; x++) {
                for (let v = topV; v < Math.min(vMax, topV + 3); v++) {
                  if (isInkAt(x, v)) {
                    topSum += x;
                    topCnt++;
                  }
                }
                for (let v = Math.max(vMin, botV - 2); v <= botV; v++) {
                  if (isInkAt(x, v)) {
                    botSum += x;
                    botCnt++;
                  }
                }
              }
              if (topCnt >= 2 && botCnt >= 2) {
                const slope = (topSum / topCnt - botSum / botCnt) / spanV;
                slopes.push(slope);
              }
            }
            if (slopes.length >= 4) {
              const posItalic = slopes.filter((s) => s >= 0.14 && s <= 0.48).length;
              const sorted = [...slopes].sort((a, b) => a - b);
              const medSlope = sorted[Math.floor(sorted.length * 0.5)];
              if (posItalic / slopes.length >= 0.72 && medSlope >= 0.16 && medSlope <= 0.42) {
                isItalic = true;
              }
            }
          }
        }
      }

      return { isBold, isItalic, cssWeight };
    };

    const emitSegmentBlock = (
      seg: OcrSegment,
      rotCW: RotCW,
      existingAccepted: TextBlock[]
    ): TextBlock | null => {
      if (isLikelyOcrNoise(seg.text, seg.confidence)) return null;

      const origPxBbox = mapRotatedBboxToOrigPx(
        seg.bbox,
        rotCW,
        canvas.width,
        canvas.height
      );

      const x = Math.max(0, Math.min(pageModel.width, origPxBbox.x0 / scale));
      const y = Math.max(0, Math.min(pageModel.height, origPxBbox.y0 / scale));
      const width = Math.max(
        0.5,
        Math.min(pageModel.width - x, Math.max(1.8, (origPxBbox.x1 - origPxBbox.x0) / scale))
      );
      const height = Math.max(
        0.5,
        Math.min(pageModel.height - y, Math.max(1.8, (origPxBbox.y1 - origPxBbox.y0) / scale))
      );
      const rect = { x, y, width, height };

      const overlapsSuppressed = suppressedRects.some(
        (sr) => rectsOverlapRatio(rect, sr) >= 0.25
      );
      if (overlapsSuppressed) return null;

      const overlapsPreserved = preservedActiveRects.some(
        (pr) => rectsOverlapRatio(rect, pr) >= 0.35
      );
      if (overlapsPreserved) return null;

      const overlapsNative = validNativeBlocks.some(
        (nb) => rectsOverlapRatio(rect, nb) >= 0.42
      );
      if (overlapsNative) return null;

      const overlapsAccepted = existingAccepted.some(
        (eb) => rectsOverlapRatio(rect, eb) >= 0.28
      );
      if (overlapsAccepted) return null;

      const hasDescenders = /[gjpqy]/.test(seg.text);
      const fontRatio = hasDescenders ? 0.8 : 0.88;
      const rotLineHeightPt = Math.max(1.8, (seg.bbox.y1 - seg.bbox.y0) / scale);
      const rawFontSize = Math.max(2.5, Math.min(72, rotLineHeightPt * fontRatio));
      const fontSize =
        rawFontSize < 6 ? Number(rawFontSize.toFixed(2)) : Number(rawFontSize.toFixed(1));
      const sampled = sampleTextAndBackgroundColors(canvas, rect, scale);
      const detectedTypo = detectOcrTypographyFromCanvas(
        rect,
        sampled.textColor,
        sampled.backgroundColor,
        seg.text,
        rotCW,
        seg.isBold,
        seg.isItalic
      );

      const rotHeightPx = Math.max(1, seg.bbox.y1 - seg.bbox.y0);
      const rawRotBasePx =
        typeof seg.lineBaselineY === 'number' && Number.isFinite(seg.lineBaselineY)
          ? seg.lineBaselineY
          : seg.bbox.y0 + rotHeightPx * (hasDescenders ? 0.8 : 0.9);
      const clampedRotBasePx = Math.max(
        seg.bbox.y0 + rotHeightPx * 0.65,
        Math.min(seg.bbox.y0 + rotHeightPx * 0.98, rawRotBasePx)
      );

      let baselineY = y + height * (hasDescenders ? 0.8 : 0.9);
      let ux = 1;
      let uy = 0;
      let anchorXPt = x;
      let anchorYPt = baselineY;

      if (rotCW === 0) {
        baselineY = Number(
          Math.max(y + height * 0.65, Math.min(pageModel.height, clampedRotBasePx / scale)).toFixed(2)
        );
        anchorXPt = x;
        anchorYPt = baselineY;
      } else if (rotCW === 90) {
        ux = 0;
        uy = -1;
        anchorXPt = Math.max(x, Math.min(x + width, clampedRotBasePx / scale));
        anchorYPt = Math.max(y, Math.min(y + height, (canvas.height - seg.bbox.x0) / scale));
        baselineY = Number(Math.min(pageModel.height, y + Math.min(height, rawFontSize * 0.85)).toFixed(2));
      } else if (rotCW === 270) {
        ux = 0;
        uy = 1;
        anchorXPt = Math.max(x, Math.min(x + width, (canvas.width - clampedRotBasePx) / scale));
        anchorYPt = Math.max(y, Math.min(y + height, seg.bbox.x0 / scale));
        baselineY = Number(Math.min(pageModel.height, y + Math.min(height, rawFontSize * 0.85)).toFixed(2));
      } else {
        ux = -1;
        uy = 0;
        anchorXPt = Math.max(x, Math.min(x + width, (canvas.width - seg.bbox.x0) / scale));
        anchorYPt = Math.max(y, Math.min(y + height, (canvas.height - clampedRotBasePx) / scale));
        baselineY = Number(anchorYPt.toFixed(2));
      }

      const id = generateId('ocr');
      const ocrOrientation =
        rotCW !== 0
          ? {
              ux,
              uy,
              dxFromBoxX: anchorXPt - x,
              dyFromBoxY: anchorYPt - y,
            }
          : undefined;
      if (ocrOrientation) {
        registerBlockOrientationMeta(id, ocrOrientation);
      }

      return {
        id,
        pageId: pageModel.id,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        width: Number(width.toFixed(2)),
        height: Number(height.toFixed(2)),
        baselineY,
        ...(ocrOrientation ? { orientation: ocrOrientation } : {}),
        originalText: seg.text,
        text: seg.text,
        fontSize,
        exactFontSize: Number(rawFontSize.toFixed(2)),
        fontFamily: seg.fontFamily,
        isBold: detectedTypo.isBold,
        isItalic: detectedTypo.isItalic,
        originalIsBold: detectedTypo.isBold,
        originalIsItalic: detectedTypo.isItalic,
        pdfCssWeight: detectedTypo.cssWeight,
        pdfCssStyle: detectedTypo.isItalic ? 'italic' : 'normal',
        useOriginalFont: true,
        color: sampled.textColor,
        backgroundColor: sampled.backgroundColor,
        isDeleted: false,
        isModified: false,
        source: 'ocr',
        maskRect: {
          x: Number(x.toFixed(2)),
          y: Number(y.toFixed(2)),
          width: Number(width.toFixed(2)),
          height: Number(height.toFixed(2)),
        },
      };
    };

    const blocks: TextBlock[] = [];
    for (const seg of primaryPass.segments) {
      const blk = emitSegmentBlock(seg, primaryPass.rotCW, blocks);
      if (blk) blocks.push(blk);
    }

    // Integra testi bianchi/chiari estratti su bande/intestazioni scure
    for (const seg of invertedPassSegments) {
      const alnum = seg.text.replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ]/g, '');
      if (alnum.length < 2 && seg.confidence < 62) continue;
      const blk = emitSegmentBlock(seg, 0, blocks);
      if (blk) blocks.push(blk);
    }

    // Integra eventuali etichette ad alto grado di confidenza orientate perpendicolarmente (tavole tecniche miste)
    for (const secPass of passes.slice(1)) {
      if (secPass.score < primaryPass.score * 0.12) continue;
      const isPerpOrZero =
        secPass.rotCW === 0 ||
        ((primaryPass.rotCW === 0 || primaryPass.rotCW === 180) &&
          (secPass.rotCW === 90 || secPass.rotCW === 270)) ||
        ((primaryPass.rotCW === 90 || primaryPass.rotCW === 270) && secPass.rotCW === 180);
      if (!isPerpOrZero) continue;
      for (const seg of secPass.segments) {
        const alnum = seg.text.replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ]/g, '');
        if (
          seg.confidence < 66 ||
          (!/[A-Za-zÀ-ÖØ-öø-ÿ]{3,}/.test(alnum) && alnum.length < 4)
        ) {
          continue;
        }
        const blk = emitSegmentBlock(seg, secPass.rotCW, blocks);
        if (blk) blocks.push(blk);
      }
    }

    return blocks;
  } finally {
    cleanCanvas.width = 0;
    cleanCanvas.height = 0;
  }
}

/**
 * Runs client-side OCR via Tesseract.js on a single PDF page.
 */
export async function runOcrOnPdfPage(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageModel: PdfPageModel,
  language: OcrLanguage = 'ita+eng',
  onProgress?: (progress: number) => void
): Promise<TextBlock[]> {
  const { canvas, scale } = await renderPageCanvasForAnalysis(pdfDoc, pageModel, 2.0, null);
  const worker = await createOcrWorker(language, onProgress);
  try {
    return await recognizeTextFromCanvasWithWorker(worker, canvas, scale, pageModel);
  } finally {
    await worker.terminate();
    canvas.width = 0;
    canvas.height = 0;
  }
}

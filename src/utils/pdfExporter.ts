import * as fontkitModule from '@pdf-lib/fontkit';
import { Document, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFStream,
  StandardFonts,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setCharacterSqueeze,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import type {
  CleanReleaseDpi,
  ColorMode,
  ExportConfig,
  FontFamilyKind,
  PdfImageRegion,
  PdfPageModel,
  PdfSecurityReport,
  TextBlock,
} from '../types/pdf';

export const STANDARD_PDF_DPI = 72;

export function resolveCleanReleaseDpi(dpi: number): CleanReleaseDpi {
  if (dpi >= 225) return 300;
  if (dpi >= 120) return 150;
  return 96;
}

export function computeDpiScaleFactor(targetDpi: number): number {
  return targetDpi / STANDARD_PDF_DPI;
}

export function getCleanReleaseQuality(dpi: CleanReleaseDpi): number {
  if (dpi === 300) return 1.0;
  if (dpi === 150) return 0.9;
  return 0.78;
}
import {
  computeBlockTypographyCalibration,
  ensureBlockFontsLoaded,
  getCandidateEmbeddedFontBinaries,
  getEffectiveFontFamilyKind,
  getPdfFontGlyphMap,
  measurePreviewLineAdvancePt,
  splitTextLineIntoFontRuns,
} from './fontStyle';
import {
  createThinRuleErasePatchCanvas,
  ensureImageDataUrlsLoaded,
  extractMissingPageImages,
  hasNonUniformBorderAroundRect,
  isImageRegionOpaqueAtRect,
  paintImageEditsOnCanvas,
} from './pdfImageExtractor';
import { buildPdfJsDocumentParams } from './pdfjsConfig';
import {
  ensureReadableTextColor,
  getEffectiveBlockOrientation,
  hydratePdfJsPageFontBinaries,
  isBlockDrawnBeforeImage,
  isBlockInvisibleRenderingMode,
  loadTextOnlyPdfDocument,
  loadTextlessPdfDocument,
  parsePdfPageModel,
  rotateBlockOrientation90CWOnBlock,
  sampleBackgroundColorFromCanvas,
  sampleTextAndBackgroundColors,
} from './pdfLoader';
import {
  buildImageRedactedPdfBytes,
  ensureOwnPageResources,
  isolatePageContentGraphicsState,
  pruneOrphanPdfObjects,
  redactPdfPageContentStream,
  redactPdfPageImagesContentStream,
  scrubPdfDocumentMetadataAndOrphans,
  type PdfImageRedactionZone,
  type PdfRedactionZone,
} from './pdfStreamRedactor';
import { applySmartMasksToCanvas, computeSmartErasePatch } from './smartErase';

function getBaseFilename(filename: string): string {
  return filename.replace(/\.pdf$/i, '').trim() || 'documento-modificato';
}

export function parsePageSelection(
  pages: PdfPageModel[],
  config: ExportConfig,
  currentPageIndex: number
): number[] {
  if (pages.length === 0) return [];
  if (config.pageRangeMode === 'all') {
    return pages.map((_, idx) => idx);
  }
  if (config.pageRangeMode === 'current') {
    const safeIdx = Math.max(0, Math.min(pages.length - 1, currentPageIndex));
    return [safeIdx];
  }

  const indices = new Set<number>();
  const parts = config.customPageRange.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-');
      const start = parseInt(startStr.trim(), 10);
      const end = parseInt(endStr.trim(), 10);
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        const lo = Math.max(1, Math.min(start, end));
        const hi = Math.min(pages.length, Math.max(start, end));
        for (let p = lo; p <= hi; p++) {
          indices.add(p - 1);
        }
      }
    } else {
      const num = parseInt(part, 10);
      if (!Number.isNaN(num) && num >= 1 && num <= pages.length) {
        indices.add(num - 1);
      }
    }
  }

  const sorted = Array.from(indices).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : [0];
}

export function estimateOutputSizeBytes(
  originalBytesLength: number,
  pages: PdfPageModel[],
  selectedIndices: number[],
  config: ExportConfig
): number {
  const pageCount = Math.max(1, selectedIndices.length);
  const ratio = pageCount / Math.max(1, pages.length);

  if (config.format === 'txt') {
    const totalChars = selectedIndices.reduce((acc, idx) => {
      const page = pages[idx];
      return acc + page.blocks.filter((b) => !b.isDeleted).reduce((s, b) => s + b.text.length + 1, 0);
    }, 0);
    return Math.max(128, totalChars * 1.15);
  }

  if (config.format === 'html') {
    const totalChars = selectedIndices.reduce((acc, idx) => {
      const page = pages[idx];
      return acc + page.blocks.filter((b) => !b.isDeleted).reduce((s, b) => s + b.text.length + 32, 0);
    }, 0);
    return Math.max(1024, totalChars + 1400);
  }

  if (config.format === 'docx') {
    const totalChars = selectedIndices.reduce((acc, idx) => {
      const page = pages[idx];
      return acc + page.blocks.filter((b) => !b.isDeleted).reduce((s, b) => s + b.text.length + 2, 0);
    }, 0);
    return Math.max(4500, Math.round(4200 + totalChars * 0.65));
  }

  if (config.format === 'pdf' && config.pdfMode === 'original-size') {
    const hasRotations = selectedIndices.some((idx) => pages[idx].extraRotation !== 0);
    const modifiedSelected = selectedIndices.filter(
      (idx) =>
        pages[idx].blocks.some(
          (b) =>
            b.isModified ||
            b.isDeleted ||
            b.source === 'added' ||
            b.text !== b.originalText ||
            Math.abs(b.x - b.maskRect.x) > 0.05 ||
            Math.abs(b.y - b.maskRect.y) > 0.05
        ) || Boolean(pages[idx].images?.some((img) => img.isModified || img.isDeleted))
    );
    if (modifiedSelected.length === 0 && !hasRotations && pageCount === pages.length) {
      return originalBytesLength;
    }
    const avgOrigPerPage = originalBytesLength / Math.max(1, pages.length);
    // La ricostruzione vettoriale nativa preserva il flusso PDF originale aggiungendo solo pochi KB
    const estimatedVectorTotal = avgOrigPerPage * selectedIndices.length + modifiedSelected.length * 4096;
    return Math.max(2048, Math.round(estimatedVectorTotal));
  }

  // Rasterized calculations (clean-release PDF, PNG, JPEG, WebP)
  const effectiveDpi =
    config.format === 'pdf' && config.pdfMode === 'clean-release'
      ? resolveCleanReleaseDpi(config.dpi)
      : config.dpi;
  const scale = computeDpiScaleFactor(effectiveDpi);
  const colorFactor = config.colorMode === 'original' ? 1 : 0.68;

  const avgAreaPts =
    selectedIndices.reduce(
      (acc, idx) =>
        acc + (pages[idx].exactWidthPt || pages[idx].width) * (pages[idx].exactHeightPt || pages[idx].height),
      0
    ) / pageCount;
  const pixelsPerPage = avgAreaPts * scale * scale;

  if (config.format === 'png' || (config.format === 'pdf' && config.imageQuality >= 0.99)) {
    // PNG lossless compressed typical document density
    return Math.round(pageCount * pixelsPerPage * 0.28 * colorFactor);
  }

  if (config.format === 'webp') {
    const bpp = 0.035 + Math.pow(config.imageQuality, 1.7) * 0.24;
    return Math.round(pageCount * pixelsPerPage * bpp * colorFactor);
  }

  // JPEG or flattened PDF with JPEG streams
  const bpp = 0.045 + Math.pow(config.imageQuality, 1.8) * 0.34;
  return Math.round(pageCount * pixelsPerPage * bpp * colorFactor);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function applyColorFilter(ctx: CanvasRenderingContext2D, width: number, height: number, mode: ColorMode) {
  if (mode === 'original') return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (mode === 'grayscale') {
      data[i] = lum;
      data[i + 1] = lum;
      data[i + 2] = lum;
    } else if (mode === 'high-contrast') {
      const contrasted = lum < 165 ? Math.max(0, (lum - 30) * 0.7) : Math.min(255, 215 + (lum - 165) * 0.45);
      data[i] = contrasted;
      data[i + 1] = contrasted;
      data[i + 2] = contrasted;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function drawSingleTextBlockOnCanvas(
  ctx: CanvasRenderingContext2D,
  block: TextBlock,
  scale: number,
  colorOverride?: string
) {
  if (!block.text) return;

  const effectiveFontSize = block.exactFontSize ?? block.fontSize;
  const pxSize = Math.max(1, effectiveFontSize * scale);
  // Allinea la rasterizzazione browser a PDF.js (clamp 16..100px + scala uniforme per evitare salti di hinting)
  const renderPx = Math.max(16, Math.min(100, pxSize));
  const sizeScale = pxSize / renderPx;
  const scaleX = block.fontScaleX ?? 1;

  ctx.fillStyle = colorOverride || block.color || '#0f172a';
  ctx.textBaseline = 'alphabetic';

  const lines = block.text.split('\n');
  const lineHeight = pxSize * 1.18;
  const orient = getEffectiveBlockOrientation(block);
  const ux = orient?.ux ?? 1;
  const uy = orient?.uy ?? 0;
  const angleRad = orient ? Math.atan2(uy, ux) : 0;
  const anchorX = orient ? block.x + orient.dxFromBoxX : block.x;
  const anchorY = orient
    ? block.y + orient.dyFromBoxY
    : typeof block.baselineY === 'number' && Number.isFinite(block.baselineY)
      ? block.baselineY
      : block.y + effectiveFontSize * 0.82;

  const calSpanW = block.maskRect.width > 4 ? block.maskRect.width : block.width;
  const calSpanH = block.maskRect.height > 4 ? block.maskRect.height : block.height;
  const orientedSpanPt = orient
    ? Math.hypot(calSpanW * ux, calSpanH * uy)
    : calSpanW;

  const cal = computeBlockTypographyCalibration(block, orientedSpanPt);
  const ptToRenderPx = effectiveFontSize > 0 ? renderPx / effectiveFontSize : scale / sizeScale;
  const spaceAdjustRender = cal.spaceAdjustPt * ptToRenderPx;
  const letterSpacingRender = cal.letterSpacingPt * ptToRenderPx;
  const metricScaleX = cal.metricScaleX;

  lines.forEach((line, idx) => {
    if (!line) return;
    const runs = splitTextLineIntoFontRuns(block, line);

    ctx.save();
    ctx.translate(
      anchorX * scale - uy * idx * lineHeight,
      anchorY * scale + ux * idx * lineHeight
    );
    if (Math.abs(angleRad) > 0.001) {
      ctx.rotate(angleRad);
    }
    const totalScaleX = sizeScale * scaleX * metricScaleX;
    if (Math.abs(totalScaleX - 1) > 0.0005 || Math.abs(sizeScale - 1) > 0.0005) {
      ctx.scale(totalScaleX, sizeScale);
    }

    let localX = 0;
    const hasLetterSpacing = Math.abs(letterSpacingRender) > 0.01;
    const hasSpaceAdjust = Math.abs(spaceAdjustRender) > 0.01;
    for (const run of runs) {
      ctx.font = `${run.fontStyle} ${run.fontWeight} ${renderPx}px ${run.fontFamily}`;
      if (hasLetterSpacing) {
        const runChars = Array.from(run.text);
        for (let cIdx = 0; cIdx < runChars.length; cIdx++) {
          const ch = runChars[cIdx];
          if (ch !== ' ') {
            ctx.fillText(ch, localX, 0);
          }
          localX +=
            ctx.measureText(ch).width +
            letterSpacingRender +
            (ch === ' ' ? spaceAdjustRender : 0);
        }
      } else if (hasSpaceAdjust && run.text.includes(' ')) {
        const parts = run.text.split(' ');
        const baseSpaceW = ctx.measureText(' ').width;
        for (let pIdx = 0; pIdx < parts.length; pIdx++) {
          const part = parts[pIdx];
          if (part) {
            ctx.fillText(part, localX, 0);
            localX += ctx.measureText(part).width;
          }
          if (pIdx < parts.length - 1) {
            localX += baseSpaceW + spaceAdjustRender;
          }
        }
      } else {
        ctx.fillText(run.text, localX, 0);
        localX += ctx.measureText(run.text).width;
      }
    }
    ctx.restore();
  });
}

export function drawModifiedBlocksTextOnCanvas(
  ctx: CanvasRenderingContext2D,
  blocks: TextBlock[],
  scale: number,
  excludeBlockId?: string
) {
  const hasCanvasBg = ctx.canvas.width > 0 && ctx.canvas.height > 0;
  for (const block of blocks) {
    if (block.isDeleted || block.id === excludeBlockId) continue;
    if (!block.isModified && block.source !== 'added') continue;
    const isMoved =
      Math.abs(block.x - block.maskRect.x) > 0.05 ||
      Math.abs(block.y - block.maskRect.y) > 0.05;
    let colorOverride: string | undefined;
    if (isMoved && hasCanvasBg) {
      const destBg = sampleBackgroundColorFromCanvas(
        ctx.canvas,
        {
          x: block.x,
          y: block.y,
          width: Math.max(8, block.width),
          height: Math.max(8, block.height),
        },
        scale
      );
      colorOverride = ensureReadableTextColor(block.color || '#0f172a', destBg);
    }
    drawSingleTextBlockOnCanvas(ctx, block, scale, colorOverride);
  }
}

interface SimpleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ForegroundLiftPlan {
  blocksToLift: TextBlock[];
  partialOverlapBlocks: TextBlock[];
  occludedOrigBlocks: TextBlock[];
}

function rectOverlapArea(a: SimpleRect, b: SimpleRect): number {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

function getBlockVisualEnvelope(b: TextBlock): SimpleRect {
  const minX = Math.min(b.x, b.maskRect.x);
  const minY = Math.min(b.y, b.maskRect.y);
  const maxX = Math.max(b.x + b.width, b.maskRect.x + b.maskRect.width);
  const maxY = Math.max(b.y + b.height, b.maskRect.y + b.maskRect.height);
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function expandRect(r: SimpleRect, pad: number): SimpleRect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

/**
 * Determina se un blocco OCR appartiene ai pixel interni di un'immagine modificata/eliminata
 * (quindi è già incluso nella bitmap dell'immagine spostata o va rimosso con essa, evitando duplicati).
 */
export function isOcrBlockOwnedByEditedImage(
  block: TextBlock,
  imageRegions: PdfImageRegion[] | undefined
): boolean {
  if (block.source !== 'ocr' || block.isDeleted || block.isModified || !imageRegions) {
    return false;
  }
  const bounds = getBlockVisualEnvelope(block);
  const area = Math.max(1, bounds.width * bounds.height);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  for (const img of imageRegions) {
    if (!img.isModified && !img.isDeleted) continue;
    const orig = img.originalRect ?? {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
    };
    const centerInside =
      cx >= orig.x && cx <= orig.x + orig.width && cy >= orig.y && cy <= orig.y + orig.height;
    if (centerInside || rectOverlapArea(bounds, orig) / area >= 0.36) {
      return true;
    }
  }
  return false;
}

/**
 * Determina se un blocco nativo non modificato era coperto nello stream PDF dietro un'immagine opaca
 * spostata o eliminata, così da impedirne l'emersione "a caso" sotto l'immagine.
 */
export function isBlockOccludedByEditedImage(
  block: TextBlock,
  imageRegions: PdfImageRegion[] | undefined
): boolean {
  if (block.source !== 'native' || block.isDeleted || block.isModified || !imageRegions) {
    return false;
  }
  const bounds = getBlockVisualEnvelope(block);
  const area = Math.max(1, bounds.width * bounds.height);
  const isInvisible = isBlockInvisibleRenderingMode(block.id);
  for (const img of imageRegions) {
    if ((!img.isModified && !img.isDeleted) || img.kind === 'mask') continue;
    const orig = img.originalRect ?? {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
    };
    if (Math.min(orig.width, orig.height) <= 8) continue;
    const cov = rectOverlapArea(bounds, orig) / area;
    if (isInvisible && cov >= 0.35) {
      return true;
    }
    if (
      cov >= 0.52 &&
      isBlockDrawnBeforeImage(block.id, img.id) &&
      isImageRegionOpaqueAtRect(img, bounds)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Individua tutti i blocchi di testo attivi in primo piano rispetto alle immagini spostate/cancellate,
 * escludendo i blocchi OCR interni all'immagine stessa, il testo invisibile (3 Tr / 7 Tr)
 * e il testo nativo originariamente sepolto dietro immagini opache.
 */
export function planForegroundBlocksOverImageEdits(
  blocks: TextBlock[],
  imageRegions: PdfImageRegion[] | undefined,
  streamRedactedIds?: Set<string>
): ForegroundLiftPlan {
  if (!imageRegions || imageRegions.length === 0) {
    return { blocksToLift: [], partialOverlapBlocks: [], occludedOrigBlocks: [] };
  }

  const uncoveredEraseRects: SimpleRect[] = [];
  const movedDestRects: SimpleRect[] = [];
  const editedImages = imageRegions.filter((img) => img.isModified || img.isDeleted);

  for (const img of editedImages) {
    const orig = img.originalRect ?? {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
    };
    if (!streamRedactedIds?.has(img.id)) {
      uncoveredEraseRects.push(orig);
    }
    if (!img.isDeleted && img.isModified) {
      movedDestRects.push({
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
      });
    }
  }

  if (editedImages.length === 0) {
    return { blocksToLift: [], partialOverlapBlocks: [], occludedOrigBlocks: [] };
  }

  const blocksToLift: TextBlock[] = [];
  const partialOverlapBlocks: TextBlock[] = [];
  const occludedOrigBlocks: TextBlock[] = [];
  const edgePadPt = 1.5;

  for (const block of blocks) {
    if (block.isDeleted || block.isModified || block.source === 'added') continue;
    if (!block.text || (block.source === 'native' && block.originalText === '')) continue;
    if (isBlockInvisibleRenderingMode(block.id)) continue;

    // Il testo OCR riconosciuto dentro un'immagine spostata/cancellata appartiene all'immagine stessa
    if (isOcrBlockOwnedByEditedImage(block, editedImages)) {
      continue;
    }

    // Il testo nativo disegnato dietro un'immagine opaca ora spostata/rimossa non deve riemergere
    if (isBlockOccludedByEditedImage(block, editedImages)) {
      occludedOrigBlocks.push(block);
      continue;
    }

    const bounds = getBlockVisualEnvelope(block);
    const area = Math.max(1, bounds.width * bounds.height);

    let maxUncoveredRatio = 0;
    let touchedUncovered = false;
    for (const r of uncoveredEraseRects) {
      const paddedOv = rectOverlapArea(bounds, expandRect(r, edgePadPt));
      if (paddedOv > 0.01) {
        touchedUncovered = true;
        const exactOv = rectOverlapArea(bounds, r);
        maxUncoveredRatio = Math.max(maxUncoveredRatio, exactOv / area);
      }
    }

    let maxMovedRatio = 0;
    let touchedMoved = false;
    for (const r of movedDestRects) {
      const paddedOv = rectOverlapArea(bounds, expandRect(r, edgePadPt));
      if (paddedOv > 0.01) {
        touchedMoved = true;
        const exactOv = rectOverlapArea(bounds, r);
        maxMovedRatio = Math.max(maxMovedRatio, exactOv / area);
      }
    }

    if (!touchedUncovered && !touchedMoved) continue;

    blocksToLift.push(block);

    // Se il blocco sporge fuori dall'area coperta dall'immagine modificata/cancellata,
    // puliamo prima i glifi originali sporgenti per evitare doppie sovrapposizioni ai bordi.
    const maxCoverage = Math.max(maxUncoveredRatio, maxMovedRatio);
    if (maxCoverage < 0.99) {
      partialOverlapBlocks.push(block);
    }
  }

  return { blocksToLift, partialOverlapBlocks, occludedOrigBlocks };
}

export function applyPartialImageOverlapMasks(
  targetCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  allBlocks: TextBlock[],
  partialBlocks: TextBlock[],
  scale: number,
  textlessCanvas?: HTMLCanvasElement | null
) {
  if (partialBlocks.length === 0 || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
    return;
  }

  const activeNeighborPool = allBlocks.filter(
    (b) => !b.isDeleted && !(b.originalText === '' && b.text === '') && b.source !== 'added'
  );

  for (const block of partialBlocks) {
    const activeNeighborRects = activeNeighborPool
      .filter((other) => other.id !== block.id)
      .map((other) => other.maskRect);

    const patch = computeSmartErasePatch(
      sourceCanvas,
      block.maskRect,
      scale,
      block.color,
      block.backgroundColor,
      true,
      {
        fontSize: block.fontSize,
        blockText: block.originalText || block.text,
        blockSource: block.source,
        activeNeighborRects,
        textlessCanvas,
      }
    );
    if (!patch) continue;

    const temp = document.createElement('canvas');
    temp.width = patch.dw;
    temp.height = patch.dh;
    const tCtx = temp.getContext('2d');
    if (tCtx) {
      tCtx.putImageData(patch.imageData, 0, 0);
      targetCtx.drawImage(temp, patch.dx, patch.dy);
    }
    temp.width = 0;
    temp.height = 0;
  }
}

export function drawForegroundTextOverImageEdits(
  ctx: CanvasRenderingContext2D,
  blocks: TextBlock[],
  imageRegions: PdfImageRegion[] | undefined,
  scale: number,
  options?: {
    sourceCanvas?: HTMLCanvasElement | null;
    textOnlyCanvas?: HTMLCanvasElement | null;
    streamRedactedIds?: Set<string>;
    excludeBlockId?: string;
    precomputed?: ForegroundLiftPlan;
  }
) {
  const plan =
    options?.precomputed ??
    planForegroundBlocksOverImageEdits(blocks, imageRegions, options?.streamRedactedIds);
  if (plan.blocksToLift.length === 0) return;

  const textOnlyCanvas = options?.textOnlyCanvas;
  const hasTextOnly =
    Boolean(textOnlyCanvas) &&
    textOnlyCanvas!.width > 0 &&
    textOnlyCanvas!.height > 0;
  const suppressedBlocks = hasTextOnly
    ? blocks.filter((b) => b.source !== 'added')
    : [];

  for (const block of plan.blocksToLift) {
    if (block.id === options?.excludeBlockId) continue;

    let rawColor = block.color || '#0f172a';
    if (
      rawColor.toLowerCase() === '#0f172a' &&
      options?.sourceCanvas &&
      options.sourceCanvas.width > 0
    ) {
      const sampled = sampleTextAndBackgroundColors(
        options.sourceCanvas,
        block.maskRect,
        scale
      );
      rawColor = sampled.textColor || rawColor;
    }

    const newBg =
      ctx.canvas.width > 0 && ctx.canvas.height > 0
        ? sampleBackgroundColorFromCanvas(ctx.canvas, block.maskRect, scale)
        : block.backgroundColor || '#ffffff';

    const readableColor = ensureReadableTextColor(rawColor, newBg);

    // Se è un blocco vettoriale nativo e il colore originale resta ben leggibile sul nuovo sfondo,
    // copia direttamente i glifi originali da textOnlyCanvas (spaziatura, kerning e grandezza identici al 100%).
    if (
      hasTextOnly &&
      textOnlyCanvas &&
      block.source === 'native' &&
      !block.isModified &&
      readableColor.toLowerCase() === rawColor.toLowerCase()
    ) {
      const padX = Math.max(1, 0.7 * scale);
      const padTop = Math.max(1, 0.85 * scale);
      const padBottom = Math.max(1, 0.85 * scale);
      const sx = Math.max(0, Math.floor(block.x * scale - padX));
      const sy = Math.max(0, Math.floor(block.y * scale - padTop));
      const ex = Math.min(textOnlyCanvas.width, Math.ceil((block.x + block.width) * scale + padX));
      const ey = Math.min(textOnlyCanvas.height, Math.ceil((block.y + block.height) * scale + padBottom));
      const sw = ex - sx;
      const sh = ey - sy;

      if (sw > 0 && sh > 0) {
        const blockArea = Math.max(1, block.maskRect.width * block.maskRect.height);
        const overlappingExcludeRects = suppressedBlocks
          .filter((other) => {
            if (other.id === block.id) return false;
            const isSuppressed =
              other.isDeleted ||
              other.isModified ||
              other.text !== other.originalText ||
              other.id === options?.excludeBlockId;
            const r = other.maskRect;
            const rx0 = r.x * scale;
            const ry0 = r.y * scale;
            const rx1 = (r.x + r.width) * scale;
            const ry1 = (r.y + r.height) * scale;
            if (!(rx0 < ex && rx1 > sx && ry0 < ey && ry1 > sy)) return false;
            if (isSuppressed) return true;
            // Escludi bordi sporgenti di blocchi vicini non modificati che sfiorano il padding
            const ov = rectOverlapArea(block.maskRect, r);
            return ov / blockArea < 0.35;
          })
          .map((other) => other.maskRect);

        ctx.save();
        if (overlappingExcludeRects.length > 0) {
          ctx.beginPath();
          ctx.rect(sx, sy, sw, sh);
          for (const r of overlappingExcludeRects) {
            ctx.rect(
              r.x * scale,
              r.y * scale,
              Math.max(1, r.width * scale),
              Math.max(1, r.height * scale)
            );
          }
          ctx.clip('evenodd');
        }
        ctx.drawImage(textOnlyCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
        ctx.restore();
        continue;
      }
    }

    drawSingleTextBlockOnCanvas(ctx, block, scale, readableColor);
  }
}

function computeSafeRenderScale(baseWidthPt: number, baseHeightPt: number, targetDpi: number): number {
  const idealScale = computeDpiScaleFactor(targetDpi);
  const maxDim = 10000;
  const maxPixels = 48_000_000;
  const safeW = Math.max(1, baseWidthPt);
  const safeH = Math.max(1, baseHeightPt);
  const dimScale = Math.min(maxDim / safeW, maxDim / safeH);
  const areaScale = Math.sqrt(maxPixels / (safeW * safeH));
  return Math.max(0.25, Math.min(idealScale, dimScale, areaScale));
}

export function paintBlocksOnCanvas(
  ctx: CanvasRenderingContext2D,
  blocks: TextBlock[],
  scale: number,
  sourceCanvas?: HTMLCanvasElement,
  textlessCanvas?: HTMLCanvasElement | null,
  imageRegions?: PdfImageRegion[],
  imagePaintOptions?: {
    streamRedactedIds?: Set<string>;
    preloadedImages?: Map<string, HTMLImageElement>;
    onAsyncImageLoaded?: () => void;
    skipEraseOriginalMasks?: boolean;
    inkSourceCanvas?: HTMLCanvasElement | null;
    textOnlyCanvas?: HTMLCanvasElement | null;
    sourceCanvas?: HTMLCanvasElement | null;
    textlessCanvas?: HTMLCanvasElement | null;
  }
) {
  if (sourceCanvas) {
    applySmartMasksToCanvas(ctx, sourceCanvas, blocks, scale, textlessCanvas, imageRegions);
  } else {
    for (const block of blocks) {
      if (
        (block.isDeleted || block.isModified || block.text !== block.originalText) &&
        block.source !== 'added'
      ) {
        const padX = 0.6 * scale;
        const padTop = 0.5 * scale;
        const padBottom = 0.3 * scale;
        ctx.fillStyle = block.backgroundColor || '#ffffff';
        ctx.fillRect(
          block.maskRect.x * scale - padX,
          block.maskRect.y * scale - padTop,
          block.maskRect.width * scale + padX * 2,
          block.maskRect.height * scale + padTop + padBottom
        );
      }
    }
  }

  const liftPlan = planForegroundBlocksOverImageEdits(
    blocks,
    imageRegions,
    imagePaintOptions?.streamRedactedIds
  );

  if (sourceCanvas && liftPlan.partialOverlapBlocks.length > 0) {
    applyPartialImageOverlapMasks(
      ctx,
      sourceCanvas,
      blocks,
      liftPlan.partialOverlapBlocks,
      scale,
      textlessCanvas
    );
  }

  // Rimuove eventuale testo nativo originariamente nascosto dietro immagini opache spostate/cancellate
  if (sourceCanvas && liftPlan.occludedOrigBlocks.length > 0) {
    applyPartialImageOverlapMasks(
      ctx,
      sourceCanvas,
      blocks,
      liftPlan.occludedOrigBlocks,
      scale,
      null
    );
  }

  paintImageEditsOnCanvas(ctx, imageRegions, scale, {
    ...imagePaintOptions,
    sourceCanvas: imagePaintOptions?.sourceCanvas ?? sourceCanvas,
    textlessCanvas: imagePaintOptions?.textlessCanvas ?? textlessCanvas,
  });
  drawForegroundTextOverImageEdits(ctx, blocks, imageRegions, scale, {
    sourceCanvas: imagePaintOptions?.inkSourceCanvas ?? sourceCanvas,
    textOnlyCanvas: imagePaintOptions?.textOnlyCanvas,
    streamRedactedIds: imagePaintOptions?.streamRedactedIds,
    precomputed: liftPlan,
  });
  drawModifiedBlocksTextOnCanvas(ctx, blocks, scale);
}

export async function renderEditedPageToCanvas(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageModel: PdfPageModel,
  dpi: number,
  colorMode: ColorMode,
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null,
  imageRedactionOptions?: {
    imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
    textOnlyPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
    redactedStreamImageIds?: Set<string>;
  }
): Promise<HTMLCanvasElement> {
  const hasImageEdits = Boolean(pageModel.images?.some((img) => img.isModified || img.isDeleted));
  const baseDoc =
    hasImageEdits && imageRedactionOptions?.imageRedactedPdfDoc
      ? imageRedactionOptions.imageRedactedPdfDoc
      : pdfDoc;

  const page = await baseDoc.getPage(pageModel.originalPageIndex + 1);
  const totalRotation = (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
  const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
  const scale = computeSafeRenderScale(baseViewport.width, baseViewport.height, dpi);
  const viewport = page.getViewport({ scale, rotation: totalRotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Impossibile creare il contesto grafico per il rendering.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  await ensureBlockFontsLoaded(pageModel.blocks);

  let effectiveImages = pageModel.images;
  let unredactedOrigCanvas: HTMLCanvasElement | null = null;
  const needsImageHydration = Boolean(
    effectiveImages?.some(
      (img) =>
        (!img.isDeleted && img.isModified && !img.imageDataUrl) ||
        ((img.isModified || img.isDeleted) && !img.backgroundColor)
    )
  );
  const needsInkSourceForLiftedText =
    baseDoc !== pdfDoc &&
    planForegroundBlocksOverImageEdits(
      pageModel.blocks,
      effectiveImages,
      imageRedactionOptions?.redactedStreamImageIds
    ).blocksToLift.length > 0;

  if ((needsImageHydration && effectiveImages) || needsInkSourceForLiftedText) {
    try {
      const origPage =
        baseDoc === pdfDoc ? page : await pdfDoc.getPage(pageModel.originalPageIndex + 1);
      const origCanvas = document.createElement('canvas');
      origCanvas.width = canvas.width;
      origCanvas.height = canvas.height;
      const origRenderCtx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (origRenderCtx) {
        origRenderCtx.fillStyle = '#ffffff';
        origRenderCtx.fillRect(0, 0, origCanvas.width, origCanvas.height);
        await origPage.render({ canvasContext: origRenderCtx, viewport, canvas: origCanvas }).promise;
        unredactedOrigCanvas = origCanvas;
        if (needsImageHydration && effectiveImages) {
          const patches = extractMissingPageImages(origPage, pageModel, origCanvas, scale, null);
          if (patches) {
            effectiveImages = effectiveImages.map((img) => {
              const p = patches[img.id];
              if (!p) return img;
              return {
                ...img,
                ...(p.imageDataUrl ? { imageDataUrl: p.imageDataUrl } : {}),
                ...(p.backgroundColor ? { backgroundColor: p.backgroundColor } : {}),
                ...(p.pixelWidth !== undefined ? { pixelWidth: p.pixelWidth } : {}),
                ...(p.pixelHeight !== undefined ? { pixelHeight: p.pixelHeight } : {}),
                ...(p.resetExtraRotation ? { extraRotation: 0 } : {}),
              };
            });
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const preloadedImages = hasImageEdits
    ? await ensureImageDataUrlsLoaded(effectiveImages)
    : undefined;

  const needsTextlessBg =
    Boolean(textlessPdfDoc) &&
    pageModel.blocks.some(
      (b) =>
        (b.isDeleted || b.isModified || b.text !== b.originalText) &&
        b.source === 'native'
    );

  let textlessCanvas: HTMLCanvasElement | null = null;
  if (needsTextlessBg && textlessPdfDoc) {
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

  const liftPlan = hasImageEdits
    ? planForegroundBlocksOverImageEdits(
        pageModel.blocks,
        effectiveImages,
        imageRedactionOptions?.redactedStreamImageIds
      )
    : { blocksToLift: [], partialOverlapBlocks: [] };
  const needsTextOnlyOverlay =
    hasImageEdits &&
    Boolean(imageRedactionOptions?.textOnlyPdfDoc) &&
    liftPlan.blocksToLift.some((b) => b.source === 'native');

  let textOnlyCanvas: HTMLCanvasElement | null = null;
  if (needsTextOnlyOverlay && imageRedactionOptions?.textOnlyPdfDoc) {
    try {
      const toPage = await imageRedactionOptions.textOnlyPdfDoc.getPage(
        pageModel.originalPageIndex + 1
      );
      const toCanvas = document.createElement('canvas');
      toCanvas.width = canvas.width;
      toCanvas.height = canvas.height;
      const toCtx = toCanvas.getContext('2d', { willReadFrequently: true });
      if (toCtx) {
        toCtx.clearRect(0, 0, toCanvas.width, toCanvas.height);
        await toPage.render({
          canvasContext: toCtx,
          viewport,
          canvas: toCanvas,
          background: 'rgba(0,0,0,0)',
          annotationMode: 0,
        }).promise;
        textOnlyCanvas = toCanvas;
      }
    } catch {
      textOnlyCanvas = null;
    }
  }

  // Snapshot original unmodified page so overlapping patches read clean pixels
  const origSnapshot = document.createElement('canvas');
  origSnapshot.width = canvas.width;
  origSnapshot.height = canvas.height;
  const origCtx = origSnapshot.getContext('2d', { willReadFrequently: true });
  origCtx?.drawImage(canvas, 0, 0);

  try {
    paintBlocksOnCanvas(
      ctx,
      pageModel.blocks,
      scale,
      origSnapshot,
      textlessCanvas,
      effectiveImages,
      {
        streamRedactedIds: imageRedactionOptions?.redactedStreamImageIds,
        preloadedImages,
        inkSourceCanvas: unredactedOrigCanvas ?? origSnapshot,
        textOnlyCanvas,
      }
    );
    applyColorFilter(ctx, canvas.width, canvas.height, colorMode);
  } finally {
    origSnapshot.width = 0;
    origSnapshot.height = 0;
    if (unredactedOrigCanvas) {
      unredactedOrigCanvas.width = 0;
      unredactedOrigCanvas.height = 0;
    }
    if (textlessCanvas) {
      textlessCanvas.width = 0;
      textlessCanvas.height = 0;
    }
    if (textOnlyCanvas) {
      textOnlyCanvas.width = 0;
      textOnlyCanvas.height = 0;
    }
  }

  return canvas;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function canvasToUint8Array(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Errore codifica immagine pagina'))),
      mime,
      quality
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

async function encodeCanvasForPdf(
  canvas: HTMLCanvasElement,
  preferredQuality: number,
  compactByteBudget?: number
): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  if (preferredQuality < 0.99) {
    let jpgBytes = await canvasToUint8Array(canvas, 'image/jpeg', preferredQuality);
    if (compactByteBudget && jpgBytes.length > compactByteBudget) {
      const gentleQuality = Math.max(0.66, Number((preferredQuality - 0.06).toFixed(2)));
      if (gentleQuality < preferredQuality) {
        const lighterJpg = await canvasToUint8Array(canvas, 'image/jpeg', gentleQuality);
        if (lighterJpg.length < jpgBytes.length) {
          jpgBytes = lighterJpg;
        }
      }
    }
    return { bytes: jpgBytes, kind: 'jpg' };
  }

  const pngBytes = await canvasToUint8Array(canvas, 'image/png');
  if (!compactByteBudget || pngBytes.length <= compactByteBudget) {
    return { bytes: pngBytes, kind: 'png' };
  }

  // Se il PNG RGBA ad alta risoluzione supera il budget di peso della pagina originale,
  // passa a JPEG nitido calibrando qualità e (solo se necessario) scala raster entro 150+ DPI
  // così il PDF esportato mantiene esattamente sia le dimensioni pagina sia il peso originale.
  let bestBytes = pngBytes;
  let bestKind: 'png' | 'jpg' = 'png';

  for (const q of [0.88, 0.80, 0.72, 0.64]) {
    const candJpg = await canvasToUint8Array(canvas, 'image/jpeg', q);
    if (candJpg.length < bestBytes.length) {
      bestBytes = candJpg;
      bestKind = 'jpg';
    }
    if (bestBytes.length <= compactByteBudget) {
      return { bytes: bestBytes, kind: bestKind };
    }
  }

  if (bestBytes.length > compactByteBudget * 1.08 && canvas.width > 600 && canvas.height > 600) {
    const minScaleFloor = compactByteBudget < 90 * 1024 ? 0.42 : 0.5;
    const scaleRatio = Math.max(
      minScaleFloor,
      Math.min(0.86, Math.sqrt(compactByteBudget / bestBytes.length) * 0.95)
    );
    const scaledCanvas = document.createElement('canvas');
    scaledCanvas.width = Math.max(1, Math.round(canvas.width * scaleRatio));
    scaledCanvas.height = Math.max(1, Math.round(canvas.height * scaleRatio));
    const sCtx = scaledCanvas.getContext('2d');
    if (sCtx) {
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, scaledCanvas.width, scaledCanvas.height);
      sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);
      for (const q of [0.78, 0.70, 0.62, 0.56]) {
        const scaledJpg = await canvasToUint8Array(scaledCanvas, 'image/jpeg', q);
        if (scaledJpg.length < bestBytes.length) {
          bestBytes = scaledJpg;
          bestKind = 'jpg';
        }
        if (bestBytes.length <= compactByteBudget) {
          break;
        }
      }
    }
  }

  return { bytes: bestBytes, kind: bestKind };
}

function getRotatedImagePlacement(
  box: { x: number; y: number; width: number; height: number },
  totalRotation: number
): { x: number; y: number; width: number; height: number; rotateDeg: number } {
  const normRot = ((totalRotation % 360) + 360) % 360;
  if (normRot === 90) {
    return {
      x: box.x + box.width,
      y: box.y,
      width: box.height,
      height: box.width,
      rotateDeg: 90,
    };
  }
  if (normRot === 180) {
    return {
      x: box.x + box.width,
      y: box.y + box.height,
      width: box.width,
      height: box.height,
      rotateDeg: 180,
    };
  }
  if (normRot === 270) {
    return {
      x: box.x,
      y: box.y + box.height,
      width: box.height,
      height: box.width,
      rotateDeg: 270,
    };
  }
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotateDeg: 0,
  };
}

async function rasterizePageIntoDoc(
  outDoc: PDFDocument,
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageModel: PdfPageModel,
  dpi: number,
  colorMode: ColorMode,
  imageQuality: number,
  options?: {
    preserveOriginalBoxes?: boolean;
    compactByteBudget?: number;
    extraBoxes?: {
      trimBox?: { x: number; y: number; width: number; height: number } | null;
      bleedBox?: { x: number; y: number; width: number; height: number } | null;
      artBox?: { x: number; y: number; width: number; height: number } | null;
    };
    textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
    imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
    textOnlyPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
    redactedStreamImageIds?: Set<string>;
  }
): Promise<void> {
  const canvas = await renderEditedPageToCanvas(
    pdfDoc,
    pageModel,
    dpi,
    colorMode,
    options?.textlessPdfDoc,
    {
      imageRedactedPdfDoc: options?.imageRedactedPdfDoc,
      textOnlyPdfDoc: options?.textOnlyPdfDoc,
      redactedStreamImageIds: options?.redactedStreamImageIds,
    }
  );
  const encoded = await encodeCanvasForPdf(canvas, imageQuality, options?.compactByteBudget);
  canvas.width = 0;
  canvas.height = 0;
  const embeddedImg =
    encoded.kind === 'png'
      ? await outDoc.embedPng(encoded.bytes)
      : await outDoc.embedJpg(encoded.bytes);

  if (options?.preserveOriginalBoxes && pageModel.originalMediaBox) {
    const media = pageModel.originalMediaBox;
    const crop = pageModel.originalCropBox ?? media;
    const visible = pageModel.originalVisibleBox ?? crop ?? media;
    const userUnit =
      typeof pageModel.userUnit === 'number' && Number.isFinite(pageModel.userUnit) && pageModel.userUnit > 0
        ? pageModel.userUnit
        : 1;
    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;

    const page = outDoc.addPage([media.width, media.height]);
    page.setMediaBox(media.x, media.y, media.width, media.height);

    const cropDiffers =
      Math.abs(crop.x - media.x) > 0.01 ||
      Math.abs(crop.y - media.y) > 0.01 ||
      Math.abs(crop.width - media.width) > 0.01 ||
      Math.abs(crop.height - media.height) > 0.01;
    if (pageModel.hasExplicitCropBox || cropDiffers) {
      page.setCropBox(crop.x, crop.y, crop.width, crop.height);
    }

    if (options.extraBoxes?.bleedBox) {
      const b = options.extraBoxes.bleedBox;
      page.setBleedBox(b.x, b.y, b.width, b.height);
    }
    if (options.extraBoxes?.trimBox) {
      const t = options.extraBoxes.trimBox;
      page.setTrimBox(t.x, t.y, t.width, t.height);
    }
    if (options.extraBoxes?.artBox) {
      const a = options.extraBoxes.artBox;
      page.setArtBox(a.x, a.y, a.width, a.height);
    }

    if (Math.abs(userUnit - 1) > 0.0001) {
      page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit));
    }

    if (totalRotation !== 0) {
      page.setRotation(degrees(totalRotation));
    }

    const placement = getRotatedImagePlacement(visible, totalRotation);
    page.drawImage(embeddedImg, {
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      ...(placement.rotateDeg !== 0 ? { rotate: degrees(placement.rotateDeg) } : {}),
    });
    return;
  }

  // Preserva al millimetro le esatte dimensioni fisiche in punti tipografici (nessuno scaling o arrotondamento ad A4)
  const targetW = pageModel.exactWidthPt || pageModel.originalCropBox?.width || pageModel.width;
  const targetH = pageModel.exactHeightPt || pageModel.originalCropBox?.height || pageModel.height;
  const maxPdfCoord = 14400;
  const neededUserUnit =
    targetW > maxPdfCoord || targetH > maxPdfCoord
      ? Math.max(targetW / maxPdfCoord, targetH / maxPdfCoord)
      : 1;
  const boxW = targetW / neededUserUnit;
  const boxH = targetH / neededUserUnit;

  const page = outDoc.addPage([boxW, boxH]);
  page.setMediaBox(0, 0, boxW, boxH);
  page.setCropBox(0, 0, boxW, boxH);
  if (neededUserUnit > 1.0001) {
    page.node.set(PDFName.of('UserUnit'), PDFNumber.of(neededUserUnit));
  }
  page.drawImage(embeddedImg, {
    x: 0,
    y: 0,
    width: boxW,
    height: boxH,
  });
}

type AffineMatrix6 = [number, number, number, number, number, number];

interface CanonicalExtraBoxes {
  trimBox?: { x: number; y: number; width: number; height: number } | null;
  bleedBox?: { x: number; y: number; width: number; height: number } | null;
  artBox?: { x: number; y: number; width: number; height: number } | null;
}

function normalizeBoxRect(rect: { x: number; y: number; width: number; height: number }) {
  return {
    x: rect.width < 0 ? rect.x + rect.width : rect.x,
    y: rect.height < 0 ? rect.y + rect.height : rect.y,
    width: Math.abs(rect.width),
    height: Math.abs(rect.height),
  };
}

function intersectPdfBoxes(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 + 0.01 || y2 <= y1 + 0.01) return { ...a };
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function extractCanonicalPageMetadata(
  srcDoc: PDFDocument | null,
  model: PdfPageModel
): { model: PdfPageModel; extraBoxes?: CanonicalExtraBoxes } {
  if (!srcDoc || model.originalPageIndex >= srcDoc.getPageCount()) {
    return { model, extraBoxes: undefined };
  }
  const libPage = srcDoc.getPage(model.originalPageIndex);
  const media = normalizeBoxRect(libPage.getMediaBox());
  const crop = normalizeBoxRect(libPage.getCropBox());
  const hasExplicitCropBox = Boolean(libPage.node.has(PDFName.of('CropBox')));
  const libUserUnit = libPage.node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber();
  const trimBox = libPage.node.has(PDFName.of('TrimBox'))
    ? normalizeBoxRect(libPage.getTrimBox())
    : null;
  const bleedBox = libPage.node.has(PDFName.of('BleedBox'))
    ? normalizeBoxRect(libPage.getBleedBox())
    : null;
  const artBox = libPage.node.has(PDFName.of('ArtBox'))
    ? normalizeBoxRect(libPage.getArtBox())
    : null;
  const intersectedVisible = intersectPdfBoxes(media, crop);

  return {
    model: {
      ...model,
      originalMediaBox: media,
      originalCropBox: crop,
      originalVisibleBox: model.originalVisibleBox
        ? intersectPdfBoxes(media, model.originalVisibleBox)
        : intersectedVisible,
      hasExplicitCropBox,
      ...(typeof libUserUnit === 'number' && Number.isFinite(libUserUnit) && libUserUnit > 0
        ? { userUnit: libUserUnit }
        : {}),
    },
    extraBoxes: { trimBox, bleedBox, artBox },
  };
}

function applyCanonicalBoxesToPdfPage(
  page: PDFPage,
  pageModel: PdfPageModel,
  extraBoxes?: CanonicalExtraBoxes
) {
  if (pageModel.originalMediaBox) {
    page.setMediaBox(
      pageModel.originalMediaBox.x,
      pageModel.originalMediaBox.y,
      pageModel.originalMediaBox.width,
      pageModel.originalMediaBox.height
    );
  }
  const crop = pageModel.originalCropBox ?? pageModel.originalMediaBox;
  const media = pageModel.originalMediaBox;
  const cropDiffers = Boolean(
    crop &&
      media &&
      (Math.abs(crop.x - media.x) > 0.01 ||
        Math.abs(crop.y - media.y) > 0.01 ||
        Math.abs(crop.width - media.width) > 0.01 ||
        Math.abs(crop.height - media.height) > 0.01)
  );
  if (
    crop &&
    (page.node.has(PDFName.of('CropBox')) || pageModel.hasExplicitCropBox || cropDiffers)
  ) {
    page.setCropBox(crop.x, crop.y, crop.width, crop.height);
  }
  if (extraBoxes?.bleedBox) {
    const b = extraBoxes.bleedBox;
    page.setBleedBox(b.x, b.y, b.width, b.height);
  }
  if (extraBoxes?.trimBox) {
    const t = extraBoxes.trimBox;
    page.setTrimBox(t.x, t.y, t.width, t.height);
  }
  if (extraBoxes?.artBox) {
    const a = extraBoxes.artBox;
    page.setArtBox(a.x, a.y, a.width, a.height);
  }
  if (
    typeof pageModel.userUnit === 'number' &&
    Number.isFinite(pageModel.userUnit) &&
    pageModel.userUnit > 0 &&
    Math.abs(pageModel.userUnit - 1) > 0.0001
  ) {
    page.node.set(PDFName.of('UserUnit'), PDFNumber.of(pageModel.userUnit));
  }
  const totalRotation =
    (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
  if (totalRotation !== 0 || pageModel.extraRotation !== 0) {
    page.setRotation(degrees(totalRotation));
  }
}

function invertAffineMatrix6(m: number[]): AffineMatrix6 {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) {
    return [1, 0, 0, 1, 0, 0];
  }
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
}

function applyAffineMatrix6(m: AffineMatrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function editorRectToPdfBounds(
  inv: AffineMatrix6,
  rect: { x: number; y: number; width: number; height: number }
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  const [x1, y1] = applyAffineMatrix6(inv, rect.x, rect.y);
  const [x2, y2] = applyAffineMatrix6(inv, rect.x + rect.width, rect.y);
  const [x3, y3] = applyAffineMatrix6(inv, rect.x + rect.width, rect.y + rect.height);
  const [x4, y4] = applyAffineMatrix6(inv, rect.x, rect.y + rect.height);
  const minX = Math.min(x1, x2, x3, x4);
  const maxX = Math.max(x1, x2, x3, x4);
  const minY = Math.min(y1, y2, y3, y4);
  const maxY = Math.max(y1, y2, y3, y4);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0.5, maxX - minX),
    height: Math.max(0.5, maxY - minY),
  };
}

function parseHexToPdfRgb(hex?: string) {
  if (!hex || typeof hex !== 'string') return rgb(0.06, 0.09, 0.16);
  const clean = hex.trim().replace(/^#/, '');
  let r = 15;
  let g = 23;
  let b = 42;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || 0;
    g = parseInt(clean[1] + clean[1], 16) || 0;
    b = parseInt(clean[2] + clean[2], 16) || 0;
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if ([r, g, b].some((v) => !Number.isFinite(v))) return rgb(0.06, 0.09, 0.16);
  return rgb(
    Math.max(0, Math.min(1, r / 255)),
    Math.max(0, Math.min(1, g / 255)),
    Math.max(0, Math.min(1, b / 255))
  );
}

type FontkitInstance = typeof fontkitModule;
type FontkitFont = ReturnType<FontkitInstance['create']>;

const fontkitInstance: FontkitInstance =
  (fontkitModule as unknown as { default?: FontkitInstance }).default ?? fontkitModule;

interface LoadedEmbeddedFontEntry {
  pdfFont: PDFFont;
  fkFont: FontkitFont;
  directSupportCache: Map<string, boolean>;
}

interface PdfExportFontSession {
  outDoc: PDFDocument;
  originalPdfBytes?: Uint8Array;
  standardCache: Map<StandardFonts, Promise<PDFFont>>;
  binaryCache: Map<string, Promise<LoadedEmbeddedFontEntry | null>>;
  fallbackTtfBytesCache: Map<string, Promise<Uint8Array | null>>;
  ottoPdfFonts: Set<PDFFont>;
  hydratedPageIndices: Set<number>;
  hydratedAllDocPages: boolean;
  lazyTextOnlyDocPromise?: Promise<pdfjsLib.PDFDocumentProxy | null>;
  lazyTextlessDocPromise?: Promise<pdfjsLib.PDFDocumentProxy | null>;
}

function createPdfExportFontSession(
  outDoc: PDFDocument,
  originalPdfBytes?: Uint8Array
): PdfExportFontSession {
  try {
    outDoc.registerFontkit(
      fontkitInstance as unknown as Parameters<PDFDocument['registerFontkit']>[0]
    );
  } catch {
    // Non-fatal fallback to standard fonts if fontkit registration fails
  }
  return {
    outDoc,
    originalPdfBytes,
    standardCache: new Map(),
    binaryCache: new Map(),
    fallbackTtfBytesCache: new Map(),
    ottoPdfFonts: new Set<PDFFont>(),
    hydratedPageIndices: new Set<number>(),
    hydratedAllDocPages: false,
  };
}

function getSessionTextOnlyDoc(
  session: PdfExportFontSession
): Promise<pdfjsLib.PDFDocumentProxy | null> {
  if (!session.originalPdfBytes) return Promise.resolve(null);
  if (!session.lazyTextOnlyDocPromise) {
    session.lazyTextOnlyDocPromise = loadTextOnlyPdfDocument(session.originalPdfBytes).catch(
      () => null
    );
  }
  return session.lazyTextOnlyDocPromise;
}

function getSessionTextlessDoc(
  session: PdfExportFontSession
): Promise<pdfjsLib.PDFDocumentProxy | null> {
  if (!session.originalPdfBytes) return Promise.resolve(null);
  if (!session.lazyTextlessDocPromise) {
    session.lazyTextlessDocPromise = loadTextlessPdfDocument(session.originalPdfBytes).catch(
      () => null
    );
  }
  return session.lazyTextlessDocPromise;
}

function hashFontBytes(bytes: Uint8Array): string {
  let hash = 2166136261;
  const len = bytes.byteLength;
  const step = Math.max(1, Math.floor(len / 512));
  for (let i = 0; i < len; i += step) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${len}:${hash >>> 0}`;
}

function isOttoOpenTypeBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x54 &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x4f
  );
}

function isCffFontBinary(bytes: Uint8Array, fkFont: FontkitFont): boolean {
  if (isOttoOpenTypeBytes(bytes)) return true;
  const fk = fkFont as unknown as { cff?: unknown; 'CFF '?: unknown };
  return Boolean(fk?.cff || fk?.['CFF ']);
}

function normalizeEmbeddedOpenTypeDescriptor(outDoc: PDFDocument, pdfFont: PDFFont): void {
  try {
    const ctx = outDoc.context;
    const fontDict = ctx.lookup(pdfFont.ref);
    if (!(fontDict instanceof PDFDict)) return;
    const descArr = ctx.lookup(fontDict.get(PDFName.of('DescendantFonts')));
    if (!(descArr instanceof PDFArray) || descArr.size() === 0) return;
    const cidFont = ctx.lookup(descArr.get(0));
    if (!(cidFont instanceof PDFDict)) return;
    const descriptor = ctx.lookup(cidFont.get(PDFName.of('FontDescriptor')));
    if (!(descriptor instanceof PDFDict)) return;
    const fontFile3Ref = descriptor.get(PDFName.of('FontFile3'));
    const fontFile2Ref = descriptor.get(PDFName.of('FontFile2'));
    const targetRef = fontFile3Ref ?? fontFile2Ref;
    const fontStream = targetRef ? ctx.lookup(targetRef) : null;
    if (fontStream instanceof PDFStream) {
      // Per ISO 32000-1 Table 126, OpenType ('OTTO') SFNT font programs belong in
      // /FontFile3 with /Subtype /OpenType (never /FontFile2 or /CIDFontType0C).
      fontStream.dict.set(PDFName.of('Subtype'), PDFName.of('OpenType'));
      if (!fontFile3Ref && fontFile2Ref) {
        descriptor.set(PDFName.of('FontFile3'), fontFile2Ref);
        descriptor.delete(PDFName.of('FontFile2'));
      }
    }
  } catch {
    // Non-fatal: keep default descriptor if lookup structure differs
  }
}

async function canSubsetFontSafely(bytes: Uint8Array, fkFont: FontkitFont): Promise<boolean> {
  try {
    // @pdf-lib/fontkit's CFFSubset.encode() writes an invalid CFF offSize (this.cff.length instead
    // of 1..4), which breaks OpenType/CFF/Type1/Standard Times & Courier fonts in exported PDFs.
    if (isCffFontBinary(bytes, fkFont)) return false;
    if (typeof fkFont.createSubset !== 'function') return false;
    const sampleChars: number[] = [];
    if (Array.isArray(fkFont.characterSet)) {
      for (let i = 0; i < fkFont.characterSet.length && sampleChars.length < 3; i++) {
        const cp = fkFont.characterSet[i];
        if (cp >= 32) sampleChars.push(cp);
      }
    }
    const subset = fkFont.createSubset();
    for (const cp of sampleChars) {
      const g = fkFont.glyphForCodePoint(cp);
      if (g && g.id !== 0) subset.includeGlyph(g);
    }
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 500);
      try {
        let byteLen = 0;
        const stream = subset.encodeStream();
        stream.on('data', (chunk) => {
          byteLen += chunk?.byteLength ?? 0;
        });
        stream.on('end', () => {
          clearTimeout(timer);
          resolve(byteLen > 0);
        });
      } catch {
        clearTimeout(timer);
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

async function getOrEmbedStandardFont(
  session: PdfExportFontSession,
  kind: StandardFonts
): Promise<PDFFont> {
  let promise = session.standardCache.get(kind);
  if (!promise) {
    promise = session.outDoc.embedFont(kind);
    session.standardCache.set(kind, promise);
  }
  return promise;
}

async function getOrEmbedFontBinary(
  session: PdfExportFontSession,
  bytes: Uint8Array
): Promise<LoadedEmbeddedFontEntry | null> {
  const key = hashFontBytes(bytes);
  let promise = session.binaryCache.get(key);
  if (!promise) {
    promise = (async (): Promise<LoadedEmbeddedFontEntry | null> => {
      try {
        const fkFont = fontkitInstance.create(bytes);
        if (!fkFont || fkFont.numGlyphs <= 0) return null;
        // Skip @pdf-lib/fontkit subsetting on already-subsetted compact PDF fonts (< 160 KB)
        // to avoid cmap/loca corruption that can make moved glyphs vanish in exported PDFs.
        const subsetOk =
          bytes.byteLength >= 160_000 && (await canSubsetFontSafely(bytes, fkFont));
        let pdfFont: PDFFont;
        if (subsetOk) {
          try {
            pdfFont = await session.outDoc.embedFont(bytes, { subset: true });
          } catch {
            pdfFont = await session.outDoc.embedFont(bytes, { subset: false });
            await pdfFont.embed();
            if (isOttoOpenTypeBytes(bytes)) {
              session.ottoPdfFonts.add(pdfFont);
              normalizeEmbeddedOpenTypeDescriptor(session.outDoc, pdfFont);
            }
          }
        } else {
          pdfFont = await session.outDoc.embedFont(bytes, { subset: false });
          await pdfFont.embed();
          if (isOttoOpenTypeBytes(bytes)) {
            session.ottoPdfFonts.add(pdfFont);
            normalizeEmbeddedOpenTypeDescriptor(session.outDoc, pdfFont);
          }
        }
        return {
          pdfFont,
          fkFont,
          directSupportCache: new Map<string, boolean>(),
        };
      } catch {
        return null;
      }
    })();
    session.binaryCache.set(key, promise);
  }
  return promise;
}

async function finalizePdfExportFontSession(session: PdfExportFontSession): Promise<void> {
  for (const font of session.ottoPdfFonts) {
    try {
      await font.embed();
      normalizeEmbeddedOpenTypeDescriptor(session.outDoc, font);
    } catch {
      // Non-fatal: keep font as-is if already finalized
    }
  }
  if (session.lazyTextOnlyDocPromise) {
    try {
      const toDoc = await session.lazyTextOnlyDocPromise;
      void toDoc?.loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors
    }
  }
  if (session.lazyTextlessDocPromise) {
    try {
      const tlDoc = await session.lazyTextlessDocPromise;
      void tlDoc?.loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors
    }
  }
}

function getLocalStandardTtfUrl(filename: string): string | null {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const rawBase = import.meta.env.BASE_URL || '/';
    const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
    const rootUrl = new URL(normalizedBase, window.location.origin);
    return new URL(`pdfjs/standard_fonts/${filename}`, rootUrl).href;
  } catch {
    return `/pdfjs/standard_fonts/${filename}`;
  }
}

async function getLiberationSansFallbackEntry(
  session: PdfExportFontSession,
  isBold: boolean,
  isItalic: boolean
): Promise<LoadedEmbeddedFontEntry | null> {
  const filename =
    isBold && isItalic
      ? 'LiberationSans-BoldItalic.ttf'
      : isBold
        ? 'LiberationSans-Bold.ttf'
        : isItalic
          ? 'LiberationSans-Italic.ttf'
          : 'LiberationSans-Regular.ttf';
  const url = getLocalStandardTtfUrl(filename);
  if (!url) return null;

  let bytesPromise = session.fallbackTtfBytesCache.get(filename);
  if (!bytesPromise) {
    bytesPromise = fetch(url)
      .then(async (res) => {
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        return buf.byteLength >= 64 ? new Uint8Array(buf) : null;
      })
      .catch(() => null);
    session.fallbackTtfBytesCache.set(filename, bytesPromise);
  }
  const bytes = await bytesPromise;
  if (!bytes) return null;
  return getOrEmbedFontBinary(session, bytes);
}

function resolveStandardFontForBlock(
  block: TextBlock,
  kindOverride?: FontFamilyKind
): StandardFonts {
  const kind = kindOverride ?? getEffectiveFontFamilyKind(block);
  if (kind === 'serif') {
    if (block.isBold && block.isItalic) return StandardFonts.TimesRomanBoldItalic;
    if (block.isBold) return StandardFonts.TimesRomanBold;
    if (block.isItalic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (kind === 'mono') {
    if (block.isBold && block.isItalic) return StandardFonts.CourierBoldOblique;
    if (block.isBold) return StandardFonts.CourierBold;
    if (block.isItalic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (block.isBold && block.isItalic) return StandardFonts.HelveticaBoldOblique;
  if (block.isBold) return StandardFonts.HelveticaBold;
  if (block.isItalic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

function normalizeCommonTextChars(rawText: string): string {
  return rawText.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ');
}

function canEmbeddedFontEncode(
  entry: LoadedEmbeddedFontEntry,
  seq: string
): boolean {
  const cached = entry.directSupportCache.get(seq);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    const layout = entry.fkFont.layout(seq);
    const isWhitespaceSeq = /^\s+$/.test(seq);
    const isCombiningMark = /^[\u0300-\u036f]+$/.test(seq);
    if (
      layout &&
      Array.isArray(layout.glyphs) &&
      layout.glyphs.length > 0 &&
      layout.glyphs.every((g) => g && g.id !== 0)
    ) {
      if (seq === ' ') {
        const upem = entry.fkFont.unitsPerEm || 1000;
        const spaceGlyph = layout.glyphs[0] as { advanceWidth?: number } | undefined;
        if (
          typeof spaceGlyph?.advanceWidth === 'number' &&
          spaceGlyph.advanceWidth < upem * 0.08
        ) {
          entry.directSupportCache.set(seq, false);
          return false;
        }
      } else if (!isWhitespaceSeq && !isCombiningMark) {
        const missingAdvanceOrOutline = layout.glyphs.some((g) => {
          const gg = g as { advanceWidth?: number; path?: { commands?: unknown[] } };
          if (typeof gg.advanceWidth === 'number' && gg.advanceWidth <= 0) return true;
          if (gg.path && Array.isArray(gg.path.commands) && gg.path.commands.length === 0) {
            return true;
          }
          return false;
        });
        if (missingAdvanceOrOutline) {
          entry.directSupportCache.set(seq, false);
          return false;
        }
      }
      entry.pdfFont.encodeText(seq);
      ok = true;
    }
  } catch {
    ok = false;
  }
  entry.directSupportCache.set(seq, ok);
  return ok;
}

function makeWinAnsiCharSafe(font: PDFFont, ch: string): string | null {
  try {
    font.encodeText(ch);
    return ch;
  } catch {
    const replacements: Record<string, string> = {
      '≥': '>=',
      '≤': '<=',
      '≠': '!=',
      '→': '->',
      '←': '<-',
      '✓': 'v',
      '✔': 'v',
      '✕': 'x',
      '✖': 'x',
      '−': '-',
      '–': '-',
      '—': '-',
      '“': '"',
      '”': '"',
      '‘': "'",
      '’': "'",
      '…': '...',
      '•': '-',
      '×': 'x',
      '÷': '/',
      '°': 'o',
      '€': 'EUR',
    };
    const rep = replacements[ch];
    if (rep) {
      try {
        font.encodeText(rep);
        return rep;
      } catch {
        // continue to NFD fallback
      }
    }
    const stripped = ch.normalize('NFC').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (stripped && stripped !== ch) {
      try {
        font.encodeText(stripped);
        return stripped;
      } catch {
        return null;
      }
    }
    return null;
  }
}

interface PdfExportTextRun {
  text: string;
  font: PDFFont;
  isEmbedded: boolean;
  isSyntheticSpace?: boolean;
}

async function resolvePdfLineRuns(
  session: PdfExportFontSession,
  block: TextBlock,
  rawLine: string
): Promise<PdfExportTextRun[]> {
  const line = normalizeCommonTextChars(rawLine);
  if (!line) return [];

  const embeddedCandidatesRaw = getCandidateEmbeddedFontBinaries(block);
  const embeddedCandidates: Array<{
    fontKey: string;
    entry: LoadedEmbeddedFontEntry;
    glyphMap?: Map<string, string>;
  }> = [];

  for (const cand of embeddedCandidatesRaw) {
    const entry = await getOrEmbedFontBinary(session, cand.bytes);
    if (entry) {
      embeddedCandidates.push({
        fontKey: cand.fontKey,
        entry,
        glyphMap: getPdfFontGlyphMap(cand.fontKey),
      });
    }
  }

  const effectiveKind = getEffectiveFontFamilyKind(block);
  let unicodeSansLoaded = false;
  let unicodeSansEntry: LoadedEmbeddedFontEntry | null = null;
  const ensureUnicodeSansEntry = async (): Promise<LoadedEmbeddedFontEntry | null> => {
    if (!unicodeSansLoaded) {
      unicodeSansLoaded = true;
      unicodeSansEntry = await getLiberationSansFallbackEntry(
        session,
        block.isBold,
        block.isItalic
      );
    }
    return unicodeSansEntry;
  };

  let primaryFallbackPromise: Promise<{
    font: PDFFont;
    entry: LoadedEmbeddedFontEntry | null;
  }> | null = null;
  const getPrimaryFallback = () => {
    if (!primaryFallbackPromise) {
      primaryFallbackPromise = (async () => {
        if (effectiveKind === 'sans') {
          const sansEntry = await ensureUnicodeSansEntry();
          if (sansEntry) {
            return { font: sansEntry.pdfFont, entry: sansEntry };
          }
        }
        const stdFont = await getOrEmbedStandardFont(
          session,
          resolveStandardFontForBlock(block, effectiveKind)
        );
        return { font: stdFont, entry: null };
      })();
    }
    return primaryFallbackPromise;
  };

  const encodeWithFallback = async (
    ch: string
  ): Promise<{ text: string; font: PDFFont; isSyntheticSpace?: boolean }> => {
    const primaryFb = await getPrimaryFallback();
    if (primaryFb.entry) {
      if (canEmbeddedFontEncode(primaryFb.entry, ch)) {
        return { text: ch, font: primaryFb.entry.pdfFont };
      }
      const stdHelv = await getOrEmbedStandardFont(
        session,
        resolveStandardFontForBlock(block, 'sans')
      );
      const safe = makeWinAnsiCharSafe(stdHelv, ch);
      if (safe !== null) return { text: safe, font: stdHelv };
      return { text: ' ', font: stdHelv, isSyntheticSpace: ch !== ' ' };
    }

    // Serif / Mono fallback: prova prima StandardFont (TimesRoman / Courier)
    try {
      primaryFb.font.encodeText(ch);
      return { text: ch, font: primaryFb.font };
    } catch {
      // Se il carattere non è WinAnsi (es. č, ć, ž, ł, α, ≥, ✓), usa LiberationSans TTF
      const sansEntry = await ensureUnicodeSansEntry();
      if (sansEntry && canEmbeddedFontEncode(sansEntry, ch)) {
        return { text: ch, font: sansEntry.pdfFont };
      }
      const safe = makeWinAnsiCharSafe(primaryFb.font, ch);
      if (safe !== null) return { text: safe, font: primaryFb.font };
      return { text: ' ', font: primaryFb.font, isSyntheticSpace: ch !== ' ' };
    }
  };

  const isEditedBlock = block.text !== block.originalText || block.source === 'added';
  const resolveSingleChar = async (
    chars: string[],
    pos: number,
    prevRun: PdfExportTextRun | undefined
  ): Promise<{ consumed: number; run: PdfExportTextRun; usedFallbackBasic?: boolean }> => {
    const ch = chars[pos];
    if (ch === ' ' || ch === '\t') {
      const normalizedSpace = ' ';
      if (prevRun && prevRun.isEmbedded) {
        const matchedCand = embeddedCandidates.find((c) => c.entry.pdfFont === prevRun.font);
        if (matchedCand && canEmbeddedFontEncode(matchedCand.entry, normalizedSpace)) {
          return {
            consumed: 1,
            run: { text: normalizedSpace, font: prevRun.font, isEmbedded: true },
          };
        }
      }
      const firstSupporting = embeddedCandidates.find((c) =>
        canEmbeddedFontEncode(c.entry, normalizedSpace)
      );
      if (firstSupporting) {
        return {
          consumed: 1,
          run: { text: normalizedSpace, font: firstSupporting.entry.pdfFont, isEmbedded: true },
        };
      }
      const fbSpace = await encodeWithFallback(normalizedSpace);
      return {
        consumed: 1,
        run: {
          text: fbSpace.text,
          font: fbSpace.font,
          isEmbedded: false,
          isSyntheticSpace: fbSpace.isSyntheticSpace,
        },
      };
    }

    // 1. Preferisci la codifica Unicode diretta nel font originale incorporato (o suoi subset fratelli)
    for (const cand of embeddedCandidates) {
      if (canEmbeddedFontEncode(cand.entry, ch)) {
        return {
          consumed: 1,
          run: { text: ch, font: cand.entry.pdfFont, isEmbedded: true },
        };
      }
    }

    // 2. Se assente in Unicode diretto, verifica eventuali legature (3/2 char) o glifi PUA nella mappa del subset
    for (const cand of embeddedCandidates) {
      if (!cand.glyphMap) continue;
      for (const len of [3, 2]) {
        if (pos + len <= chars.length) {
          const seq = chars.slice(pos, pos + len).join('');
          if (!/\s/.test(seq)) {
            const mapped = cand.glyphMap.get(seq) ?? cand.glyphMap.get(seq.normalize('NFC'));
            if (mapped && canEmbeddedFontEncode(cand.entry, mapped)) {
              return {
                consumed: len,
                run: { text: mapped, font: cand.entry.pdfFont, isEmbedded: true },
              };
            }
          }
        }
      }

      const mappedChar = cand.glyphMap.get(ch) ?? cand.glyphMap.get(ch.normalize('NFC'));
      if (mappedChar && canEmbeddedFontEncode(cand.entry, mappedChar)) {
        return {
          consumed: 1,
          run: { text: mappedChar, font: cand.entry.pdfFont, isEmbedded: true },
        };
      }
    }

    // 3. Fallback intelligente per carattere non presente nel subset del PDF originale
    const fb = await encodeWithFallback(ch);
    return {
      consumed: 1,
      usedFallbackBasic: /[A-Za-z0-9\u00C0-\u024F]/.test(ch),
      run: {
        text: fb.text,
        font: fb.font,
        isEmbedded: false,
        isSyntheticSpace: fb.isSyntheticSpace,
      },
    };
  };

  const rawSegments: PdfExportTextRun[] = [];
  const rawTokens = line.match(/\s+|\S+/g) ?? [line];
  for (const tok of rawTokens) {
    const tChars = Array.from(tok);
    const tokenRuns: PdfExportTextRun[] = [];
    let tIdx = 0;
    let hasFallbackBasic = false;
    let hasEmbedded = false;
    while (tIdx < tChars.length) {
      const prevTokRun =
        tokenRuns[tokenRuns.length - 1] ?? rawSegments[rawSegments.length - 1];
      const res = await resolveSingleChar(tChars, tIdx, prevTokRun);
      if (res.usedFallbackBasic) hasFallbackBasic = true;
      if (res.run.isEmbedded) hasEmbedded = true;
      tokenRuns.push(res.run);
      tIdx += res.consumed;
    }

    if (isEditedBlock && hasFallbackBasic && hasEmbedded && !/^\s+$/.test(tok)) {
      for (const ch of tChars) {
        const fb = await encodeWithFallback(ch);
        rawSegments.push({
          text: fb.text,
          font: fb.font,
          isEmbedded: false,
          isSyntheticSpace: fb.isSyntheticSpace,
        });
      }
    } else {
      rawSegments.push(...tokenRuns);
    }
  }

  // Unisci segmenti adiacenti con lo stesso font e tipo
  const merged: PdfExportTextRun[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.font === seg.font &&
      prev.isEmbedded === seg.isEmbedded &&
      Boolean(prev.isSyntheticSpace) === Boolean(seg.isSyntheticSpace)
    ) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

async function embedDataUrlIntoPdfDoc(outDoc: PDFDocument, dataUrl: string) {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  const base64 = dataUrl.slice(commaIdx + 1);
  if (header.includes(';base64') && (header.includes('image/jpeg') || header.includes('image/jpg') || header.includes('image/png'))) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return header.includes('image/png') ? outDoc.embedPng(bytes) : outDoc.embedJpg(bytes);
  }
  const img = new Image();
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Impossibile decodificare immagine modificata'));
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth || img.width);
  canvas.height = Math.max(1, img.naturalHeight || img.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const pngBytes = await canvasToUint8Array(canvas, 'image/png');
  return outDoc.embedPng(pngBytes);
}

async function reconstructEditedPdfPageIntoDoc(params: {
  outDoc: PDFDocument;
  copiedPage: PDFPage;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageModel: PdfPageModel;
  extraBoxes?: CanonicalExtraBoxes;
  compressStreams: boolean;
  fontSession: PdfExportFontSession;
}): Promise<{
  removedOperatorsCount: number;
  removedFontsCount: number;
  removedAnnotationsCount: number;
  prunedGlyphMappingsCount: number;
}> {
  const {
    outDoc,
    copiedPage,
    pdfDoc,
    pageModel,
    extraBoxes,
    compressStreams,
    fontSession,
  } = params;

  // 1. Applica meticolosamente MediaBox, CropBox (margini), TrimBox, BleedBox, ArtBox, UserUnit e Rotate originali
  // e isola eventuali /Resources ereditati/condivisi così da non corrompere le altre pagine
  applyCanonicalBoxesToPdfPage(copiedPage, pageModel, extraBoxes);
  ensureOwnPageResources(outDoc, copiedPage.node);

  // 2. Calcola la trasformazione inversa esatta dallo spazio display dell'editor allo spazio utente nativo PDF
  const pdfJsPage = await pdfDoc.getPage(pageModel.originalPageIndex + 1);
  const totalRotation =
    (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
  const editorViewport = pdfJsPage.getViewport({ scale: 1, rotation: totalRotation });
  const inv = invertAffineMatrix6(editorViewport.transform);
  const unitScale = Math.hypot(inv[0], inv[1]) || 1;
  const pageAngleDeg = (Math.atan2(inv[1], inv[0]) * 180) / Math.PI;

  const isBlockMoved = (b: TextBlock) =>
    Math.abs(b.x - b.maskRect.x) > 0.05 || Math.abs(b.y - b.maskRect.y) > 0.05;

  const isBlockEditedOrMoved = (b: TextBlock) =>
    b.isModified || b.source === 'added' || b.text !== b.originalText || isBlockMoved(b);

  let effectiveImages = pageModel.images;
  const needsImageHydration = Boolean(
    effectiveImages?.some(
      (img) =>
        (!img.isDeleted && img.isModified && !img.imageDataUrl) ||
        ((img.isModified || img.isDeleted) && !img.backgroundColor)
    )
  );
  const needsColorSampling = pageModel.blocks.some(
    (b) =>
      !b.isDeleted &&
      (isBlockMoved(b) ||
        (b.source !== 'added' &&
          (isBlockEditedOrMoved(b) || b.isDeleted) &&
          b.color.toLowerCase() === '#0f172a'))
  );

  // Campionamento/idratazione ausiliaria solo su canvas temporaneo (MAI incorporato nel PDF esportato)
  let scratchCanvas: HTMLCanvasElement | null = null;
  let scratchScale = 1.5;
  if (needsImageHydration || needsColorSampling) {
    try {
      const baseVp = pdfJsPage.getViewport({ scale: 1, rotation: totalRotation });
      scratchScale = computeSafeRenderScale(baseVp.width, baseVp.height, 144);
      const scratchVp = pdfJsPage.getViewport({ scale: scratchScale, rotation: totalRotation });
      scratchCanvas = document.createElement('canvas');
      scratchCanvas.width = Math.max(1, Math.round(scratchVp.width));
      scratchCanvas.height = Math.max(1, Math.round(scratchVp.height));
      const sCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
      if (sCtx) {
        sCtx.fillStyle = '#ffffff';
        sCtx.fillRect(0, 0, scratchCanvas.width, scratchCanvas.height);
        await pdfJsPage.render({ canvasContext: sCtx, viewport: scratchVp, canvas: scratchCanvas }).promise;
        if (needsImageHydration && effectiveImages) {
          let hydrationTextlessCanvas: HTMLCanvasElement | null = null;
          const needsCleanTextlessForHydration =
            pageModel.hasNativeText &&
            effectiveImages.some(
              (img) =>
                !img.isDeleted &&
                img.isModified &&
                !img.imageDataUrl &&
                (!img.pdfObjId || img.kind === 'mask' || img.isSegmentedSubImage)
            );
          if (needsCleanTextlessForHydration) {
            try {
              const tlDoc = await getSessionTextlessDoc(fontSession);
              if (tlDoc) {
                const tlPage = await tlDoc.getPage(pageModel.originalPageIndex + 1);
                const tlCanvas = document.createElement('canvas');
                tlCanvas.width = scratchCanvas.width;
                tlCanvas.height = scratchCanvas.height;
                const tlCtx = tlCanvas.getContext('2d', { willReadFrequently: true });
                if (tlCtx) {
                  tlCtx.fillStyle = '#ffffff';
                  tlCtx.fillRect(0, 0, tlCanvas.width, tlCanvas.height);
                  await tlPage.render({
                    canvasContext: tlCtx,
                    viewport: scratchVp,
                    canvas: tlCanvas,
                    annotationMode: 0,
                  }).promise;
                  hydrationTextlessCanvas = tlCanvas;
                }
              }
            } catch {
              hydrationTextlessCanvas = null;
            }
          }
          const patches = extractMissingPageImages(
            pdfJsPage,
            pageModel,
            scratchCanvas,
            scratchScale,
            hydrationTextlessCanvas
          );
          if (hydrationTextlessCanvas) {
            hydrationTextlessCanvas.width = 0;
            hydrationTextlessCanvas.height = 0;
          }
          if (patches) {
            effectiveImages = effectiveImages.map((img) => {
              const p = patches[img.id];
              if (!p) return img;
              return {
                ...img,
                ...(p.imageDataUrl ? { imageDataUrl: p.imageDataUrl } : {}),
                ...(p.backgroundColor ? { backgroundColor: p.backgroundColor } : {}),
                ...(p.pixelWidth !== undefined ? { pixelWidth: p.pixelWidth } : {}),
                ...(p.pixelHeight !== undefined ? { pixelHeight: p.pixelHeight } : {}),
                ...(p.resetExtraRotation ? { extraRotation: 0 } : {}),
              };
            });
          }
        }
      }
    } catch {
      scratchCanvas = null;
    }
  }

  // 3. Redazione fisica delle immagini eliminate/spostate nel Content Stream PDF nativo
  const imageZones: PdfImageRedactionZone[] = [];
  for (const img of effectiveImages ?? []) {
    if (!img.isModified && !img.isDeleted) continue;
    const isLine = img.id.startsWith('line_');
    if (img.pdfUserRect) {
      imageZones.push({
        imageId: img.id,
        minX: img.pdfUserRect.minX,
        minY: img.pdfUserRect.minY,
        maxX: img.pdfUserRect.maxX,
        maxY: img.pdfUserRect.maxY,
        isLine,
      });
    } else {
      const origRect = img.originalRect ?? {
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
      };
      const pdfRect = editorRectToPdfBounds(inv, origRect);
      imageZones.push({
        imageId: img.id,
        minX: pdfRect.minX,
        minY: pdfRect.minY,
        maxX: pdfRect.maxX,
        maxY: pdfRect.maxY,
        isLine,
      });
    }
  }

  const imageRedactRes =
    imageZones.length > 0
      ? redactPdfPageImagesContentStream(outDoc, copiedPage, imageZones, compressStreams)
      : { redactedImageIds: new Set<string>(), removedImagesCount: 0 };

  // Pianifica i blocchi occlusi dietro immagini opache prima della redazione stream
  const preRedactLiftPlan = planForegroundBlocksOverImageEdits(
    pageModel.blocks,
    effectiveImages
  );
  const occludedIds = new Set(preRedactLiftPlan.occludedOrigBlocks.map((b) => b.id));

  // 4. Redazione fisica dei blocchi di testo nativi eliminati/modificati/spostati o occlusi nel Content Stream PDF nativo
  const textZones: PdfRedactionZone[] = [];
  for (const b of pageModel.blocks) {
    if (b.source !== 'native') continue;
    if (
      !b.isDeleted &&
      !b.isModified &&
      b.text === b.originalText &&
      !isBlockMoved(b) &&
      !occludedIds.has(b.id)
    ) {
      continue;
    }
    const pdfRect = editorRectToPdfBounds(inv, b.maskRect);
    textZones.push({
      blockId: b.id,
      minX: pdfRect.minX,
      minY: pdfRect.minY,
      maxX: pdfRect.maxX,
      maxY: pdfRect.maxY,
    });
  }

  const textRedactRes =
    textZones.length > 0
      ? redactPdfPageContentStream(outDoc, copiedPage, textZones, compressStreams)
      : {
          removedOperatorsCount: 0,
          removedFontsCount: 0,
          removedAnnotationsCount: 0,
          prunedGlyphMappingsCount: 0,
          removedOrphanObjectsCount: 0,
          redactedBlockIds: new Set<string>(),
          invisibleRedactedBlockIds: new Set<string>(),
        };

  // Isola stato grafico e depth `q`/`Q` dello stream originale prima di aggiungere maschere, immagini e testo
  isolatePageContentGraphicsState(outDoc, copiedPage, compressStreams);

  // 5. Fallback vettoriale mirato SOLO per blocchi OCR / non rimossi dallo stream e immagini non rimosse
  for (const img of effectiveImages ?? []) {
    if (!img.isDeleted && !img.isModified) continue;
    if (imageRedactRes.redactedImageIds.has(img.id)) continue;
    const origRect = img.originalRect ?? {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
    };
    const minDim = Math.min(origRect.width, origRect.height);
    const maxDim = Math.max(origRect.width, origRect.height);
    const isThinAxisRule =
      minDim <= 10 &&
      (img.id.startsWith('line_') ||
        img.id.startsWith('seg_line_') ||
        maxDim >= Math.max(12, minDim * 2.2));

    if (isThinAxisRule) {
      if (!scratchCanvas) {
        try {
          const baseVp = pdfJsPage.getViewport({ scale: 1, rotation: totalRotation });
          scratchScale = computeSafeRenderScale(baseVp.width, baseVp.height, 144);
          const scratchVp = pdfJsPage.getViewport({ scale: scratchScale, rotation: totalRotation });
          const sc = document.createElement('canvas');
          sc.width = Math.max(1, Math.round(scratchVp.width));
          sc.height = Math.max(1, Math.round(scratchVp.height));
          const sCtx = sc.getContext('2d', { willReadFrequently: true });
          if (sCtx) {
            sCtx.fillStyle = '#ffffff';
            sCtx.fillRect(0, 0, sc.width, sc.height);
            await pdfJsPage.render({ canvasContext: sCtx, viewport: scratchVp, canvas: sc }).promise;
            scratchCanvas = sc;
          }
        } catch {
          scratchCanvas = null;
        }
      }

      if (scratchCanvas && hasNonUniformBorderAroundRect(scratchCanvas, origRect, scratchScale)) {
        const patch = createThinRuleErasePatchCanvas(scratchCanvas, origRect, scratchScale);
        if (patch) {
          try {
            const pngBytes = await canvasToUint8Array(patch.canvas, 'image/png');
            const embeddedPatch = await outDoc.embedPng(pngBytes);
            const r = patch.editorRect;
            const [cxPdf, cyPdf] = applyAffineMatrix6(inv, r.x + r.width / 2, r.y + r.height / 2);
            const pdfScaleX = Math.hypot(inv[0], inv[1]) || 1;
            const pdfScaleY = Math.hypot(inv[2], inv[3]) || 1;
            const drawW = r.width * pdfScaleX;
            const drawH = r.height * pdfScaleY;
            const theta = (pageAngleDeg * Math.PI) / 180;
            const dx = (drawW / 2) * Math.cos(theta) - (drawH / 2) * Math.sin(theta);
            const dy = (drawW / 2) * Math.sin(theta) + (drawH / 2) * Math.cos(theta);
            copiedPage.drawImage(embeddedPatch, {
              x: cxPdf - dx,
              y: cyPdf - dy,
              width: drawW,
              height: drawH,
              ...(Math.abs(pageAngleDeg) > 0.01 ? { rotate: degrees(pageAngleDeg) } : {}),
            });
            continue;
          } catch {
            // fallback to uniform fill if PNG embedding fails
          } finally {
            patch.canvas.width = 0;
            patch.canvas.height = 0;
          }
        }
      }
    } else if (img.id.startsWith('line_')) {
      // Avoid stamping opaque rectangular scars over underlying artwork for unredacted diagonal lines
      continue;
    }

    const pdfRect = editorRectToPdfBounds(inv, origRect);
    const padPdf = minDim <= 8 ? 0.3 : 0.5;
    copiedPage.drawRectangle({
      x: pdfRect.minX - padPdf,
      y: pdfRect.minY - padPdf,
      width: pdfRect.width + padPdf * 2,
      height: pdfRect.height + padPdf * 2,
      color: parseHexToPdfRgb(img.backgroundColor || '#ffffff'),
      borderWidth: 0,
    });
  }

  for (const b of pageModel.blocks) {
    if (b.source === 'added') continue;
    if (
      !b.isDeleted &&
      !b.isModified &&
      b.text === b.originalText &&
      !isBlockMoved(b) &&
      !occludedIds.has(b.id)
    ) {
      continue;
    }
    const wasInvisibleTrRedacted = textRedactRes.invisibleRedactedBlockIds.has(b.id);
    if (b.source === 'native' && textRedactRes.redactedBlockIds.has(b.id) && !wasInvisibleTrRedacted) {
      continue;
    }
    if (wasInvisibleTrRedacted && !scratchCanvas) {
      try {
        const baseVp = pdfJsPage.getViewport({ scale: 1, rotation: totalRotation });
        scratchScale = computeSafeRenderScale(baseVp.width, baseVp.height, 144);
        const scratchVp = pdfJsPage.getViewport({ scale: scratchScale, rotation: totalRotation });
        const sc = document.createElement('canvas');
        sc.width = Math.max(1, Math.round(scratchVp.width));
        sc.height = Math.max(1, Math.round(scratchVp.height));
        const sCtx = sc.getContext('2d', { willReadFrequently: true });
        if (sCtx) {
          sCtx.fillStyle = '#ffffff';
          sCtx.fillRect(0, 0, sc.width, sc.height);
          await pdfJsPage.render({ canvasContext: sCtx, viewport: scratchVp, canvas: sc }).promise;
          scratchCanvas = sc;
        }
      } catch {
        scratchCanvas = null;
      }
    }
    let bgHex = b.backgroundColor || '#ffffff';
    if (bgHex.toLowerCase() === '#ffffff' && scratchCanvas) {
      bgHex = sampleBackgroundColorFromCanvas(scratchCanvas, b.maskRect, scratchScale);
    }
    const pdfRect = editorRectToPdfBounds(inv, b.maskRect);
    const padMask = wasInvisibleTrRedacted ? 0.1 : 0.4;
    copiedPage.drawRectangle({
      x: pdfRect.minX - padMask,
      y: pdfRect.minY - padMask,
      width: pdfRect.width + padMask * 2,
      height: pdfRect.height + padMask * 2,
      color: parseHexToPdfRgb(bgHex),
      borderWidth: 0,
    });
  }

  // 6. Disegna le immagini spostate/ridimensionate alle coordinate PDF canoniche esatte
  for (const img of effectiveImages ?? []) {
    if (img.isDeleted || !img.isModified || !img.imageDataUrl) continue;
    const embeddedImg = await embedDataUrlIntoPdfDoc(outDoc, img.imageDataUrl);
    if (!embeddedImg) continue;

    const cxEd = img.x + img.width / 2;
    const cyEd = img.y + img.height / 2;
    const [cxPdf, cyPdf] = applyAffineMatrix6(inv, cxEd, cyEd);
    const pdfScaleX = Math.hypot(inv[0], inv[1]) || 1;
    const pdfScaleY = Math.hypot(inv[2], inv[3]) || 1;
    const pdfW = img.width * pdfScaleX;
    const pdfH = img.height * pdfScaleY;

    const imgExtraRot = ((Math.round(img.extraRotation ?? 0) % 360) + 360) % 360;
    const drawW = imgExtraRot === 90 || imgExtraRot === 270 ? pdfH : pdfW;
    const drawH = imgExtraRot === 90 || imgExtraRot === 270 ? pdfW : pdfH;
    const totalImgAngleDeg = pageAngleDeg - imgExtraRot;
    const theta = (totalImgAngleDeg * Math.PI) / 180;
    const dx = (drawW / 2) * Math.cos(theta) - (drawH / 2) * Math.sin(theta);
    const dy = (drawW / 2) * Math.sin(theta) + (drawH / 2) * Math.cos(theta);

    copiedPage.drawImage(embeddedImg, {
      x: cxPdf - dx,
      y: cyPdf - dy,
      width: drawW,
      height: drawH,
      ...(Math.abs(totalImgAngleDeg) > 0.01 ? { rotate: degrees(totalImgAngleDeg) } : {}),
    });
  }

  // 7. Pianifica il testo in primo piano sopra eventuali immagini spostate + tutti i blocchi modificati/aggiunti
  const liftPlan = planForegroundBlocksOverImageEdits(
    pageModel.blocks,
    effectiveImages,
    imageRedactRes.redactedImageIds
  );
  const liftedIds = new Set(liftPlan.blocksToLift.map((b) => b.id));

  const blocksToDraw = pageModel.blocks.filter(
    (b) =>
      !b.isDeleted &&
      !occludedIds.has(b.id) &&
      (isBlockEditedOrMoved(b) ||
        (liftedIds.has(b.id) && !isBlockInvisibleRenderingMode(b.id)))
  );

  if (blocksToDraw.length > 0) {
    await ensureBlockFontsLoaded(pageModel.blocks);

    const hasMissingOriginalFontCoverage = async (): Promise<boolean> => {
      for (const b of blocksToDraw) {
        if (b.useOriginalFont === false || !b.text) continue;
        const cands = getCandidateEmbeddedFontBinaries(b);
        if (cands.length === 0) {
          if (
            b.pdfFontName ||
            b.pdfLoadedName ||
            b.pdfSystemLoadedName ||
            b.pdfBaseFontName ||
            b.originalFontLabel
          ) {
            return true;
          }
          continue;
        }
        const loadedCands: Array<{ entry: LoadedEmbeddedFontEntry; glyphMap?: Map<string, string> }> = [];
        for (const c of cands) {
          const entry = await getOrEmbedFontBinary(fontSession, c.bytes);
          if (entry) {
            loadedCands.push({ entry, glyphMap: getPdfFontGlyphMap(c.fontKey) });
          }
        }
        if (loadedCands.length === 0) return true;
        const normalizedText = normalizeCommonTextChars(b.text);
        for (const ch of Array.from(normalizedText)) {
          if (/\s/.test(ch)) continue;
          const covered = loadedCands.some(
            ({ entry, glyphMap }) =>
              canEmbeddedFontEncode(entry, ch) ||
              (() => {
                const mapped = glyphMap?.get(ch) ?? glyphMap?.get(ch.normalize('NFC'));
                return Boolean(mapped && canEmbeddedFontEncode(entry, mapped));
              })()
          );
          if (!covered) return true;
        }
      }
      return false;
    };

    if (await hasMissingOriginalFontCoverage()) {
      if (!fontSession.hydratedPageIndices.has(pageModel.originalPageIndex)) {
        fontSession.hydratedPageIndices.add(pageModel.originalPageIndex);
        await hydratePdfJsPageFontBinaries(pdfJsPage);
      }
      if (!fontSession.hydratedAllDocPages && (await hasMissingOriginalFontCoverage())) {
        fontSession.hydratedAllDocPages = true;
        for (let pIdx = 0; pIdx < pdfDoc.numPages; pIdx++) {
          if (fontSession.hydratedPageIndices.has(pIdx)) continue;
          fontSession.hydratedPageIndices.add(pIdx);
          try {
            const p = await pdfDoc.getPage(pIdx + 1);
            await hydratePdfJsPageFontBinaries(p);
          } catch {
            // Non-fatal: continue hydrating remaining pages
          }
        }
      }
    }
  }

  for (const block of blocksToDraw) {
    if (!block.text) continue;

    let effectiveColor = block.color || '#0f172a';
    if (effectiveColor.toLowerCase() === '#0f172a' && block.source !== 'added' && scratchCanvas) {
      effectiveColor = sampleTextAndBackgroundColors(
        scratchCanvas,
        block.maskRect,
        scratchScale
      ).textColor;
    }
    const blockWasMoved = isBlockMoved(block);
    if (liftedIds.has(block.id) || blockWasMoved) {
      const sampleRect = blockWasMoved
        ? {
            x: block.x,
            y: block.y,
            width: Math.max(8, block.width),
            height: Math.max(8, block.height),
          }
        : block.maskRect;
      const targetBg = scratchCanvas
        ? sampleBackgroundColorFromCanvas(scratchCanvas, sampleRect, scratchScale)
        : block.backgroundColor || '#ffffff';
      effectiveColor = ensureReadableTextColor(effectiveColor, targetBg);
    }

    const lines = block.text.split('\n');
    const resolvedLinesRuns = await Promise.all(
      lines.map((rawLine) =>
        rawLine ? resolvePdfLineRuns(fontSession, block, rawLine) : Promise.resolve([])
      )
    );

    const hasSyntheticUnencodable = resolvedLinesRuns.some((runs) =>
      runs.some((r) => Boolean(r.isSyntheticSpace))
    );

    // Fallback vettoriale trasparente per blocchi nativi Type3 / font simbolo custom non ricodificabili quando spostati
    if (
      block.source === 'native' &&
      block.text === block.originalText &&
      blockWasMoved &&
      hasSyntheticUnencodable
    ) {
      let drewVectorGlyphImage = false;
      try {
        const toDoc = await getSessionTextOnlyDoc(fontSession);
        if (toDoc) {
          const toPage = await toDoc.getPage(pageModel.originalPageIndex + 1);
          const baseVp = toPage.getViewport({ scale: 1, rotation: totalRotation });
          const hiScale = computeSafeRenderScale(baseVp.width, baseVp.height, 288);
          const toVp = toPage.getViewport({ scale: hiScale, rotation: totalRotation });
          const fullCanvas = document.createElement('canvas');
          fullCanvas.width = Math.max(1, Math.round(toVp.width));
          fullCanvas.height = Math.max(1, Math.round(toVp.height));
          const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
          if (fullCtx) {
            fullCtx.clearRect(0, 0, fullCanvas.width, fullCanvas.height);
            await toPage.render({
              canvasContext: fullCtx,
              viewport: toVp,
              canvas: fullCanvas,
              background: 'rgba(0,0,0,0)',
              annotationMode: 0,
            }).promise;
            const padPt = 0.6;
            const sx = Math.max(0, Math.floor((block.maskRect.x - padPt) * hiScale));
            const sy = Math.max(0, Math.floor((block.maskRect.y - padPt) * hiScale));
            const ex = Math.min(
              fullCanvas.width,
              Math.ceil((block.maskRect.x + block.maskRect.width + padPt) * hiScale)
            );
            const ey = Math.min(
              fullCanvas.height,
              Math.ceil((block.maskRect.y + block.maskRect.height + padPt) * hiScale)
            );
            const sw = ex - sx;
            const sh = ey - sy;
            if (sw > 1 && sh > 1) {
              const cropCanvas = document.createElement('canvas');
              cropCanvas.width = sw;
              cropCanvas.height = sh;
              const cropCtx = cropCanvas.getContext('2d');
              if (cropCtx) {
                cropCtx.clearRect(0, 0, sw, sh);
                cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
                const pngBytes = await canvasToUint8Array(cropCanvas, 'image/png');
                const embeddedGlyphPng = await outDoc.embedPng(pngBytes);
                const destRect = {
                  x: block.x - padPt,
                  y: block.y - padPt,
                  width: block.maskRect.width + padPt * 2,
                  height: block.maskRect.height + padPt * 2,
                };
                const [cxPdf, cyPdf] = applyAffineMatrix6(
                  inv,
                  destRect.x + destRect.width / 2,
                  destRect.y + destRect.height / 2
                );
                const pdfScaleX = Math.hypot(inv[0], inv[1]) || 1;
                const pdfScaleY = Math.hypot(inv[2], inv[3]) || 1;
                const drawW = destRect.width * pdfScaleX;
                const drawH = destRect.height * pdfScaleY;
                const theta = (pageAngleDeg * Math.PI) / 180;
                const dx = (drawW / 2) * Math.cos(theta) - (drawH / 2) * Math.sin(theta);
                const dy = (drawW / 2) * Math.sin(theta) + (drawH / 2) * Math.cos(theta);
                copiedPage.drawImage(embeddedGlyphPng, {
                  x: cxPdf - dx,
                  y: cyPdf - dy,
                  width: drawW,
                  height: drawH,
                  ...(Math.abs(pageAngleDeg) > 0.01 ? { rotate: degrees(pageAngleDeg) } : {}),
                });
                drewVectorGlyphImage = true;
              }
              cropCanvas.width = 0;
              cropCanvas.height = 0;
            }
          }
          fullCanvas.width = 0;
          fullCanvas.height = 0;
        }
      } catch {
        drewVectorGlyphImage = false;
      }
      if (drewVectorGlyphImage) {
        continue;
      }
    }

    const pdfColor = parseHexToPdfRgb(effectiveColor);
    const effectiveFontSize = block.exactFontSize ?? block.fontSize;
    const pdfFontSize = Math.max(1, effectiveFontSize * unitScale);
    const lineHeightEd = effectiveFontSize * 1.18;
    const orient = getEffectiveBlockOrientation(block);
    const ux = orient?.ux ?? 1;
    const uy = orient?.uy ?? 0;
    const anchorEdX = orient ? block.x + orient.dxFromBoxX : block.x;
    const anchorEdY = orient
      ? block.y + orient.dyFromBoxY
      : typeof block.baselineY === 'number' && Number.isFinite(block.baselineY)
        ? block.baselineY
        : block.y + effectiveFontSize * 0.82;
    const pdfTextAngleDeg = orient
      ? (Math.atan2(inv[1] * ux + inv[3] * uy, inv[0] * ux + inv[2] * uy) * 180) / Math.PI
      : pageAngleDeg;
    const calSpanW = block.maskRect.width > 4 ? block.maskRect.width : block.width;
    const calSpanH = block.maskRect.height > 4 ? block.maskRect.height : block.height;
    const orientedSpanPt = orient
      ? Math.hypot(calSpanW * ux, calSpanH * uy)
      : calSpanW;

    const cal = computeBlockTypographyCalibration(block, orientedSpanPt);
    const spaceAdjustPdf = cal.spaceAdjustPt * unitScale;
    const letterSpacingPdf = cal.letterSpacingPt * unitScale;
    const calMetricScaleX = cal.metricScaleX;

    const baseScaleX = block.fontScaleX ?? 1;

    const safeMeasureRunWidth = (font: PDFFont, text: string): number => {
      try {
        return font.widthOfTextAtSize(text, pdfFontSize);
      } catch {
        return text.length * pdfFontSize * 0.5;
      }
    };

    for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx];
      if (!rawLine) continue;

      const runs = resolvedLinesRuns[idx] ?? [];
      if (runs.length === 0) continue;

      const allEmbedded = runs.every((r) => r.isEmbedded);
      let naturalPdfW = 0;
      let spaceCount = 0;
      let totalChars = 0;
      for (const run of runs) {
        const rChars = Array.from(run.text);
        totalChars += rChars.length;
        for (const ch of rChars) {
          if (ch === ' ') spaceCount++;
        }
        if (run.isSyntheticSpace) {
          naturalPdfW += run.text.length * pdfFontSize * 0.28;
        } else {
          naturalPdfW += safeMeasureRunWidth(run.font, run.text);
        }
      }

      const naturalWithSpacingPdfW = Math.max(
        1,
        naturalPdfW +
          spaceCount * spaceAdjustPdf +
          Math.max(0, totalChars - 1) * letterSpacingPdf
      );

      let widthFitX = calMetricScaleX;

      if (!allEmbedded) {
        // Quando si ricorre a un font di fallback, calibra la larghezza rispetto alla preview Canvas
        // (inclusa la calibrazione invariante spazio/tracking) per preservare l'ingombro orizzontale
        const previewWidthEd = measurePreviewLineAdvancePt(block, rawLine, orientedSpanPt);
        if (previewWidthEd !== null && previewWidthEd > 1 && naturalWithSpacingPdfW > 1) {
          const targetPreviewPdfW = previewWidthEd * unitScale;
          const fitRatio = targetPreviewPdfW / naturalWithSpacingPdfW;
          if (Math.abs(fitRatio - 1) > 0.012) {
            widthFitX = Math.max(0.72, Math.min(1.28, fitRatio));
          }
        }
      }

      const effectiveScaleX = baseScaleX * widthFitX;
      const effectiveSqueeze = effectiveScaleX * 100;
      const needsSqueeze = Math.abs(effectiveSqueeze - 100) > 0.35;
      const lineAnchorEdX = anchorEdX - uy * idx * lineHeightEd;
      const lineAnchorEdY = anchorEdY + ux * idx * lineHeightEd;
      let cursorEdX = 0;

      const drawSegment = async (segText: string, segFont: PDFFont) => {
        if (!segText) return;
        const [pdfRunX, pdfRunY] = applyAffineMatrix6(
          inv,
          lineAnchorEdX + ux * cursorEdX,
          lineAnchorEdY + uy * cursorEdX
        );
        let usedFont = segFont;
        let usedText = segText;
        let squeezed = false;
        try {
          if (needsSqueeze) {
            copiedPage.pushOperators(pushGraphicsState(), setCharacterSqueeze(effectiveSqueeze));
            squeezed = true;
          }
          copiedPage.drawText(usedText, {
            x: pdfRunX,
            y: pdfRunY,
            size: pdfFontSize,
            font: usedFont,
            color: pdfColor,
            ...(Math.abs(pdfTextAngleDeg) > 0.01 ? { rotate: degrees(pdfTextAngleDeg) } : {}),
          });
        } catch {
          if (squeezed) {
            copiedPage.pushOperators(popGraphicsState());
            squeezed = false;
          }
          const fbFont = await getOrEmbedStandardFont(
            fontSession,
            resolveStandardFontForBlock(block, getEffectiveFontFamilyKind(block))
          );
          const sanitized = Array.from(segText)
            .map((c) => makeWinAnsiCharSafe(fbFont, c) ?? ' ')
            .join('');
          usedFont = fbFont;
          usedText = sanitized;
          if (needsSqueeze) {
            copiedPage.pushOperators(pushGraphicsState(), setCharacterSqueeze(effectiveSqueeze));
            squeezed = true;
          }
          copiedPage.drawText(usedText, {
            x: pdfRunX,
            y: pdfRunY,
            size: pdfFontSize,
            font: usedFont,
            color: pdfColor,
            ...(Math.abs(pdfTextAngleDeg) > 0.01 ? { rotate: degrees(pdfTextAngleDeg) } : {}),
          });
        } finally {
          if (squeezed) {
            copiedPage.pushOperators(popGraphicsState());
          }
        }
        const segW = safeMeasureRunWidth(usedFont, usedText);
        cursorEdX += (segW * effectiveScaleX) / unitScale;
      };

      const hasLetterSpacing = Math.abs(letterSpacingPdf) > 0.01;
      const hasSpaceAdjust = Math.abs(spaceAdjustPdf) > 0.01;
      for (const run of runs) {
        if (run.isSyntheticSpace) {
          const spW = pdfFontSize * 0.28 + spaceAdjustPdf + letterSpacingPdf;
          cursorEdX += (run.text.length * spW * effectiveScaleX) / unitScale;
          continue;
        }
        if (hasLetterSpacing) {
          const runChars = Array.from(run.text);
          for (const ch of runChars) {
            if (ch === ' ') {
              await drawSegment(' ', run.font);
              cursorEdX += ((spaceAdjustPdf + letterSpacingPdf) * effectiveScaleX) / unitScale;
            } else {
              await drawSegment(ch, run.font);
              cursorEdX += (letterSpacingPdf * effectiveScaleX) / unitScale;
            }
          }
        } else if (hasSpaceAdjust && run.text.includes(' ')) {
          const parts = run.text.split(' ');
          for (let pIdx = 0; pIdx < parts.length; pIdx++) {
            const part = parts[pIdx];
            if (part) {
              await drawSegment(part, run.font);
            }
            if (pIdx < parts.length - 1) {
              await drawSegment(' ', run.font);
              cursorEdX += (spaceAdjustPdf * effectiveScaleX) / unitScale;
            }
          }
        } else {
          await drawSegment(run.text, run.font);
        }
      }
    }
  }

  if (scratchCanvas) {
    scratchCanvas.width = 0;
    scratchCanvas.height = 0;
  }

  return {
    removedOperatorsCount: textRedactRes.removedOperatorsCount,
    removedFontsCount: textRedactRes.removedFontsCount,
    removedAnnotationsCount: textRedactRes.removedAnnotationsCount,
    prunedGlyphMappingsCount: textRedactRes.prunedGlyphMappingsCount,
  };
}

export async function exportDocument(params: {
  originalPdfBytes: Uint8Array;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pages: PdfPageModel[];
  config: ExportConfig;
  currentPageIndex: number;
  skipDownload?: boolean;
  onProgress?: (percent: number, label: string) => void;
}): Promise<{
  downloadedFilename: string;
  actualBytes: number;
  blob: Blob;
  securityReport?: PdfSecurityReport;
}> {
  const {
    originalPdfBytes,
    pdfDoc,
    pages,
    config,
    currentPageIndex,
    skipDownload = false,
    onProgress,
  } = params;
  const selectedIndices = parsePageSelection(pages, config, currentPageIndex);
  const baseName = getBaseFilename(config.filename);

  // If user exports immediately after opening a large PDF before background hydration completes,
  // parse any lazy-pending selected pages on the fly.
  const effectivePages = [...pages];
  const pendingSelected = selectedIndices.filter((idx) => effectivePages[idx]?.isLazyPending);
  const rotateRectCW90 = (
    rect: { x: number; y: number; width: number; height: number },
    oldPageHeight: number
  ) => ({
    x: oldPageHeight - (rect.y + rect.height),
    y: rect.x,
    width: rect.height,
    height: rect.width,
  });

  if (pendingSelected.length > 0) {
    onProgress?.(4, 'Finalizzazione analisi pagine selezionate...');
    const hydrated = await Promise.all(
      pendingSelected.map(async (idx) => {
        const p = effectivePages[idx];
        let rotatedParsed = await parsePdfPageModel(pdfDoc, p.originalPageIndex + 1, p.id);
        const steps = (((p.extraRotation || 0) / 90) % 4 + 4) % 4;
        for (let s = 0; s < steps; s++) {
          const oldH = rotatedParsed.height;
          rotatedParsed = {
            ...rotatedParsed,
            width: rotatedParsed.height,
            height: rotatedParsed.width,
            exactWidthPt: rotatedParsed.exactHeightPt,
            exactHeightPt: rotatedParsed.exactWidthPt,
            extraRotation: (rotatedParsed.extraRotation + 90) % 360,
            blocks: rotatedParsed.blocks.map((b) => {
              const nextOrient = rotateBlockOrientation90CWOnBlock(b, b.height);
              const rotBox = rotateRectCW90(
                { x: b.x, y: b.y, width: b.width, height: b.height },
                oldH
              );
              const effFontSz = b.exactFontSize ?? b.fontSize;
              return {
                ...b,
                ...rotBox,
                orientation: nextOrient,
                baselineY: rotBox.y + Math.min(rotBox.height, effFontSz * 0.82),
                maskRect: rotateRectCW90(b.maskRect, oldH),
              };
            }),
            images: rotatedParsed.images?.map((img) => ({
              ...img,
              ...rotateRectCW90(img, oldH),
              originalRect: img.originalRect
                ? rotateRectCW90(img.originalRect, oldH)
                : undefined,
              extraRotation: ((img.extraRotation ?? 0) + 90) % 360,
            })),
          };
        }
        return {
          idx,
          page: {
            ...rotatedParsed,
            blocks:
              p.blocks.length > 0 ? [...rotatedParsed.blocks, ...p.blocks] : rotatedParsed.blocks,
          },
        };
      })
    );
    for (const item of hydrated) {
      effectivePages[item.idx] = item.page;
    }
  }

  const imageRedactionsByPageIndex = new Map<number, PdfImageRedactionZone[]>();
  const isOriginalSizePdf = config.format === 'pdf' && config.pdfMode === 'original-size';
  const isRasterOrPdfFormat =
    config.format === 'pdf' ||
    config.format === 'png' ||
    config.format === 'jpeg' ||
    config.format === 'webp';
  const needsCanvasRasterDocs = isRasterOrPdfFormat && !isOriginalSizePdf;

  if (needsCanvasRasterDocs) {
    for (const idx of selectedIndices) {
      const p = effectivePages[idx];
      if (!p.images || p.images.length === 0) continue;
      const zones: PdfImageRedactionZone[] = [];
      for (const img of p.images) {
        if ((img.isModified || img.isDeleted) && img.pdfUserRect) {
          zones.push({
            imageId: img.id,
            minX: img.pdfUserRect.minX,
            minY: img.pdfUserRect.minY,
            maxX: img.pdfUserRect.maxX,
            maxY: img.pdfUserRect.maxY,
            isLine: img.id.startsWith('line_'),
          });
        }
      }
      if (zones.length > 0) {
        imageRedactionsByPageIndex.set(p.originalPageIndex, zones);
      }
    }
  }

  let imageRedactedPdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  let redactedImageIdsByPage = new Map<number, Set<string>>();
  if (needsCanvasRasterDocs && imageRedactionsByPageIndex.size > 0) {
    try {
      const built = await buildImageRedactedPdfBytes(originalPdfBytes, imageRedactionsByPageIndex);
      redactedImageIdsByPage = built.redactedImageIdsByPage;
      const task = pdfjsLib.getDocument(
        buildPdfJsDocumentParams({
          data: built.bytes.slice(),
          fontExtraProperties: true,
        })
      );
      imageRedactedPdfDoc = await task.promise;
    } catch {
      imageRedactedPdfDoc = null;
      redactedImageIdsByPage = new Map<number, Set<string>>();
    }
  }

  const needsTextlessDoc =
    needsCanvasRasterDocs &&
    selectedIndices.some((idx) =>
      effectivePages[idx].blocks.some(
        (b) =>
          (b.isDeleted || b.isModified || b.text !== b.originalText) &&
          b.source === 'native'
      )
    );

  const textlessPdfDoc = needsTextlessDoc
    ? await loadTextlessPdfDocument(originalPdfBytes, imageRedactionsByPageIndex)
    : null;

  const needsTextOnlyDoc =
    needsCanvasRasterDocs &&
    selectedIndices.some((idx) => {
      const p = effectivePages[idx];
      if (!p.images?.some((img) => img.isModified || img.isDeleted)) return false;
      const lifted = planForegroundBlocksOverImageEdits(
        p.blocks,
        p.images,
        redactedImageIdsByPage.get(p.originalPageIndex)
      );
      return lifted.blocksToLift.some((b) => b.source === 'native');
    });

  const textOnlyPdfDoc = needsTextOnlyDoc
    ? await loadTextOnlyPdfDocument(originalPdfBytes)
    : null;

  try {
    if (config.format === 'pdf') {
      const exportedModels = selectedIndices.map((idx) => effectivePages[idx]);

      if (config.pdfMode === 'original-size') {
        const isPageEdited = (p: PdfPageModel): boolean =>
          p.blocks.some(
            (b) =>
              b.isModified ||
              b.isDeleted ||
              b.source === 'added' ||
              b.text !== b.originalText ||
              Math.abs(b.x - b.maskRect.x) > 0.05 ||
              Math.abs(b.y - b.maskRect.y) > 0.05
          ) || Boolean(p.images?.some((img) => img.isModified || img.isDeleted));

        const hasAnyEditsOrRedactions = exportedModels.some(isPageEdited);
        const hasAnyRotations = exportedModels.some((p) => p.extraRotation !== 0);
        const isFullOriginalDocumentOrder =
          exportedModels.length === pdfDoc.numPages &&
          exportedModels.every((p, pos) => p.originalPageIndex === pos);

        // Fast path 1:1 loss-free quando il documento originale viene esportato integralmente senza modifiche
        if (!hasAnyEditsOrRedactions && !hasAnyRotations && isFullOriginalDocumentOrder) {
          onProgress?.(60, 'Verifica dimensioni originali e preparazione file...');
          const exactCopy = new Uint8Array(originalPdfBytes);
          const blob = new Blob([exactCopy], { type: 'application/pdf' });
          const outName = `${baseName}-dimensione-originale.pdf`;
          if (!skipDownload) triggerDownload(blob, outName);
          onProgress?.(100, 'Esportazione originale 1:1 completata');
          return {
            downloadedFilename: outName,
            actualBytes: blob.size,
            blob,
            securityReport: {
              mode: 'original-size',
              removedOperatorsCount: 0,
              removedFontsCount: 0,
              removedAnnotationsCount: 0,
              prunedGlyphMappingsCount: 0,
              removedOrphanObjectsCount: 0,
              rasterizedPagesCount: 0,
              metadataScrubbed: false,
              verifiedClean: true,
            },
          };
        }

        onProgress?.(8, 'Ricostruzione vettoriale PDF (Dimensione e Qualità Originali)...');

        const outDoc = await PDFDocument.create();
        let srcDoc: PDFDocument | null = null;
        try {
          srcDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
        } catch {
          srcDoc = null;
        }

        const allSelectedOrigIndices = exportedModels.map((m) => m.originalPageIndex);
        let copiedPages: PDFPage[] = [];
        if (srcDoc && allSelectedOrigIndices.length > 0) {
          // Copia in un unico batch tutte le pagine dal sorgente così font, immagini, margini e risorse condivise restano invariati
          copiedPages = await outDoc.copyPages(srcDoc, allSelectedOrigIndices);
        }

        const origPerPageBytes = originalPdfBytes.length / Math.max(1, pdfDoc.numPages);
        const perEditedPageBudget = Math.max(36 * 1024, Math.round(origPerPageBytes * 0.94));
        const fontSession = createPdfExportFontSession(outDoc, originalPdfBytes);

        let removedOperatorsCount = 0;
        let removedFontsCount = 0;
        let removedAnnotationsCount = 0;
        let prunedGlyphMappingsCount = 0;
        let rasterizedPagesCount = 0;

        for (let i = 0; i < exportedModels.length; i++) {
          const { model: pageModel, extraBoxes } = extractCanonicalPageMetadata(
            srcDoc,
            exportedModels[i]
          );
          const edited = isPageEdited(pageModel);
          onProgress?.(
            12 + Math.round(((i + 1) / exportedModels.length) * 76),
            edited
              ? `Ricostruzione vettoriale pagina ${i + 1} di ${exportedModels.length}...`
              : `Copia esatta 1:1 pagina ${i + 1} di ${exportedModels.length}...`
          );

          const copiedPage = copiedPages[i];
          if (copiedPage) {
            if (edited) {
              const stats = await reconstructEditedPdfPageIntoDoc({
                outDoc,
                copiedPage,
                pdfDoc,
                pageModel,
                extraBoxes,
                compressStreams: config.compressStreams,
                fontSession,
              });
              removedOperatorsCount += stats.removedOperatorsCount;
              removedFontsCount += stats.removedFontsCount;
              removedAnnotationsCount += stats.removedAnnotationsCount;
              prunedGlyphMappingsCount += stats.prunedGlyphMappingsCount;
            } else {
              applyCanonicalBoxesToPdfPage(copiedPage, pageModel, extraBoxes);
            }
            outDoc.addPage(copiedPage);
          } else {
            const nativeTargetDpi = Math.max(300, pageModel.maxNativeImageDpi ?? 300);
            await rasterizePageIntoDoc(outDoc, pdfDoc, pageModel, nativeTargetDpi, 'original', 1.0, {
              preserveOriginalBoxes: true,
              compactByteBudget: perEditedPageBudget,
              extraBoxes,
              textlessPdfDoc,
              imageRedactedPdfDoc,
              textOnlyPdfDoc,
              redactedStreamImageIds: redactedImageIdsByPage.get(pageModel.originalPageIndex),
            });
            rasterizedPagesCount++;
          }
        }

        await finalizePdfExportFontSession(fontSession);

        const removedOrphanObjectsCount = hasAnyEditsOrRedactions
          ? scrubPdfDocumentMetadataAndOrphans(outDoc)
          : pruneOrphanPdfObjects(outDoc);

        onProgress?.(94, 'Ottimizzazione e salvataggio PDF originale...');
        const savedBytes = new Uint8Array(
          await outDoc.save({ useObjectStreams: config.compressStreams })
        );

        const blob = new Blob([savedBytes], { type: 'application/pdf' });
        const outName = `${baseName}-dimensione-originale.pdf`;
        if (!skipDownload) triggerDownload(blob, outName);
        onProgress?.(100, 'Esportazione originale completata');
        return {
          downloadedFilename: outName,
          actualBytes: blob.size,
          blob,
          securityReport: {
            mode: 'original-size',
            removedOperatorsCount,
            removedFontsCount,
            removedAnnotationsCount,
            prunedGlyphMappingsCount,
            removedOrphanObjectsCount,
            rasterizedPagesCount,
            metadataScrubbed: hasAnyEditsOrRedactions,
            verifiedClean: true,
          },
        };
      } else {
        const targetDpi = resolveCleanReleaseDpi(config.dpi);
        const scaleFactor = computeDpiScaleFactor(targetDpi);
        onProgress?.(
          5,
          `Rendering Pulisci e Rilascia a ${targetDpi} DPI (scala ${scaleFactor.toFixed(2)}×)...`
        );
        const outDoc = await PDFDocument.create();
        let srcDoc: PDFDocument | null = null;
        try {
          srcDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
        } catch {
          srcDoc = null;
        }
        const effectiveQuality = getCleanReleaseQuality(targetDpi);

        for (let i = 0; i < selectedIndices.length; i++) {
          const { model: pageModel, extraBoxes } = extractCanonicalPageMetadata(
            srcDoc,
            effectivePages[selectedIndices[i]]
          );

          onProgress?.(
            10 + Math.round(((i + 1) / selectedIndices.length) * 80),
            `Rasterizzazione pagina ${i + 1} di ${selectedIndices.length} a ${targetDpi} DPI (scala ${scaleFactor.toFixed(2)}×)...`
          );

          await rasterizePageIntoDoc(
            outDoc,
            pdfDoc,
            pageModel,
            targetDpi,
            config.colorMode,
            effectiveQuality,
            {
              preserveOriginalBoxes: Boolean(pageModel.originalMediaBox),
              extraBoxes,
              textlessPdfDoc,
              imageRedactedPdfDoc,
              textOnlyPdfDoc,
              redactedStreamImageIds: redactedImageIdsByPage.get(pageModel.originalPageIndex),
            }
          );
        }

        const removedOrphanObjectsCount = scrubPdfDocumentMetadataAndOrphans(outDoc);

        onProgress?.(95, 'Compressione e salvataggio PDF pulito...');
        const savedBytes = new Uint8Array(
          await outDoc.save({ useObjectStreams: config.compressStreams })
        );
        const blob = new Blob([savedBytes], { type: 'application/pdf' });
        const outName = `${baseName}-pulito-rilasciato-${targetDpi}dpi.pdf`;
        if (!skipDownload) triggerDownload(blob, outName);
        onProgress?.(100, 'Esportazione completata');
        return {
          downloadedFilename: outName,
          actualBytes: blob.size,
          blob,
          securityReport: {
            mode: 'clean-release',
            removedOperatorsCount: 0,
            removedFontsCount: 0,
            removedAnnotationsCount: 0,
            prunedGlyphMappingsCount: 0,
            removedOrphanObjectsCount,
            rasterizedPagesCount: selectedIndices.length,
            metadataScrubbed: true,
            verifiedClean: true,
          },
        };
      }
    }

    // Image formats: PNG, JPEG, WebP
    if (config.format === 'png' || config.format === 'jpeg' || config.format === 'webp') {
      const ext = config.format === 'jpeg' ? 'jpg' : config.format;
      const mime = `image/${config.format}`;
      const preserveOrigQuality = config.preserveOriginalImageQuality ?? config.imageQuality >= 0.99;
      const encodeQuality =
        config.format === 'png'
          ? undefined
          : preserveOrigQuality
            ? 1.0
            : config.imageQuality;

      if (selectedIndices.length === 1) {
        const pageModel = effectivePages[selectedIndices[0]];
        const effectiveDpi = preserveOrigQuality
          ? Math.max(config.dpi, pageModel.maxNativeImageDpi ?? config.dpi)
          : config.dpi;
        onProgress?.(40, `Rendering immagine ${ext.toUpperCase()} a ${effectiveDpi} DPI...`);
        const canvas = await renderEditedPageToCanvas(
          pdfDoc,
          pageModel,
          effectiveDpi,
          config.colorMode,
          textlessPdfDoc,
          {
            imageRedactedPdfDoc,
            textOnlyPdfDoc,
            redactedStreamImageIds: redactedImageIdsByPage.get(pageModel.originalPageIndex),
          }
        );
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Errore codifica immagine'))),
            mime,
            encodeQuality
          );
        });
        canvas.width = 0;
        canvas.height = 0;
        const outName = `${baseName}-pag-${selectedIndices[0] + 1}.${ext}`;
        if (!skipDownload) triggerDownload(blob, outName);
        onProgress?.(100, 'Esportazione completata');
        return { downloadedFilename: outName, actualBytes: blob.size, blob };
      }

      const zip = new JSZip();
      for (let i = 0; i < selectedIndices.length; i++) {
        const idx = selectedIndices[i];
        const pageModel = effectivePages[idx];
        const effectiveDpi = preserveOrigQuality
          ? Math.max(config.dpi, pageModel.maxNativeImageDpi ?? config.dpi)
          : config.dpi;
        onProgress?.(
          10 + Math.round(((i + 1) / selectedIndices.length) * 75),
          `Esportazione pagina ${i + 1} di ${selectedIndices.length} in ${ext.toUpperCase()} (${effectiveDpi} DPI)...`
        );
        const canvas = await renderEditedPageToCanvas(
          pdfDoc,
          pageModel,
          effectiveDpi,
          config.colorMode,
          textlessPdfDoc,
          {
            imageRedactedPdfDoc,
            textOnlyPdfDoc,
            redactedStreamImageIds: redactedImageIdsByPage.get(pageModel.originalPageIndex),
          }
        );
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Errore codifica immagine'))),
            mime,
            encodeQuality
          );
        });
        canvas.width = 0;
        canvas.height = 0;
        const pageNum = String(idx + 1).padStart(2, '0');
        zip.file(`${baseName}-pagina-${pageNum}.${ext}`, blob);
      }

      onProgress?.(92, 'Creazione archivio ZIP...');
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const outName = `${baseName}-${ext}.zip`;
      if (!skipDownload) triggerDownload(zipBlob, outName);
      onProgress?.(100, 'Esportazione completata');
      return { downloadedFilename: outName, actualBytes: zipBlob.size, blob: zipBlob };
    }
  } finally {
    void textlessPdfDoc?.loadingTask?.destroy?.();
    void imageRedactedPdfDoc?.loadingTask?.destroy?.();
    void textOnlyPdfDoc?.loadingTask?.destroy?.();
  }

  // DOCX Export
  if (config.format === 'docx') {
    onProgress?.(30, 'Generazione documento Word (.docx)...');
    const children: Paragraph[] = [];

    selectedIndices.forEach((idx, i) => {
      const page = effectivePages[idx];
      const activeBlocks = page.blocks
        .filter((b) => !b.isDeleted && b.text.trim().length > 0)
        .sort((a, b) => (Math.abs(a.y - b.y) < 8 ? a.x - b.x : a.y - b.y));

      activeBlocks.forEach((block) => {
        const kind = getEffectiveFontFamilyKind(block);
        const docxFont =
          block.useOriginalFont !== false && block.originalFontLabel
            ? block.originalFontLabel
            : kind === 'serif'
              ? 'Times New Roman'
              : kind === 'mono'
                ? 'Courier New'
                : 'Arial';
        children.push(
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: block.text,
                font: docxFont,
                bold: block.isBold,
                italics: block.isItalic,
                size: Math.round(Math.max(16, Math.min(48, (block.exactFontSize ?? block.fontSize) * 2))),
              }),
            ],
          })
        );
      });

      if (i < selectedIndices.length - 1) {
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }
    });

    const doc = new Document({
      sections: [{ properties: {}, children }],
    });
    const blob = await Packer.toBlob(doc);
    const outName = `${baseName}.docx`;
    if (!skipDownload) triggerDownload(blob, outName);
    onProgress?.(100, 'Esportazione completata');
    return { downloadedFilename: outName, actualBytes: blob.size, blob };
  }

  // HTML Export
  if (config.format === 'html') {
    onProgress?.(50, 'Generazione pagina HTML strutturata...');
    const escapeHtml = (str: string) =>
      str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const pageSections = selectedIndices
      .map((idx, pos) => {
        const page = effectivePages[idx];
        const activeBlocks = page.blocks
          .filter((b) => !b.isDeleted && b.text.trim().length > 0)
          .sort((a, b) => (Math.abs(a.y - b.y) < 8 ? a.x - b.x : a.y - b.y));

        const paras = activeBlocks
          .map((b) => {
            const weight = b.isBold ? 'font-weight:700;' : '';
            const style = b.isItalic ? 'font-style:italic;' : '';
            const kind = getEffectiveFontFamilyKind(b);
            const fallbackCss =
              kind === 'serif'
                ? '"Times New Roman", Georgia, serif'
                : kind === 'mono'
                  ? '"Courier New", monospace'
                  : 'Arial, Helvetica, sans-serif';
            const cleanLabel =
              b.useOriginalFont !== false && b.originalFontLabel
                ? b.originalFontLabel.replace(/["'\\;]/g, '').trim()
                : '';
            const fontCss = cleanLabel
              ? `font-family:"${cleanLabel}", ${fallbackCss};`
              : `font-family:${fallbackCss};`;
            return `<p style="${fontCss}font-size:${Math.round(b.exactFontSize ?? b.fontSize)}px;color:${b.color};${weight}${style}margin:0 0 10px;">${escapeHtml(b.text)}</p>`;
          })
          .join('\n');

        return `<section style="background:#fff;padding:36px;margin:24px auto;max-width:780px;border:1px solid #e2e8f0;border-radius:8px;">
          <div style="font-size:12px;color:#64748b;margin-bottom:16px;">Pagina ${pos + 1}</div>
          ${paras}
        </section>`;
      })
      .join('\n');

    const html = `<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(baseName)}</title>
</head>
<body style="background:#f4f5f7;font-family:system-ui,-apple-system,sans-serif;padding:24px;">
  ${pageSections}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const outName = `${baseName}.html`;
    if (!skipDownload) triggerDownload(blob, outName);
    onProgress?.(100, 'Esportazione completata');
    return { downloadedFilename: outName, actualBytes: blob.size, blob };
  }

  // TXT Export
  onProgress?.(50, 'Esportazione testo semplice (.txt)...');
  const txtContent = selectedIndices
    .map((idx, pos) => {
      const page = effectivePages[idx];
      const activeBlocks = page.blocks
        .filter((b) => !b.isDeleted && b.text.trim().length > 0)
        .sort((a, b) => (Math.abs(a.y - b.y) < 8 ? a.x - b.x : a.y - b.y));
      return `--- Pagina ${pos + 1} ---\n` + activeBlocks.map((b) => b.text).join('\n');
    })
    .join('\n\n');

  const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
  const outName = `${baseName}.txt`;
  if (!skipDownload) triggerDownload(blob, outName);
  onProgress?.(100, 'Esportazione completata');
  return { downloadedFilename: outName, actualBytes: blob.size, blob };
}

import type { PdfImageRegion, PdfPageModel, TextBlock } from '../types/pdf';
import {
  buildCutoutImageDataUrlFromCanvas,
  createImageRegionErasePatchCanvas,
  cropCanvasRegionToDataUrl,
  sampleMedianBorderBackground,
} from './pdfImageExtractor';
import { generateId } from './pdfLoader';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RawComponent {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixelCount: number;
  rawFgCount: number;
  chromaticCount: number;
}

const MAX_ANALYSIS_DIM = 1680;

/**
 * Determines whether a page has monolithic/composite/strip images or zero detected XObjects
 * and therefore benefits from visual sub-image segmentation.
 */
export function shouldSegmentPageImages(page: PdfPageModel): boolean {
  const images = (page.images ?? []).filter(
    (img) => !img.isDeleted && !img.id.startsWith('line_') && !img.id.startsWith('seg_line_')
  );
  const pageArea = Math.max(1, page.width * page.height);

  // Case 1: Zero XObject images detected — only segment when no valid native text exists
  // (avoids expensive full-PDF pdf-lib rewrites on normal text-only documents during load)
  if (images.length === 0) {
    const hasValidNativeText =
      page.hasNativeText && page.blocks.some((b) => !b.isDeleted && b.text.trim().length > 0);
    return !hasValidNativeText;
  }

  // Case 2: Any single image covers >= 40% of the page area or >= 70% in both axes
  for (const img of images) {
    const areaRatio = (img.width * img.height) / pageArea;
    if (
      areaRatio >= 0.4 ||
      (img.width >= page.width * 0.7 && img.height >= page.height * 0.7)
    ) {
      return true;
    }
  }

  // Case 3: Multiple horizontal/vertical scanner strips covering most of the sheet together
  if (images.length >= 2) {
    let totalArea = 0;
    let stripLikeCount = 0;
    for (const img of images) {
      totalArea += img.width * img.height;
      if (
        (img.width >= page.width * 0.75 && img.height <= page.height * 0.45) ||
        (img.height >= page.height * 0.75 && img.width <= page.width * 0.45)
      ) {
        stripLikeCount++;
      }
    }
    if (stripLikeCount >= 2 && totalArea / pageArea >= 0.45) {
      return true;
    }
  }

  return false;
}

function estimatePageBackgroundRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { bgR: number; bgG: number; bgB: number; noiseStd: number } {
  const bins = new Map<string, { sumR: number; sumG: number; sumB: number; count: number }>();

  // Weight border strips more heavily (2x) + grid sample across full sheet to capture dominant paper/slide tone
  const borderW = Math.max(2, Math.round(w * 0.04));
  const borderH = Math.max(2, Math.round(h * 0.04));
  const step = Math.max(1, Math.floor(Math.min(w, h) / 140));

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      const r = a < 20 ? 255 : data[idx];
      const g = a < 20 ? 255 : data[idx + 1];
      const b = a < 20 ? 255 : data[idx + 2];
      const isBorder = x < borderW || x >= w - borderW || y < borderH || y >= h - borderH;
      const weight = isBorder ? 2 : 1;

      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      let entry = bins.get(key);
      if (!entry) {
        entry = { sumR: 0, sumG: 0, sumB: 0, count: 0 };
        bins.set(key, entry);
      }
      entry.sumR += r * weight;
      entry.sumG += g * weight;
      entry.sumB += b * weight;
      entry.count += weight;
    }
  }

  let best = { sumR: 255, sumG: 255, sumB: 255, count: 1 };
  for (const entry of bins.values()) {
    if (entry.count > best.count) best = entry;
  }

  const bgR = Math.round(best.sumR / best.count);
  const bgG = Math.round(best.sumG / best.count);
  const bgB = Math.round(best.sumB / best.count);

  // Measure background noise/compression variance among pixels close to dominant background
  let diffSumSq = 0;
  let bgSamples = 0;
  for (let y = 0; y < h; y += step * 2) {
    for (let x = 0; x < w; x += step * 2) {
      const idx = (y * w + x) * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const manhattan = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
      if (manhattan < 45) {
        diffSumSq += manhattan * manhattan;
        bgSamples++;
      }
    }
  }
  const noiseStd = bgSamples > 10 ? Math.sqrt(diffSumSq / bgSamples) : 4;
  return { bgR, bgG, bgB, noiseStd };
}

function dilateBinary(
  src: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry: number
): Uint8Array {
  // Separable horizontal then vertical dilation using prefix sums (O(w*h) regardless of radius)
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let run = 0;
    for (let x = 0; x < Math.min(w, rx); x++) {
      if (src[rowOff + x]) run++;
    }
    for (let x = 0; x < w; x++) {
      const addX = x + rx;
      if (addX < w && src[rowOff + addX]) run++;
      const remX = x - rx - 1;
      if (remX >= 0 && src[rowOff + remX]) run--;
      if (run > 0) tmp[rowOff + x] = 1;
    }
  }

  const dst = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let run = 0;
    for (let y = 0; y < Math.min(h, ry); y++) {
      if (tmp[y * w + x]) run++;
    }
    for (let y = 0; y < h; y++) {
      const addY = y + ry;
      if (addY < h && tmp[addY * w + x]) run++;
      const remY = y - ry - 1;
      if (remY >= 0 && tmp[remY * w + x]) run--;
      if (run > 0) dst[y * w + x] = 1;
    }
  }
  return dst;
}

function erodeBinary(
  src: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry: number
): Uint8Array {
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let zeros = 0;
    for (let x = 0; x < Math.min(w, rx); x++) {
      if (!src[rowOff + x]) zeros++;
    }
    for (let x = 0; x < w; x++) {
      const addX = x + rx;
      if (addX < w && !src[rowOff + addX]) zeros++;
      const remX = x - rx - 1;
      if (remX >= 0 && !src[rowOff + remX]) zeros--;
      if (zeros === 0) tmp[rowOff + x] = 1;
    }
  }

  const dst = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let zeros = 0;
    for (let y = 0; y < Math.min(h, ry); y++) {
      if (!tmp[y * w + x]) zeros++;
    }
    for (let y = 0; y < h; y++) {
      const addY = y + ry;
      if (addY < h && !tmp[addY * w + x]) zeros++;
      const remY = y - ry - 1;
      if (remY >= 0 && !tmp[remY * w + x]) zeros--;
      if (zeros === 0) dst[y * w + x] = 1;
    }
  }
  return dst;
}

/**
 * Fills small enclosed interior white holes (e.g. bright skies or white interiors inside illustrations)
 * while NEVER filling giant interior spaces bounded by an outer page border frame.
 */
function fillSmallEnclosedHoles(mask: Uint8Array, w: number, h: number): void {
  const total = w * h;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryPush = (idx: number) => {
    if (mask[idx] === 0 && exterior[idx] === 0) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    tryPush(x);
    tryPush((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    tryPush(y * w);
    tryPush(y * w + (w - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) tryPush(idx - 1);
    if (x < w - 1) tryPush(idx + 1);
    if (y > 0) tryPush(idx - w);
    if (y < h - 1) tryPush(idx + w);
  }

  // Group remaining interior 0-regions so only compact holes (< 8% of page area and < 45% width/height) get filled
  const visitedHole = new Uint8Array(total);
  const holeQueue = new Int32Array(total);
  const maxHoleArea = total * 0.08;
  const maxHoleW = w * 0.45;
  const maxHoleH = h * 0.45;

  for (let i = 0; i < total; i++) {
    if (mask[i] !== 0 || exterior[i] !== 0 || visitedHole[i] !== 0) continue;
    let hHead = 0;
    let hTail = 0;
    visitedHole[i] = 1;
    holeQueue[hTail++] = i;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;

    while (hHead < hTail) {
      const cur = holeQueue[hHead++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx < w - 1 ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy < h - 1 ? cur + w : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && mask[n] === 0 && exterior[n] === 0 && visitedHole[n] === 0) {
          visitedHole[n] = 1;
          holeQueue[hTail++] = n;
        }
      }
    }

    const holeW = maxX - minX + 1;
    const holeH = maxY - minY + 1;
    if (hTail <= maxHoleArea && holeW <= maxHoleW && holeH <= maxHoleH) {
      for (let k = 0; k < hTail; k++) {
        mask[holeQueue[k]] = 1;
      }
    }
  }
}

function rectsOverlapArea(a: Box, b: Box): number {
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ox * oy;
}

function shouldMergePageBoxes(a: Box, b: Box, gapTol: number): boolean {
  const overlap = rectsOverlapArea(a, b);
  const minArea = Math.max(1, Math.min(a.width * a.height, b.width * b.height));
  if (overlap > 0 && overlap / minArea >= 0.12) return true;

  // Keep distinct small icons/badges separate unless they actually overlap meaningfully
  const aIsCompact = Math.max(a.width, a.height) <= 56;
  const bIsCompact = Math.max(b.width, b.height) <= 56;
  if (aIsCompact && bIsCompact) {
    const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
    const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
    const oneIsFragment =
      Math.min(a.width, a.height) < 10 || Math.min(b.width, b.height) < 10;
    if (!oneIsFragment || gapX > 1.2 || gapY > 1.2) return false;
  }

  const minAx = a.x - gapTol;
  const maxAx = a.x + a.width + gapTol;
  const minAy = a.y - gapTol;
  const maxAy = a.y + a.height + gapTol;
  const intersectsOrNear =
    minAx <= b.x + b.width &&
    maxAx >= b.x &&
    minAy <= b.y + b.height &&
    maxAy >= b.y;
  if (!intersectsOrNear) return false;

  // Check gap between non-overlapping boxes: merge only if combined area doesn't explode with empty paper
  const uMinX = Math.min(a.x, b.x);
  const uMinY = Math.min(a.y, b.y);
  const uMaxX = Math.max(a.x + a.width, b.x + b.width);
  const uMaxY = Math.max(a.y + a.height, b.y + b.height);
  const unionArea = (uMaxX - uMinX) * (uMaxY - uMinY);
  const sumArea = a.width * a.height + b.width * b.height - overlap;
  return sumArea / Math.max(1, unionArea) >= 0.56;
}

/**
 * Segments distinct visual images (photos, illustrations, logos, diagrams, stamps, charts)
 * from a rendered PDF page canvas while excluding standalone text paragraphs on paper.
 */
export function segmentVisualImagesFromCanvas(params: {
  sourceCanvas: HTMLCanvasElement;
  pageWidth: number;
  pageHeight: number;
  textBlocks: TextBlock[];
  existingRegions: PdfImageRegion[];
  textlessCanvas?: HTMLCanvasElement | null;
  forceReplaceExisting?: boolean;
}): { regions: PdfImageRegion[]; didSegment: boolean } {
  const {
    sourceCanvas,
    pageWidth,
    pageHeight,
    textBlocks,
    existingRegions,
    textlessCanvas,
    forceReplaceExisting = false,
  } = params;

  if (
    !sourceCanvas ||
    sourceCanvas.width === 0 ||
    sourceCanvas.height === 0 ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return { regions: existingRegions, didSegment: false };
  }

  // Prefer textlessCanvas when available for segmentation so native vector text never contaminates images
  const analysisSource =
    textlessCanvas && textlessCanvas.width > 0 && textlessCanvas.height > 0
      ? textlessCanvas
      : sourceCanvas;

  const scaleFactor = Math.min(
    1,
    MAX_ANALYSIS_DIM / Math.max(analysisSource.width, analysisSource.height)
  );
  const gridW = Math.max(48, Math.round(analysisSource.width * scaleFactor));
  const gridH = Math.max(48, Math.round(analysisSource.height * scaleFactor));

  const gridCanvas = document.createElement('canvas');
  gridCanvas.width = gridW;
  gridCanvas.height = gridH;
  const gridCtx = gridCanvas.getContext('2d', { willReadFrequently: true });
  if (!gridCtx) return { regions: existingRegions, didSegment: false };

  gridCtx.fillStyle = '#ffffff';
  gridCtx.fillRect(0, 0, gridW, gridH);
  gridCtx.drawImage(analysisSource, 0, 0, gridW, gridH);

  const imgData = gridCtx.getImageData(0, 0, gridW, gridH).data;
  gridCanvas.width = 0;
  gridCanvas.height = 0;
  const { bgR, bgG, bgB, noiseStd } = estimatePageBackgroundRgb(imgData, gridW, gridH);

  const colorThresh = Math.min(64, Math.max(22, Math.round(20 + noiseStd * 1.8)));
  const edgeThresh = Math.min(72, Math.max(30, Math.round(28 + noiseStd * 1.6)));

  const total = gridW * gridH;
  const rawFg = new Uint8Array(total);
  const chromaticMask = new Uint8Array(total);

  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const p = y * gridW + x;
      const idx = p * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];

      const diff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      let isFg = diff > colorThresh;

      if (!isFg && x > 0 && x < gridW - 1 && y > 0 && y < gridH - 1) {
        const lIdx = idx - 4;
        const rIdx = idx + 4;
        const tIdx = idx - gridW * 4;
        const bIdx = idx + gridW * 4;
        const lumL = imgData[lIdx] + imgData[lIdx + 1] + imgData[lIdx + 2];
        const lumR = imgData[rIdx] + imgData[rIdx + 1] + imgData[rIdx + 2];
        const lumT = imgData[tIdx] + imgData[tIdx + 1] + imgData[tIdx + 2];
        const lumB = imgData[bIdx] + imgData[bIdx + 1] + imgData[bIdx + 2];
        const grad = (Math.abs(lumR - lumL) + Math.abs(lumB - lumT)) / 3;
        if (grad > edgeThresh) isFg = true;
      }

      if (isFg) {
        rawFg[p] = 1;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        if (maxC - minC >= 24) {
          chromaticMask[p] = 1;
        }
      }
    }
  }

  // Clear thin outer 2px scanner border lines
  const edgeMargin = Math.max(1, Math.round(Math.min(gridW, gridH) * 0.006));
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      if (x < edgeMargin || x >= gridW - edgeMargin || y < edgeMargin || y >= gridH - edgeMargin) {
        rawFg[y * gridW + x] = 0;
      }
    }
  }

  // Suppress full-width subtle horizontal background tint stripes (e.g. alternating white / light-blue-gray flyer bands)
  // while keeping real illustrations, photos, and text sitting ON those stripes intact in rawFg.
  const stripeSampleStep = Math.max(1, Math.floor(gridW / 160));
  for (let y = 0; y < gridH; y++) {
    const rowOff = y * gridW;
    const bins = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();
    let totalSamples = 0;
    for (let x = edgeMargin; x < gridW - edgeMargin; x += stripeSampleStep) {
      const idx = (rowOff + x) * 4;
      const key = `${imgData[idx] >> 3},${imgData[idx + 1] >> 3},${imgData[idx + 2] >> 3}`;
      let entry = bins.get(key);
      if (!entry) {
        entry = { rSum: 0, gSum: 0, bSum: 0, count: 0 };
        bins.set(key, entry);
      }
      entry.rSum += imgData[idx];
      entry.gSum += imgData[idx + 1];
      entry.bSum += imgData[idx + 2];
      entry.count++;
      totalSamples++;
    }
    let best: { rSum: number; gSum: number; bSum: number; count: number } | null = null;
    for (const entry of bins.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    if (!best || totalSamples < 12 || best.count / totalSamples < 0.52) continue;
    const sr = Math.round(best.rSum / best.count);
    const sg = Math.round(best.gSum / best.count);
    const sb = Math.round(best.bSum / best.count);
    const sLum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
    const sSat = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
    const distFromPageBg = Math.abs(sr - bgR) + Math.abs(sg - bgG) + Math.abs(sb - bgB);
    // Only clear gentle light-tinted alternating stripes (not bold colored header waves!)
    if (distFromPageBg > 4 && distFromPageBg <= 72 && sLum >= 205 && sSat <= 32) {
      const bandTol = Math.min(34, Math.max(18, Math.round(16 + noiseStd * 1.4)));
      for (let x = 0; x < gridW; x++) {
        const p = rowOff + x;
        if (!rawFg[p]) continue;
        const idx = p * 4;
        const dBand =
          Math.abs(imgData[idx] - sr) +
          Math.abs(imgData[idx + 1] - sg) +
          Math.abs(imgData[idx + 2] - sb);
        if (dBand <= bandTol) {
          rawFg[p] = 0;
        }
      }
    }
  }

  // Suppress standalone text blocks sitting on paper background (keeping text embedded inside colorful/shaded photos intact)
  const ptToGridX = gridW / pageWidth;
  const ptToGridY = gridH / pageHeight;
  const activeTextBlocks = textBlocks.filter(
    (b) => !b.isDeleted && b.text.trim().length > 0 && !(b.source === 'native' && b.originalText === '')
  );

  for (const blk of activeTextBlocks) {
    const ux0 = Math.min(blk.x, blk.maskRect?.x ?? blk.x);
    const uy0 = Math.min(blk.y, blk.maskRect?.y ?? blk.y);
    const ux1 = Math.max(
      blk.x + blk.width,
      (blk.maskRect?.x ?? blk.x) + (blk.maskRect?.width ?? blk.width)
    );
    const uy1 = Math.max(
      blk.y + blk.height,
      (blk.maskRect?.y ?? blk.y) + (blk.maskRect?.height ?? blk.height)
    );
    const gx0 = Math.max(0, Math.floor((ux0 - 0.8) * ptToGridX));
    const gy0 = Math.max(0, Math.floor((uy0 - 0.8) * ptToGridY));
    const gx1 = Math.min(gridW - 1, Math.ceil((ux1 + 0.8) * ptToGridX));
    const gy1 = Math.min(gridH - 1, Math.ceil((uy1 + 0.8) * ptToGridY));
    if (gx1 <= gx0 || gy1 <= gy0) continue;

    // Sample a margin ring 3-6pt outside the text block to verify whether it sits on blank paper/CAD grid or inside a photo
    const padX = Math.max(2, Math.round(4 * ptToGridX));
    const padY = Math.max(2, Math.round(4 * ptToGridY));
    const rx0 = Math.max(0, gx0 - padX);
    const ry0 = Math.max(0, gy0 - padY);
    const rx1 = Math.min(gridW - 1, gx1 + padX);
    const ry1 = Math.min(gridH - 1, gy1 + padY);

    let ringTotal = 0;
    let ringBgCount = 0;
    const ringFgColors = new Set<string>();
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        if (x >= gx0 && x <= gx1 && y >= gy0 && y <= gy1) continue;
        ringTotal++;
        const p = y * gridW + x;
        if (rawFg[p] === 0) {
          ringBgCount++;
        } else {
          const idx = p * 4;
          ringFgColors.add(`${imgData[idx] >> 5},${imgData[idx + 1] >> 5},${imgData[idx + 2] >> 5}`);
        }
      }
    }

    const bgRatio = ringTotal > 0 ? ringBgCount / ringTotal : 1;
    // Nei disegni AutoCAD e intestazioni tabellari il testo confina con linee sottili o bande uniformi
    const isCadPaperOrGridRing =
      bgRatio >= 0.54 || (bgRatio >= 0.28 && ringFgColors.size <= 5);

    if (isCadPaperOrGridRing) {
      let innerFg = 0;
      let innerChrom = 0;
      for (let y = gy0; y <= gy1; y++) {
        const rowOff = y * gridW;
        for (let x = gx0; x <= gx1; x++) {
          if (rawFg[rowOff + x]) {
            innerFg++;
            if (chromaticMask[rowOff + x]) innerChrom++;
          }
        }
      }
      const innerArea = Math.max(1, (gx1 - gx0 + 1) * (gy1 - gy0 + 1));
      const innerDensity = innerFg / innerArea;
      const blkIsChromatic =
        innerFg > 0 &&
        (innerChrom / innerFg >= 0.35 || (innerChrom >= 2 && innerChrom / innerFg >= 0.12 && innerDensity < 0.65));

      for (let y = gy0; y <= gy1; y++) {
        const rowOff = y * gridW;
        const isEdgeRow = y === gy0 || y === gy1;
        // Preserva eventuali linee continue di tabella/cartiglio che proseguono fuori dal riquadro di testo
        let rowContinuesHoriz = false;
        if (isEdgeRow) {
          const extL = gx0 >= 2 && rawFg[rowOff + gx0 - 1] === 1 && rawFg[rowOff + gx0 - 2] === 1;
          const extR =
            gx1 + 2 < gridW && rawFg[rowOff + gx1 + 1] === 1 && rawFg[rowOff + gx1 + 2] === 1;
          rowContinuesHoriz = extL || extR;
        }
        if (rowContinuesHoriz) continue;

        for (let x = gx0; x <= gx1; x++) {
          if (x === gx0 || x === gx1) {
            const extT = gy0 >= 2 && rawFg[(gy0 - 1) * gridW + x] === 1 && rawFg[(gy0 - 2) * gridW + x] === 1;
            const extB =
              gy1 + 2 < gridH && rawFg[(gy1 + 1) * gridW + x] === 1 && rawFg[(gy1 + 2) * gridW + x] === 1;
            if (extT || extB) continue;
          }
          if (blkIsChromatic || chromaticMask[rowOff + x] === 0) {
            rawFg[rowOff + x] = 0;
          }
        }
      }
    }
  }

  // Suppress standalone native vector lines sitting on paper background so they don't fuse into nearby photos
  const nativeLinesOnPaper = existingRegions.filter(
    (r) => !r.isDeleted && r.id.startsWith('line_')
  );
  for (const nl of nativeLinesOnPaper) {
    const gx0 = Math.max(0, Math.floor((nl.x - 1.0) * ptToGridX));
    const gy0 = Math.max(0, Math.floor((nl.y - 1.0) * ptToGridY));
    const gx1 = Math.min(gridW - 1, Math.ceil((nl.x + nl.width + 1.0) * ptToGridX));
    const gy1 = Math.min(gridH - 1, Math.ceil((nl.y + nl.height + 1.0) * ptToGridY));
    if (gx1 <= gx0 || gy1 <= gy0) continue;

    const padX = Math.max(2, Math.round(3.5 * ptToGridX));
    const padY = Math.max(2, Math.round(3.5 * ptToGridY));
    const rx0 = Math.max(0, gx0 - padX);
    const ry0 = Math.max(0, gy0 - padY);
    const rx1 = Math.min(gridW - 1, gx1 + padX);
    const ry1 = Math.min(gridH - 1, gy1 + padY);

    let ringTotal = 0;
    let ringBgCount = 0;
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        if (x >= gx0 && x <= gx1 && y >= gy0 && y <= gy1) continue;
        ringTotal++;
        if (rawFg[y * gridW + x] === 0) ringBgCount++;
      }
    }
    const bgRatio = ringTotal > 0 ? ringBgCount / ringTotal : 1;
    if (bgRatio >= 0.52) {
      for (let y = gy0; y <= gy1; y++) {
        const rowOff = y * gridW;
        for (let x = gx0; x <= gx1; x++) {
          rawFg[rowOff + x] = 0;
        }
      }
    }
  }

  // Clear long continuous thin straight table borders & CAD wiring rules from rawFg BEFORE closing dilation
  // (preserves thick filled logos, photos, stamps, and crossing strokes)
  {
    const minRulePxH = Math.max(16, Math.round(16 * ptToGridX));
    const minRulePxV = Math.max(16, Math.round(16 * ptToGridY));
    const maxThickY = Math.max(2, Math.round(2.8 * ptToGridY));
    const maxThickX = Math.max(2, Math.round(2.8 * ptToGridX));
    const ruleStripMask = new Uint8Array(total);

    for (let y = 0; y < gridH; y++) {
      const rowOff = y * gridW;
      let x = 0;
      while (x < gridW) {
        if (!rawFg[rowOff + x]) {
          x++;
          continue;
        }
        let endX = x + 1;
        while (endX < gridW && rawFg[rowOff + endX]) endX++;
        const runLen = endX - x;
        if (runLen >= minRulePxH) {
          let thinCols = 0;
          const markCol = new Uint8Array(runLen);
          for (let lx = 0; lx < runLen; lx++) {
            const cx = x + lx;
            let top = y;
            while (top > 0 && y - top <= maxThickY && rawFg[(top - 1) * gridW + cx]) top--;
            let bot = y;
            while (bot + 1 < gridH && bot - y <= maxThickY && rawFg[(bot + 1) * gridW + cx]) bot++;
            if (bot - top + 1 <= maxThickY) {
              thinCols++;
              markCol[lx] = 1;
            }
          }
          if (thinCols >= runLen * 0.5) {
            for (let lx = 0; lx < runLen; lx++) {
              if (markCol[lx]) ruleStripMask[rowOff + x + lx] = 1;
            }
          }
        }
        x = endX;
      }
    }

    for (let x = 0; x < gridW; x++) {
      let y = 0;
      while (y < gridH) {
        if (!rawFg[y * gridW + x]) {
          y++;
          continue;
        }
        let endY = y + 1;
        while (endY < gridH && rawFg[endY * gridW + x]) endY++;
        const runLen = endY - y;
        if (runLen >= minRulePxV) {
          let thinRows = 0;
          const markRow = new Uint8Array(runLen);
          for (let ly = 0; ly < runLen; ly++) {
            const cy = y + ly;
            const rowOff = cy * gridW;
            let left = x;
            while (left > 0 && x - left <= maxThickX && rawFg[rowOff + left - 1]) left--;
            let right = x;
            while (right + 1 < gridW && right - x <= maxThickX && rawFg[rowOff + right + 1]) right++;
            if (right - left + 1 <= maxThickX) {
              thinRows++;
              markRow[ly] = 1;
            }
          }
          if (thinRows >= runLen * 0.5) {
            for (let ly = 0; ly < runLen; ly++) {
              if (markRow[ly]) ruleStripMask[(y + ly) * gridW + x] = 1;
            }
          }
        }
        y = endY;
      }
    }

    for (let p = 0; p < total; p++) {
      if (ruleStripMask[p]) rawFg[p] = 0;
    }
  }

  // Morphological closing bridges internal highlights inside photos/illustrations while keeping nearby small icons & text separate
  const dilateRx = Math.max(1, Math.min(3, Math.round(1.5 * ptToGridX)));
  const dilateRy = Math.max(1, Math.min(3, Math.round(1.5 * ptToGridY)));
  const erodeRx = dilateRx;
  const erodeRy = dilateRy;

  const closed = erodeBinary(dilateBinary(rawFg, gridW, gridH, dilateRx, dilateRy), gridW, gridH, erodeRx, erodeRy);
  fillSmallEnclosedHoles(closed, gridW, gridH);

  // Connected-components BFS (8-connected)
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rawComponents: Array<
    RawComponent & { rawMinX: number; rawMinY: number; rawMaxX: number; rawMaxY: number }
  > = [];

  for (let i = 0; i < total; i++) {
    if (closed[i] === 0 || visited[i] !== 0) continue;
    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;

    let minX = gridW;
    let maxX = 0;
    let minY = gridH;
    let maxY = 0;
    let rawMinX = gridW;
    let rawMaxX = 0;
    let rawMinY = gridH;
    let rawMaxY = 0;
    let rawFgCount = 0;
    let chromaticCount = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % gridW;
      const cy = (cur - cx) / gridW;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (rawFg[cur]) {
        rawFgCount++;
        if (cx < rawMinX) rawMinX = cx;
        if (cx > rawMaxX) rawMaxX = cx;
        if (cy < rawMinY) rawMinY = cy;
        if (cy > rawMaxY) rawMaxY = cy;
      }
      if (chromaticMask[cur]) chromaticCount++;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gridH) continue;
        const rowOff = ny * gridW;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= gridW) continue;
          const nIdx = rowOff + nx;
          if (closed[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    rawComponents.push({
      minX,
      minY,
      maxX,
      maxY,
      rawMinX: rawMinX <= rawMaxX ? rawMinX : minX,
      rawMinY: rawMinY <= rawMaxY ? rawMinY : minY,
      rawMaxX: rawMinX <= rawMaxX ? rawMaxX : maxX,
      rawMaxY: rawMinY <= rawMaxY ? rawMaxY : maxY,
      pixelCount: tail,
      rawFgCount,
      chromaticCount,
    });
  }

  // Convert raw components to page-point candidate boxes & separate raster lines from illustrations
  const gridToPtX = pageWidth / gridW;
  const gridToPtY = pageHeight / gridH;
  const pageArea = pageWidth * pageHeight;

  interface CandidateBox extends Box {
    rawFgDensity: number;
    chromaticDensity: number;
  }

  const candidates: CandidateBox[] = [];
  const lineCandidates: CandidateBox[] = [];
  const rasterDashParts: Array<CandidateBox & { isChromatic: boolean }> = [];

  for (const comp of rawComponents) {
    const bwGrid = comp.maxX - comp.minX + 1;
    const bhGrid = comp.maxY - comp.minY + 1;
    const boxGridArea = Math.max(1, bwGrid * bhGrid);
    const x = Math.max(0, Number((comp.minX * gridToPtX).toFixed(2)));
    const y = Math.max(0, Number((comp.minY * gridToPtY).toFixed(2)));
    const width = Math.min(pageWidth - x, Number((bwGrid * gridToPtX).toFixed(2)));
    const height = Math.min(pageHeight - y, Number((bhGrid * gridToPtY).toFixed(2)));
    const areaPt = width * height;
    const rawFgDensity = comp.rawFgCount / boxGridArea;
    const chromaticDensity = comp.chromaticCount / boxGridArea;

    // Tight rawFg box for thin lines so closing dilation doesn't bloat thickness
    const rawWGrid = Math.max(1, comp.rawMaxX - comp.rawMinX + 1);
    const rawHGrid = Math.max(1, comp.rawMaxY - comp.rawMinY + 1);
    const rawX = Math.max(0, Number((comp.rawMinX * gridToPtX).toFixed(2)));
    const rawY = Math.max(0, Number((comp.rawMinY * gridToPtY).toFixed(2)));
    const rawW = Math.min(pageWidth - rawX, Number((rawWGrid * gridToPtX).toFixed(2)));
    const rawH = Math.min(pageHeight - rawY, Number((rawHGrid * gridToPtY).toFixed(2)));
    const rawMinSide = Math.min(rawW, rawH);
    const rawMaxSide = Math.max(rawW, rawH);
    const rawBoxDensity = comp.rawFgCount / Math.max(1, rawWGrid * rawHGrid);
    const minRuleDensity =
      rawMaxSide >= 24 && rawMinSide <= 7 && rawMaxSide / Math.max(0.5, rawMinSide) >= 5
        ? 0.14
        : 0.25;

    const isThinRasterRule =
      rawMaxSide >= 18 &&
      rawMinSide >= 0.8 &&
      rawMinSide <= 10 &&
      rawMaxSide / Math.max(0.5, rawMinSide) >= 4.5 &&
      rawBoxDensity >= minRuleDensity &&
      !(
        rawMaxSide >= Math.max(pageWidth, pageHeight) * 0.96 &&
        (rawX <= 6 || rawY <= 6 || rawX + rawW >= pageWidth - 6 || rawY + rawH >= pageHeight - 6)
      );

    if (isThinRasterRule) {
      let ruleTextOverlap = 0;
      const ruleBox = { x: rawX, y: rawY, width: rawW, height: rawH };
      for (const tb of activeTextBlocks) {
        ruleTextOverlap += rectsOverlapArea(ruleBox, tb);
      }
      const ruleCoverRatio = Math.min(1, ruleTextOverlap / Math.max(1, rawW * rawH));
      if (ruleCoverRatio < 0.55 || comp.chromaticCount / Math.max(1, comp.rawFgCount) >= 0.25) {
        lineCandidates.push({
          ...ruleBox,
          rawFgDensity: rawBoxDensity,
          chromaticDensity,
        });
      }
      continue;
    }

    // Collect short raster dash/dot components before size filtering
    if (
      rawMinSide >= 0.6 &&
      rawMinSide <= 6.5 &&
      rawMaxSide >= 1.2 &&
      rawMaxSide < 18 &&
      rawBoxDensity >= 0.25
    ) {
      rasterDashParts.push({
        x: rawX,
        y: rawY,
        width: rawW,
        height: rawH,
        rawFgDensity: rawBoxDensity,
        chromaticDensity,
        isChromatic: comp.chromaticCount / Math.max(1, comp.rawFgCount) >= 0.25,
      });
    }

    // 1. Filter out tiny dust specks while accepting small icons, logos, badges, stamps (>= ~7.5pt)
    const rawAreaPt = rawW * rawH;
    const rawChromRatio = comp.chromaticCount / Math.max(1, comp.rawFgCount);
    const isChromaticSmall = rawChromRatio >= 0.14 || chromaticDensity >= 0.08;
    if (comp.rawFgCount < 18 || rawMinSide < 7.5 || rawMaxSide < 8.5) continue;
    if (rawAreaPt < 240) {
      if (isChromaticSmall) {
        if (rawBoxDensity < 0.16) continue;
      } else {
        if (rawAreaPt < 85 || rawBoxDensity < 0.22) continue;
      }
    }

    // 2. Filter out outer thin page frames covering nearly the full page with mostly empty interior
    if (rawW >= pageWidth * 0.86 && rawH >= pageHeight * 0.86 && rawBoxDensity < 0.16) {
      continue;
    }

    // 3. Filter out very sparse monochrome noise boxes (e.g. empty table borders left after text suppression)
    if (rawAreaPt > 8000 && rawBoxDensity < 0.065 && chromaticDensity < 0.02) {
      continue;
    }

    // 4. Reject un-suppressed pure text clusters & AutoCAD SHX vector text / open wireframe clusters
    const tightBox = { x: rawX, y: rawY, width: rawW, height: rawH };
    let textOverlapArea = 0;
    for (const tb of activeTextBlocks) {
      textOverlapArea += rectsOverlapArea(tightBox, tb);
    }
    const textCoverRatio = Math.min(1, textOverlapArea / Math.max(1, rawAreaPt));
    if (rawAreaPt < 240 && !isChromaticSmall && textCoverRatio >= 0.35) {
      continue;
    }
    if (textCoverRatio >= 0.45 && chromaticDensity < 0.08 && rawBoxDensity < 0.45) {
      continue;
    }

    // Analizza la micro-struttura del componente per distinguere testo vettoriale SHX / wireframe CAD
    // da immagini reali, loghi pieni, timbri e foto raster.
    {
      let interiorFg = 0;
      const distinctColorBins = new Set<string>();
      const colHasFg = new Uint8Array(rawWGrid);
      const rowHasFg = new Uint8Array(rawHGrid);

      for (let gy = comp.rawMinY; gy <= comp.rawMaxY; gy++) {
        const rowOff = gy * gridW;
        const ly = gy - comp.rawMinY;
        for (let gx = comp.rawMinX; gx <= comp.rawMaxX; gx++) {
          const p = rowOff + gx;
          if (!rawFg[p]) continue;
          const lx = gx - comp.rawMinX;
          colHasFg[lx] = 1;
          rowHasFg[ly] = 1;

          if (
            gx > 0 &&
            gx < gridW - 1 &&
            gy > 0 &&
            gy < gridH - 1 &&
            rawFg[p - 1] &&
            rawFg[p + 1] &&
            rawFg[p - gridW] &&
            rawFg[p + gridW]
          ) {
            interiorFg++;
          }

          if (distinctColorBins.size < 16) {
            const cIdx = p * 4;
            distinctColorBins.add(
              `${imgData[cIdx] >> 5},${imgData[cIdx + 1] >> 5},${imgData[cIdx + 2] >> 5}`
            );
          }
        }
      }

      const interiorRatio = interiorFg / Math.max(1, comp.rawFgCount);
      let colSlices = 0;
      let activeCols = 0;
      let inColSlice = false;
      for (let lx = 0; lx < rawWGrid; lx++) {
        if (colHasFg[lx]) {
          activeCols++;
          if (!inColSlice) {
            colSlices++;
            inColSlice = true;
          }
        } else {
          inColSlice = false;
        }
      }
      let rowSlices = 0;
      let activeRows = 0;
      let inRowSlice = false;
      for (let ly = 0; ly < rawHGrid; ly++) {
        if (rowHasFg[ly]) {
          activeRows++;
          if (!inRowSlice) {
            rowSlices++;
            inRowSlice = true;
          }
        } else {
          inRowSlice = false;
        }
      }
      const activeColRatio = activeCols / Math.max(1, rawWGrid);
      const activeRowRatio = activeRows / Math.max(1, rawHGrid);

      const isOpenThinWireframe = interiorRatio < 0.24 && distinctColorBins.size <= 3;
      const isTextMixedWireframe =
        isOpenThinWireframe && textCoverRatio >= 0.25 && rawBoxDensity < 0.36;
      const isHorizShxTextCluster =
        isOpenThinWireframe &&
        rawH <= 32 &&
        rawW >= rawH * 1.45 &&
        colSlices >= 2 &&
        rawBoxDensity < 0.35;
      const isVertShxTextCluster =
        isOpenThinWireframe &&
        rawW <= 32 &&
        rawH >= rawW * 1.45 &&
        rowSlices >= 2 &&
        rawBoxDensity < 0.35;
      const isSparseCadWireframe =
        isOpenThinWireframe &&
        rawAreaPt >= 750 &&
        rawBoxDensity < 0.16 &&
        chromaticDensity < 0.08;

      // Reject outlined, hollow, or baseline-connected monochrome glyph lines (e.g. TITOLO_OUTLINED)
      let isOutlinedMonochromeGlyphLine = false;
      if (
        distinctColorBins.size <= 4 &&
        chromaticDensity < 0.08 &&
        rawBoxDensity >= 0.05 &&
        rawBoxDensity <= 0.56 &&
        interiorRatio < 0.48
      ) {
        if (
          rawH <= 48 &&
          rawW >= rawH * 1.6 &&
          rowSlices <= 3
        ) {
          const midY0 = comp.rawMinY + Math.floor(rawHGrid * 0.22);
          const midY1 = Math.max(midY0, comp.rawMinY + Math.ceil(rawHGrid * 0.76) - 1);
          const midColHasFg = new Uint8Array(rawWGrid);
          let peakRowRuns = 0;
          let sumMidRowRuns = 0;
          let sampledMidRows = 0;
          let minRowRuns = Infinity;
          let maxMidRowRuns = 0;
          for (let gy = midY0; gy <= midY1; gy++) {
            const rowOff = gy * gridW;
            let runs = 0;
            let inRun = false;
            let longestRun = 0;
            let curRun = 0;
            for (let gx = comp.rawMinX; gx <= comp.rawMaxX; gx++) {
              if (rawFg[rowOff + gx]) {
                midColHasFg[gx - comp.rawMinX] = 1;
                curRun++;
                if (!inRun) {
                  runs++;
                  inRun = true;
                }
              } else {
                if (curRun > longestRun) longestRun = curRun;
                curRun = 0;
                inRun = false;
              }
            }
            if (curRun > longestRun) longestRun = curRun;
            if (runs > 0) {
              sampledMidRows++;
              sumMidRowRuns += runs;
              if (runs > peakRowRuns) peakRowRuns = runs;
              if (runs < minRowRuns) minRowRuns = runs;
              if (runs > maxMidRowRuns) maxMidRowRuns = runs;
              if (longestRun >= rawWGrid * 0.78) {
                sampledMidRows = -9999; // Solid horizontal frame/bar, not glyphs
                break;
              }
            }
          }
          let midColSlices = 0;
          let inMidSlice = false;
          for (let lx = 0; lx < rawWGrid; lx++) {
            if (midColHasFg[lx]) {
              if (!inMidSlice) {
                midColSlices++;
                inMidSlice = true;
              }
            } else {
              inMidSlice = false;
            }
          }
          const avgMidRuns = sampledMidRows > 0 ? sumMidRowRuns / sampledMidRows : 0;
          const runVariance = sampledMidRows > 0 ? maxMidRowRuns - minRowRuns : 0;
          const expectedMinGlyphRuns = Math.max(4, Math.floor(rawW / Math.max(10, rawH * 1.15)));
          const isBarcodeUniform = midColSlices >= 8 && runVariance <= 1 && interiorRatio >= 0.42;
          if (
            sampledMidRows > 0 &&
            !isBarcodeUniform &&
            ((colSlices >= 3 && activeColRatio < 0.84) ||
              (midColSlices >= 3 && peakRowRuns >= expectedMinGlyphRuns && avgMidRuns >= 3.2))
          ) {
            isOutlinedMonochromeGlyphLine = true;
          }
        } else if (
          rawW <= 48 &&
          rawH >= rawW * 1.6 &&
          rowSlices >= 3 &&
          colSlices <= 3 &&
          activeRowRatio < 0.84 &&
          rawBoxDensity >= 0.08
        ) {
          isOutlinedMonochromeGlyphLine = true;
        }
      }

      if (
        isTextMixedWireframe ||
        isHorizShxTextCluster ||
        isVertShxTextCluster ||
        isSparseCadWireframe ||
        isOutlinedMonochromeGlyphLine
      ) {
        continue;
      }
    }

    candidates.push({
      x: rawX,
      y: rawY,
      width: rawW,
      height: rawH,
      rawFgDensity: rawBoxDensity,
      chromaticDensity,
    });
  }

  // Cluster collinear raster dashes/dots (horizontal & vertical) into unified seg_line_* candidates
  if (rasterDashParts.length >= 2) {
    const usedPart = new Set<number>();
    const clusterRasterAxis = (axis: 'h' | 'v') => {
      const idxs: number[] = [];
      for (let i = 0; i < rasterDashParts.length; i++) {
        if (usedPart.has(i)) continue;
        const p = rasterDashParts[i];
        const isDot = Math.max(p.width, p.height) < 3.0;
        const aligns =
          isDot || (axis === 'h' ? p.width >= p.height * 1.15 : p.height >= p.width * 1.15);
        if (aligns) idxs.push(i);
      }
      if (idxs.length < 2) return;

      idxs.sort((a, b) => {
        const pa = rasterDashParts[a];
        const pb = rasterDashParts[b];
        const ma = axis === 'h' ? pa.y + pa.height * 0.5 : pa.x + pa.width * 0.5;
        const mb = axis === 'h' ? pb.y + pb.height * 0.5 : pb.x + pb.width * 0.5;
        if (Math.abs(ma - mb) > 1.8) return ma - mb;
        return axis === 'h' ? pa.x - pb.x : pa.y - pb.y;
      });

      for (let s = 0; s < idxs.length; s++) {
        const seedIdx = idxs[s];
        if (usedPart.has(seedIdx)) continue;
        const seed = rasterDashParts[seedIdx];
        const seedMid = axis === 'h' ? seed.y + seed.height * 0.5 : seed.x + seed.width * 0.5;
        const seedThick = axis === 'h' ? seed.height : seed.width;
        const track = [seedIdx];

        for (let t = s + 1; t < idxs.length; t++) {
          const ci = idxs[t];
          if (usedPart.has(ci)) continue;
          const cand = rasterDashParts[ci];
          const candMid = axis === 'h' ? cand.y + cand.height * 0.5 : cand.x + cand.width * 0.5;
          const candThick = axis === 'h' ? cand.height : cand.width;
          if (Math.abs(candMid - seedMid) <= 2.0 && Math.abs(candThick - seedThick) <= 2.5) {
            track.push(ci);
          }
        }
        if (track.length < 2) continue;
        track.sort((a, b) =>
          axis === 'h'
            ? rasterDashParts[a].x - rasterDashParts[b].x
            : rasterDashParts[a].y - rasterDashParts[b].y
        );

        let rStart = 0;
        while (rStart < track.length) {
          let rEnd = rStart;
          let prevEnd =
            axis === 'h'
              ? rasterDashParts[track[rStart]].x + rasterDashParts[track[rStart]].width
              : rasterDashParts[track[rStart]].y + rasterDashParts[track[rStart]].height;
          while (rEnd + 1 < track.length) {
            const nxt = rasterDashParts[track[rEnd + 1]];
            const nxtStart = axis === 'h' ? nxt.x : nxt.y;
            const nxtEnd = axis === 'h' ? nxt.x + nxt.width : nxt.y + nxt.height;
            if (nxtStart - prevEnd <= 12) {
              rEnd++;
              prevEnd = Math.max(prevEnd, nxtEnd);
            } else {
              break;
            }
          }
          const run = track.slice(rStart, rEnd + 1);
          rStart = rEnd + 1;
          if (run.length < 2) continue;

          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          let anyNonDot = false;
          let chromCount = 0;
          let sumDensity = 0;
          for (const ri of run) {
            const p = rasterDashParts[ri];
            if (Math.max(p.width, p.height) >= 3.0) anyNonDot = true;
            if (p.isChromatic) chromCount++;
            sumDensity += p.rawFgDensity;
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x + p.width > maxX) maxX = p.x + p.width;
            if (p.y + p.height > maxY) maxY = p.y + p.height;
          }
          if (!anyNonDot && run.length < 3) continue;

          const rw = maxX - minX;
          const rh = maxY - minY;
          const span = axis === 'h' ? rw : rh;
          const thin = axis === 'h' ? rh : rw;
          if (span < 18 || thin > 8 || span < thin * 4.0) continue;

          const ruleBox = { x: minX, y: minY, width: rw, height: rh };
          let ruleTextOverlap = 0;
          for (const tb of activeTextBlocks) {
            ruleTextOverlap += rectsOverlapArea(ruleBox, tb);
          }
          const ruleCoverRatio = Math.min(1, ruleTextOverlap / Math.max(1, rw * rh));
          if (ruleCoverRatio < 0.55 || chromCount / run.length >= 0.25) {
            for (const ri of run) usedPart.add(ri);
            lineCandidates.push({
              ...ruleBox,
              rawFgDensity: sumDensity / run.length,
              chromaticDensity: chromCount / run.length,
            });
          }
        }
      }
    };
    clusterRasterAxis('h');
    clusterRasterAxis('v');
  }

  // Merge tightly coupled / overlapping components
  let merged = [...candidates];
  let didMerge = true;
  let guard = 0;
  while (didMerge && guard++ < 12) {
    didMerge = false;
    const next: CandidateBox[] = [];
    const consumed = new Array<boolean>(merged.length).fill(false);

    for (let i = 0; i < merged.length; i++) {
      if (consumed[i]) continue;
      const cur = { ...merged[i] };
      consumed[i] = true;

      for (let j = i + 1; j < merged.length; j++) {
        if (consumed[j]) continue;
        if (shouldMergePageBoxes(cur, merged[j], 2.5)) {
          const uMinX = Math.min(cur.x, merged[j].x);
          const uMinY = Math.min(cur.y, merged[j].y);
          const uMaxX = Math.max(cur.x + cur.width, merged[j].x + merged[j].width);
          const uMaxY = Math.max(cur.y + cur.height, merged[j].y + merged[j].height);
          cur.x = Number(uMinX.toFixed(2));
          cur.y = Number(uMinY.toFixed(2));
          cur.width = Number((uMaxX - uMinX).toFixed(2));
          cur.height = Number((uMaxY - uMinY).toFixed(2));
          cur.rawFgDensity = Math.max(cur.rawFgDensity, merged[j].rawFgDensity);
          cur.chromaticDensity = Math.max(cur.chromaticDensity, merged[j].chromaticDensity);
          consumed[j] = true;
          didMerge = true;
        }
      }
      next.push(cur);
    }
    merged = next;
  }

  // Decide whether segmented boxes genuinely improve upon existingRegions
  const activeExisting = existingRegions.filter((r) => !r.isDeleted);
  const deletedExisting = existingRegions.filter((r) => r.isDeleted);
  const isStripShape = (r: { id?: string; width: number; height: number }) =>
    !r.id?.startsWith('line_') &&
    !r.id?.startsWith('seg_line_') &&
    ((r.width >= pageWidth * 0.75 && r.height <= pageHeight * 0.45) ||
      (r.height >= pageHeight * 0.75 && r.width <= pageWidth * 0.45));
  const hasMultipleStrips = activeExisting.filter(isStripShape).length >= 2;
  const isStripOrGiant = (r: { id?: string; width: number; height: number }) =>
    !r.id?.startsWith('line_') &&
    !r.id?.startsWith('seg_line_') &&
    ((r.width * r.height) / pageArea >= 0.4 ||
      (r.width >= pageWidth * 0.7 && r.height >= pageHeight * 0.7) ||
      (hasMultipleStrips && isStripShape(r)));
  const giantExisting = activeExisting.filter(isStripOrGiant);
  const smallExisting = activeExisting.filter((r) => !isStripOrGiant(r));

  const isSuppressedByDeleted = (box: Box, treatAsLine: boolean): boolean => {
    if (deletedExisting.length === 0) return false;
    const boxArea = Math.max(1, box.width * box.height);
    for (const del of deletedExisting) {
      const delRect = del.originalRect ?? del;
      const delArea = Math.max(1, delRect.width * delRect.height);
      const ov = rectsOverlapArea(box, delRect);
      const delIsGiant =
        delArea / pageArea >= 0.4 ||
        (delRect.width >= pageWidth * 0.7 && delRect.height >= pageHeight * 0.7);
      if (delIsGiant) {
        if (ov / boxArea >= 0.72) return true;
        continue;
      }
      const delIsThin =
        del.id.startsWith('line_') ||
        del.id.startsWith('seg_line_') ||
        Math.min(delRect.width, delRect.height) <= 10;
      if (treatAsLine || delIsThin) {
        if (ov / boxArea >= 0.45 && ov / delArea >= 0.45) return true;
        if (treatAsLine && delIsThin) {
          const cyDiff = Math.abs(box.y + box.height / 2 - (delRect.y + delRect.height / 2));
          const cxDiff = Math.abs(box.x + box.width / 2 - (delRect.x + delRect.width / 2));
          const ox = Math.max(
            0,
            Math.min(box.x + box.width, delRect.x + delRect.width) - Math.max(box.x, delRect.x)
          );
          const oy = Math.max(
            0,
            Math.min(box.y + box.height, delRect.y + delRect.height) - Math.max(box.y, delRect.y)
          );
          if (
            (box.width >= box.height &&
              cyDiff <= 3.5 &&
              ox >= Math.min(box.width, delRect.width) * 0.55) ||
            (box.height > box.width &&
              cxDiff <= 3.5 &&
              oy >= Math.min(box.height, delRect.height) * 0.55)
          ) {
            return true;
          }
        }
      } else if (ov / boxArea >= 0.55 && ov / delArea >= 0.55) {
        return true;
      }
    }
    return false;
  };

  // If page has a true single full-bleed photo (segmentation yields <= 1 region covering >= 82% of giant parent)
  // and not forcing replacement, preserve the crisp native XObject instead of losing stream-level editing.
  if (
    !forceReplaceExisting &&
    giantExisting.length === 1 &&
    smallExisting.length === 0 &&
    merged.length === 1 &&
    lineCandidates.length === 0
  ) {
    const giant = giantExisting[0];
    const ratio = (merged[0].width * merged[0].height) / Math.max(1, giant.width * giant.height);
    if (ratio >= 0.82) {
      return { regions: existingRegions, didSegment: false };
    }
  }

  // If a giant full-page scan contained ONLY recognized text (no real visual photos/illustrations or lines),
  // clear the monolithic full-page sheet box so the user doesn't select the whole paper sheet as 1 image.
  if (merged.length === 0 && lineCandidates.length === 0) {
    if (giantExisting.length > 0 && activeTextBlocks.length >= 2) {
      return { regions: [...smallExisting, ...deletedExisting], didSegment: true };
    }
    return { regions: existingRegions, didSegment: false };
  }

  // Keep small native XObjects, vector lines, and previously deleted entries intact
  const finalRegions: PdfImageRegion[] = [...smallExisting, ...deletedExisting];
  const cropSourceCanvas =
    textlessCanvas && textlessCanvas.width > 0 && textlessCanvas.height > 0
      ? textlessCanvas
      : sourceCanvas;
  const canvasScale = sourceCanvas.width / pageWidth;

  // Sort segmented components top-to-bottom, left-to-right for predictable numbering
  merged.sort((a, b) => (Math.abs(a.y - b.y) <= 14 ? a.x - b.x : a.y - b.y));

  for (const seg of merged) {
    if (isSuppressedByDeleted(seg, false)) continue;
    const segArea = Math.max(1, seg.width * seg.height);
    // Skip only if already represented cleanly by an existing small native XObject of comparable extent
    const alreadyCoveredByNative = smallExisting.some((nat) => {
      if (
        nat.id.startsWith('line_') ||
        nat.id.startsWith('seg_line_') ||
        Math.min(nat.width, nat.height) <= 10
      ) {
        return false;
      }
      const natArea = Math.max(1, nat.width * nat.height);
      const ov = rectsOverlapArea(seg, nat);
      return (
        (ov / segArea >= 0.68 && ov / natArea >= 0.55) ||
        (Boolean(nat.pdfObjId) && ov / segArea >= 0.78)
      );
    });
    if (alreadyCoveredByNative) continue;

    // Tighter padding for small icons/logos so neighboring graphics stay separated
    const padPt = Math.min(seg.width, seg.height) < 28 ? 0.6 : 1.1;
    const rx = Math.max(0, Number((seg.x - padPt).toFixed(2)));
    const ry = Math.max(0, Number((seg.y - padPt).toFixed(2)));
    const rw = Math.min(pageWidth - rx, Number((seg.width + padPt * 2).toFixed(2)));
    const rh = Math.min(pageHeight - ry, Number((seg.height + padPt * 2).toFixed(2)));
    const rect = { x: rx, y: ry, width: rw, height: rh };

    const hasValidTextlessCrop = Boolean(
      textlessCanvas && textlessCanvas.width > 0 && textlessCanvas.height > 0
    );
    const overlappingTextRects =
      !hasValidTextlessCrop && activeTextBlocks.length > 0
        ? activeTextBlocks
            .map((b) => b.maskRect)
            .filter((tr) => {
              const ix0 = Math.max(rect.x, tr.x);
              const iy0 = Math.max(rect.y, tr.y);
              const ix1 = Math.min(rect.x + rect.width, tr.x + tr.width);
              const iy1 = Math.min(rect.y + rect.height, tr.y + tr.height);
              return ix1 > ix0 + 0.5 && iy1 > iy0 + 0.5;
            })
        : [];

    let cleanCropSrc = cropSourceCanvas;
    let tempCleanCanvas: HTMLCanvasElement | null = null;
    if (overlappingTextRects.length > 0 && typeof document !== 'undefined') {
      tempCleanCanvas = document.createElement('canvas');
      tempCleanCanvas.width = cropSourceCanvas.width;
      tempCleanCanvas.height = cropSourceCanvas.height;
      const tCtx = tempCleanCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(cropSourceCanvas, 0, 0);
        for (const tr of overlappingTextRects) {
          const patchErase = createImageRegionErasePatchCanvas(
            cropSourceCanvas,
            tr,
            canvasScale,
            overlappingTextRects.filter((other) => other !== tr)
          );
          if (patchErase) {
            tCtx.drawImage(
              patchErase.canvas,
              patchErase.editorRect.x * canvasScale,
              patchErase.editorRect.y * canvasScale,
              patchErase.editorRect.width * canvasScale,
              patchErase.editorRect.height * canvasScale
            );
            patchErase.canvas.width = 0;
            patchErase.canvas.height = 0;
          }
        }
        cleanCropSrc = tempCleanCanvas;
      }
    }

    const imageDataUrl =
      buildCutoutImageDataUrlFromCanvas(cleanCropSrc, rect, canvasScale) ??
      cropCanvasRegionToDataUrl(cleanCropSrc, rect, canvasScale);
    const backgroundColor = sampleMedianBorderBackground(
      cleanCropSrc,
      rect,
      canvasScale,
      activeTextBlocks.map((b) => b.maskRect)
    );
    if (tempCleanCanvas) {
      tempCleanCanvas.width = 0;
      tempCleanCanvas.height = 0;
    }

    finalRegions.push({
      id: generateId('seg'),
      x: rx,
      y: ry,
      width: rw,
      height: rh,
      kind: 'segmented',
      isSegmentedSubImage: true,
      originalRect: { ...rect },
      pixelWidth: Math.max(1, Math.round(rw * canvasScale)),
      pixelHeight: Math.max(1, Math.round(rh * canvasScale)),
      imageDataUrl,
      extraRotation: 0,
      backgroundColor,
      isModified: false,
      isDeleted: false,
    });
  }

  // Emit thin raster lines/rules not already covered by native lines/XObjects or segmented images
  const cappedRasterLines =
    lineCandidates.length > 60
      ? [...lineCandidates]
          .sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height))
          .slice(0, 60)
      : lineCandidates;
  cappedRasterLines.sort((a, b) => (Math.abs(a.y - b.y) <= 10 ? a.x - b.x : a.y - b.y));

  for (const line of cappedRasterLines) {
    if (isSuppressedByDeleted(line, true)) continue;
    const lineArea = Math.max(1, line.width * line.height);
    const alreadyCovered = finalRegions.some((reg) => {
      if (reg.isDeleted) return false;
      const ov = rectsOverlapArea(line, reg);
      if (ov / lineArea >= 0.45 || ov / Math.max(1, reg.width * reg.height) >= 0.65) {
        return true;
      }
      // Match thin nearby native vector line on the same axis
      const regMin = Math.min(reg.width, reg.height);
      if (regMin <= 10) {
        const cyDiff = Math.abs(line.y + line.height / 2 - (reg.y + reg.height / 2));
        const cxDiff = Math.abs(line.x + line.width / 2 - (reg.x + reg.width / 2));
        const ox = Math.max(0, Math.min(line.x + line.width, reg.x + reg.width) - Math.max(line.x, reg.x));
        const oy = Math.max(0, Math.min(line.y + line.height, reg.y + reg.height) - Math.max(line.y, reg.y));
        if (
          (line.width >= line.height && cyDiff <= 3.5 && ox >= Math.min(line.width, reg.width) * 0.55) ||
          (line.height > line.width && cxDiff <= 3.5 && oy >= Math.min(line.height, reg.height) * 0.55)
        ) {
          return true;
        }
      }
      return false;
    });
    if (alreadyCovered) continue;

    const padPt = 0.45;
    const rx = Math.max(0, Number((line.x - padPt).toFixed(2)));
    const ry = Math.max(0, Number((line.y - padPt).toFixed(2)));
    const rw = Math.min(pageWidth - rx, Number((line.width + padPt * 2).toFixed(2)));
    const rh = Math.min(pageHeight - ry, Number((line.height + padPt * 2).toFixed(2)));
    const rect = { x: rx, y: ry, width: rw, height: rh };

    const imageDataUrl = cropCanvasRegionToDataUrl(cropSourceCanvas, rect, canvasScale);
    const backgroundColor = sampleMedianBorderBackground(
      cropSourceCanvas,
      rect,
      canvasScale,
      activeTextBlocks.map((b) => b.maskRect)
    );

    finalRegions.push({
      id: generateId('seg_line'),
      x: rx,
      y: ry,
      width: rw,
      height: rh,
      kind: 'segmented',
      isSegmentedSubImage: true,
      originalRect: { ...rect },
      pixelWidth: Math.max(1, Math.round(rw * canvasScale)),
      pixelHeight: Math.max(1, Math.round(rh * canvasScale)),
      imageDataUrl,
      extraRotation: 0,
      backgroundColor,
      isModified: false,
      isDeleted: false,
    });
  }

  return {
    regions: finalRegions.length > 0 ? finalRegions : existingRegions,
    didSegment: finalRegions.length > 0,
  };
}

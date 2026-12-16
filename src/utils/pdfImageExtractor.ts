import * as pdfjsLib from 'pdfjs-dist';
import type { PdfImageRegion, PdfPageModel, TextBlock } from '../types/pdf';
import { renderDeferredVectorLineDataUrl } from './pdfLoader';

interface PdfJsImageLike {
  width?: number;
  height?: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
  bitmap?: ImageBitmap | HTMLCanvasElement | HTMLImageElement;
}

const MAX_EXTRACTED_IMAGE_DIM = 2200;

const htmlImageCache = new Map<string, HTMLImageElement>();
const dirtyFallbackImageIds = new Set<string>();
const ALPHA_GRID_SIZE = 24;
const imageAlphaGridCache = new Map<string, Uint8Array>();

export function hasDirtyFallbackImages(images: PdfImageRegion[] | undefined): boolean {
  if (!images || images.length === 0) return false;
  return images.some((img) => !img.isDeleted && dirtyFallbackImageIds.has(img.id));
}

export function clearDirtyFallbackTracking(): void {
  dirtyFallbackImageIds.clear();
}

function getOrBuildAlphaGrid(imgEl: HTMLImageElement, cacheKey: string): Uint8Array | null {
  const cached = imageAlphaGridCache.get(cacheKey);
  if (cached) return cached;
  if (typeof document === 'undefined' || !imgEl.complete || imgEl.naturalWidth <= 0) {
    return null;
  }

  const probe = document.createElement('canvas');
  probe.width = ALPHA_GRID_SIZE;
  probe.height = ALPHA_GRID_SIZE;
  const pCtx = probe.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return null;

  try {
    pCtx.clearRect(0, 0, ALPHA_GRID_SIZE, ALPHA_GRID_SIZE);
    pCtx.drawImage(imgEl, 0, 0, ALPHA_GRID_SIZE, ALPHA_GRID_SIZE);
    const data = pCtx.getImageData(0, 0, ALPHA_GRID_SIZE, ALPHA_GRID_SIZE).data;
    const grid = new Uint8Array(ALPHA_GRID_SIZE * ALPHA_GRID_SIZE);
    for (let i = 0; i < grid.length; i++) {
      grid[i] = data[i * 4 + 3];
    }
    imageAlphaGridCache.set(cacheKey, grid);
    if (imageAlphaGridCache.size > 160) {
      const firstKey = imageAlphaGridCache.keys().next().value;
      if (firstKey) imageAlphaGridCache.delete(firstKey);
    }
    return grid;
  } catch {
    return null;
  } finally {
    probe.width = 0;
    probe.height = 0;
  }
}

/**
 * Checks whether an image region is visually opaque over a given page rect
 * so buried background text behind solid/scanned images is never accidentally uncovered.
 */
export function isImageRegionOpaqueAtRect(
  img: PdfImageRegion,
  rect: { x: number; y: number; width: number; height: number }
): boolean {
  if (img.isDeleted || img.kind === 'mask') return false;
  const orig = img.originalRect ?? {
    x: img.x,
    y: img.y,
    width: img.width,
    height: img.height,
  };
  if (orig.width <= 0 || orig.height <= 0) return false;

  const ix0 = Math.max(orig.x, rect.x);
  const iy0 = Math.max(orig.y, rect.y);
  const ix1 = Math.min(orig.x + orig.width, rect.x + rect.width);
  const iy1 = Math.min(orig.y + orig.height, rect.y + rect.height);
  if (ix1 <= ix0 || iy1 <= iy0) return false;

  const dataUrl = img.imageDataUrl;
  if (!dataUrl) {
    return true;
  }
  const lowerHeader = dataUrl.slice(0, 32).toLowerCase();
  if (lowerHeader.includes('image/jpeg') || lowerHeader.includes('image/jpg')) {
    return true;
  }

  const el = getCachedImageElement(dataUrl);
  if (!el) return true;
  const grid = getOrBuildAlphaGrid(el, dataUrl);
  if (!grid) return true;

  const u0 = Math.max(0, Math.min(1, (ix0 - orig.x) / orig.width));
  const v0 = Math.max(0, Math.min(1, (iy0 - orig.y) / orig.height));
  const u1 = Math.max(u0, Math.min(1, (ix1 - orig.x) / orig.width));
  const v1 = Math.max(v0, Math.min(1, (iy1 - orig.y) / orig.height));

  const gx0 = Math.max(0, Math.min(ALPHA_GRID_SIZE - 1, Math.floor(u0 * ALPHA_GRID_SIZE)));
  const gy0 = Math.max(0, Math.min(ALPHA_GRID_SIZE - 1, Math.floor(v0 * ALPHA_GRID_SIZE)));
  const gx1 = Math.max(gx0, Math.min(ALPHA_GRID_SIZE - 1, Math.ceil(u1 * ALPHA_GRID_SIZE) - 1));
  const gy1 = Math.max(gy0, Math.min(ALPHA_GRID_SIZE - 1, Math.ceil(v1 * ALPHA_GRID_SIZE) - 1));

  let total = 0;
  let opaque = 0;
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      total++;
      if (grid[gy * ALPHA_GRID_SIZE + gx] >= 210) opaque++;
    }
  }
  return total === 0 ? true : opaque / total >= 0.58;
}

export function getCachedImageElement(
  dataUrl: string,
  onLoaded?: () => void
): HTMLImageElement | null {
  if (!dataUrl || typeof Image === 'undefined') return null;
  const cached = htmlImageCache.get(dataUrl);
  if (cached) {
    if (cached.complete && cached.naturalWidth > 0) {
      return cached;
    }
    if (onLoaded) {
      cached.addEventListener('load', onLoaded, { once: true });
    }
    return null;
  }

  const img = new Image();
  if (onLoaded) {
    img.addEventListener('load', onLoaded, { once: true });
  }
  img.src = dataUrl;
  htmlImageCache.set(dataUrl, img);

  if (htmlImageCache.size > 160) {
    const firstKey = htmlImageCache.keys().next().value;
    if (firstKey) htmlImageCache.delete(firstKey);
  }

  return img.complete && img.naturalWidth > 0 ? img : null;
}

export async function ensureImageDataUrlsLoaded(
  images: PdfImageRegion[] | undefined
): Promise<Map<string, HTMLImageElement>> {
  const result = new Map<string, HTMLImageElement>();
  if (!images || images.length === 0 || typeof Image === 'undefined') return result;

  await Promise.all(
    images.map(async (imgRegion) => {
      if (imgRegion.isDeleted || !imgRegion.isModified || !imgRegion.imageDataUrl) return;
      const existing = getCachedImageElement(imgRegion.imageDataUrl);
      if (existing) {
        result.set(imgRegion.id, existing);
        return;
      }
      await new Promise<void>((resolve) => {
        const el = new Image();
        el.onload = () => {
          htmlImageCache.set(imgRegion.imageDataUrl!, el);
          result.set(imgRegion.id, el);
          resolve();
        };
        el.onerror = () => resolve();
        el.src = imgRegion.imageDataUrl!;
      });
    })
  );

  return result;
}

/**
 * Converts a PDF.js image object (ImageBitmap or RGBA/RGB/1bpp pixel buffer) into an HTMLCanvasElement.
 */
export function pdfJsImageDataToCanvas(raw: unknown): HTMLCanvasElement | null {
  if (!raw || typeof raw !== 'object' || typeof document === 'undefined') return null;
  const imgData = raw as PdfJsImageLike;
  const width = Math.round(imgData.width ?? 0);
  const height = Math.round(imgData.height ?? 0);
  if (width <= 0 || height <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (imgData.bitmap) {
    try {
      ctx.drawImage(imgData.bitmap, 0, 0, width, height);
      return canvas;
    } catch {
      canvas.width = 0;
      canvas.height = 0;
      return null;
    }
  }

  const src = imgData.data;
  if (!src || src.length === 0) {
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }

  const out = ctx.createImageData(width, height);
  const dest = out.data;
  const kind = imgData.kind ?? pdfjsLib.ImageKind.RGBA_32BPP;

  if (kind === pdfjsLib.ImageKind.RGBA_32BPP) {
    const limit = Math.min(dest.length, src.length);
    dest.set(src.subarray(0, limit));
    ctx.putImageData(out, 0, 0);
    return canvas;
  }

  if (kind === pdfjsLib.ImageKind.RGB_24BPP) {
    const totalPixels = Math.min(width * height, Math.floor(src.length / 3));
    for (let i = 0, s = 0, d = 0; i < totalPixels; i++, s += 3, d += 4) {
      dest[d] = src[s];
      dest[d + 1] = src[s + 1];
      dest[d + 2] = src[s + 2];
      dest[d + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return canvas;
  }

  if (kind === pdfjsLib.ImageKind.GRAYSCALE_1BPP) {
    const bytesPerRow = Math.ceil(width / 8);
    let srcIdx = 0;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const byteOffset = srcIdx + (x >> 3);
        if (byteOffset >= src.length) break;
        const bit = (src[byteOffset] >> (7 - (x & 7))) & 1;
        const val = bit ? 255 : 0;
        const pIdx = rowOffset + x * 4;
        dest[pIdx] = val;
        dest[pIdx + 1] = val;
        dest[pIdx + 2] = val;
        dest[pIdx + 3] = 255;
      }
      srcIdx += bytesPerRow;
    }
    ctx.putImageData(out, 0, 0);
    return canvas;
  }

  canvas.width = 0;
  canvas.height = 0;
  return null;
}

function unrotateRectToBaseOrientation(
  rect: { x: number; y: number; width: number; height: number },
  pageWidth: number,
  pageHeight: number,
  extraRotation: number
): { x: number; y: number; width: number; height: number } {
  const rot = ((Math.round(extraRotation) % 360) + 360) % 360;
  if (rot === 90) {
    return {
      x: rect.y,
      y: pageWidth - (rect.x + rect.width),
      width: rect.height,
      height: rect.width,
    };
  }
  if (rot === 180) {
    return {
      x: pageWidth - (rect.x + rect.width),
      y: pageHeight - (rect.y + rect.height),
      width: rect.width,
      height: rect.height,
    };
  }
  if (rot === 270) {
    return {
      x: pageHeight - (rect.y + rect.height),
      y: rect.x,
      width: rect.height,
      height: rect.width,
    };
  }
  return rect;
}

/**
 * Renders a decoded raw image canvas into the exact viewport*CTM orientation within origRect
 * and exports a crisp transparent-capable PNG DataURL (baking optional page extraRotation).
 */
export function renderOrientedPdfImageToDataUrl(
  rawCanvas: HTMLCanvasElement,
  transformMatrix: [number, number, number, number, number, number],
  origRect: { x: number; y: number; width: number; height: number },
  pageExtraRotation = 0
): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const pw = rawCanvas.width;
  const ph = rawCanvas.height;
  if (pw <= 0 || ph <= 0 || origRect.width <= 0 || origRect.height <= 0) return undefined;

  const [a, b, c, d, e, f] = transformMatrix;
  const desiredLong = Math.min(
    MAX_EXTRACTED_IMAGE_DIM,
    Math.max(pw, ph, Math.round(Math.max(origRect.width, origRect.height) * 2.5))
  );
  const aspect = origRect.width / Math.max(0.1, origRect.height);
  const outW = Math.max(
    4,
    aspect >= 1 ? desiredLong : Math.round(desiredLong * aspect)
  );
  const outH = Math.max(
    4,
    aspect >= 1 ? Math.round(desiredLong / aspect) : desiredLong
  );

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    return undefined;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const sx = outW / origRect.width;
  const sy = outH / origRect.height;

  ctx.setTransform(
    (a / pw) * sx,
    (b / pw) * sy,
    (-c / ph) * sx,
    (-d / ph) * sy,
    (c + e - origRect.x) * sx,
    (d + f - origRect.y) * sy
  );
  ctx.drawImage(rawCanvas, 0, 0, pw, ph);

  const normRot = ((Math.round(pageExtraRotation) % 360) + 360) % 360;
  if (normRot === 0) {
    try {
      return outCanvas.toDataURL('image/png');
    } catch {
      return undefined;
    } finally {
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  }

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = normRot === 90 || normRot === 270 ? outH : outW;
  rotCanvas.height = normRot === 90 || normRot === 270 ? outW : outH;
  const rCtx = rotCanvas.getContext('2d');
  if (!rCtx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    rotCanvas.width = 0;
    rotCanvas.height = 0;
    return undefined;
  }

  rCtx.imageSmoothingEnabled = true;
  rCtx.imageSmoothingQuality = 'high';
  rCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rCtx.rotate((normRot * Math.PI) / 180);
  rCtx.drawImage(outCanvas, -outW / 2, -outH / 2, outW, outH);

  try {
    return rotCanvas.toDataURL('image/png');
  } catch {
    return undefined;
  } finally {
    outCanvas.width = 0;
    outCanvas.height = 0;
    rotCanvas.width = 0;
    rotCanvas.height = 0;
  }
}

export function cropCanvasRegionToDataUrl(
  sourceCanvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number
): string | undefined {
  if (typeof document === 'undefined' || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
    return undefined;
  }

  const sx = Math.max(0, Math.floor(rect.x * scale));
  const sy = Math.max(0, Math.floor(rect.y * scale));
  const ex = Math.min(sourceCanvas.width, Math.ceil((rect.x + rect.width) * scale));
  const ey = Math.min(sourceCanvas.height, Math.ceil((rect.y + rect.height) * scale));
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw <= 1 || sh <= 1) return undefined;

  const outScale = Math.min(1, MAX_EXTRACTED_IMAGE_DIM / Math.max(sw, sh));
  const outW = Math.max(2, Math.round(sw * outScale));
  const outH = Math.max(2, Math.round(sh * outScale));

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) {
    out.width = 0;
    out.height = 0;
    return undefined;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

  try {
    return out.toDataURL('image/png');
  } catch {
    return undefined;
  } finally {
    out.width = 0;
    out.height = 0;
  }
}

export function sampleMedianBorderBackground(
  canvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number,
  excludeRects?: Array<{ x: number; y: number; width: number; height: number }>
): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return '#ffffff';

  const pad = Math.max(2, Math.round(3.5 * scale));
  const x0 = Math.max(0, Math.floor(rect.x * scale) - pad);
  const y0 = Math.max(0, Math.floor(rect.y * scale) - pad);
  const x1 = Math.min(canvas.width, Math.ceil((rect.x + rect.width) * scale) + pad);
  const y1 = Math.min(canvas.height, Math.ceil((rect.y + rect.height) * scale) + pad);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);

  const innerL = Math.max(0, Math.floor(rect.x * scale) - x0);
  const innerT = Math.max(0, Math.floor(rect.y * scale) - y0);
  const innerR = Math.min(w, Math.ceil((rect.x + rect.width) * scale) - x0);
  const innerB = Math.min(h, Math.ceil((rect.y + rect.height) * scale) - y0);

  const scaledExclude =
    excludeRects && excludeRects.length > 0
      ? excludeRects
          .map((er) => ({
            l: Math.floor(er.x * scale) - x0 - 1,
            t: Math.floor(er.y * scale) - y0 - 1,
            r: Math.ceil((er.x + er.width) * scale) - x0 + 1,
            b: Math.ceil((er.y + er.height) * scale) - y0 + 1,
          }))
          .filter((er) => er.r > 0 && er.l < w && er.b > 0 && er.t < h)
      : null;

  const img = ctx.getImageData(x0, y0, w, h).data;
  const bins = new Map<string, Array<[number, number, number]>>();
  const stepX = Math.max(1, Math.floor(w / 32));
  const stepY = Math.max(1, Math.floor(h / 32));

  for (let py = 0; py < h; py += stepY) {
    for (let px = 0; px < w; px += stepX) {
      if (px >= innerL && px < innerR && py >= innerT && py < innerB) continue;
      if (
        scaledExclude &&
        scaledExclude.some((er) => px >= er.l && px < er.r && py >= er.t && py < er.b)
      ) {
        continue;
      }
      const idx = (py * w + px) * 4;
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

export interface HydratedImagePatch {
  imageDataUrl?: string;
  backgroundColor?: string;
  resetExtraRotation?: boolean;
  pixelWidth?: number;
  pixelHeight?: number;
}

/**
 * Extracts missing clean image DataURLs and background colors for all recognized images on a PDF page.
 * Prefers PDF.js decoded page.objs / commonObjs (zero overlapping text), with high-res textless/source canvas fallback
 * and automatic upgrade once a textlessCanvas becomes available.
 */
export function extractMissingPageImages(
  pdfPage: pdfjsLib.PDFPageProxy | null,
  pageModel: PdfPageModel,
  sourceCanvas: HTMLCanvasElement,
  scale: number,
  textlessCanvas?: HTMLCanvasElement | null,
  options?: {
    textBlocks?: TextBlock[];
    allowRefreshDirtyFallback?: boolean;
  }
): Record<string, HydratedImagePatch> | null {
  const images = pageModel.images;
  if (!images || images.length === 0) return null;

  const hasValidTextless = Boolean(
    textlessCanvas &&
      textlessCanvas.width === sourceCanvas.width &&
      textlessCanvas.height === sourceCanvas.height
  );
  const allowRefreshDirty = options?.allowRefreshDirtyFallback !== false;
  const activeTextRects = (options?.textBlocks ?? pageModel.blocks)
    .filter((b) => !b.isDeleted && !(b.originalText === '' && b.text === ''))
    .map((b) => b.maskRect);

  let updates: Record<string, HydratedImagePatch> | null = null;

  for (const img of images) {
    if (img.isDeleted) continue;
    const isDirtyFallback = dirtyFallbackImageIds.has(img.id);
    const shouldRefreshWithTextless =
      allowRefreshDirty && hasValidTextless && isDirtyFallback && Boolean(img.imageDataUrl);
    const needsUrl = !img.imageDataUrl || shouldRefreshWithTextless;
    const needsBg = !img.backgroundColor;
    if (!needsUrl && !needsBg) continue;

    const patch: HydratedImagePatch = {};
    const origRect = img.originalRect ?? {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
    };

    if (needsUrl) {
      let extractedUrl: string | undefined;
      let resetExtraRotation = false;

      if (img.id.startsWith('line_')) {
        const deferred = renderDeferredVectorLineDataUrl(img.id);
        if (deferred?.imageDataUrl) {
          extractedUrl = deferred.imageDataUrl;
          if (deferred.pixelWidth > 0) patch.pixelWidth = deferred.pixelWidth;
          if (deferred.pixelHeight > 0) patch.pixelHeight = deferred.pixelHeight;
          dirtyFallbackImageIds.delete(img.id);
        }
      }

      if (!extractedUrl && img.pdfObjId && pdfPage && img.transformMatrix) {
        try {
          const objData = pdfPage.objs?.has(img.pdfObjId)
            ? pdfPage.objs.get(img.pdfObjId)
            : pdfPage.commonObjs?.has(img.pdfObjId)
              ? pdfPage.commonObjs.get(img.pdfObjId)
              : null;
          const rawCanvas = objData ? pdfJsImageDataToCanvas(objData) : null;
          if (rawCanvas) {
            try {
              const pageExtraRot = (((pageModel.extraRotation ?? 0) % 360) + 360) % 360;
              const unrotOrigRect = unrotateRectToBaseOrientation(
                origRect,
                pageModel.width,
                pageModel.height,
                pageExtraRot
              );
              extractedUrl = renderOrientedPdfImageToDataUrl(
                rawCanvas,
                img.transformMatrix,
                unrotOrigRect,
                pageExtraRot
              );
              if (extractedUrl) {
                resetExtraRotation = true;
                dirtyFallbackImageIds.delete(img.id);
              }
            } finally {
              rawCanvas.width = 0;
              rawCanvas.height = 0;
            }
          }
        } catch {
          extractedUrl = undefined;
        }
      }

      if (!extractedUrl) {
        const cropSrc = hasValidTextless && textlessCanvas ? textlessCanvas : sourceCanvas;
        extractedUrl = cropCanvasRegionToDataUrl(cropSrc, origRect, scale);
        if (extractedUrl) {
          resetExtraRotation = true;
          if (hasValidTextless || !pageModel.hasNativeText) {
            dirtyFallbackImageIds.delete(img.id);
          } else {
            dirtyFallbackImageIds.add(img.id);
          }
        }
      }

      if (extractedUrl) {
        patch.imageDataUrl = extractedUrl;
        if (resetExtraRotation) {
          patch.resetExtraRotation = true;
        }
      }
    }

    if (needsBg && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
      const bgSource = hasValidTextless && textlessCanvas ? textlessCanvas : sourceCanvas;
      patch.backgroundColor = sampleMedianBorderBackground(
        bgSource,
        origRect,
        scale,
        hasValidTextless ? undefined : activeTextRects
      );
    }

    if (patch.imageDataUrl || patch.backgroundColor) {
      if (!updates) updates = {};
      updates[img.id] = patch;
    }
  }

  return updates;
}

function median3(a: number, b: number, c: number): number {
  if (a > b) {
    if (b > c) return b;
    return a > c ? c : a;
  }
  if (a > c) return a;
  return b > c ? c : b;
}

/**
 * Checks whether the border pixels immediately surrounding a rect vary meaningfully
 * (e.g. photo, gradient, shaded split) vs a uniform solid background.
 */
export function hasNonUniformBorderAroundRect(
  sourceCanvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number
): boolean {
  if (!sourceCanvas || sourceCanvas.width <= 0 || sourceCanvas.height <= 0 || scale <= 0) {
    return false;
  }
  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return false;

  const isHoriz = rect.width >= rect.height;
  const padLong = 0.35 * scale;
  const padThin = 0.65 * scale;
  const px0 = Math.max(0, Math.floor(rect.x * scale - (isHoriz ? padLong : padThin)));
  const py0 = Math.max(0, Math.floor(rect.y * scale - (isHoriz ? padThin : padLong)));
  const px1 = Math.min(
    sourceCanvas.width,
    Math.ceil((rect.x + rect.width) * scale + (isHoriz ? padLong : padThin))
  );
  const py1 = Math.min(
    sourceCanvas.height,
    Math.ceil((rect.y + rect.height) * scale + (isHoriz ? padThin : padLong))
  );
  if (px1 <= px0 || py1 <= py0) return false;

  const margin = 3;
  const rx0 = Math.max(0, px0 - margin);
  const ry0 = Math.max(0, py0 - margin);
  const rx1 = Math.min(sourceCanvas.width, px1 + margin);
  const ry1 = Math.min(sourceCanvas.height, py1 + margin);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw <= 0 || rh <= 0) return false;

  let data: Uint8ClampedArray;
  try {
    data = sCtx.getImageData(rx0, ry0, rw, rh).data;
  } catch {
    return false;
  }

  let minR = 255, minG = 255, minB = 255;
  let maxR = 0, maxG = 0, maxB = 0;
  let count = 0;

  const sampleBorder = (gx: number, gy: number) => {
    const lx = gx - rx0;
    const ly = gy - ry0;
    if (lx < 0 || lx >= rw || ly < 0 || ly >= rh) return;
    const idx = (ly * rw + lx) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (g < minG) minG = g;
    if (g > maxG) maxG = g;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
    count++;
  };

  if (isHoriz) {
    const step = Math.max(1, Math.floor((px1 - px0) / 24));
    for (let x = px0; x < px1; x += step) {
      if (py0 - 2 >= 0) sampleBorder(x, py0 - 2);
      if (py1 + 1 < sourceCanvas.height) sampleBorder(x, py1 + 1);
    }
  } else {
    const step = Math.max(1, Math.floor((py1 - py0) / 24));
    for (let y = py0; y < py1; y += step) {
      if (px0 - 2 >= 0) sampleBorder(px0 - 2, y);
      if (px1 + 1 < sourceCanvas.width) sampleBorder(px1 + 1, y);
    }
  }

  if (count < 2) return false;
  const spread = Math.max(maxR - minR, maxG - minG, maxB - minB);
  return spread > 14;
}

/**
 * Generates an anti-aliased directional-interpolated patch canvas erasing a thin
 * horizontal or vertical line/dash using clean border pixels on each column/row.
 */
export function createThinRuleErasePatchCanvas(
  sourceCanvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number
): {
  canvas: HTMLCanvasElement;
  editorRect: { x: number; y: number; width: number; height: number };
} | null {
  if (!sourceCanvas || sourceCanvas.width <= 0 || sourceCanvas.height <= 0 || scale <= 0) {
    return null;
  }
  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;

  const isHoriz = rect.width >= rect.height;
  const padLong = 0.35 * scale;
  const padThin = 0.65 * scale;
  const px0 = Math.max(0, Math.floor(rect.x * scale - (isHoriz ? padLong : padThin)));
  const py0 = Math.max(0, Math.floor(rect.y * scale - (isHoriz ? padThin : padLong)));
  const px1 = Math.min(
    sourceCanvas.width,
    Math.ceil((rect.x + rect.width) * scale + (isHoriz ? padLong : padThin))
  );
  const py1 = Math.min(
    sourceCanvas.height,
    Math.ceil((rect.y + rect.height) * scale + (isHoriz ? padThin : padLong))
  );
  const pw = px1 - px0;
  const ph = py1 - py0;
  if (pw <= 0 || ph <= 0) return null;

  const borderDepth = 3;
  const rx0 = Math.max(0, px0 - (isHoriz ? 0 : borderDepth));
  const ry0 = Math.max(0, py0 - (isHoriz ? borderDepth : 0));
  const rx1 = Math.min(sourceCanvas.width, px1 + (isHoriz ? 0 : borderDepth));
  const ry1 = Math.min(sourceCanvas.height, py1 + (isHoriz ? borderDepth : 0));
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw <= 0 || rh <= 0) return null;

  let srcData: Uint8ClampedArray;
  try {
    srcData = sCtx.getImageData(rx0, ry0, rw, rh).data;
  } catch {
    return null;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = pw;
  outCanvas.height = ph;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    return null;
  }

  const outImg = oCtx.createImageData(pw, ph);
  const out = outImg.data;

  const getRgb = (gx: number, gy: number): [number, number, number] => {
    const cx = Math.max(rx0, Math.min(rx1 - 1, gx)) - rx0;
    const cy = Math.max(ry0, Math.min(ry1 - 1, gy)) - ry0;
    const idx = (cy * rw + cx) * 4;
    return [srcData[idx], srcData[idx + 1], srcData[idx + 2]];
  };

  if (isHoriz) {
    const hasTop = py0 > 0;
    const hasBot = py1 < sourceCanvas.height;
    for (let x = 0; x < pw; x++) {
      const gx = px0 + x;
      let tR = 255, tG = 255, tB = 255;
      let bR = 255, bG = 255, bB = 255;

      if (hasTop) {
        const p1 = getRgb(gx, py0 - 1);
        const p2 = getRgb(gx, py0 - 2);
        const p3 = getRgb(gx, py0 - 3);
        tR = median3(p1[0], p2[0], p3[0]);
        tG = median3(p1[1], p2[1], p3[1]);
        tB = median3(p1[2], p2[2], p3[2]);
      }
      if (hasBot) {
        const p1 = getRgb(gx, py1);
        const p2 = getRgb(gx, py1 + 1);
        const p3 = getRgb(gx, py1 + 2);
        bR = median3(p1[0], p2[0], p3[0]);
        bG = median3(p1[1], p2[1], p3[1]);
        bB = median3(p1[2], p2[2], p3[2]);
      }
      if (!hasTop && hasBot) {
        tR = bR; tG = bG; tB = bB;
      } else if (hasTop && !hasBot) {
        bR = tR; bG = tG; bB = tB;
      }

      for (let y = 0; y < ph; y++) {
        const t = (y + 0.5) / ph;
        const oIdx = (y * pw + x) * 4;
        out[oIdx] = Math.round(tR * (1 - t) + bR * t);
        out[oIdx + 1] = Math.round(tG * (1 - t) + bG * t);
        out[oIdx + 2] = Math.round(tB * (1 - t) + bB * t);
        out[oIdx + 3] = 255;
      }
    }
  } else {
    const hasLeft = px0 > 0;
    const hasRight = px1 < sourceCanvas.width;
    for (let y = 0; y < ph; y++) {
      const gy = py0 + y;
      let lR = 255, lG = 255, lB = 255;
      let rR = 255, rG = 255, rB = 255;

      if (hasLeft) {
        const p1 = getRgb(px0 - 1, gy);
        const p2 = getRgb(px0 - 2, gy);
        const p3 = getRgb(px0 - 3, gy);
        lR = median3(p1[0], p2[0], p3[0]);
        lG = median3(p1[1], p2[1], p3[1]);
        lB = median3(p1[2], p2[2], p3[2]);
      }
      if (hasRight) {
        const p1 = getRgb(px1, gy);
        const p2 = getRgb(px1 + 1, gy);
        const p3 = getRgb(px1 + 2, gy);
        rR = median3(p1[0], p2[0], p3[0]);
        rG = median3(p1[1], p2[1], p3[1]);
        rB = median3(p1[2], p2[2], p3[2]);
      }
      if (!hasLeft && hasRight) {
        lR = rR; lG = rG; lB = rB;
      } else if (hasLeft && !hasRight) {
        rR = lR; rG = lG; rB = lB;
      }

      for (let x = 0; x < pw; x++) {
        const t = (x + 0.5) / pw;
        const oIdx = (y * pw + x) * 4;
        out[oIdx] = Math.round(lR * (1 - t) + rR * t);
        out[oIdx + 1] = Math.round(lG * (1 - t) + rG * t);
        out[oIdx + 2] = Math.round(lB * (1 - t) + rB * t);
        out[oIdx + 3] = 255;
      }
    }
  }

  oCtx.putImageData(outImg, 0, 0);
  return {
    canvas: outCanvas,
    editorRect: {
      x: px0 / scale,
      y: py0 / scale,
      width: pw / scale,
      height: ph / scale,
    },
  };
}

/**
 * Draws a single image element inside rect respecting extra 90deg CW rotation steps.
 */
function drawRotatedImage(
  ctx: CanvasRenderingContext2D,
  imgEl: HTMLImageElement | HTMLCanvasElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  extraRotationDeg = 0
) {
  const rot = ((Math.round(extraRotationDeg) % 360) + 360) % 360;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (rot === 0) {
    ctx.drawImage(imgEl, dx, dy, dw, dh);
  } else {
    const cx = dx + dw / 2;
    const cy = dy + dh / 2;
    ctx.translate(cx, cy);
    ctx.rotate((rot * Math.PI) / 180);
    if (rot === 90 || rot === 270) {
      ctx.drawImage(imgEl, -dh / 2, -dw / 2, dh, dw);
    } else {
      ctx.drawImage(imgEl, -dw / 2, -dh / 2, dw, dh);
    }
  }
  ctx.restore();
}

/**
 * Renders image edits onto a target canvas:
 * 1. Fallback directional pixel erasure (for thin rules) or background fill at originalRect
 *    for modified/deleted images NOT already stripped at stream level.
 * 2. Moved/resized images drawn sharply at their updated (x, y, width, height).
 */
export function paintImageEditsOnCanvas(
  ctx: CanvasRenderingContext2D,
  images: PdfImageRegion[] | undefined,
  scale: number,
  options?: {
    streamRedactedIds?: Set<string>;
    preloadedImages?: Map<string, HTMLImageElement>;
    onAsyncImageLoaded?: () => void;
    skipEraseOriginalMasks?: boolean;
    sourceCanvas?: HTMLCanvasElement | null;
    textlessCanvas?: HTMLCanvasElement | null;
  }
) {
  if (!images || images.length === 0) return;

  if (!options?.skipEraseOriginalMasks) {
    const srcForErase =
      options?.textlessCanvas &&
      (!options?.sourceCanvas ||
        (options.textlessCanvas.width === options.sourceCanvas.width &&
          options.textlessCanvas.height === options.sourceCanvas.height))
        ? options.textlessCanvas
        : options?.sourceCanvas;

    for (const img of images) {
      if (!img.isDeleted && !img.isModified) continue;
      if (options?.streamRedactedIds?.has(img.id)) continue;

      const orig = img.originalRect ?? {
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
      };
      const minDim = Math.min(orig.width, orig.height);
      const maxDim = Math.max(orig.width, orig.height);
      const isThinAxisRule =
        minDim <= 10 &&
        (img.id.startsWith('line_') ||
          img.id.startsWith('seg_line_') ||
          maxDim >= Math.max(12, minDim * 2.2));

      if (isThinAxisRule && srcForErase) {
        const patch = createThinRuleErasePatchCanvas(srcForErase, orig, scale);
        if (patch) {
          ctx.drawImage(
            patch.canvas,
            patch.editorRect.x * scale,
            patch.editorRect.y * scale,
            patch.editorRect.width * scale,
            patch.editorRect.height * scale
          );
          patch.canvas.width = 0;
          patch.canvas.height = 0;
          continue;
        }
      }

      // Skip painting huge opaque rectangle over underlying content for unredacted diagonal vector lines
      if (img.id.startsWith('line_') && !isThinAxisRule && srcForErase) {
        continue;
      }

      const pad = (minDim <= 8 ? 0.35 : 0.6) * scale;
      ctx.fillStyle = img.backgroundColor || '#ffffff';
      ctx.fillRect(
        orig.x * scale - pad,
        orig.y * scale - pad,
        orig.width * scale + pad * 2,
        orig.height * scale + pad * 2
      );
    }
  }

  for (const img of images) {
    if (img.isDeleted || !img.isModified || !img.imageDataUrl) continue;
    const el =
      options?.preloadedImages?.get(img.id) ??
      getCachedImageElement(img.imageDataUrl, options?.onAsyncImageLoaded);
    if (!el) continue;

    drawRotatedImage(
      ctx,
      el,
      img.x * scale,
      img.y * scale,
      img.width * scale,
      img.height * scale,
      img.extraRotation ?? 0
    );
  }
}

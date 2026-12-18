import * as pdfjsLib from 'pdfjs-dist';
import type { PdfImageRegion, PdfPageModel, TextBlock } from '../types/pdf';
import { getImageMaskFillColor, renderDeferredVectorLineDataUrl } from './pdfLoader';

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

function parseHexColorRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }
  return null;
}

/**
 * Converts a PDF.js image object (ImageBitmap or RGBA/RGB/1bpp pixel buffer) into an HTMLCanvasElement.
 * When maskFillHex is provided for an ImageMask, foreground stencil bits become maskFillHex and background bits become transparent.
 */
export function pdfJsImageDataToCanvas(raw: unknown, maskFillHex?: string): HTMLCanvasElement | null {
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
      if (maskFillHex) {
        ctx.save();
        ctx.globalCompositeOperation = 'source-in';
        ctx.fillStyle = maskFillHex;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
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
  const maskRgb = maskFillHex ? parseHexColorRgb(maskFillHex) : null;

  if (kind === pdfjsLib.ImageKind.RGBA_32BPP) {
    const limit = Math.min(dest.length, src.length);
    dest.set(src.subarray(0, limit));
    if (maskRgb) {
      for (let i = 0; i < limit; i += 4) {
        if (dest[i + 3] > 0) {
          dest[i] = maskRgb[0];
          dest[i + 1] = maskRgb[1];
          dest[i + 2] = maskRgb[2];
        }
      }
    }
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
        const pIdx = rowOffset + x * 4;
        if (maskRgb) {
          // PDF.js putBinaryImageMask treats bit === 0 as foreground ink and bit === 1 as transparent
          if (bit === 0) {
            dest[pIdx] = maskRgb[0];
            dest[pIdx + 1] = maskRgb[1];
            dest[pIdx + 2] = maskRgb[2];
            dest[pIdx + 3] = 255;
          } else {
            dest[pIdx] = 0;
            dest[pIdx + 1] = 0;
            dest[pIdx + 2] = 0;
            dest[pIdx + 3] = 0;
          }
        } else {
          const val = bit ? 255 : 0;
          dest[pIdx] = val;
          dest[pIdx + 1] = val;
          dest[pIdx + 2] = val;
          dest[pIdx + 3] = 255;
        }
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

/**
 * Crops a segmented illustration/logo from a raster page and removes only
 * border-connected uniform/striped background pixels (with soft anti-halo alpha feathering)
 * so moving the cutout over any band/color leaves zero rectangular box or JPEG halo.
 * Real rectangular photographs (busy/varied borders) are preserved 100% opaque.
 */
export function buildCutoutImageDataUrlFromCanvas(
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
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    out.width = 0;
    out.height = 0;
    return undefined;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

  try {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const data = imgData.data;

    // Sample perimeter pixels and keep up to 3 dominant light/neutral border color clusters
    // (handles illustrations sitting across a white band + light-gray/blue horizontal stripe)
    const bins = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();
    let borderTotal = 0;
    const addBorderPx = (bx: number, by: number) => {
      const idx = (by * outW + bx) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const key = `${r >> 3},${g >> 3},${b >> 3}`;
      let entry = bins.get(key);
      if (!entry) {
        entry = { rSum: 0, gSum: 0, bSum: 0, count: 0 };
        bins.set(key, entry);
      }
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
      entry.count++;
      borderTotal++;
    };

    const stepX = Math.max(1, Math.floor(outW / 120));
    const stepY = Math.max(1, Math.floor(outH / 120));
    for (let x = 0; x < outW; x += stepX) {
      addBorderPx(x, 0);
      addBorderPx(x, outH - 1);
    }
    for (let y = 1; y < outH - 1; y += stepY) {
      addBorderPx(0, y);
      addBorderPx(outW - 1, y);
    }

    const sortedBins = Array.from(bins.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    const bgClusters: Array<{ r: number; g: number; b: number; count: number }> = [];
    let matchedBorder = 0;
    for (const bin of sortedBins) {
      const r = Math.round(bin.rSum / bin.count);
      const g = Math.round(bin.gSum / bin.count);
      const b = Math.round(bin.bSum / bin.count);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      // Only treat clean light/neutral paper or subtle tint bands as removable cutout backdrop
      if (lum >= 200 && sat <= 38 && bin.count >= Math.max(3, borderTotal * 0.08)) {
        bgClusters.push({ r, g, b, count: bin.count });
        matchedBorder += bin.count;
      }
    }

    // If border doesn't look like a clean cutout backdrop (e.g. a real rectangular photo), keep opaque
    const minCoverage = Math.min(0.45, 0.28 + (bgClusters.length > 1 ? 0.08 : 0));
    if (bgClusters.length > 0 && borderTotal > 0 && matchedBorder / borderTotal >= minCoverage) {
      const total = outW * outH;
      const bgMask = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0;
      let tail = 0;

      const distToNearestBg = (r: number, g: number, b: number): number => {
        let best = 999;
        for (const c of bgClusters) {
          const d = Math.abs(r - c.r) + Math.abs(g - c.g) + Math.abs(b - c.b);
          if (d < best) best = d;
        }
        return best;
      };

      const HARD_BG_DIST = 34;
      const SOFT_BG_DIST = 66;

      const trySeed = (px: number, py: number) => {
        const p = py * outW + px;
        if (bgMask[p]) return;
        const idx = p * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        if (distToNearestBg(r, g, b) <= HARD_BG_DIST) {
          bgMask[p] = 1;
          queue[tail++] = p;
        }
      };

      for (let x = 0; x < outW; x++) {
        trySeed(x, 0);
        trySeed(x, outH - 1);
      }
      for (let y = 1; y < outH - 1; y++) {
        trySeed(0, y);
        trySeed(outW - 1, y);
      }

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % outW;
        const cy = (cur - cx) / outW;
        if (cx > 0) {
          const n = cur - 1;
          if (!bgMask[n]) {
            const ni = n * 4;
            if (distToNearestBg(data[ni], data[ni + 1], data[ni + 2]) <= HARD_BG_DIST) {
              bgMask[n] = 1;
              queue[tail++] = n;
            }
          }
        }
        if (cx + 1 < outW) {
          const n = cur + 1;
          if (!bgMask[n]) {
            const ni = n * 4;
            if (distToNearestBg(data[ni], data[ni + 1], data[ni + 2]) <= HARD_BG_DIST) {
              bgMask[n] = 1;
              queue[tail++] = n;
            }
          }
        }
        if (cy > 0) {
          const n = cur - outW;
          if (!bgMask[n]) {
            const ni = n * 4;
            if (distToNearestBg(data[ni], data[ni + 1], data[ni + 2]) <= HARD_BG_DIST) {
              bgMask[n] = 1;
              queue[tail++] = n;
            }
          }
        }
        if (cy + 1 < outH) {
          const n = cur + outW;
          if (!bgMask[n]) {
            const ni = n * 4;
            if (distToNearestBg(data[ni], data[ni + 1], data[ni + 2]) <= HARD_BG_DIST) {
              bgMask[n] = 1;
              queue[tail++] = n;
            }
          }
        }
      }

      // Only apply transparency if we cleared a meaningful exterior region AND kept real foreground content
      const removedRatio = tail / Math.max(1, total);
      if (removedRatio >= 0.04 && removedRatio <= 0.94) {
        // Apply transparent exterior + 1px anti-halo edge feathering
        for (let y = 0; y < outH; y++) {
          const rowOff = y * outW;
          for (let x = 0; x < outW; x++) {
            const p = rowOff + x;
            const idx = p * 4;
            if (bgMask[p]) {
              data[idx + 3] = 0;
              continue;
            }
            // Soft-feather immediate border pixels touching exterior background to erase JPEG ringing halos
            const touchesBg =
              (x > 0 && bgMask[p - 1]) ||
              (x + 1 < outW && bgMask[p + 1]) ||
              (y > 0 && bgMask[p - outW]) ||
              (y + 1 < outH && bgMask[p + outW]);
            if (touchesBg) {
              const d = distToNearestBg(data[idx], data[idx + 1], data[idx + 2]);
              if (d <= SOFT_BG_DIST) {
                const t = Math.max(0, Math.min(1, (d - HARD_BG_DIST * 0.5) / (SOFT_BG_DIST - HARD_BG_DIST * 0.5)));
                data[idx + 3] = Math.round(data[idx + 3] * t * t);
              }
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }
    }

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
          const maskColor = img.kind === 'mask' ? getImageMaskFillColor(img.id) : undefined;
          const rawCanvas = objData ? pdfJsImageDataToCanvas(objData, maskColor) : null;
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
        const overlappingTexts =
          !hasValidTextless && !img.id.startsWith('line_') && !img.id.startsWith('seg_line_')
            ? activeTextRects.filter((tr) => {
                const ix0 = Math.max(origRect.x, tr.x);
                const iy0 = Math.max(origRect.y, tr.y);
                const ix1 = Math.min(origRect.x + origRect.width, tr.x + tr.width);
                const iy1 = Math.min(origRect.y + origRect.height, tr.y + tr.height);
                return ix1 > ix0 + 0.5 && iy1 > iy0 + 0.5;
              })
            : [];

        const shouldCutout = Boolean(img.isSegmentedSubImage || img.kind === 'mask');

        if (overlappingTexts.length > 0 && typeof document !== 'undefined') {
          const tmpCanvas = document.createElement('canvas');
          tmpCanvas.width = cropSrc.width;
          tmpCanvas.height = cropSrc.height;
          const tCtx = tmpCanvas.getContext('2d');
          if (tCtx) {
            tCtx.drawImage(cropSrc, 0, 0);
            for (const tr of overlappingTexts) {
              const patchErase = createImageRegionErasePatchCanvas(
                cropSrc,
                tr,
                scale,
                overlappingTexts.filter((other) => other !== tr)
              );
              if (patchErase) {
                tCtx.drawImage(
                  patchErase.canvas,
                  patchErase.editorRect.x * scale,
                  patchErase.editorRect.y * scale,
                  patchErase.editorRect.width * scale,
                  patchErase.editorRect.height * scale
                );
                patchErase.canvas.width = 0;
                patchErase.canvas.height = 0;
              }
            }
            extractedUrl = shouldCutout
              ? buildCutoutImageDataUrlFromCanvas(tmpCanvas, origRect, scale)
              : cropCanvasRegionToDataUrl(tmpCanvas, origRect, scale);
          }
          tmpCanvas.width = 0;
          tmpCanvas.height = 0;
        }

        if (!extractedUrl) {
          extractedUrl = shouldCutout
            ? buildCutoutImageDataUrlFromCanvas(cropSrc, origRect, scale)
            : cropCanvasRegionToDataUrl(cropSrc, origRect, scale);
        }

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
 * Generates a seamless background-reconstructing patch canvas erasing a rectangular
 * image region (e.g. segmented illustration on a striped/wavy/JPEG page) by interpolating
 * clean outer border pixels (preferring horizontal row bands on striped flyers, vertical
 * columns on vertical bands, or smooth bilinear fill on 2D gradients) while ignoring
 * nearby text blocks so text ink never bleeds into the erased patch.
 */
export function createImageRegionErasePatchCanvas(
  sourceCanvas: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
  scale: number,
  excludeTextRects?: Array<{ x: number; y: number; width: number; height: number }>
): {
  canvas: HTMLCanvasElement;
  editorRect: { x: number; y: number; width: number; height: number };
} | null {
  if (!sourceCanvas || sourceCanvas.width <= 0 || sourceCanvas.height <= 0 || scale <= 0) {
    return null;
  }
  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;

  // Slightly expand outward to wipe JPEG ringing halos around illustration silhouettes,
  // while clamping away from non-overlapping active text blocks.
  const basePad = Math.max(1, Math.min(6, Math.ceil(1.6 * scale)));
  let px0 = Math.max(0, Math.floor(rect.x * scale) - basePad);
  let py0 = Math.max(0, Math.floor(rect.y * scale) - basePad);
  let px1 = Math.min(sourceCanvas.width, Math.ceil((rect.x + rect.width) * scale) + basePad);
  let py1 = Math.min(sourceCanvas.height, Math.ceil((rect.y + rect.height) * scale) + basePad);

  const origL = Math.floor(rect.x * scale);
  const origT = Math.floor(rect.y * scale);
  const origR = Math.ceil((rect.x + rect.width) * scale);
  const origB = Math.ceil((rect.y + rect.height) * scale);

  if (excludeTextRects && excludeTextRects.length > 0) {
    const gap = Math.max(1, Math.round(0.8 * scale));
    for (const tr of excludeTextRects) {
      const tl = Math.floor(tr.x * scale);
      const tt = Math.floor(tr.y * scale);
      const trR = Math.ceil((tr.x + tr.width) * scale);
      const tb = Math.ceil((tr.y + tr.height) * scale);
      if (tb > origT && tt < origB) {
        if (trR <= origL + 2 && trR + gap > px0) px0 = Math.min(origL, trR + gap);
        if (tl >= origR - 2 && tl - gap < px1) px1 = Math.max(origR, tl - gap);
      }
      if (trR > origL && tl < origR) {
        if (tb <= origT + 2 && tb + gap > py0) py0 = Math.min(origT, tb + gap);
        if (tt >= origB - 2 && tt - gap < py1) py1 = Math.max(origB, tt - gap);
      }
    }
  }

  const pw = px1 - px0;
  const ph = py1 - py0;
  if (pw <= 1 || ph <= 1) return null;

  const borderDepth = Math.max(4, Math.min(12, Math.round(6 * scale)));
  const rx0 = Math.max(0, px0 - borderDepth);
  const ry0 = Math.max(0, py0 - borderDepth);
  const rx1 = Math.min(sourceCanvas.width, px1 + borderDepth);
  const ry1 = Math.min(sourceCanvas.height, py1 + borderDepth);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw <= 2 || rh <= 2) return null;

  let srcData: Uint8ClampedArray;
  try {
    srcData = sCtx.getImageData(rx0, ry0, rw, rh).data;
  } catch {
    return null;
  }

  const scaledExclude =
    excludeTextRects && excludeTextRects.length > 0
      ? excludeTextRects
          .map((er) => ({
            l: Math.floor(er.x * scale) - 1,
            t: Math.floor(er.y * scale) - 1,
            r: Math.ceil((er.x + er.width) * scale) + 1,
            b: Math.ceil((er.y + er.height) * scale) + 1,
          }))
          .filter((er) => er.r > rx0 && er.l < rx1 && er.b > ry0 && er.t < ry1)
      : null;

  const isExcluded = (gx: number, gy: number): boolean => {
    if (!scaledExclude) return false;
    for (let i = 0; i < scaledExclude.length; i++) {
      const er = scaledExclude[i];
      if (gx >= er.l && gx < er.r && gy >= er.t && gy < er.b) return true;
    }
    return false;
  };

  const getRgb = (gx: number, gy: number): [number, number, number] => {
    const cx = Math.max(rx0, Math.min(rx1 - 1, gx)) - rx0;
    const cy = Math.max(ry0, Math.min(ry1 - 1, gy)) - ry0;
    const idx = (cy * rw + cx) * 4;
    return [srcData[idx], srcData[idx + 1], srcData[idx + 2]];
  };

  const dominantClusterMedian = (
    samples: Array<[number, number, number]>,
    fallback: [number, number, number]
  ): [number, number, number] => {
    if (samples.length === 0) return fallback;
    const bins = new Map<string, Array<[number, number, number]>>();
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const key = `${s[0] >> 3},${s[1] >> 3},${s[2] >> 3}`;
      let list = bins.get(key);
      if (!list) {
        list = [];
        bins.set(key, list);
      }
      list.push(s);
    }
    let best: Array<[number, number, number]> = [];
    for (const list of bins.values()) {
      if (list.length > best.length) best = list;
    }
    if (best.length === 0) return fallback;
    const rs = best.map((p) => p[0]).sort((a, b) => a - b);
    const gs = best.map((p) => p[1]).sort((a, b) => a - b);
    const bs = best.map((p) => p[2]).sort((a, b) => a - b);
    const mid = Math.floor(best.length / 2);
    return [rs[mid], gs[mid], bs[mid]];
  };

  // Global fallback from all border pixels
  const globalSamples: Array<[number, number, number]> = [];
  const sampleStep = Math.max(1, Math.floor(Math.max(pw, ph) / 64));
  for (let gx = px0; gx < px1; gx += sampleStep) {
    if (py0 > 0 && !isExcluded(gx, py0 - 2)) globalSamples.push(getRgb(gx, py0 - 2));
    if (py1 < sourceCanvas.height && !isExcluded(gx, py1 + 1)) globalSamples.push(getRgb(gx, py1 + 1));
  }
  for (let gy = py0; gy < py1; gy += sampleStep) {
    if (px0 > 0 && !isExcluded(px0 - 2, gy)) globalSamples.push(getRgb(px0 - 2, gy));
    if (px1 < sourceCanvas.width && !isExcluded(px1 + 1, gy)) globalSamples.push(getRgb(px1 + 1, gy));
  }
  const globalBg = dominantClusterMedian(globalSamples, [255, 255, 255]);

  const hasLeft = px0 > 0;
  const hasRight = px1 < sourceCanvas.width;
  const hasTop = py0 > 0;
  const hasBot = py1 < sourceCanvas.height;

  // Sample per-row left/right borders and measure horizontal band coherence
  const rowLeft: Array<[number, number, number] | null> = new Array(ph).fill(null);
  const rowRight: Array<[number, number, number] | null> = new Array(ph).fill(null);
  let horizDiffSum = 0;
  let horizPairs = 0;
  for (let y = 0; y < ph; y++) {
    const gy = py0 + y;
    const lS: Array<[number, number, number]> = [];
    const rS: Array<[number, number, number]> = [];
    if (hasLeft) {
      for (let gx = Math.max(rx0, px0 - borderDepth); gx < px0; gx++) {
        if (!isExcluded(gx, gy)) lS.push(getRgb(gx, gy));
      }
      if (lS.length > 0) rowLeft[y] = dominantClusterMedian(lS, globalBg);
    }
    if (hasRight) {
      for (let gx = px1; gx < Math.min(rx1, px1 + borderDepth); gx++) {
        if (!isExcluded(gx, gy)) rS.push(getRgb(gx, gy));
      }
      if (rS.length > 0) rowRight[y] = dominantClusterMedian(rS, globalBg);
    }
    if (rowLeft[y] && rowRight[y]) {
      const a = rowLeft[y]!;
      const b = rowRight[y]!;
      horizDiffSum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      horizPairs++;
    }
  }

  // Sample per-column top/bottom borders and measure vertical band coherence
  const colTop: Array<[number, number, number] | null> = new Array(pw).fill(null);
  const colBot: Array<[number, number, number] | null> = new Array(pw).fill(null);
  let vertDiffSum = 0;
  let vertPairs = 0;
  for (let x = 0; x < pw; x++) {
    const gx = px0 + x;
    const tS: Array<[number, number, number]> = [];
    const bS: Array<[number, number, number]> = [];
    if (hasTop) {
      for (let gy = Math.max(ry0, py0 - borderDepth); gy < py0; gy++) {
        if (!isExcluded(gx, gy)) tS.push(getRgb(gx, gy));
      }
      if (tS.length > 0) colTop[x] = dominantClusterMedian(tS, globalBg);
    }
    if (hasBot) {
      for (let gy = py1; gy < Math.min(ry1, py1 + borderDepth); gy++) {
        if (!isExcluded(gx, gy)) bS.push(getRgb(gx, gy));
      }
      if (bS.length > 0) colBot[x] = dominantClusterMedian(bS, globalBg);
    }
    if (colTop[x] && colBot[x]) {
      const a = colTop[x]!;
      const b = colBot[x]!;
      vertDiffSum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      vertPairs++;
    }
  }

  const avgHorizDiff = horizPairs > 0 ? horizDiffSum / horizPairs : 999;
  const avgVertDiff = vertPairs > 0 ? vertDiffSum / vertPairs : 999;
  const useHorizBands = horizPairs > 0 && (avgHorizDiff <= 24 || avgHorizDiff <= avgVertDiff * 0.85);
  const useVertBands = !useHorizBands && vertPairs > 0 && avgVertDiff <= 24;

  // Fill any missing row/col entries from nearest valid neighbor
  const fillMissing = (arr: Array<[number, number, number] | null>) => {
    let last: [number, number, number] | null = null;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i]) last = arr[i];
      else if (last) arr[i] = last;
    }
    last = null;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i]) last = arr[i];
      else if (last) arr[i] = last;
    }
  };
  fillMissing(rowLeft);
  fillMissing(rowRight);
  fillMissing(colTop);
  fillMissing(colBot);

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

  for (let y = 0; y < ph; y++) {
    const ty = ph > 1 ? (y + 0.5) / ph : 0.5;
    const rl = rowLeft[y] ?? rowRight[y] ?? globalBg;
    const rr = rowRight[y] ?? rowLeft[y] ?? globalBg;

    for (let x = 0; x < pw; x++) {
      const tx = pw > 1 ? (x + 0.5) / pw : 0.5;
      const oIdx = (y * pw + x) * 4;

      let r: number;
      let g: number;
      let b: number;

      if (useHorizBands) {
        r = rl[0] * (1 - tx) + rr[0] * tx;
        g = rl[1] * (1 - tx) + rr[1] * tx;
        b = rl[2] * (1 - tx) + rr[2] * tx;
      } else if (useVertBands) {
        const ct = colTop[x] ?? colBot[x] ?? globalBg;
        const cb = colBot[x] ?? colTop[x] ?? globalBg;
        r = ct[0] * (1 - ty) + cb[0] * ty;
        g = ct[1] * (1 - ty) + cb[1] * ty;
        b = ct[2] * (1 - ty) + cb[2] * ty;
      } else {
        // Inverse-distance blend of all 4 border anchors (smooth on 2D waves/gradients)
        const ct = colTop[x] ?? globalBg;
        const cb = colBot[x] ?? globalBg;
        const wl = 1 / Math.max(0.05, tx);
        const wr = 1 / Math.max(0.05, 1 - tx);
        const wt = 1 / Math.max(0.05, ty);
        const wb = 1 / Math.max(0.05, 1 - ty);
        const wSum = wl + wr + wt + wb;
        r = (rl[0] * wl + rr[0] * wr + ct[0] * wt + cb[0] * wb) / wSum;
        g = (rl[1] * wl + rr[1] * wr + ct[1] * wt + cb[1] * wb) / wSum;
        b = (rl[2] * wl + rr[2] * wr + ct[2] * wt + cb[2] * wb) / wSum;
      }

      out[oIdx] = Math.max(0, Math.min(255, Math.round(r)));
      out[oIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[oIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[oIdx + 3] = 255;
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
    excludeTextRects?: Array<{ x: number; y: number; width: number; height: number }>;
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

      if (srcForErase) {
        const patch = createImageRegionErasePatchCanvas(
          srcForErase,
          orig,
          scale,
          options?.excludeTextRects
        );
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

      const pad = (minDim <= 8 ? 0.35 : 0.8) * scale;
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

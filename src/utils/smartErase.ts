import type { PdfImageRegion, TextBlock, TextSource } from '../types/pdf';

interface RGB {
  r: number;
  g: number;
  b: number;
}

function colorDist(a: RGB, b: RGB): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function lum(p: RGB): number {
  return 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
}

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 255, g: 255, b: 255 };
}

function medianRgb(samples: RGB[], fallback: RGB): RGB {
  if (samples.length === 0) return fallback;
  const rs = samples.map((s) => s.r).sort((a, b) => a - b);
  const gs = samples.map((s) => s.g).sort((a, b) => a - b);
  const bs = samples.map((s) => s.b).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return { r: rs[mid], g: gs[mid], b: bs[mid] };
}

/**
 * Computes the dominant (mode) color inside a set of samples by quantizing into 8-unit bins
 * so zebra-striped grey rows or dark header bands are never misread as adjacent white rows.
 */
function dominantModeRgb(samples: RGB[], fallback: RGB): RGB {
  if (samples.length === 0) return fallback;
  const bins = new Map<string, RGB[]>();
  for (const s of samples) {
    const key = `${s.r >> 3},${s.g >> 3},${s.b >> 3}`;
    let list = bins.get(key);
    if (!list) {
      list = [];
      bins.set(key, list);
    }
    list.push(s);
  }

  let bestBin: RGB[] = [];
  for (const list of bins.values()) {
    if (list.length > bestBin.length) {
      bestBin = list;
    }
  }
  return bestBin.length > 0 ? medianRgb(bestBin, fallback) : fallback;
}

export interface SmartEraseOptions {
  fontSize?: number;
  blockText?: string;
  blockSource?: TextSource;
  activeNeighborRects?: Array<{ x: number; y: number; width: number; height: number }>;
  textlessCanvas?: HTMLCanvasElement | null;
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Multi-directional ray-cast + harmonic relaxation inpainting for text baked over
 * photographic, gradient, or textured raster images (e.g. OCR text on scanned images).
 */
function inpaintTexturedMask(
  out: ImageData,
  dw: number,
  dh: number,
  dilated: Uint8Array,
  getPx: (rx: number, ry: number) => RGB,
  offX: number,
  offY: number,
  sw: number,
  sh: number,
  textRGB: RGB,
  textDistinctFromBg: boolean,
  fallbackFill: (y: number) => RGB
) {
  const n = dw * dh;
  const bufR = new Float32Array(n);
  const bufG = new Float32Array(n);
  const bufB = new Float32Array(n);
  const known = new Uint8Array(n);

  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const idx = y * dw + x;
      if (!dilated[idx]) {
        const px = getPx(offX + x, offY + y);
        bufR[idx] = px.r;
        bufG[idx] = px.g;
        bufB[idx] = px.b;
        known[idx] = 1;
      }
    }
  }

  const dirs: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  const maxSteps = Math.max(20, Math.ceil(Math.max(dh * 1.25, dw * 0.25)));

  // Pass 1: 8-ray inverse-distance interpolation from surrounding clean background pixels
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const idx = y * dw + x;
      if (!dilated[idx]) continue;

      let wSum = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;

      for (const [vx, vy] of dirs) {
        for (let step = 1; step <= maxSteps; step++) {
          const lx = x + vx * step;
          const ly = y + vy * step;
          const gx = offX + lx;
          const gy = offY + ly;
          if (gx < 0 || gx >= sw || gy < 0 || gy >= sh) break;

          if (lx >= 0 && lx < dw && ly >= 0 && ly < dh) {
            if (!dilated[ly * dw + lx]) {
              const p = getPx(gx, gy);
              const dist = Math.hypot(vx * step, vy * step);
              const w = 1 / (dist * dist + 0.25);
              wSum += w;
              rSum += p.r * w;
              gSum += p.g * w;
              bSum += p.b * w;
              break;
            }
          } else {
            const p = getPx(gx, gy);
            if (!textDistinctFromBg || colorDist(p, textRGB) > 40) {
              const dist = Math.hypot(vx * step, vy * step);
              const w = 1 / (dist * dist + 0.25);
              wSum += w;
              rSum += p.r * w;
              gSum += p.g * w;
              bSum += p.b * w;
              break;
            }
          }
        }
      }

      if (wSum > 0) {
        bufR[idx] = rSum / wSum;
        bufG[idx] = gSum / wSum;
        bufB[idx] = bSum / wSum;
      } else {
        const fb = fallbackFill(y);
        bufR[idx] = fb.r;
        bufG[idx] = fb.g;
        bufB[idx] = fb.b;
      }
    }
  }

  // Pass 2: 6 harmonic relaxation passes on unknown pixels for seamless photographic gradients
  const nextR = new Float32Array(bufR);
  const nextG = new Float32Array(bufG);
  const nextB = new Float32Array(bufB);

  for (let iter = 0; iter < 6; iter++) {
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        const idx = y * dw + x;
        if (known[idx]) continue;

        let wSum = 0;
        let rAcc = 0;
        let gAcc = 0;
        let bAcc = 0;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(dh - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(dw - 1, x + 1); nx++) {
            if (nx === x && ny === y) continue;
            const nIdx = ny * dw + nx;
            const w = nx === x || ny === y ? 1.0 : 0.65;
            wSum += w;
            rAcc += bufR[nIdx] * w;
            gAcc += bufG[nIdx] * w;
            bAcc += bufB[nIdx] * w;
          }
        }
        if (wSum > 0) {
          nextR[idx] = rAcc / wSum;
          nextG[idx] = gAcc / wSum;
          nextB[idx] = bAcc / wSum;
        }
      }
    }
    bufR.set(nextR);
    bufG.set(nextG);
    bufB.set(nextB);
  }

  for (let i = 0; i < n; i++) {
    if (!dilated[i]) continue;
    const pIdx = i * 4;
    out.data[pIdx] = Math.max(0, Math.min(255, Math.round(bufR[i])));
    out.data[pIdx + 1] = Math.max(0, Math.min(255, Math.round(bufG[i])));
    out.data[pIdx + 2] = Math.max(0, Math.min(255, Math.round(bufB[i])));
    out.data[pIdx + 3] = 255;
  }
}

/**
 * Generates an ImageData patch for a single maskRect that removes 100% of text ink pixels
 * (including accents, i/j dots, italic/serif overhangs, punctuation, and anti-aliased halos)
 * while keeping underlying PDF images/graphics 100% intact when textlessCanvas is supplied,
 * respecting active neighboring blocks, and preserving genuine continuous structural lines.
 */
export function computeSmartErasePatch(
  sourceCanvas: HTMLCanvasElement,
  maskRect: { x: number; y: number; width: number; height: number },
  scale: number,
  blockTextColor: string,
  fallbackBgHex: string,
  transparentPreserved: boolean,
  options?: SmartEraseOptions
): {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  imageData: ImageData;
} | null {
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || sourceCanvas.width === 0 || sourceCanvas.height === 0) return null;

  const fontSizeHint = options?.fontSize ?? Math.max(4, maskRect.height * 0.88);
  const idealPadX = Math.max(2, Math.ceil(Math.max(1.2, fontSizeHint * 0.22) * scale));
  const idealPadTop = Math.max(2, Math.ceil(Math.max(1.2, fontSizeHint * 0.28) * scale));
  const idealPadBottom = Math.max(2, Math.ceil(Math.max(1.1, fontSizeHint * 0.22) * scale));

  const maskPxLeft = Math.max(0, Math.floor(maskRect.x * scale));
  const maskPxTop = Math.max(0, Math.floor(maskRect.y * scale));
  const maskPxRight = Math.min(
    sourceCanvas.width,
    Math.ceil((maskRect.x + maskRect.width) * scale)
  );
  const maskPxBottom = Math.min(
    sourceCanvas.height,
    Math.ceil((maskRect.y + maskRect.height) * scale)
  );

  let dx = Math.max(0, maskPxLeft - idealPadX);
  let dy = Math.max(0, maskPxTop - idealPadTop);
  let x2 = Math.min(sourceCanvas.width, maskPxRight + idealPadX);
  let y2 = Math.min(sourceCanvas.height, maskPxBottom + idealPadBottom);

  // Clamp expanded outer padding against non-deleted active neighboring blocks
  if (options?.activeNeighborRects && options.activeNeighborRects.length > 0) {
    const gapPx = Math.max(1, Math.round(0.6 * scale));
    const vSlack = Math.max(1, Math.round(Math.min(1.2, fontSizeHint * 0.2) * scale));
    const hSlack = Math.max(1, Math.round(Math.min(1.2, fontSizeHint * 0.2) * scale));

    for (const nb of options.activeNeighborRects) {
      const nbL = Math.floor(nb.x * scale);
      const nbT = Math.floor(nb.y * scale);
      const nbR = Math.ceil((nb.x + nb.width) * scale);
      const nbB = Math.ceil((nb.y + nb.height) * scale);

      const overlapsY = nbB > maskPxTop + vSlack && nbT < maskPxBottom - vSlack;
      if (overlapsY) {
        if (nbR <= maskPxLeft + hSlack) {
          dx = Math.max(dx, Math.min(maskPxLeft, nbR + gapPx));
        }
        if (nbL >= maskPxRight - hSlack) {
          x2 = Math.min(x2, Math.max(maskPxRight, nbL - gapPx));
        }
      }

      const overlapsX = nbR > maskPxLeft + hSlack && nbL < maskPxRight - hSlack;
      if (overlapsX) {
        if (nbB <= maskPxTop + vSlack) {
          dy = Math.max(dy, Math.min(maskPxTop, nbB + gapPx));
        }
        if (nbT >= maskPxBottom - vSlack) {
          y2 = Math.min(y2, Math.max(maskPxBottom, nbT - gapPx));
        }
      }
    }
  }

  const dw = x2 - dx;
  const dh = y2 - dy;
  if (dw <= 1 || dh <= 1) return null;

  const strictX0 = Math.max(0, maskPxLeft - dx);
  const strictX1 = Math.min(dw - 1, Math.max(strictX0, maskPxRight - dx - 1));
  const strictY0 = Math.max(0, maskPxTop - dy);
  const strictY1 = Math.min(dh - 1, Math.max(strictY0, maskPxBottom - dy - 1));

  const coreExpX = Math.max(1, Math.min(Math.round(1.2 * scale), Math.round(fontSizeHint * 0.14 * scale)));
  const coreExpTop = Math.max(1, Math.min(Math.round(1.6 * scale), Math.round(fontSizeHint * 0.18 * scale)));
  const coreExpBot = Math.max(1, Math.min(Math.round(1.2 * scale), Math.round(fontSizeHint * 0.14 * scale)));
  const coreX0 = Math.max(0, strictX0 - coreExpX);
  const coreX1 = Math.min(dw - 1, Math.max(coreX0, strictX1 + coreExpX));
  const coreY0 = Math.max(0, strictY0 - coreExpTop);
  const coreY1 = Math.min(dh - 1, Math.max(coreY0, strictY1 + coreExpBot));

  // Protect pixels belonging to any active neighbor outside this block's strict rect;
  // for OCR/JPEG blocks, also protect neighbor strict pixels when the neighbor is clearly distinct vertically
  const protectedMask = new Uint8Array(dw * dh);
  if (options?.activeNeighborRects && options.activeNeighborRects.length > 0) {
    for (const nb of options.activeNeighborRects) {
      const nbX0 = Math.max(0, Math.floor(nb.x * scale) - dx);
      const nbY0 = Math.max(0, Math.floor(nb.y * scale) - dy);
      const nbX1 = Math.min(dw - 1, Math.ceil((nb.x + nb.width) * scale) - 1 - dx);
      const nbY1 = Math.min(dh - 1, Math.ceil((nb.y + nb.height) * scale) - 1 - dy);
      if (nbX0 > nbX1 || nbY0 > nbY1) continue;
      for (let py = nbY0; py <= nbY1; py++) {
        for (let px = nbX0; px <= nbX1; px++) {
          const insideStrict =
            px >= strictX0 && px <= strictX1 && py >= strictY0 && py <= strictY1;
          if (!insideStrict) {
            protectedMask[py * dw + px] = 1;
          }
        }
      }
    }
  }

  // === EXACT IMAGE-PRESERVING PATH (native PDF text separated from underlying images/graphics) ===
  const tlCanvas = options?.textlessCanvas;
  const tlCtx =
    tlCanvas &&
    tlCanvas.width === sourceCanvas.width &&
    tlCanvas.height === sourceCanvas.height &&
    options?.blockSource !== 'ocr'
      ? tlCanvas.getContext('2d', { willReadFrequently: true })
      : null;

  if (tlCtx) {
    const srcPatch = ctx.getImageData(dx, dy, dw, dh).data;
    const bgPatch = tlCtx.getImageData(dx, dy, dw, dh).data;

    const rawDiff = new Uint8Array(dw * dh);
    let anyDiff = false;
    for (let y = 0; y < dh; y++) {
      const inCoreY = y >= coreY0 && y <= coreY1;
      for (let x = 0; x < dw; x++) {
        const idx = y * dw + x;
        if (protectedMask[idx]) continue;
        const pIdx = idx * 4;
        const dr = Math.abs(srcPatch[pIdx] - bgPatch[pIdx]);
        const dg = Math.abs(srcPatch[pIdx + 1] - bgPatch[pIdx + 1]);
        const db = Math.abs(srcPatch[pIdx + 2] - bgPatch[pIdx + 2]);
        const diff = dr + dg + db;
        const inCore = inCoreY && x >= coreX0 && x <= coreX1;
        if (inCore ? diff > 4 : diff > 12) {
          rawDiff[idx] = 1;
          anyDiff = true;
        }
      }
    }

    if (anyDiff) {
      const isTextInk = new Uint8Array(dw * dh);
      const queue = new Int32Array(dw * dh);
      let qHead = 0;
      let qTail = 0;

      for (let y = coreY0; y <= coreY1; y++) {
        for (let x = coreX0; x <= coreX1; x++) {
          const idx = y * dw + x;
          if (rawDiff[idx] && !protectedMask[idx] && !isTextInk[idx]) {
            isTextInk[idx] = 1;
            queue[qTail++] = idx;
          }
        }
      }

      while (qHead < qTail) {
        const cur = queue[qHead++];
        const cx = cur % dw;
        const cy = (cur - cx) / dw;
        for (let ny = Math.max(0, cy - 1); ny <= Math.min(dh - 1, cy + 1); ny++) {
          for (let nx = Math.max(0, cx - 1); nx <= Math.min(dw - 1, cx + 1); nx++) {
            const nIdx = ny * dw + nx;
            if (rawDiff[nIdx] && !protectedMask[nIdx] && !isTextInk[nIdx]) {
              isTextInk[nIdx] = 1;
              queue[qTail++] = nIdx;
            }
          }
        }
      }

      // Rescue compact detached components (diacritics, dots) inside outer pad not touching patch boundary
      const maxDiacriticPx = Math.max(18, Math.round(fontSizeHint * fontSizeHint * scale * scale * 0.28));
      const diacriticReach = Math.max(2, Math.round(fontSizeHint * 0.26 * scale));
      const visitedRim = new Uint8Array(dw * dh);
      const compIndices = new Int32Array(dw * dh);
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const startIdx = y * dw + x;
          if (
            !rawDiff[startIdx] ||
            isTextInk[startIdx] ||
            visitedRim[startIdx] ||
            protectedMask[startIdx]
          ) {
            continue;
          }
          let cHead = 0;
          let cTail = 0;
          let touchesEdge = false;
          let minDistStrict = Infinity;
          visitedRim[startIdx] = 1;
          compIndices[cTail++] = startIdx;
          while (cHead < cTail) {
            const cur = compIndices[cHead++];
            const cx = cur % dw;
            const cy = (cur - cx) / dw;
            if (cx === 0 || cx === dw - 1 || cy === 0 || cy === dh - 1) touchesEdge = true;
            const dxS = cx < strictX0 ? strictX0 - cx : cx > strictX1 ? cx - strictX1 : 0;
            const dyS = cy < strictY0 ? strictY0 - cy : cy > strictY1 ? cy - strictY1 : 0;
            const dS = Math.max(dxS, dyS);
            if (dS < minDistStrict) minDistStrict = dS;
            for (let ny = Math.max(0, cy - 1); ny <= Math.min(dh - 1, cy + 1); ny++) {
              for (let nx = Math.max(0, cx - 1); nx <= Math.min(dw - 1, cx + 1); nx++) {
                const nIdx = ny * dw + nx;
                if (rawDiff[nIdx] && !isTextInk[nIdx] && !visitedRim[nIdx] && !protectedMask[nIdx]) {
                  visitedRim[nIdx] = 1;
                  compIndices[cTail++] = nIdx;
                }
              }
            }
          }
          if (!touchesEdge && cTail <= maxDiacriticPx && minDistStrict <= diacriticReach) {
            for (let i = 0; i < cTail; i++) isTextInk[compIndices[i]] = 1;
          }
        }
      }

      const dilateR = Math.max(1, Math.min(3, Math.ceil(scale * 0.85)));
      const dilateR2 = dilateR * dilateR + 0.5;
      const out = new ImageData(dw, dh);
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const idx = y * dw + x;
          const pIdx = idx * 4;
          let restoreFromBg = isTextInk[idx] === 1 && !protectedMask[idx];
          if (!restoreFromBg && !protectedMask[idx]) {
            for (let ny = Math.max(0, y - dilateR); ny <= Math.min(dh - 1, y + dilateR); ny++) {
              const dy2 = (ny - y) * (ny - y);
              for (let nx = Math.max(0, x - dilateR); nx <= Math.min(dw - 1, x + dilateR); nx++) {
                if (dy2 + (nx - x) * (nx - x) <= dilateR2 && isTextInk[ny * dw + nx]) {
                  restoreFromBg = true;
                  break;
                }
              }
              if (restoreFromBg) break;
            }
          }

          if (restoreFromBg) {
            out.data[pIdx] = bgPatch[pIdx];
            out.data[pIdx + 1] = bgPatch[pIdx + 1];
            out.data[pIdx + 2] = bgPatch[pIdx + 2];
            out.data[pIdx + 3] = 255;
          } else if (transparentPreserved) {
            out.data[pIdx] = 0;
            out.data[pIdx + 1] = 0;
            out.data[pIdx + 2] = 0;
            out.data[pIdx + 3] = 0;
          } else {
            out.data[pIdx] = srcPatch[pIdx];
            out.data[pIdx + 1] = srcPatch[pIdx + 1];
            out.data[pIdx + 2] = srcPatch[pIdx + 2];
            out.data[pIdx + 3] = 255;
          }
        }
      }

      return { dx, dy, dw, dh, imageData: out };
    }
  }

  // Read an expanded probe margin around the mask to trace continuous & dashed structural lines/axes
  const margin = Math.max(4, Math.round(7 * scale));
  const probeMargin = Math.max(margin, Math.round(15 * scale));
  const sx = Math.max(0, dx - probeMargin);
  const sy = Math.max(0, dy - probeMargin);
  const sx2 = Math.min(sourceCanvas.width, x2 + probeMargin);
  const sy2 = Math.min(sourceCanvas.height, y2 + probeMargin);
  const sw = sx2 - sx;
  const sh = sy2 - sy;

  const regionData = ctx.getImageData(sx, sy, sw, sh).data;
  const getPx = (rx: number, ry: number): RGB => {
    const cx = Math.max(0, Math.min(sw - 1, rx));
    const cy = Math.max(0, Math.min(sh - 1, ry));
    const idx = (cy * sw + cx) * 4;
    return { r: regionData[idx], g: regionData[idx + 1], b: regionData[idx + 2] };
  };

  const offX = dx - sx;
  const offY = dy - sy;
  const fallbackRgb = hexToRgb(fallbackBgHex || '#ffffff');

  // 1. Estimate true cell background from local perimeter strips + sparse interior mode
  const cellBgSamples: RGB[] = [];
  const sampleStepY = Math.max(1, Math.floor(dh / 18));
  const sampleStepX = Math.max(1, Math.floor(dw / 36));
  const midY0 = Math.max(0, Math.floor(dh * 0.08));
  const midY1 = Math.min(dh, Math.ceil(dh * 0.92));

  const leftMarginEnd = offX;
  const leftMarginStart = Math.max(0, offX - margin);
  const rightMarginStart = offX + dw;
  const rightMarginEnd = Math.min(sw, offX + dw + margin);

  for (let y = midY0; y < midY1; y += sampleStepY) {
    const ry = offY + y;
    for (let lx = leftMarginStart; lx < leftMarginEnd; lx++) {
      cellBgSamples.push(getPx(lx, ry));
    }
    for (let rx = rightMarginStart; rx < rightMarginEnd; rx++) {
      cellBgSamples.push(getPx(rx, ry));
    }
  }
  for (let y = 0; y < dh; y += sampleStepY) {
    const ry = offY + y;
    for (let x = 0; x < dw; x += sampleStepX) {
      cellBgSamples.push(getPx(offX + x, ry));
    }
  }
  const bgRGB = dominantModeRgb(cellBgSamples, fallbackRgb);

  // 2. Estimate actual glyph ink color before per-row background refinement
  const textHintRGB = hexToRgb(blockTextColor || '#0f172a');
  const inkCandidates: RGB[] = [];
  for (let y = Math.floor(dh * 0.1); y < Math.ceil(dh * 0.9); y += sampleStepY) {
    for (let x = 0; x < dw; x += sampleStepX) {
      const px = getPx(offX + x, offY + y);
      if (colorDist(px, bgRGB) > 34 || Math.abs(lum(px) - lum(bgRGB)) > 18) {
        inkCandidates.push(px);
      }
    }
  }
  const textRGB =
    inkCandidates.length >= 3 ? dominantModeRgb(inkCandidates, textHintRGB) : textHintRGB;
  const textDistinctFromBg = colorDist(bgRGB, textRGB) > 36;

  // Compute exact per-row background with vertical band-persistence filtering
  // so thin/medium structural lines or adjacent glyph strokes never hijack rowBg[y].
  const rawRowBg: RGB[] = new Array(dh);
  for (let y = 0; y < dh; y++) {
    const ry = offY + y;
    const marginSamples: RGB[] = [];
    for (let mx = leftMarginStart; mx < leftMarginEnd; mx++) {
      const p = getPx(mx, ry);
      if (!textDistinctFromBg || colorDist(p, textRGB) > 36) {
        marginSamples.push(p);
      }
    }
    for (let mx = rightMarginStart; mx < rightMarginEnd; mx++) {
      const p = getPx(mx, ry);
      if (!textDistinctFromBg || colorDist(p, textRGB) > 36) {
        marginSamples.push(p);
      }
    }
    if (marginSamples.length >= 4) {
      const marginMode = dominantModeRgb(marginSamples, bgRGB);
      const rowCluster = marginSamples.filter((p) => colorDist(p, marginMode) <= 26);
      for (let x = 0; x < dw; x += sampleStepX) {
        const p = getPx(offX + x, ry);
        if (colorDist(p, marginMode) <= 24) rowCluster.push(p);
      }
      rawRowBg[y] =
        rowCluster.length >= Math.max(3, Math.floor(marginSamples.length * 0.45))
          ? medianRgb(rowCluster, bgRGB)
          : bgRGB;
    } else {
      rawRowBg[y] = bgRGB;
    }
  }

  const maxRuleThickness = Math.max(2, Math.ceil(2.8 * scale));
  const bandHalf = maxRuleThickness + 1;
  const rowBg: RGB[] = new Array(dh);
  for (let y = 0; y < dh; y++) {
    const cand = rawRowBg[y];
    if (colorDist(cand, bgRGB) <= 12) {
      rowBg[y] = cand;
      continue;
    }
    let support = 0;
    const y0 = Math.max(0, y - bandHalf);
    const y1 = Math.min(dh - 1, y + bandHalf);
    for (let ny = y0; ny <= y1; ny++) {
      if (colorDist(rawRowBg[ny], cand) <= 22) support++;
    }
    rowBg[y] = support >= Math.min(dh, maxRuleThickness + 2) ? cand : bgRGB;
  }

  // Helper per stimare lo sfondo di una qualsiasi coordinata ry nello spazio esteso sy..sy2
  const getRowBgExt = (ry: number): RGB => {
    const localY = ry - offY;
    if (localY >= 0 && localY < dh) return rowBg[localY];
    if (localY < 0) return rowBg[0] ?? bgRGB;
    return rowBg[dh - 1] ?? bgRGB;
  };

  // 3. Detect continuous horizontal structural lines (sottili e medie)
  const lineRows = new Map<number, RGB>();
  const leftProbeStart = 0;
  const leftProbeEnd = offX;
  const rightProbeStart = offX + dw;
  const rightProbeEnd = sw;
  const leftProbeW = leftProbeEnd - leftProbeStart;
  const rightProbeW = rightProbeEnd - rightProbeStart;

  const trimmedBlockText = options?.blockText?.trim() ?? '';
  const isPureDashOrRuleText =
    trimmedBlockText.length > 0 && /^[\s\-_=─━—–·•.]+$/.test(trimmedBlockText);

  if (!isPureDashOrRuleText && leftProbeW >= 2 && rightProbeW >= 2) {
    for (let y = 0; y < dh; y++) {
      const ry = offY + y;
      const rbg = rowBg[y];
      const rbgLum = lum(rbg);

      const leftNonBg: RGB[] = [];
      for (let mx = leftProbeStart; mx < leftProbeEnd; mx++) {
        const p = getPx(mx, ry);
        if (colorDist(p, rbg) > 22 || Math.abs(lum(p) - rbgLum) > 13) leftNonBg.push(p);
      }
      const rightNonBg: RGB[] = [];
      for (let mx = rightProbeStart; mx < rightProbeEnd; mx++) {
        const p = getPx(mx, ry);
        if (colorDist(p, rbg) > 22 || Math.abs(lum(p) - rbgLum) > 13) rightNonBg.push(p);
      }

      const leftCov = leftNonBg.length / leftProbeW;
      const rightCov = rightNonBg.length / rightProbeW;
      const touchesLeft =
        colorDist(getPx(offX - 1, ry), rbg) > 20 ||
        Math.abs(lum(getPx(offX - 1, ry)) - rbgLum) > 12 ||
        (leftProbeW >= 2 &&
          (colorDist(getPx(offX - 2, ry), rbg) > 20 ||
            Math.abs(lum(getPx(offX - 2, ry)) - rbgLum) > 12));
      const touchesRight =
        colorDist(getPx(offX + dw, ry), rbg) > 20 ||
        Math.abs(lum(getPx(offX + dw, ry)) - rbgLum) > 12 ||
        (rightProbeW >= 2 &&
          (colorDist(getPx(offX + dw + 1, ry), rbg) > 20 ||
            Math.abs(lum(getPx(offX + dw + 1, ry)) - rbgLum) > 12));

      if (leftCov >= 0.8 && rightCov >= 0.8 && touchesLeft && touchesRight) {
        const leftMed = medianRgb(leftNonBg, rbg);
        const rightMed = medianRgb(rightNonBg, rbg);
        if (colorDist(leftMed, rightMed) < 46) {
          const lineCand = medianRgb([...leftNonBg, ...rightNonBg], rbg);
          if (colorDist(lineCand, rbg) > 24 || Math.abs(lum(lineCand) - rbgLum) > 14) {
            let interiorMatch = 0;
            for (let x = 0; x < dw; x++) {
              const p = getPx(offX + x, ry);
              if (
                colorDist(p, lineCand) < 64 ||
                colorDist(p, rbg) > 24 ||
                Math.abs(lum(p) - rbgLum) > 14
              ) {
                interiorMatch++;
              }
            }
            if (interiorMatch / dw >= 0.78) {
              lineRows.set(y, lineCand);
            }
          }
        }
      }
    }
  }

  // Prune any consecutive horizontal run thicker than a real border/rule (~2.8pt scaled)
  let hRunStart = -1;
  for (let y = 0; y <= dh; y++) {
    if (lineRows.has(y)) {
      if (hRunStart === -1) hRunStart = y;
    } else if (hRunStart !== -1) {
      if (y - hRunStart > maxRuleThickness) {
        for (let ry = hRunStart; ry < y; ry++) lineRows.delete(ry);
      }
      hRunStart = -1;
    }
  }

  // 4. Detect continuous vertical structural borders (sottili e medie)
  const lineCols = new Map<number, RGB>();
  const topProbeStart = 0;
  const topProbeEnd = offY;
  const botProbeStart = offY + dh;
  const botProbeEnd = sh;
  const topProbeH = topProbeEnd - topProbeStart;
  const botProbeH = botProbeEnd - botProbeStart;

  if (!isPureDashOrRuleText && topProbeH >= 3 && botProbeH >= 3) {
    for (let x = 0; x < dw; x++) {
      const rx = offX + x;
      const topNonBg: RGB[] = [];
      for (let my = topProbeStart; my < topProbeEnd; my++) {
        const rbgM = getRowBgExt(my);
        const p = getPx(rx, my);
        if (colorDist(p, rbgM) > 24 || Math.abs(lum(p) - lum(rbgM)) > 14) topNonBg.push(p);
      }
      const botNonBg: RGB[] = [];
      for (let my = botProbeStart; my < botProbeEnd; my++) {
        const rbgM = getRowBgExt(my);
        const p = getPx(rx, my);
        if (colorDist(p, rbgM) > 24 || Math.abs(lum(p) - lum(rbgM)) > 14) botNonBg.push(p);
      }

      const topCov = topNonBg.length / topProbeH;
      const botCov = botNonBg.length / botProbeH;
      const topBg = getRowBgExt(offY - 1);
      const botBg = getRowBgExt(offY + dh);
      const touchesTop =
        colorDist(getPx(rx, offY - 1), topBg) > 22 ||
        Math.abs(lum(getPx(rx, offY - 1)) - lum(topBg)) > 13;
      const touchesBot =
        colorDist(getPx(rx, offY + dh), botBg) > 22 ||
        Math.abs(lum(getPx(rx, offY + dh)) - lum(botBg)) > 13;

      if (topCov >= 0.78 && botCov >= 0.78 && touchesTop && touchesBot) {
        const topMed = medianRgb(topNonBg, bgRGB);
        const botMed = medianRgb(botNonBg, bgRGB);
        if (colorDist(topMed, botMed) < 48) {
          const colCand = medianRgb([...topNonBg, ...botNonBg], bgRGB);
          if (colorDist(colCand, bgRGB) > 24 || Math.abs(lum(colCand) - lum(bgRGB)) > 14) {
            let interiorMatch = 0;
            for (let y = 0; y < dh; y++) {
              const rbgY = rowBg[y];
              const p = getPx(rx, offY + y);
              if (
                colorDist(p, colCand) < 64 ||
                colorDist(p, rbgY) > 24 ||
                Math.abs(lum(p) - lum(rbgY)) > 14
              ) {
                interiorMatch++;
              }
            }
            if (interiorMatch / dh >= 0.78) {
              lineCols.set(x, colCand);
            }
          }
        }
      }
    }
  }

  let vRunStart = -1;
  for (let x = 0; x <= dw; x++) {
    if (lineCols.has(x)) {
      if (vRunStart === -1) vRunStart = x;
    } else if (vRunStart !== -1) {
      if (x - vRunStart > maxRuleThickness) {
        for (let cx = vRunStart; cx < x; cx++) lineCols.delete(cx);
      }
      vRunStart = -1;
    }
  }

  // 4b. Detect aligned regular dashed / dash-dot / dotted lines (tratteggi di piante e schemi)
  const dashedRows = new Map<number, RGB>();
  const dashedCols = new Map<number, RGB>();

  type DashRun = { start: number; end: number; len: number; medColor: RGB; zone: 'L' | 'I' | 'R' };
  const maxDashLenPx = Math.max(20, Math.round(18 * scale));
  const maxDashGapPx = Math.max(24, Math.round(20 * scale));

  const isVertDashRunIsolated = (startY: number, endY: number, rx: number): boolean => {
    // A real vertical dashed CAD line sits in open horizontal background;
    // a letter stem in an adjacent line of text has flanking glyph strokes on the same rows.
    const innerPad = maxRuleThickness + 2;
    const outerPad = Math.max(innerPad + 4, Math.round(8 * scale));
    let totalChecks = 0;
    let occupiedChecks = 0;
    const step = Math.max(1, Math.floor((endY - startY + 1) / 6));
    for (let ry = startY; ry <= endY; ry += step) {
      const rbgM = getRowBgExt(ry);
      const rbgMLum = lum(rbgM);
      for (let d = innerPad; d <= outerPad; d++) {
        if (rx - d >= 0) {
          totalChecks++;
          const pL = getPx(rx - d, ry);
          if (colorDist(pL, rbgM) > 26 || Math.abs(lum(pL) - rbgMLum) > 16) occupiedChecks++;
        }
        if (rx + d < sw) {
          totalChecks++;
          const pR = getPx(rx + d, ry);
          if (colorDist(pR, rbgM) > 26 || Math.abs(lum(pR) - rbgMLum) > 16) occupiedChecks++;
        }
      }
    }
    return totalChecks === 0 || occupiedChecks / totalChecks <= 0.16;
  };

  const isHorizDashRunIsolated = (startX: number, endX: number, ry: number, rbg: RGB): boolean => {
    // A real horizontal dashed line sits in open vertical background;
    // a crossbar inside a word has glyph strokes directly above and below it.
    const innerPad = maxRuleThickness + 2;
    const outerPad = Math.max(innerPad + 4, Math.round(7 * scale));
    const rbgLum = lum(rbg);
    let totalChecks = 0;
    let occupiedChecks = 0;
    const step = Math.max(1, Math.floor((endX - startX + 1) / 6));
    for (let rx = startX; rx <= endX; rx += step) {
      for (let d = innerPad; d <= outerPad; d++) {
        if (ry - d >= 0) {
          totalChecks++;
          const pU = getPx(rx, ry - d);
          if (colorDist(pU, rbg) > 26 || Math.abs(lum(pU) - rbgLum) > 16) occupiedChecks++;
        }
        if (ry + d < sh) {
          totalChecks++;
          const pD = getPx(rx, ry + d);
          if (colorDist(pD, rbg) > 26 || Math.abs(lum(pD) - rbgLum) > 16) occupiedChecks++;
        }
      }
    }
    return totalChecks === 0 || occupiedChecks / totalChecks <= 0.16;
  };

  const validateDashRuns = (runs: DashRun[], bgRef: RGB): RGB | null => {
    if (runs.length < 3) return null;
    const leftCount = runs.filter((r) => r.zone === 'L').length;
    const rightCount = runs.filter((r) => r.zone === 'R').length;
    const hasTwoSidedSupport = leftCount >= 1 && rightCount >= 1;
    const hasStrongOneSideAndContinue =
      (leftCount >= 2 || rightCount >= 2) && runs.length >= 3;
    if (!hasTwoSidedSupport && !hasStrongOneSideAndContinue) return null;

    // Esclude tratti continui troppo lunghi (già gestiti o pieni)
    if (runs.some((r) => r.len > maxDashLenPx)) return null;

    // Verifica separazione effettiva tra i tratti e regolarità dei gap
    const gaps: number[] = [];
    for (let i = 1; i < runs.length; i++) {
      const g = runs[i].start - runs[i - 1].end - 1;
      if (g >= 1) gaps.push(g);
    }
    if (gaps.length === 0) return null;
    if (gaps.some((g) => g > maxDashGapPx)) return null;

    const dashColor = medianRgb(
      runs.map((r) => r.medColor),
      bgRef
    );
    if (colorDist(dashColor, bgRef) <= 24 && Math.abs(lum(dashColor) - lum(bgRef)) <= 14) {
      return null;
    }

    const colorAlignedCount = runs.filter((r) => colorDist(r.medColor, dashColor) <= 46).length;
    if (colorAlignedCount / runs.length < 0.85) return null;

    // Controlla regolarità dei tratti principali (supporta anche linea-punto — · — ·)
    const maxLen = Math.max(...runs.map((r) => r.len));
    const longRuns = runs.filter((r) => r.len >= Math.max(2, Math.floor(maxLen * 0.45)));
    if (longRuns.length >= 2) {
      const minLong = Math.min(...longRuns.map((r) => r.len));
      const maxLong = Math.max(...longRuns.map((r) => r.len));
      if (maxLong > minLong * 2.2 + 1.5) return null;
    }

    return dashColor;
  };

  if (!isPureDashOrRuleText && (leftProbeW >= 4 || rightProbeW >= 4)) {
    for (let y = 0; y < dh; y++) {
      if (lineRows.has(y)) continue;
      const ry = offY + y;
      const rbg = rowBg[y];
      const rbgLum = lum(rbg);

      const isThinDashCol = new Uint8Array(sw);
      for (let rx = 0; rx < sw; rx++) {
        const px = getPx(rx, ry);
        if (colorDist(px, rbg) <= 24 && Math.abs(lum(px) - rbgLum) <= 14) continue;

        let up = 0;
        for (let k = 1; k <= maxRuleThickness + 1 && ry - k >= 0; k++) {
          const pUp = getPx(rx, ry - k);
          if (colorDist(pUp, rbg) > 22 || Math.abs(lum(pUp) - rbgLum) > 13) up++;
          else break;
        }
        let down = 0;
        for (let k = 1; k <= maxRuleThickness + 1 && ry + k < sh; k++) {
          const pDn = getPx(rx, ry + k);
          if (colorDist(pDn, rbg) > 22 || Math.abs(lum(pDn) - rbgLum) > 13) down++;
          else break;
        }
        if (up + 1 + down <= maxRuleThickness) {
          isThinDashCol[rx] = 1;
        }
      }

      const runs: DashRun[] = [];
      let curStart = -1;
      for (let rx = 0; rx <= sw; rx++) {
        if (rx < sw && isThinDashCol[rx]) {
          if (curStart === -1) curStart = rx;
        } else if (curStart !== -1) {
          const end = rx - 1;
          const len = end - curStart + 1;
          const colors: RGB[] = [];
          for (let kx = curStart; kx <= end; kx++) colors.push(getPx(kx, ry));
          const medColor = medianRgb(colors, rbg);
          const midX = (curStart + end) * 0.5;
          const zone: 'L' | 'I' | 'R' =
            midX < offX ? 'L' : midX >= offX + dw ? 'R' : 'I';
          runs.push({ start: curStart, end, len, medColor, zone });
          curStart = -1;
        }
      }

      const externalRuns = runs.filter((r) => r.zone !== 'I');
      const allExternalIsolated =
        externalRuns.length > 0 &&
        externalRuns.every((r) => isHorizDashRunIsolated(r.start, r.end, ry, rbg));
      if (!allExternalIsolated) continue;

      const dashCand = validateDashRuns(runs, rbg);
      if (dashCand) {
        dashedRows.set(y, dashCand);
      }
    }
  }

  if (!isPureDashOrRuleText && (topProbeH >= 4 || botProbeH >= 4)) {
    for (let x = 0; x < dw; x++) {
      if (lineCols.has(x)) continue;
      const rx = offX + x;
      const isThinDashRow = new Uint8Array(sh);

      for (let ry = 0; ry < sh; ry++) {
        const rbgM = getRowBgExt(ry);
        const rbgMLum = lum(rbgM);
        const px = getPx(rx, ry);
        if (colorDist(px, rbgM) <= 24 && Math.abs(lum(px) - rbgMLum) <= 14) continue;

        let leftC = 0;
        for (let k = 1; k <= maxRuleThickness + 1 && rx - k >= 0; k++) {
          const pL = getPx(rx - k, ry);
          if (colorDist(pL, rbgM) > 22 || Math.abs(lum(pL) - rbgMLum) > 13) leftC++;
          else break;
        }
        let rightC = 0;
        for (let k = 1; k <= maxRuleThickness + 1 && rx + k < sw; k++) {
          const pR = getPx(rx + k, ry);
          if (colorDist(pR, rbgM) > 22 || Math.abs(lum(pR) - rbgMLum) > 13) rightC++;
          else break;
        }
        if (leftC + 1 + rightC <= maxRuleThickness) {
          isThinDashRow[ry] = 1;
        }
      }

      const runs: DashRun[] = [];
      let curStart = -1;
      for (let ry = 0; ry <= sh; ry++) {
        if (ry < sh && isThinDashRow[ry]) {
          if (curStart === -1) curStart = ry;
        } else if (curStart !== -1) {
          const end = ry - 1;
          const len = end - curStart + 1;
          const colors: RGB[] = [];
          for (let ky = curStart; ky <= end; ky++) colors.push(getPx(rx, ky));
          const medColor = medianRgb(colors, bgRGB);
          const midY = (curStart + end) * 0.5;
          const zone: 'L' | 'I' | 'R' =
            midY < offY ? 'L' : midY >= offY + dh ? 'R' : 'I';
          runs.push({ start: curStart, end, len, medColor, zone });
          curStart = -1;
        }
      }

      const externalRuns = runs.filter((r) => r.zone !== 'I');
      const allExternalIsolated =
        externalRuns.length > 0 &&
        externalRuns.every((r) => isVertDashRunIsolated(r.start, r.end, rx));
      if (!allExternalIsolated) continue;

      const dashCand = validateDashRuns(runs, bgRGB);
      if (dashCand) {
        dashedCols.set(x, dashCand);
      }
    }
  }

  // 5. Build sensitive binary text-ink mask (adapts automatically to photo/gradient backgrounds)
  const leftMarginEdge: RGB[] = [];
  const rightMarginEdge: RGB[] = [];
  for (let y = 0; y < dh; y += sampleStepY) {
    const ry = offY + y;
    for (let mx = leftMarginStart; mx < leftMarginEnd; mx++) leftMarginEdge.push(getPx(mx, ry));
    for (let mx = rightMarginStart; mx < rightMarginEnd; mx++) rightMarginEdge.push(getPx(mx, ry));
  }
  const horizMarginSpread =
    leftMarginEdge.length >= 2 && rightMarginEdge.length >= 2
      ? colorDist(medianRgb(leftMarginEdge, bgRGB), medianRgb(rightMarginEdge, bgRGB))
      : 0;
  const isGradientBg =
    horizMarginSpread > 16 || (options?.blockSource === 'ocr' && horizMarginSpread > 10);

  // Estimate local background JPEG noise so ringing artifacts never trigger BFS flood-fill leaks
  let bgNoiseSum = 0;
  let bgNoiseCnt = 0;
  for (let y = midY0; y < midY1; y += sampleStepY) {
    const ry = offY + y;
    const rbg = rowBg[y];
    for (let mx = leftMarginStart; mx < leftMarginEnd; mx++) {
      const d = colorDist(getPx(mx, ry), rbg);
      if (d <= 28) { bgNoiseSum += d; bgNoiseCnt++; }
    }
    for (let mx = rightMarginStart; mx < rightMarginEnd; mx++) {
      const d = colorDist(getPx(mx, ry), rbg);
      if (d <= 28) { bgNoiseSum += d; bgNoiseCnt++; }
    }
  }
  const avgBgNoise = bgNoiseCnt >= 6 ? bgNoiseSum / bgNoiseCnt : 2;
  const isOcrSource = options?.blockSource === 'ocr';
  const coreDistThresh = isOcrSource
    ? Math.max(8, Math.min(20, Math.round(7 + avgBgNoise * 1.4)))
    : Math.max(5, Math.min(14, Math.round(4 + avgBgNoise)));
  const outerDistThresh = isOcrSource
    ? Math.max(12, Math.min(28, Math.round(11 + avgBgNoise * 1.6)))
    : Math.max(8, Math.min(20, Math.round(7 + avgBgNoise)));
  const coreLumThresh = Math.max(4, Math.round(coreDistThresh * 0.55));
  const outerLumThresh = Math.max(6, Math.round(outerDistThresh * 0.58));

  const topMarginH = Math.max(0, offY - Math.max(0, offY - margin));
  const botMarginH = Math.max(0, Math.min(sh, offY + dh + margin) - (offY + dh));
  let colTopBg: RGB[] | null = null;
  let colBotBg: RGB[] | null = null;
  if (isGradientBg && topMarginH >= 1 && botMarginH >= 1) {
    colTopBg = new Array(dw);
    colBotBg = new Array(dw);
    const sampleHTop = Math.min(4, topMarginH);
    const sampleHBot = Math.min(4, botMarginH);
    for (let x = 0; x < dw; x++) {
      const rx = offX + x;
      const tSamples: RGB[] = [];
      for (let my = offY - sampleHTop; my < offY; my++) {
        const p = getPx(rx, my);
        if (!textDistinctFromBg || colorDist(p, textRGB) > 36) tSamples.push(p);
      }
      const bSamples: RGB[] = [];
      for (let my = offY + dh; my < offY + dh + sampleHBot; my++) {
        const p = getPx(rx, my);
        if (!textDistinctFromBg || colorDist(p, textRGB) > 36) bSamples.push(p);
      }
      const topMed = tSamples.length > 0 ? medianRgb(tSamples, rowBg[0] ?? bgRGB) : (rowBg[0] ?? bgRGB);
      const botMed = bSamples.length > 0 ? medianRgb(bSamples, rowBg[dh - 1] ?? bgRGB) : (rowBg[dh - 1] ?? bgRGB);
      // Avoid interpolating straight across a sharp wave/stripe boundary (e.g. orange banner over white page)
      if (colorDist(topMed, botMed) > 78) {
        colTopBg[x] = rowBg[0] ?? bgRGB;
        colBotBg[x] = rowBg[dh - 1] ?? bgRGB;
      } else {
        colTopBg[x] = topMed;
        colBotBg[x] = botMed;
      }
    }
  }

  const isPixelOnGraphicGuide = (x: number, y: number): RGB | undefined =>
    lineRows.get(y) ?? lineCols.get(x) ?? dashedRows.get(y) ?? dashedCols.get(x);

  const rawInk = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const tY = dh > 1 ? y / (dh - 1) : 0.5;
    const rbg = rowBg[y];
    const rbgLum = lum(rbg);
    const lineColor = isGradientBg ? undefined : lineRows.get(y);
    const dashRowColor = isGradientBg ? undefined : dashedRows.get(y);
    const inCoreY = y >= coreY0 && y <= coreY1;
    const inStrictY = y >= strictY0 && y <= strictY1;

    for (let x = 0; x < dw; x++) {
      const idx = y * dw + x;
      if (protectedMask[idx]) continue;

      const colColor = isGradientBg ? undefined : lineCols.get(x);
      const dashColColor = isGradientBg ? undefined : dashedCols.get(x);
      const px = getPx(offX + x, offY + y);
      const inCore = inCoreY && x >= coreX0 && x <= coreX1;
      const inStrict = inStrictY && x >= strictX0 && x <= strictX1;

      if (colTopBg && colBotBg) {
        const topC = colTopBg[x];
        const botC = colBotBg[x];
        const localBg: RGB = {
          r: Math.round(topC.r + (botC.r - topC.r) * tY),
          g: Math.round(topC.g + (botC.g - topC.g) * tY),
          b: Math.round(topC.b + (botC.b - topC.b) * tY),
        };
        const dLocal = colorDist(px, localBg);
        const dLumLocal = Math.abs(lum(px) - lum(localBg));
        const dText = colorDist(px, textRGB);
        if (inCore) {
          if (dLocal > 18 || dLumLocal > 11 || (textDistinctFromBg && dText * 1.15 < dLocal)) {
            rawInk[idx] = 1;
          }
        } else if (
          (dLocal > 26 || dLumLocal > 16) &&
          (!textDistinctFromBg || dText <= dLocal * 1.25)
        ) {
          rawInk[idx] = 1;
        }
        continue;
      }

      const dBg = colorDist(px, rbg);
      const dLum = Math.abs(lum(px) - rbgLum);
      if (inCore ? dBg <= coreDistThresh && dLum <= coreLumThresh : dBg <= outerDistThresh && dLum <= outerLumThresh) {
        continue;
      }
      // Outside the block's strict rect, ignore weak JPEG/edge tints that are clearly closer to background than glyph ink
      if (!inStrict && textDistinctFromBg) {
        const dText = colorDist(px, textRGB);
        if (dBg < 44 && dBg * 1.15 < dText) continue;
      }

      const structColor = lineColor ?? colColor;
      if (structColor) {
        const dLine = colorDist(px, structColor);
        const dText = colorDist(px, textRGB);
        if (colorDist(structColor, textRGB) > 48 && dText + 14 < dLine) {
          rawInk[idx] = 1;
        }
        continue;
      }

      const dashColor = dashRowColor ?? dashColColor;
      if (dashColor) {
        const dDash = colorDist(px, dashColor);
        const dText = colorDist(px, textRGB);
        const dashDiffersFromText = colorDist(dashColor, textRGB) > 48;

        if (!inStrict) {
          // Fuori dal perimetro stretto del testo: conserva i tratteggi grafici verificati
          if (dashDiffersFromText && dText + 14 < dDash) {
            rawInk[idx] = 1;
          }
          continue;
        }

        if (dashDiffersFromText && dDash <= dText + 10) {
          continue;
        }
      }

      rawInk[idx] = 1;
    }
  }

  const isTextInk = new Uint8Array(dw * dh);
  const queue = new Int32Array(dw * dh);
  let qHead = 0;
  let qTail = 0;

  for (let y = coreY0; y <= coreY1; y++) {
    for (let x = coreX0; x <= coreX1; x++) {
      const idx = y * dw + x;
      if (!rawInk[idx] || protectedMask[idx] || isTextInk[idx]) continue;
      const inStrict =
        x >= strictX0 && x <= strictX1 && y >= strictY0 && y <= strictY1;
      if (!inStrict && !isGradientBg && isPixelOnGraphicGuide(x, y)) continue;
      isTextInk[idx] = 1;
      queue[qTail++] = idx;
    }
  }

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % dw;
    const cy = (cur - cx) / dw;
    for (let ny = Math.max(0, cy - 1); ny <= Math.min(dh - 1, cy + 1); ny++) {
      for (let nx = Math.max(0, cx - 1); nx <= Math.min(dw - 1, cx + 1); nx++) {
        const nIdx = ny * dw + nx;
        if (!rawInk[nIdx] || protectedMask[nIdx] || isTextInk[nIdx]) continue;
        const nInStrict =
          nx >= strictX0 && nx <= strictX1 && ny >= strictY0 && ny <= strictY1;
        if (!nInStrict && !isGradientBg && isPixelOnGraphicGuide(nx, ny)) continue;
        isTextInk[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
  }

  const diacriticReachPx = Math.max(2, Math.round(fontSizeHint * 0.25 * scale));
  const maxDiacriticPixels = Math.max(
    18,
    Math.round(fontSizeHint * fontSizeHint * scale * scale * 0.3)
  );
  const visitedRim = new Uint8Array(dw * dh);
  const compIndices = new Int32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const startIdx = y * dw + x;
      if (
        !rawInk[startIdx] ||
        isTextInk[startIdx] ||
        visitedRim[startIdx] ||
        protectedMask[startIdx]
      ) {
        continue;
      }

      let cHead = 0;
      let cTail = 0;
      let touchesOuterEdge = false;
      let hitsGraphicGuide = false;
      let minDistToStrict = Infinity;
      visitedRim[startIdx] = 1;
      compIndices[cTail++] = startIdx;

      while (cHead < cTail) {
        const cur = compIndices[cHead++];
        const cx = cur % dw;
        const cy = (cur - cx) / dw;
        if (cx === 0 || cx === dw - 1 || cy === 0 || cy === dh - 1) {
          touchesOuterEdge = true;
        }
        if (!isGradientBg && isPixelOnGraphicGuide(cx, cy)) {
          hitsGraphicGuide = true;
        }
        const distX = cx < strictX0 ? strictX0 - cx : cx > strictX1 ? cx - strictX1 : 0;
        const distY = cy < strictY0 ? strictY0 - cy : cy > strictY1 ? cy - strictY1 : 0;
        const dStrict = Math.max(distX, distY);
        if (dStrict < minDistToStrict) minDistToStrict = dStrict;

        for (let ny = Math.max(0, cy - 1); ny <= Math.min(dh - 1, cy + 1); ny++) {
          for (let nx = Math.max(0, cx - 1); nx <= Math.min(dw - 1, cx + 1); nx++) {
            const nIdx = ny * dw + nx;
            if (
              rawInk[nIdx] &&
              !isTextInk[nIdx] &&
              !visitedRim[nIdx] &&
              !protectedMask[nIdx]
            ) {
              visitedRim[nIdx] = 1;
              compIndices[cTail++] = nIdx;
            }
          }
        }
      }

      if (
        !touchesOuterEdge &&
        !hitsGraphicGuide &&
        cTail <= maxDiacriticPixels &&
        minDistToStrict <= diacriticReachPx
      ) {
        for (let i = 0; i < cTail; i++) {
          isTextInk[compIndices[i]] = 1;
        }
      }
    }
  }

  // 6. Dilate text-ink mask with Euclidean radius to erase 100% of subpixel anti-aliased glyph halos
  // while preserving active neighbors, continuous rules, and dashed graphic lines.
  const dilateR = Math.max(1, Math.min(4, Math.ceil(scale * 0.95)));
  const dilateR2 = dilateR * dilateR + 0.5;
  const dilated = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const idx = y * dw + x;
      if (protectedMask[idx]) continue;
      if (isTextInk[idx]) {
        dilated[idx] = 1;
        continue;
      }
      let neighborInk = false;
      for (let ny = Math.max(0, y - dilateR); ny <= Math.min(dh - 1, y + dilateR); ny++) {
        const dy2 = (ny - y) * (ny - y);
        for (let nx = Math.max(0, x - dilateR); nx <= Math.min(dw - 1, x + dilateR); nx++) {
          if (dy2 + (nx - x) * (nx - x) <= dilateR2 && isTextInk[ny * dw + nx]) {
            neighborInk = true;
            break;
          }
        }
        if (neighborInk) break;
      }
      if (neighborInk) {
        const inStrictDil = x >= strictX0 && x <= strictX1 && y >= strictY0 && y <= strictY1;
        const structColor = isGradientBg ? undefined : lineRows.get(y) ?? lineCols.get(x);
        const dashOnlyColor = isGradientBg ? undefined : dashedRows.get(y) ?? dashedCols.get(x);
        const structOrDashColor =
          structColor ??
          (dashOnlyColor && (!inStrictDil || (textDistinctFromBg && colorDist(dashOnlyColor, textRGB) > 48))
            ? dashOnlyColor
            : undefined);
        if (structOrDashColor) {
          const px = getPx(offX + x, offY + y);
          if (
            colorDist(px, structOrDashColor) > 42 &&
            (!textDistinctFromBg || colorDist(px, textRGB) < colorDist(px, structOrDashColor))
          ) {
            dilated[idx] = 1;
          }
        } else {
          const adjLine = isGradientBg
            ? undefined
            : lineRows.get(y - 1) ??
              lineRows.get(y + 1) ??
              lineCols.get(x - 1) ??
              lineCols.get(x + 1) ??
              (!inStrictDil
                ? dashedRows.get(y - 1) ??
                  dashedRows.get(y + 1) ??
                  dashedCols.get(x - 1) ??
                  dashedCols.get(x + 1)
                : undefined);
          const px = getPx(offX + x, offY + y);
          if (
            !(
              adjLine &&
              colorDist(px, adjLine) < 42 &&
              (!textDistinctFromBg || colorDist(adjLine, textRGB) > 48 || colorDist(px, adjLine) < colorDist(px, textRGB))
            )
          ) {
            dilated[idx] = 1;
          }
        }
      }
    }
  }

  // Check whether the surrounding non-ink background is photographic/gradient/textured
  const leftClean: RGB[] = [];
  const rightClean: RGB[] = [];
  for (let y = 0; y < dh; y += sampleStepY) {
    for (let x = 0; x < Math.min(dw, Math.max(2, Math.floor(dw * 0.25))); x++) {
      if (!dilated[y * dw + x]) leftClean.push(getPx(offX + x, offY + y));
    }
    for (let x = Math.max(0, Math.floor(dw * 0.75)); x < dw; x++) {
      if (!dilated[y * dw + x]) rightClean.push(getPx(offX + x, offY + y));
    }
  }
  const horizGradientDiff =
    leftClean.length >= 4 && rightClean.length >= 4
      ? colorDist(medianRgb(leftClean, bgRGB), medianRgb(rightClean, bgRGB))
      : 0;

  let nonInkOutliers = 0;
  let nonInkTotal = 0;
  for (let y = 0; y < dh; y += sampleStepY) {
    const rbg = rowBg[y];
    for (let x = 0; x < dw; x += sampleStepX) {
      if (
        !dilated[y * dw + x] &&
        !lineRows.has(y) &&
        !lineCols.has(x) &&
        !dashedRows.has(y) &&
        !dashedCols.has(x)
      ) {
        nonInkTotal++;
        if (colorDist(getPx(offX + x, offY + y), rbg) > 22) {
          nonInkOutliers++;
        }
      }
    }
  }
  const isTexturedOrGradient =
    (options?.blockSource === 'ocr' && (horizGradientDiff > 14 || nonInkOutliers > nonInkTotal * 0.14)) ||
    horizGradientDiff > 22 ||
    (nonInkTotal >= 12 && nonInkOutliers / nonInkTotal > 0.22);

  // 7. Construct clean patch ImageData
  const out = new ImageData(dw, dh);
  const cleanRowFills: RGB[] = new Array(dh);

  const shouldBridgeDashedRow = (x: number, y: number, dashColor: RGB): boolean => {
    let leftMatch = false;
    let rightMatch = false;
    for (let k = 1; k <= 3; k++) {
      const lx = x - k;
      if (lx >= 0 && !dilated[y * dw + lx]) {
        if (colorDist(getPx(offX + lx, offY + y), dashColor) <= 44) leftMatch = true;
        break;
      }
    }
    for (let k = 1; k <= 3; k++) {
      const rx = x + k;
      if (rx < dw && !dilated[y * dw + rx]) {
        if (colorDist(getPx(offX + rx, offY + y), dashColor) <= 44) rightMatch = true;
        break;
      }
    }
    return leftMatch && rightMatch;
  };

  const shouldBridgeDashedCol = (x: number, y: number, dashColor: RGB): boolean => {
    let topMatch = false;
    let botMatch = false;
    for (let k = 1; k <= 3; k++) {
      const ty = y - k;
      if (ty >= 0 && !dilated[ty * dw + x]) {
        if (colorDist(getPx(offX + x, offY + ty), dashColor) <= 44) topMatch = true;
        break;
      }
    }
    for (let k = 1; k <= 3; k++) {
      const by = y + k;
      if (by < dh && !dilated[by * dw + x]) {
        if (colorDist(getPx(offX + x, offY + by), dashColor) <= 44) botMatch = true;
        break;
      }
    }
    return topMatch && botMatch;
  };

  for (let y = 0; y < dh; y++) {
    const rbg = rowBg[y];
    const lineColor = lineRows.get(y);
    const dashRowColor = dashedRows.get(y);

    const interiorBgSamples: RGB[] = [];
    for (let x = 0; x < dw; x += 2) {
      if (
        !dilated[y * dw + x] &&
        !lineRows.has(y) &&
        !lineCols.has(x) &&
        !dashedRows.has(y) &&
        !dashedCols.has(x)
      ) {
        const p = getPx(offX + x, offY + y);
        if (colorDist(p, rbg) <= 28) interiorBgSamples.push(p);
      }
    }
    const cleanRowFill = interiorBgSamples.length >= 3 ? medianRgb(interiorBgSamples, rbg) : rbg;
    cleanRowFills[y] = cleanRowFill;

    for (let x = 0; x < dw; x++) {
      const idx = y * dw + x;
      const pIdx = idx * 4;

      if (dilated[idx]) {
        const dashColColor = dashedCols.get(x);
        const bridgedDash =
          dashRowColor && shouldBridgeDashedRow(x, y, dashRowColor)
            ? dashRowColor
            : dashColColor && shouldBridgeDashedCol(x, y, dashColColor)
              ? dashColColor
              : undefined;
        const fill = lineColor ?? lineCols.get(x) ?? bridgedDash ?? cleanRowFill;
        out.data[pIdx] = fill.r;
        out.data[pIdx + 1] = fill.g;
        out.data[pIdx + 2] = fill.b;
        out.data[pIdx + 3] = 255;
      } else if (transparentPreserved) {
        out.data[pIdx] = 0;
        out.data[pIdx + 1] = 0;
        out.data[pIdx + 2] = 0;
        out.data[pIdx + 3] = 0;
      } else {
        const orig = getPx(offX + x, offY + y);
        out.data[pIdx] = orig.r;
        out.data[pIdx + 1] = orig.g;
        out.data[pIdx + 2] = orig.b;
        out.data[pIdx + 3] = 255;
      }
    }
  }

  if (
    isTexturedOrGradient &&
    lineRows.size === 0 &&
    lineCols.size === 0 &&
    dashedRows.size === 0 &&
    dashedCols.size === 0
  ) {
    inpaintTexturedMask(
      out,
      dw,
      dh,
      dilated,
      getPx,
      offX,
      offY,
      sw,
      sh,
      textRGB,
      textDistinctFromBg,
      (y) => cleanRowFills[y] ?? bgRGB
    );
  }

  return { dx, dy, dw, dh, imageData: out };
}

/**
 * Paints an area-erase rectangle cleanly:
 * - When overlapping a detected PDF image with textlessCanvas available, removes ONLY text pixels
 *   present on top of the image and restores the exact underlying image pixels!
 * - Otherwise blends per row surrounding background colors cleanly.
 */
function applyAreaEraseMask(
  targetCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  maskRect: { x: number; y: number; width: number; height: number },
  scale: number,
  fallbackBgHex: string,
  textlessCanvas?: HTMLCanvasElement | null,
  imageRegions?: PdfImageRegion[]
) {
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
    targetCtx.fillStyle = fallbackBgHex || '#ffffff';
    targetCtx.fillRect(
      maskRect.x * scale,
      maskRect.y * scale,
      maskRect.width * scale,
      maskRect.height * scale
    );
    return;
  }

  const dx = Math.max(0, Math.floor(maskRect.x * scale));
  const dy = Math.max(0, Math.floor(maskRect.y * scale));
  const x2 = Math.min(sourceCanvas.width, Math.ceil((maskRect.x + maskRect.width) * scale));
  const y2 = Math.min(sourceCanvas.height, Math.ceil((maskRect.y + maskRect.height) * scale));
  const dw = x2 - dx;
  const dh = y2 - dy;
  if (dw <= 0 || dh <= 0) return;

  const overlapsPdfImage = Boolean(
    imageRegions && imageRegions.some((img) => !img.isDeleted && rectsOverlap(maskRect, img))
  );
  const tlCtx =
    overlapsPdfImage &&
    textlessCanvas &&
    textlessCanvas.width === sourceCanvas.width &&
    textlessCanvas.height === sourceCanvas.height
      ? textlessCanvas.getContext('2d', { willReadFrequently: true })
      : null;

  if (tlCtx) {
    const srcPatch = srcCtx.getImageData(dx, dy, dw, dh).data;
    const bgPatch = tlCtx.getImageData(dx, dy, dw, dh).data;
    const rawDiff = new Uint8Array(dw * dh);
    let diffCount = 0;

    for (let i = 0; i < dw * dh; i++) {
      const pIdx = i * 4;
      const diff =
        Math.abs(srcPatch[pIdx] - bgPatch[pIdx]) +
        Math.abs(srcPatch[pIdx + 1] - bgPatch[pIdx + 1]) +
        Math.abs(srcPatch[pIdx + 2] - bgPatch[pIdx + 2]);
      if (diff > 5) {
        rawDiff[i] = 1;
        diffCount++;
      }
    }

    if (diffCount > 0) {
      const out = new ImageData(dw, dh);
      const r = Math.max(1, Math.min(3, Math.ceil(scale * 0.85)));
      const r2 = r * r + 0.5;
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const idx = y * dw + x;
          const pIdx = idx * 4;
          let hit = rawDiff[idx] === 1;
          if (!hit) {
            for (let ny = Math.max(0, y - r); ny <= Math.min(dh - 1, y + r); ny++) {
              const dy2 = (ny - y) * (ny - y);
              for (let nx = Math.max(0, x - r); nx <= Math.min(dw - 1, x + r); nx++) {
                if (dy2 + (nx - x) * (nx - x) <= r2 && rawDiff[ny * dw + nx]) {
                  hit = true;
                  break;
                }
              }
              if (hit) break;
            }
          }
          if (hit) {
            out.data[pIdx] = bgPatch[pIdx];
            out.data[pIdx + 1] = bgPatch[pIdx + 1];
            out.data[pIdx + 2] = bgPatch[pIdx + 2];
            out.data[pIdx + 3] = 255;
          }
        }
      }
      const temp = document.createElement('canvas');
      temp.width = dw;
      temp.height = dh;
      const tCtx = temp.getContext('2d');
      if (tCtx) {
        tCtx.putImageData(out, 0, 0);
        targetCtx.drawImage(temp, dx, dy);
      }
      temp.width = 0;
      temp.height = 0;
      return;
    }
  }

  const margin = Math.max(4, Math.round(7 * scale));
  const sx = Math.max(0, dx - margin);
  const sx2 = Math.min(sourceCanvas.width, x2 + margin);
  const sw = sx2 - sx;
  const data = srcCtx.getImageData(sx, dy, sw, dh).data;

  const offX = dx - sx;
  const fallbackRgb = hexToRgb(fallbackBgHex || '#ffffff');
  const getPx = (rx: number, ry: number): RGB => {
    const cx = Math.max(0, Math.min(sw - 1, rx));
    const cy = Math.max(0, Math.min(dh - 1, ry));
    const idx = (cy * sw + cx) * 4;
    return { r: data[idx], g: data[idx + 1], b: data[idx + 2] };
  };

  const globalEdgeSamples: RGB[] = [];
  for (let y = 0; y < dh; y += Math.max(1, Math.floor(dh / 20))) {
    for (let x = 0; x < offX; x += 2) globalEdgeSamples.push(getPx(x, y));
    for (let x = offX + dw; x < sw; x += 2) globalEdgeSamples.push(getPx(x, y));
  }
  const globalBg = dominantModeRgb(globalEdgeSamples, fallbackRgb);

  const out = new ImageData(dw, dh);
  for (let y = 0; y < dh; y++) {
    const rowEdges: RGB[] = [];
    for (let x = 0; x < offX; x++) rowEdges.push(getPx(x, y));
    for (let x = offX + dw; x < sw; x++) rowEdges.push(getPx(x, y));

    const fill = rowEdges.length >= 4 ? dominantModeRgb(rowEdges, globalBg) : globalBg;
    for (let x = 0; x < dw; x++) {
      const pIdx = (y * dw + x) * 4;
      out.data[pIdx] = fill.r;
      out.data[pIdx + 1] = fill.g;
      out.data[pIdx + 2] = fill.b;
      out.data[pIdx + 3] = 255;
    }
  }

  const temp = document.createElement('canvas');
  temp.width = dw;
  temp.height = dh;
  const tCtx = temp.getContext('2d');
  if (tCtx) {
    tCtx.putImageData(out, 0, 0);
    targetCtx.drawImage(temp, dx, dy);
  }
  temp.width = 0;
  temp.height = 0;
}

/**
 * Applies smart ink-only erasure patches onto targetCtx using sourceCanvas (unmodified original page)
 * and optional textlessCanvas (pure underlying images/graphics) for all deleted or modified native/OCR blocks.
 */
export function applySmartMasksToCanvas(
  targetCtx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  blocks: TextBlock[],
  scale: number,
  textlessCanvas?: HTMLCanvasElement | null,
  imageRegions?: PdfImageRegion[]
) {
  const activeNeighborPool = blocks.filter(
    (b) =>
      !b.isDeleted &&
      !(b.originalText === '' && b.text === '') &&
      b.source !== 'added'
  );

  for (const block of blocks) {
    if (
      !(block.isDeleted || block.isModified || block.text !== block.originalText) ||
      block.source === 'added'
    ) {
      continue;
    }

    // For custom area-erase masks (text === '' and originalText === ''), restore image textless pixels or blend cleanly
    if (block.originalText === '' && block.text === '') {
      applyAreaEraseMask(
        targetCtx,
        sourceCanvas,
        block.maskRect,
        scale,
        block.backgroundColor || '#ffffff',
        textlessCanvas,
        imageRegions
      );
      continue;
    }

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

/**
 * Exports a transparent PNG patch for canvas/overlay embedding if needed.
 */
export async function buildSmartMaskPngBytes(
  sourceCanvas: HTMLCanvasElement,
  block: TextBlock,
  scale: number,
  textlessCanvas?: HTMLCanvasElement | null
): Promise<{
  pngBytes: Uint8Array;
  viewRect: { x: number; y: number; width: number; height: number };
} | null> {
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
      textlessCanvas,
    }
  );
  if (!patch) return null;

  const temp = document.createElement('canvas');
  temp.width = patch.dw;
  temp.height = patch.dh;
  const tCtx = temp.getContext('2d');
  if (!tCtx) return null;
  tCtx.putImageData(patch.imageData, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) => temp.toBlob(resolve, 'image/png'));
  temp.width = 0;
  temp.height = 0;
  if (!blob) return null;

  return {
    pngBytes: new Uint8Array(await blob.arrayBuffer()),
    viewRect: {
      x: patch.dx / scale,
      y: patch.dy / scale,
      width: patch.dw / scale,
      height: patch.dh / scale,
    },
  };
}

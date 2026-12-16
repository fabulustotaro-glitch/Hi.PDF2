import { Document, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { buildPdfJsDocumentParams, computeSafePreviewScale } from './pdfjsConfig';

export type CompressionProfile = 'light' | 'balanced' | 'compact';
export type ConvertTargetFormat = 'png' | 'jpeg' | 'webp' | 'docx' | 'html' | 'txt' | 'pdf';

export interface PdfQueueItem {
  id: string;
  file: File;
  pageCount: number;
  bytesLength: number;
  rotation: number;
  previewUrl: string | null;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  originalSize: number;
  compressedSize: number;
  pageCount: number;
  usedVectorFallback: boolean;
}

export interface ConvertFilesResult {
  blob: Blob;
  filename: string;
  outputCount: number;
}

export function triggerFileDownload(data: Blob | Uint8Array, filename: string, mimeType?: string): void {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([new Uint8Array(data)], { type: mimeType ?? 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').trim() || 'documento';
}

export function formatPtsToMm(pt: number): string {
  return ((pt * 25.4) / 72).toFixed(1);
}

export interface InputFilePreviewMeta {
  previewUrl: string | null;
  pageCount?: number;
  widthPx?: number;
  heightPx?: number;
  textExcerpt?: string;
}

async function inspectAndPreviewPdfBytes(
  pdfBytes: Uint8Array,
  targetWidthPx = 320
): Promise<{ previewUrl: string | null; pageCount: number }> {
  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({ data: pdfBytes.slice() })
  );
  try {
    const pdfJsDoc = await loadingTask.promise;
    const pageCount = pdfJsDoc.numPages;
    let dataUrl: string | null = null;
    try {
      const page = await pdfJsDoc.getPage(1);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = Math.min(2.0, Math.max(0.25, targetWidthPx / Math.max(1, baseVp.width)));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      dataUrl = null;
    }
    return { previewUrl: dataUrl, pageCount };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

export async function renderPdfFirstPagePreview(
  pdfBytes: Uint8Array,
  targetWidthPx = 320
): Promise<string | null> {
  try {
    const { previewUrl } = await inspectAndPreviewPdfBytes(pdfBytes, targetWidthPx);
    return previewUrl;
  } catch {
    return null;
  }
}

export async function generateInputFilePreview(file: File): Promise<InputFilePreviewMeta> {
  const lower = file.name.toLowerCase();
  const type = file.type.toLowerCase();

  if (type === 'application/pdf' || lower.endsWith('.pdf')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const { previewUrl, pageCount } = await inspectAndPreviewPdfBytes(bytes, 320);
      return { previewUrl, pageCount };
    } catch {
      try {
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        return { previewUrl: null, pageCount: doc.getPageCount() };
      } catch {
        return { previewUrl: null };
      }
    }
  }

  if (type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower)) {
    try {
      const img = await readImageElement(file);
      const maxEdge = 320;
      const ratio = Math.min(1, maxEdge / Math.max(1, img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { alpha: false });
      let dataUrl: string | null = null;
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      }
      canvas.width = 0;
      canvas.height = 0;
      return {
        previewUrl: dataUrl,
        widthPx: img.naturalWidth,
        heightPx: img.naturalHeight,
      };
    } catch {
      return { previewUrl: null };
    }
  }

  try {
    const raw = await file.text();
    const cleaned =
      type.includes('html') || /\.(html?)$/i.test(lower)
        ? raw
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : raw.trim();
    return {
      previewUrl: null,
      textExcerpt: cleaned.slice(0, 320) || '(Documento vuoto)',
    };
  } catch {
    return { previewUrl: null };
  }
}

export async function inspectPdfQueueItem(file: File): Promise<PdfQueueItem> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pageCount = 0;
  let previewUrl: string | null = null;

  try {
    const inspected = await inspectAndPreviewPdfBytes(bytes, 320);
    pageCount = inspected.pageCount;
    previewUrl = inspected.previewUrl;
  } catch {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    pageCount = doc.getPageCount();
  }

  return {
    id: `merge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    file,
    pageCount,
    bytesLength: bytes.length,
    rotation: 0,
    previewUrl,
  };
}

export async function mergePdfQueue(
  items: PdfQueueItem[],
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  const total = Math.max(1, items.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(i + 1, total);
    const srcBytes = new Uint8Array(await item.file.arrayBuffer());
    const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
    const indices = srcDoc.getPageIndices();
    const copiedPages = await merged.copyPages(srcDoc, indices);
    const extraRot = ((item.rotation || 0) % 360 + 360) % 360;
    for (const page of copiedPages) {
      if (extraRot !== 0) {
        const currentAngle = page.getRotation().angle;
        page.setRotation(degrees((currentAngle + extraRot) % 360));
      }
      merged.addPage(page);
    }
  }
  return merged.save({ useObjectStreams: true });
}

function getCompressionSettings(profile: CompressionProfile): { dpi: number; quality: number } {
  if (profile === 'light') return { dpi: 180, quality: 0.84 };
  if (profile === 'balanced') return { dpi: 144, quality: 0.72 };
  return { dpi: 108, quality: 0.56 };
}

function canvasToBytes(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Impossibile elaborare l’immagine della pagina.'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      mime,
      quality
    );
  });
}

export async function compressPdfDocument(
  file: File,
  profile: CompressionProfile,
  onProgress?: (current: number, total: number) => void
): Promise<CompressPdfResult> {
  const originalBytes = new Uint8Array(await file.arrayBuffer());
  const originalSize = originalBytes.length;
  const { dpi, quality } = getCompressionSettings(profile);
  const scale = dpi / 72;

  const srcPdfLib = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({ data: originalBytes.slice() })
  );
  const pdfJsDoc = await loadingTask.promise;

  try {
    const total = pdfJsDoc.numPages;
    const outPdf = await PDFDocument.create();

    for (let i = 1; i <= total; i++) {
      onProgress?.(i, total);
      const pdfJsPage = await pdfJsDoc.getPage(i);
      const srcPage = srcPdfLib.getPage(i - 1);
      const pageRotation = srcPage.getRotation().angle;
      const baseViewport = pdfJsPage.getViewport({ scale: 1 });
      const { width: origW, height: origH } = srcPage.getSize();

      const maxEdge = 6000;
      const clampedScale = Math.min(
        scale,
        maxEdge / Math.max(1, baseViewport.width),
        maxEdge / Math.max(1, baseViewport.height)
      );
      const renderViewport = pdfJsPage.getViewport({ scale: Math.max(0.5, clampedScale) });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(renderViewport.width));
      canvas.height = Math.max(1, Math.round(renderViewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Contesto grafico non disponibile.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await pdfJsPage.render({
        canvas,
        canvasContext: ctx,
        viewport: renderViewport,
      }).promise;

      const jpgBytes = await canvasToBytes(canvas, 'image/jpeg', quality);
      const embeddedJpg = await outPdf.embedJpg(jpgBytes);
      const newPage = outPdf.addPage([origW, origH]);
      if (pageRotation !== 0) {
        newPage.setRotation(degrees(pageRotation));
      }
      newPage.drawImage(embeddedJpg, {
        x: 0,
        y: 0,
        width: origW,
        height: origH,
      });

      canvas.width = 0;
      canvas.height = 0;
    }

    const rasterBytes = await outPdf.save({ useObjectStreams: true });

    // If source PDF was already ultra-light vector text, check stream-repack fallback
    if (rasterBytes.length >= originalSize) {
      const repackedDoc = await PDFDocument.create();
      const copied = await repackedDoc.copyPages(srcPdfLib, srcPdfLib.getPageIndices());
      copied.forEach((p) => repackedDoc.addPage(p));
      const vectorBytes = await repackedDoc.save({ useObjectStreams: true });
      if (vectorBytes.length < rasterBytes.length) {
        return {
          bytes: vectorBytes,
          originalSize,
          compressedSize: vectorBytes.length,
          pageCount: total,
          usedVectorFallback: true,
        };
      }
    }

    return {
      bytes: rasterBytes,
      originalSize,
      compressedSize: rasterBytes.length,
      pageCount: total,
      usedVectorFallback: false,
    };
  } finally {
    await loadingTask.destroy();
  }
}

async function readImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Impossibile leggere l’immagine "${file.name}".`));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sanitizeWinAnsiText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, ' ');
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isTextOrHtmlFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type === 'text/plain' ||
    file.type === 'text/html' ||
    lower.endsWith('.txt') ||
    lower.endsWith('.html') ||
    lower.endsWith('.htm')
  );
}

function extractReadableTextFromHtml(htmlString: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');
  doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
  return (doc.body?.innerText || doc.body?.textContent || '').trim();
}

export async function convertSuiteFiles(
  files: File[],
  targetFormat: ConvertTargetFormat,
  onProgress?: (current: number, total: number) => void
): Promise<ConvertFilesResult> {
  if (files.length === 0) {
    throw new Error('Seleziona almeno un file da convertire.');
  }

  // Case 1: Images or TXT/HTML -> single PDF
  if (targetFormat === 'pdf') {
    const outPdf = await PDFDocument.create();
    const hasTextFiles = files.some(isTextOrHtmlFile);

    if (hasTextFiles) {
      const font = await outPdf.embedFont(StandardFonts.Helvetica);
      const fontBold = await outPdf.embedFont(StandardFonts.HelveticaBold);
      const pageW = 595.28;
      const pageH = 841.89;
      const margin = 52;
      const maxWidth = pageW - margin * 2;
      const fontSize = 11;
      const lineHeight = 16;

      for (let idx = 0; idx < files.length; idx++) {
        onProgress?.(idx + 1, files.length);
        const file = files[idx];
        const raw = await file.text();
        const isHtml =
          file.type === 'text/html' ||
          file.name.toLowerCase().endsWith('.html') ||
          file.name.toLowerCase().endsWith('.htm');
        const cleanText = sanitizeWinAnsiText(isHtml ? extractReadableTextFromHtml(raw) : raw);
        const paragraphs = cleanText.split('\n');

        let page = outPdf.addPage([pageW, pageH]);
        let y = pageH - margin;

        if (files.length > 1) {
          page.drawText(sanitizeWinAnsiText(file.name), {
            x: margin,
            y,
            size: 12,
            font: fontBold,
            color: rgb(0.15, 0.23, 0.35),
          });
          y -= 24;
        }

        for (const para of paragraphs) {
          const trimmed = para.trimEnd();
          if (!trimmed) {
            y -= lineHeight * 0.75;
            if (y < margin) {
              page = outPdf.addPage([pageW, pageH]);
              y = pageH - margin;
            }
            continue;
          }

          const words = trimmed.split(/\s+/);
          let currentLine = '';
          for (const word of words) {
            const candidate = currentLine ? `${currentLine} ${word}` : word;
            const width = font.widthOfTextAtSize(candidate, fontSize);
            if (width > maxWidth && currentLine) {
              if (y < margin) {
                page = outPdf.addPage([pageW, pageH]);
                y = pageH - margin;
              }
              page.drawText(currentLine, {
                x: margin,
                y,
                size: fontSize,
                font,
                color: rgb(0.08, 0.11, 0.16),
              });
              y -= lineHeight;
              currentLine = word;
            } else {
              currentLine = candidate;
            }
          }

          if (currentLine) {
            if (y < margin) {
              page = outPdf.addPage([pageW, pageH]);
              y = pageH - margin;
            }
            page.drawText(currentLine, {
              x: margin,
              y,
              size: fontSize,
              font,
              color: rgb(0.08, 0.11, 0.16),
            });
            y -= lineHeight;
          }
        }
      }

      const bytes = await outPdf.save({ useObjectStreams: true });
      const baseName = files.length === 1 ? stripExtension(files[0].name) : 'documenti-uniti';
      return {
        blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
        filename: `${baseName}.pdf`,
        outputCount: outPdf.getPageCount(),
      };
    }

    for (let idx = 0; idx < files.length; idx++) {
      onProgress?.(idx + 1, files.length);
      const file = files[idx];
      const lower = file.name.toLowerCase();
      let embedded;
      if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || file.type === 'image/jpeg') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        embedded = await outPdf.embedJpg(bytes);
      } else if (lower.endsWith('.png') || file.type === 'image/png') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        embedded = await outPdf.embedPng(bytes);
      } else {
        const img = await readImageElement(file);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth);
        canvas.height = Math.max(1, img.naturalHeight);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contesto grafico non disponibile.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const pngBytes = await canvasToBytes(canvas, 'image/png', 1);
        embedded = await outPdf.embedPng(pngBytes);
        canvas.width = 0;
        canvas.height = 0;
      }

      const page = outPdf.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: embedded.width,
        height: embedded.height,
      });
    }
    const bytes = await outPdf.save({ useObjectStreams: true });
    const baseName = files.length === 1 ? stripExtension(files[0].name) : 'immagini-unite';
    return {
      blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
      filename: `${baseName}.pdf`,
      outputCount: files.length,
    };
  }

  // Case 2: Single PDF -> PNG / JPEG / WebP / TXT / HTML / DOCX
  const pdfFile = files[0];
  const pdfBytes = new Uint8Array(await pdfFile.arrayBuffer());
  const baseName = stripExtension(pdfFile.name);
  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({ data: pdfBytes.slice() })
  );
  const pdfJsDoc = await loadingTask.promise;

  try {
    const total = pdfJsDoc.numPages;

    if (targetFormat === 'html') {
      const sections: string[] = [];
      for (let i = 1; i <= total; i++) {
        onProgress?.(i, total);
        const page = await pdfJsDoc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter(Boolean)
          .join(' ');
        sections.push(
          `<section class="pdf-page"><h2>Pagina ${i}</h2><p>${escapeHtmlText(text)}</p></section>`
        );
      }
      const htmlDoc = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(baseName)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px 16px; }
  main { max-width: 780px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  .pdf-page { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px 28px; line-height: 1.65; }
  h2 { margin: 0 0 10px; font-size: 13px; color: #059669; text-transform: uppercase; letter-spacing: 0.04em; }
  p { margin: 0; font-size: 15px; white-space: pre-wrap; }
</style>
</head>
<body><main>${sections.join('\n')}</main></body>
</html>`;
      return {
        blob: new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }),
        filename: `${baseName}.html`,
        outputCount: total,
      };
    }

    if (targetFormat === 'txt') {
      const pageTexts: string[] = [];
      for (let i = 1; i <= total; i++) {
        onProgress?.(i, total);
        const page = await pdfJsDoc.getPage(i);
        const content = await page.getTextContent();
        const lines = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter(Boolean)
          .join(' ');
        pageTexts.push(`--- Pagina ${i} ---\n${lines}`);
      }
      return {
        blob: new Blob([pageTexts.join('\n\n')], { type: 'text/plain;charset=utf-8' }),
        filename: `${baseName}.txt`,
        outputCount: total,
      };
    }

    if (targetFormat === 'docx') {
      const children: Paragraph[] = [];
      for (let i = 1; i <= total; i++) {
        onProgress?.(i, total);
        const page = await pdfJsDoc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter(Boolean)
          .join(' ');
        children.push(
          new Paragraph({
            children: [new TextRun({ text: text || ' ', size: 22 })],
          })
        );
        if (i < total) {
          children.push(new Paragraph({ children: [new PageBreak()] }));
        }
      }
      const doc = new Document({
        sections: [{ children }],
      });
      const blob = await Packer.toBlob(doc);
      return {
        blob,
        filename: `${baseName}.docx`,
        outputCount: total,
      };
    }

    // Raster image formats: png | jpeg | webp (preserve original image resolution and 100% quality)
    const mime =
      targetFormat === 'png'
        ? 'image/png'
        : targetFormat === 'jpeg'
          ? 'image/jpeg'
          : 'image/webp';
    const ext = targetFormat === 'jpeg' ? 'jpg' : targetFormat;
    const zip = total > 1 ? new JSZip() : null;
    let singleBlob: Blob | null = null;

    for (let i = 1; i <= total; i++) {
      onProgress?.(i, total);
      const page = await pdfJsDoc.getPage(i);
      const baseVp = page.getViewport({ scale: 1 });

      // Detect highest native embedded image scale on this page so zero pixel detail is lost
      let desiredScale = 300 / 72; // Minimum 300 DPI
      try {
        const opList = await page.getOperatorList();
        const OPS = pdfjsLib.OPS;
        let ctm: number[] = [1, 0, 0, 1, 0, 0];
        const stack: number[][] = [];
        for (let k = 0; k < opList.fnArray.length; k++) {
          const fn = opList.fnArray[k];
          const args = opList.argsArray[k] as unknown[];
          if (fn === OPS.save) stack.push([...ctm]);
          else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
          else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
            ctm = pdfjsLib.Util.transform(ctm, args as number[]);
          } else if (fn === OPS.paintFormXObjectBegin) {
            stack.push([...ctm]);
            if (Array.isArray(args?.[0]) && args[0].length >= 6) {
              ctm = pdfjsLib.Util.transform(ctm, args[0] as number[]);
            }
          } else if (fn === OPS.paintFormXObjectEnd) {
            ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
          } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
            const pxW =
              fn === OPS.paintImageXObject
                ? (typeof args?.[1] === 'number' ? args[1] : 0)
                : ((args?.[0] as { width?: number } | undefined)?.width ?? 0);
            const pxH =
              fn === OPS.paintImageXObject
                ? (typeof args?.[2] === 'number' ? args[2] : 0)
                : ((args?.[0] as { height?: number } | undefined)?.height ?? 0);
            if (pxW > 0 && pxH > 0) {
              const m = pdfjsLib.Util.transform(baseVp.transform, ctm);
              const axisU = Math.hypot(m[0], m[1]);
              const axisV = Math.hypot(m[2], m[3]);
              if (axisU > 1 && axisV > 1) {
                desiredScale = Math.max(desiredScale, Math.min(600 / 72, pxW / axisU, pxH / axisV));
              }
            }
          }
        }
      } catch {
        // Fallback safely to 300 DPI
      }

      const safeScale = computeSafePreviewScale(baseVp.width, baseVp.height, desiredScale, false);
      const viewport = page.getViewport({ scale: safeScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Contesto grafico non disponibile.');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const bytes = await canvasToBytes(canvas, mime, 1.0);
      canvas.width = 0;
      canvas.height = 0;

      if (zip) {
        zip.file(`${baseName}_pag_${String(i).padStart(2, '0')}.${ext}`, bytes);
      } else {
        singleBlob = new Blob([new Uint8Array(bytes)], { type: mime });
      }
    }

    if (zip) {
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      return {
        blob: zipBlob,
        filename: `${baseName}_${ext.toUpperCase()}.zip`,
        outputCount: total,
      };
    }

    return {
      blob: singleBlob ?? new Blob(),
      filename: `${baseName}.${ext}`,
      outputCount: 1,
    };
  } finally {
    await loadingTask.destroy();
  }
}

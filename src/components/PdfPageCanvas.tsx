import { Check, Image as ImageIcon } from 'lucide-react';
import type * as pdfjsLib from 'pdfjs-dist';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorTool, PdfImageRegion, PdfPageModel, TextBlock } from '../types/pdf';
import {
  computeBlockTypographyCalibration,
  ensureBlockFontsLoaded,
  measureBaselineOffsetFromTop,
  measureBlockVisualBounds,
  resolveBlockCssFont,
  subscribeFontFaceLoaded,
} from '../utils/fontStyle';
import {
  applyPartialImageOverlapMasks,
  drawForegroundTextOverImageEdits,
  drawModifiedBlocksTextOnCanvas,
  isBlockOccludedByEditedImage,
  isOcrBlockOwnedByEditedImage,
  planForegroundBlocksOverImageEdits,
} from '../utils/pdfExporter';
import {
  extractMissingPageImages,
  hasDirtyFallbackImages,
  paintImageEditsOnCanvas,
  type HydratedImagePatch,
} from '../utils/pdfImageExtractor';
import { computeSafePreviewScale, isRenderingCancelledError } from '../utils/pdfjsConfig';
import {
  ensureReadableTextColor,
  getEffectiveBlockOrientation,
  isBlockInvisibleRenderingMode,
  sampleBackgroundColorFromCanvas,
  sampleTextAndBackgroundColors,
} from '../utils/pdfLoader';
import { applySmartMasksToCanvas } from '../utils/smartErase';

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const ALL_IMAGE_RESIZE_HANDLES: Array<{
  id: ResizeHandle;
  posClass: string;
  cursorClass: string;
}> = [
  { id: 'nw', posClass: '-left-1.5 -top-1.5', cursorClass: 'cursor-nwse-resize' },
  { id: 'n', posClass: 'left-1/2 -top-1.5 -translate-x-1/2', cursorClass: 'cursor-ns-resize' },
  { id: 'ne', posClass: '-right-1.5 -top-1.5', cursorClass: 'cursor-nesw-resize' },
  { id: 'e', posClass: '-right-1.5 top-1/2 -translate-y-1/2', cursorClass: 'cursor-ew-resize' },
  { id: 'se', posClass: '-right-1.5 -bottom-1.5', cursorClass: 'cursor-nwse-resize' },
  { id: 's', posClass: 'left-1/2 -bottom-1.5 -translate-x-1/2', cursorClass: 'cursor-ns-resize' },
  { id: 'sw', posClass: '-left-1.5 -bottom-1.5', cursorClass: 'cursor-nesw-resize' },
  { id: 'w', posClass: '-left-1.5 top-1/2 -translate-y-1/2', cursorClass: 'cursor-ew-resize' },
];

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  textOnlyPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  redactedStreamImageIds?: Set<string>;
  pageModel: PdfPageModel;
  pageIndex: number;
  zoom: number;
  tool: EditorTool;
  showTextFrames: boolean;
  selectedBlockIds: string[];
  selectedImageIds: string[];
  editingBlockId: string | null;
  onBecomeVisible: (pageIndex: number) => void;
  onSelectBlocks: (pageIndex: number, blockIds: string[], additive: boolean) => void;
  onSelectImages: (pageIndex: number, imageIds: string[], additive: boolean) => void;
  onStartInlineEdit: (pageIndex: number, blockId: string) => void;
  onUpdateBlockText: (pageId: string, blockId: string, newText: string, sampledBg?: string) => void;
  onFinishInlineEdit: () => void;
  onAddTextBlockAt: (pageId: string, x: number, y: number, sampledBg: string) => void;
  onMoveBlock: (
    pageId: string,
    blockId: string,
    newX: number,
    newY: number,
    recordHistory?: boolean
  ) => void;
  onMoveBlocks?: (
    pageId: string,
    moves: Array<{ blockId: string; x: number; y: number }>,
    recordHistory?: boolean
  ) => void;
  onMoveResizeImage: (
    pageId: string,
    imageId: string,
    rect: { x: number; y: number; width: number; height: number },
    recordHistory?: boolean
  ) => void;
  onEraseBlocksInRect: (
    pageId: string,
    rect: { x: number; y: number; width: number; height: number },
    sampledBg: string
  ) => void;
  onHydrateBlockColors: (
    pageId: string,
    blockId: string,
    colors: { backgroundColor: string; color: string }
  ) => void;
  onHydrateImages: (pageId: string, patches: Record<string, HydratedImagePatch>) => void;
  registerPageRef: (pageId: string, el: HTMLDivElement | null) => void;
  canEditImages?: boolean;
  onBlockedImageEdit?: () => void;
  isWorkspaceActive?: boolean;
}

function isEraseAreaMask(b: TextBlock): boolean {
  return b.source === 'native' && b.originalText === '' && b.text === '';
}

function sortBlocksReadingOrder(blocks: TextBlock[]): TextBlock[] {
  return [...blocks]
    .filter((b) => !b.isDeleted && !isEraseAreaMask(b))
    .sort((a, b) =>
      Math.abs(a.y - b.y) <= Math.min(a.height, b.height) * 0.55 ? a.x - b.x : a.y - b.y
    );
}

function findNearestBlockIndex(ordered: TextBlock[], x: number, y: number): number {
  if (ordered.length === 0) return -1;

  // Prefer direct hit first
  const direct = ordered.findIndex(
    (b) => x >= b.x - 4 && x <= b.x + b.width + 4 && y >= b.y - 3 && y <= b.y + b.height + 3
  );
  if (direct !== -1) return direct;

  // Otherwise pick nearest line vertically, then horizontally
  let bestIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < ordered.length; i++) {
    const b = ordered[i];
    const cx = Math.max(b.x, Math.min(x, b.x + b.width));
    const cy = Math.max(b.y, Math.min(y, b.y + b.height));
    const dist = Math.abs(y - cy) * 3 + Math.abs(x - cx);
    if (dist < bestScore) {
      bestScore = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Seleziona con precisione sub-pixel il blocco di testo effettivamente puntato,
 * risolvendo eventuali sovrapposizioni tra righe adiacenti scegliendo il blocco
 * il cui nucleo verticale ed estensione orizzontale sono più vicini al cursore.
 */
function pickBestBlockAtPoint(
  blocks: TextBlock[],
  x: number,
  y: number,
  pointerType?: string | null,
  zoom = 1
): TextBlock | null {
  let best: TextBlock | null = null;
  let bestScore = Infinity;
  const invZoom = 1 / Math.max(0.25, zoom);
  const isTouch = pointerType === 'touch';
  const padX = isTouch ? Math.max(3, 6 * invZoom) : Math.max(1.5, 2.2 * invZoom);
  const padY = isTouch ? Math.max(2.5, 6 * invZoom) : Math.max(1.2, 2.0 * invZoom);

  for (const b of blocks) {
    if (b.isDeleted || isEraseAreaMask(b)) continue;
    if (
      x < b.x - padX ||
      x > b.x + b.width + padX ||
      y < b.y - padY ||
      y > b.y + b.height + padY
    ) {
      continue;
    }

    const coreCenterY = b.y + b.height * 0.52;
    const dy = Math.abs(y - coreCenterY);
    const dxOutside = x < b.x ? b.x - x : x > b.x + b.width ? x - (b.x + b.width) : 0;
    const areaTieBreaker = Math.min(5, (b.width * b.height) / 5000);
    const addedPriority = b.source === 'added' ? -0.5 : 0;
    const score = dy * 4 + dxOutside * 3 + areaTieBreaker + addedPriority;

    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }

  return best;
}

/**
 * Calcola i blocchi intersecati dal rettangolo di selezione usando la fascia visiva
 * effettiva dei glifi (14%–86% dell'altezza), evitando di agganciare righe adiacenti
 * sfiorate solo sul margine esterno.
 */
function computeMarqueeHits(
  blocks: TextBlock[],
  rect: { x: number; y: number; width: number; height: number }
): string[] {
  const hits: string[] = [];
  for (const b of blocks) {
    if (b.isDeleted || isEraseAreaMask(b)) continue;
    const overlapX = Math.min(b.x + b.width, rect.x + rect.width) - Math.max(b.x, rect.x);
    if (overlapX <= 0) continue;

    const coreTop = b.y + b.height * 0.14;
    const coreBottom = b.y + b.height * 0.86;
    const coreHeight = Math.max(1, coreBottom - coreTop);
    const coreOverlapY =
      Math.min(coreBottom, rect.y + rect.height) - Math.max(coreTop, rect.y);
    if (coreOverlapY <= 0) continue;

    const minReqX = Math.min(b.width * 0.2, 2.5);
    const minReqY = Math.min(coreHeight * 0.35, Math.max(1.5, rect.height * 0.45));
    if (overlapX >= minReqX && coreOverlapY >= minReqY) {
      hits.push(b.id);
    }
  }
  return hits;
}

/**
 * Seleziona l'immagine o linea riconosciuta più specifica (area minore) sotto il cursore.
 */
function pickBestImageAtPoint(
  images: PdfImageRegion[] | undefined,
  x: number,
  y: number,
  zoom = 1
): PdfImageRegion | null {
  if (!images || images.length === 0) return null;
  let best: PdfImageRegion | null = null;
  let bestArea = Infinity;
  const invZoom = 1 / Math.max(0.25, zoom);

  for (const img of images) {
    if (img.isDeleted) continue;
    const isThinH = img.height <= 8 && img.width > img.height;
    const isThinV = img.width <= 8 && img.height > img.width;
    const isSmallBox = Math.min(img.width, img.height) <= 24;
    const thinPad = Math.min(7, Math.max(4, 5 * invZoom));
    const smallPad = Math.min(4.5, Math.max(2, 3 * invZoom));
    const padX = isThinV ? thinPad : isSmallBox ? smallPad : 2;
    const padY = isThinH ? thinPad : isSmallBox ? smallPad : 2;
    if (
      x < img.x - padX ||
      x > img.x + img.width + padX ||
      y < img.y - padY ||
      y > img.y + img.height + padY
    ) {
      continue;
    }
    const area = img.width * img.height;
    if (area <= bestArea) {
      bestArea = area;
      best = img;
    }
  }
  return best;
}

function computeResizedImageRect(
  origin: { x: number; y: number; width: number; height: number },
  handle: ResizeHandle,
  dx: number,
  dy: number,
  pageWidth: number,
  pageHeight: number,
  keepAspect: boolean
): { x: number; y: number; width: number; height: number } {
  const isThinH = origin.height <= 8 && origin.width >= origin.height * 2.5;
  const isThinV = origin.width <= 8 && origin.height >= origin.width * 2.5;
  const minW = isThinH ? Math.max(6, Math.min(12, origin.width)) : origin.width <= 10 ? Math.max(0.25, Math.min(6, origin.width)) : 12;
  const minH = isThinV ? Math.max(6, Math.min(12, origin.height)) : origin.height <= 10 ? Math.max(0.25, Math.min(6, origin.height)) : 12;
  const origRight = origin.x + origin.width;
  const origBottom = origin.y + origin.height;
  const aspect = origin.width / Math.max(0.1, origin.height);
  const isCorner = handle === 'nw' || handle === 'ne' || handle === 'se' || handle === 'sw';

  // Per linee sottili orizzontali/verticali preserva sempre esattamente lo spessore dell'asse sottile
  if (isThinH) {
    let left = origin.x;
    let right = origRight;
    if (handle.includes('w')) left = Math.max(0, Math.min(origRight - minW, origin.x + dx));
    if (handle.includes('e')) right = Math.min(pageWidth, Math.max(origin.x + minW, origRight + dx));
    return {
      x: Number(left.toFixed(2)),
      y: origin.y,
      width: Number(Math.max(minW, right - left).toFixed(2)),
      height: origin.height,
    };
  }
  if (isThinV) {
    let top = origin.y;
    let bottom = origBottom;
    if (handle.includes('n')) top = Math.max(0, Math.min(origBottom - minH, origin.y + dy));
    if (handle.includes('s')) bottom = Math.min(pageHeight, Math.max(origin.y + minH, origBottom + dy));
    return {
      x: origin.x,
      y: Number(top.toFixed(2)),
      width: origin.width,
      height: Number(Math.max(minH, bottom - top).toFixed(2)),
    };
  }

  let left = origin.x;
  let right = origRight;
  let top = origin.y;
  let bottom = origBottom;

  if (handle.includes('w')) left = Math.min(origRight - minW, origin.x + dx);
  if (handle.includes('e')) right = Math.max(origin.x + minW, origRight + dx);
  if (handle.includes('n')) top = Math.min(origBottom - minH, origin.y + dy);
  if (handle.includes('s')) bottom = Math.max(origin.y + minH, origBottom + dy);

  let width = right - left;
  let height = bottom - top;

  if (isCorner && keepAspect) {
    const scaleW = width / Math.max(0.1, origin.width);
    const scaleH = height / Math.max(0.1, origin.height);
    if (Math.abs(scaleW - 1) >= Math.abs(scaleH - 1)) {
      height = Math.max(minH, width / aspect);
      width = height * aspect;
    } else {
      width = Math.max(minW, height * aspect);
      height = width / aspect;
    }
    const maxAvailW = handle.includes('w') ? origRight : pageWidth - origin.x;
    const maxAvailH = handle.includes('n') ? origBottom : pageHeight - origin.y;
    if (width > maxAvailW) {
      width = maxAvailW;
      height = width / aspect;
    }
    if (height > maxAvailH) {
      height = maxAvailH;
      width = height * aspect;
    }
    if (width < minW) {
      width = minW;
      height = width / aspect;
    }
    if (height < minH) {
      height = minH;
      width = height * aspect;
    }
    if (handle.includes('w')) left = Math.max(0, origRight - width);
    else right = left + width;
    if (handle.includes('n')) top = Math.max(0, origBottom - height);
    else bottom = top + height;
  } else {
    left = Math.max(0, left);
    top = Math.max(0, top);
    width = Math.max(minW, Math.min(pageWidth - left, width));
    height = Math.max(minH, Math.min(pageHeight - top, height));
  }

  return {
    x: Number(left.toFixed(2)),
    y: Number(top.toFixed(2)),
    width: Number(width.toFixed(2)),
    height: Number(height.toFixed(2)),
  };
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(({
  pdfDoc,
  textlessPdfDoc,
  imageRedactedPdfDoc,
  textOnlyPdfDoc,
  redactedStreamImageIds,
  pageModel,
  pageIndex,
  zoom,
  tool,
  showTextFrames,
  selectedBlockIds,
  selectedImageIds,
  editingBlockId,
  onBecomeVisible,
  onSelectBlocks,
  onSelectImages,
  onStartInlineEdit,
  onUpdateBlockText,
  onFinishInlineEdit,
  onAddTextBlockAt,
  onMoveBlock,
  onMoveBlocks,
  onMoveResizeImage,
  onEraseBlocksInRect,
  onHydrateBlockColors,
  onHydrateImages,
  registerPageRef,
  canEditImages = true,
  onBlockedImageEdit,
  isWorkspaceActive = true,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textlessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textlessRenderKeyRef = useRef<string>('');
  const imageRedactedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRedactedRenderKeyRef = useRef<string>('');
  const textOnlyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textOnlyRenderKeyRef = useRef<string>('');
  const [renderedScale, setRenderedScale] = useState(1);
  const renderedScaleRef = useRef(0);
  const renderedPdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderedPageKeyRef = useRef<string>('');
  const [renderVersion, setRenderVersion] = useState(0);
  const [textlessVersion, setTextlessVersion] = useState(0);
  const [imageRedactedVersion, setImageRedactedVersion] = useState(0);
  const [textOnlyVersion, setTextOnlyVersion] = useState(0);
  const [asyncImagePaintTick, setAsyncImagePaintTick] = useState(0);
  const [fontLoadTick, setFontLoadTick] = useState(0);
  // Render only pages near viewport and release far-offscreen canvas memory on older mobile devices
  const [isNearViewport, setIsNearViewport] = useState(pageIndex < 2);

  // Marquee selection / erase drag state
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    startClientX: number;
    startClientY: number;
    currentClientX: number;
    currentClientY: number;
  } | null>(null);

  // Continuous range selection drag state (reading-order index)
  const [rangeAnchorIdx, setRangeAnchorIdx] = useState<number | null>(null);
  const [isDraggingRange, setIsDraggingRange] = useState(false);

  // Moving one or more selected text blocks together
  const [movingBlocks, setMovingBlocks] = useState<{
    primaryBlockId: string;
    origins: Array<{ blockId: string; originX: number; originY: number }>;
    minOriginX: number;
    minOriginY: number;
    maxOriginX: number;
    maxOriginY: number;
    pointerStartX: number;
    pointerStartY: number;
  } | null>(null);

  // Moving or resizing a recognized PDF image
  const [imageTransform, setImageTransform] = useState<{
    mode: 'move' | 'resize';
    handle?: ResizeHandle;
    imageId: string;
    originRect: { x: number; y: number; width: number; height: number };
    pointerStartX: number;
    pointerStartY: number;
  } | null>(null);

  // Track last touch tap for mobile double-tap inline editing
  const lastTapRef = useRef<{ blockId: string; time: number } | null>(null);
  // Track actual pointerType per interaction so hybrid devices (touch + mouse) behave accurately
  const stagePointerTypeRef = useRef<string | null>(null);
  const blockPointerTypeRef = useRef<string | null>(null);
  // Suppress stage click deselection immediately after a marquee drag, range drag, or block/image move
  const suppressNextStageClickRef = useRef(false);
  const movedDuringDragRef = useRef(false);
  const movedImageDuringDragRef = useRef(false);
  const pendingClickNarrowRef = useRef<string | null>(null);
  const pendingMultiToggleRef = useRef<string | null>(null);
  const onHydrateImagesRef = useRef(onHydrateImages);
  onHydrateImagesRef.current = onHydrateImages;
  const pageImagesRef = useRef(pageModel.images);
  pageImagesRef.current = pageModel.images;
  const isWorkspaceActiveRef = useRef(isWorkspaceActive);
  isWorkspaceActiveRef.current = isWorkspaceActive;
  const cachedStageRectRef = useRef<DOMRect | null>(null);
  const moveRafRef = useRef<number | null>(null);
  const pendingPointerMoveRef = useRef<{
    clientX: number;
    clientY: number;
    shiftKey: boolean;
  } | null>(null);

  const hiddenGhostBlockIds = useMemo(() => {
    const hidden = new Set<string>();
    const editedImages = pageModel.images?.filter((img) => img.isModified || img.isDeleted);
    if (!editedImages || editedImages.length === 0) return hidden;

    for (const b of pageModel.blocks) {
      if (b.isDeleted || b.isModified || isEraseAreaMask(b)) continue;
      if (
        isOcrBlockOwnedByEditedImage(b, editedImages) ||
        isBlockOccludedByEditedImage(b, editedImages)
      ) {
        hidden.add(b.id);
        continue;
      }
      if (isBlockInvisibleRenderingMode(b.id)) {
        const bArea = Math.max(1, b.width * b.height);
        const insideEditedImg = editedImages.some((img) => {
          const orig = img.originalRect ?? img;
          const ox = Math.max(0, Math.min(b.x + b.width, orig.x + orig.width) - Math.max(b.x, orig.x));
          const oy = Math.max(0, Math.min(b.y + b.height, orig.y + orig.height) - Math.max(b.y, orig.y));
          return (ox * oy) / bArea >= 0.32;
        });
        if (insideEditedImg) {
          hidden.add(b.id);
        }
      }
    }
    return hidden;
  }, [pageModel.blocks, pageModel.images]);

  const interactiveBlocks = useMemo(
    () =>
      hiddenGhostBlockIds.size === 0
        ? pageModel.blocks
        : pageModel.blocks.filter((b) => !hiddenGhostBlockIds.has(b.id)),
    [pageModel.blocks, hiddenGhostBlockIds]
  );

  const orderedActiveBlocks = useMemo(
    () => sortBlocksReadingOrder(interactiveBlocks),
    [interactiveBlocks]
  );

  // Observer 1: Active page tracking
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    registerPageRef(pageModel.id, el);

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        if (!isWorkspaceActiveRef.current) return;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
            onBecomeVisible(pageIndex);
          }
        }
      },
      { threshold: [0.35, 0.65] }
    );

    // Observer 2: Windowed memory management for mobile/older devices
    const memoryObserver = new IntersectionObserver(
      (entries) => {
        if (!isWorkspaceActiveRef.current) return;
        for (const entry of entries) {
          setIsNearViewport(entry.isIntersecting);
        }
      },
      { rootMargin: '380px 240px', threshold: 0 }
    );

    visibilityObserver.observe(el);
    memoryObserver.observe(el);

    return () => {
      visibilityObserver.disconnect();
      memoryObserver.disconnect();
      registerPageRef(pageModel.id, null);
    };
  }, [pageModel.id, pageIndex, onBecomeVisible, registerPageRef]);

  // Render original PDF page or release far-offscreen canvas memory
  useEffect(() => {
    if (!isNearViewport) {
      if (!isWorkspaceActiveRef.current) return;
      renderedScaleRef.current = 0;
      renderedPageKeyRef.current = '';
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      if (maskCanvasRef.current) {
        maskCanvasRef.current.width = 0;
        maskCanvasRef.current.height = 0;
      }
      if (textlessCanvasRef.current) {
        textlessCanvasRef.current.width = 0;
        textlessCanvasRef.current.height = 0;
        textlessCanvasRef.current = null;
      }
      textlessRenderKeyRef.current = '';
      if (imageRedactedCanvasRef.current) {
        imageRedactedCanvasRef.current.width = 0;
        imageRedactedCanvasRef.current.height = 0;
        imageRedactedCanvasRef.current = null;
      }
      imageRedactedRenderKeyRef.current = '';
      if (textOnlyCanvasRef.current) {
        textOnlyCanvasRef.current.width = 0;
        textOnlyCanvasRef.current.height = 0;
        textOnlyCanvasRef.current = null;
      }
      textOnlyRenderKeyRef.current = '';
      return;
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let idleHydrationId: number | null = null;
    let timerHydrationId: number | null = null;
    let zoomDebounceId: number | null = null;

    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
    const isCompactVp = typeof window !== 'undefined' && window.innerWidth < 768;
    const maxDpr = isCompactVp ? 1.5 : 2;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, maxDpr) : 1;
    const pageRenderKey = `${pageModel.originalPageIndex}:${totalRotation}`;
    const hasExistingBitmap =
      Boolean(canvasRef.current && canvasRef.current.width > 0) &&
      renderedPdfDocRef.current === pdfDoc &&
      renderedPageKeyRef.current === pageRenderKey &&
      renderedScaleRef.current > 0;

    if (hasExistingBitmap) {
      const approxScale = computeSafePreviewScale(
        totalRotation % 180 === 90 ? pageModel.height : pageModel.width,
        totalRotation % 180 === 90 ? pageModel.width : pageModel.height,
        zoom * dpr,
        isCompactVp
      );
      const prevScale = renderedScaleRef.current;
      if (prevScale > 0 && Math.abs(approxScale - prevScale) / prevScale < 0.045) {
        return;
      }
    }

    async function renderPage() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const page = await pdfDoc.getPage(pageModel.originalPageIndex + 1);
      if (cancelled) return;

      const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
      const safeScale = computeSafePreviewScale(
        baseVp.width,
        baseVp.height,
        zoom * dpr,
        isCompactVp
      );
      if (
        renderedPdfDocRef.current === pdfDoc &&
        renderedPageKeyRef.current === pageRenderKey &&
        renderedScaleRef.current > 0 &&
        canvas.width > 0 &&
        Math.abs(safeScale - renderedScaleRef.current) / renderedScaleRef.current < 0.045
      ) {
        return;
      }

      const attemptRender = async (targetScale: number) => {
        const viewport = page.getViewport({ scale: targetScale, rotation: totalRotation });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
        if (!cancelled) {
          renderedScaleRef.current = targetScale;
          renderedPdfDocRef.current = pdfDoc;
          renderedPageKeyRef.current = pageRenderKey;
          setRenderedScale(targetScale);
          setRenderVersion((v) => v + 1);

          const currentImages = pageImagesRef.current;
          if (currentImages && currentImages.length > 0) {
            const runImageHydration = () => {
              if (cancelled) return;
              const patches = extractMissingPageImages(
                page,
                { ...pageModel, images: pageImagesRef.current },
                canvas,
                targetScale,
                null
              );
              if (patches && !cancelled) {
                onHydrateImagesRef.current(pageModel.id, patches);
              }
            };

            if (currentImages.some((img) => img.isModified || img.isDeleted)) {
              runImageHydration();
            } else {
              const win = window as Window & {
                requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
              };
              if (typeof win.requestIdleCallback === 'function') {
                idleHydrationId = win.requestIdleCallback(runImageHydration, { timeout: 120 });
              } else {
                timerHydrationId = window.setTimeout(runImageHydration, 0);
              }
            }
          }
        }
      };

      try {
        await attemptRender(safeScale);
      } catch (err) {
        if (cancelled || isRenderingCancelledError(err)) {
          return;
        }
        // Fallback retry at conservative scale in case of high-res memory pressure
        try {
          const fallbackScale = Math.min(safeScale * 0.5, 0.9);
          await attemptRender(Math.max(0.25, fallbackScale));
        } catch {
          // Non-fatal fallback
        }
      }
    }

    if (hasExistingBitmap) {
      // Mantiene istantaneamente la preview CSS scalata via GPU durante lo zoom e ri-rasterizza al termine
      zoomDebounceId = window.setTimeout(() => {
        if (!cancelled) void renderPage();
      }, 150);
    } else {
      void renderPage();
    }

    return () => {
      cancelled = true;
      if (zoomDebounceId !== null) {
        window.clearTimeout(zoomDebounceId);
      }
      renderTask?.cancel();
      const win = window as Window & { cancelIdleCallback?: (id: number) => void };
      if (idleHydrationId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHydrationId);
      }
      if (timerHydrationId !== null) {
        window.clearTimeout(timerHydrationId);
      }
    };
  }, [
    pdfDoc,
    pageModel.originalPageIndex,
    pageModel.intrinsicRotation,
    pageModel.extraRotation,
    zoom,
    isNearViewport,
  ]);

  const hasModifiedOrAddedBlocks = useMemo(
    () =>
      pageModel.blocks.some(
        (b) => b.isDeleted || b.isModified || b.source === 'added' || b.text !== b.originalText
      ),
    [pageModel.blocks]
  );

  const needsFontRepaint = hasModifiedOrAddedBlocks || editingBlockId !== null;

  // Assicura il caricamento in memoria dei FontFace originali anche dopo idratazione lazy dei blocchi
  useEffect(() => {
    const unsubscribe = needsFontRepaint
      ? subscribeFontFaceLoaded(() => {
          setFontLoadTick((v) => v + 1);
        })
      : () => {};
    if (!isNearViewport || pageModel.blocks.length === 0) {
      return unsubscribe;
    }
    let cancelled = false;
    void ensureBlockFontsLoaded(pageModel.blocks).then((loadedAny) => {
      if (!cancelled && loadedAny && needsFontRepaint) {
        setFontLoadTick((v) => v + 1);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isNearViewport, pageModel.blocks, renderVersion, needsFontRepaint]);

  const hasImageEdits = useMemo(
    () => Boolean(pageModel.images?.some((img) => img.isModified || img.isDeleted)),
    [pageModel.images]
  );

  const needsTextlessBg = useMemo(
    () =>
      pageModel.blocks.some(
        (b) =>
          (b.isDeleted || b.isModified || b.text !== b.originalText) &&
          b.source === 'native'
      ) ||
      Boolean(
        pageModel.hasNativeText &&
          pageModel.images?.some(
            (img) =>
              !img.isDeleted &&
              (!img.pdfObjId ||
                ((hasImageEdits || selectedImageIds.length > 0) &&
                  (img.kind === 'mask' || img.isSegmentedSubImage)))
          )
      ),
    [pageModel.blocks, pageModel.hasNativeText, pageModel.images, hasImageEdits, selectedImageIds.length]
  );

  const hasAnyPageOverlay = hasModifiedOrAddedBlocks || hasImageEdits;

  const redactedIdsKey = useMemo(
    () => (redactedStreamImageIds ? Array.from(redactedStreamImageIds).sort().join(',') : ''),
    [redactedStreamImageIds]
  );

  // Lazily render stream-redacted PDF page (deleted/moved images removed physically while keeping text & vector shapes)
  useEffect(() => {
    if (!isNearViewport || !hasImageEdits || !imageRedactedPdfDoc || renderVersion === 0) return;
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;

    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
    const targetKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}:${redactedIdsKey}`;
    if (imageRedactedRenderKeyRef.current === targetKey && imageRedactedCanvasRef.current) {
      return;
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function renderImageRedacted() {
      if (!imageRedactedPdfDoc || !srcCanvas) return;
      try {
        const irPage = await imageRedactedPdfDoc.getPage(pageModel.originalPageIndex + 1);
        if (cancelled) return;
        const viewport = irPage.getViewport({
          scale: renderedScale,
          rotation: totalRotation,
        });

        const off = document.createElement('canvas');
        off.width = srcCanvas.width;
        off.height = srcCanvas.height;
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        if (!offCtx) return;

        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, off.width, off.height);

        renderTask = irPage.render({
          canvasContext: offCtx,
          viewport,
          canvas: off,
        });
        await renderTask.promise;
        if (!cancelled) {
          imageRedactedCanvasRef.current = off;
          imageRedactedRenderKeyRef.current = targetKey;
          setImageRedactedVersion((v) => v + 1);
        }
      } catch {
        // Ignore cancellation
      }
    }

    renderImageRedacted();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [
    isNearViewport,
    hasImageEdits,
    imageRedactedPdfDoc,
    redactedIdsKey,
    pageModel.originalPageIndex,
    pageModel.intrinsicRotation,
    pageModel.extraRotation,
    renderedScale,
    renderVersion,
  ]);

  // Lazily render textless background canvas (pure PDF images & graphics) when page has edited/deleted native text
  useEffect(() => {
    if (!isNearViewport || !needsTextlessBg || !textlessPdfDoc || renderVersion === 0) return;
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;

    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
    const targetKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}:${redactedIdsKey}`;
    if (textlessRenderKeyRef.current === targetKey && textlessCanvasRef.current) {
      return;
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function renderTextless() {
      if (!textlessPdfDoc || !srcCanvas) return;
      try {
        const tlPage = await textlessPdfDoc.getPage(pageModel.originalPageIndex + 1);
        if (cancelled) return;
        const viewport = tlPage.getViewport({
          scale: renderedScale,
          rotation: totalRotation,
        });

        const off = document.createElement('canvas');
        off.width = srcCanvas.width;
        off.height = srcCanvas.height;
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        if (!offCtx) return;

        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, off.width, off.height);

        renderTask = tlPage.render({
          canvasContext: offCtx,
          viewport,
          canvas: off,
          annotationMode: 0,
        });
        await renderTask.promise;
        if (!cancelled) {
          textlessCanvasRef.current = off;
          textlessRenderKeyRef.current = targetKey;
          setTextlessVersion((v) => v + 1);
        }
      } catch {
        // Ignore cancellation
      }
    }

    renderTextless();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [
    isNearViewport,
    needsTextlessBg,
    textlessPdfDoc,
    redactedIdsKey,
    pageModel.originalPageIndex,
    pageModel.intrinsicRotation,
    pageModel.extraRotation,
    renderedScale,
    renderVersion,
  ]);

  // Aggiorna automaticamente le immagini estratte con fallback dirty non appena textlessCanvas è pronto
  useEffect(() => {
    if (!isNearViewport || renderVersion === 0 || textlessVersion === 0) return;
    const srcCanvas = canvasRef.current;
    const tlCanvas = textlessCanvasRef.current;
    if (
      !srcCanvas ||
      !tlCanvas ||
      srcCanvas.width === 0 ||
      tlCanvas.width !== srcCanvas.width ||
      tlCanvas.height !== srcCanvas.height
    ) {
      return;
    }
    const imgs = pageImagesRef.current;
    if (!hasDirtyFallbackImages(imgs)) return;

    const patches = extractMissingPageImages(
      null,
      { ...pageModel, images: imgs },
      srcCanvas,
      renderedScale,
      tlCanvas,
      { allowRefreshDirtyFallback: true }
    );
    if (patches) {
      onHydrateImagesRef.current(pageModel.id, patches);
    }
  }, [isNearViewport, renderVersion, textlessVersion, renderedScale, pageModel]);

  // Lazily render transparent native vector text-only canvas so text over edited/deleted images
  // preserves 100% original PDF spacing, kerning and glyph dimensions
  const shouldWarmTextOnly = hasImageEdits || selectedImageIds.length > 0;
  useEffect(() => {
    if (!isNearViewport || !shouldWarmTextOnly || !textOnlyPdfDoc || renderVersion === 0) return;
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;

    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
    const targetKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}`;
    if (textOnlyRenderKeyRef.current === targetKey && textOnlyCanvasRef.current) {
      return;
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function renderTextOnly() {
      if (!textOnlyPdfDoc || !srcCanvas) return;
      try {
        const toPage = await textOnlyPdfDoc.getPage(pageModel.originalPageIndex + 1);
        if (cancelled) return;
        const viewport = toPage.getViewport({
          scale: renderedScale,
          rotation: totalRotation,
        });

        const off = document.createElement('canvas');
        off.width = srcCanvas.width;
        off.height = srcCanvas.height;
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        if (!offCtx) return;

        offCtx.clearRect(0, 0, off.width, off.height);
        renderTask = toPage.render({
          canvasContext: offCtx,
          viewport,
          canvas: off,
          background: 'rgba(0,0,0,0)',
          annotationMode: 0,
        });
        await renderTask.promise;
        if (!cancelled) {
          textOnlyCanvasRef.current = off;
          textOnlyRenderKeyRef.current = targetKey;
          setTextOnlyVersion((v) => v + 1);
        }
      } catch {
        // Ignore cancellation
      }
    }

    renderTextOnly();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [
    isNearViewport,
    shouldWarmTextOnly,
    textOnlyPdfDoc,
    pageModel.originalPageIndex,
    pageModel.intrinsicRotation,
    pageModel.extraRotation,
    renderedScale,
    renderVersion,
  ]);

  // Apply stream-redacted image background, smart text-erasure patches, moved/resized images & modified text
  useEffect(() => {
    const maskCanvas = maskCanvasRef.current;
    if (!isNearViewport || !hasAnyPageOverlay) {
      if (maskCanvas && (maskCanvas.width !== 0 || maskCanvas.height !== 0)) {
        maskCanvas.width = 0;
        maskCanvas.height = 0;
      }
      return;
    }
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || !maskCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;

    if (maskCanvas.width !== srcCanvas.width || maskCanvas.height !== srcCanvas.height) {
      maskCanvas.width = srcCanvas.width;
      maskCanvas.height = srcCanvas.height;
    }

    const mCtx = maskCanvas.getContext('2d');
    if (!mCtx) return;

    mCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);

    const totalRotation =
      (((pageModel.intrinsicRotation || 0) + (pageModel.extraRotation || 0)) % 360 + 360) % 360;
    const expectedImgRedactedKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}:${redactedIdsKey}`;
    const matchedImageRedacted =
      hasImageEdits &&
      imageRedactedRenderKeyRef.current === expectedImgRedactedKey &&
      imageRedactedCanvasRef.current
        ? imageRedactedCanvasRef.current
        : null;

    if (matchedImageRedacted) {
      mCtx.drawImage(matchedImageRedacted, 0, 0);
    }

    const activeStreamRedactedIds = matchedImageRedacted ? redactedStreamImageIds : undefined;
    const expectedTlKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}:${redactedIdsKey}`;
    const matchedTextless =
      textlessRenderKeyRef.current === expectedTlKey ? textlessCanvasRef.current : null;
    const expectedTextOnlyKey = `${pageModel.originalPageIndex}:${totalRotation}:${renderedScale}:${srcCanvas.width}x${srcCanvas.height}`;
    const matchedTextOnly =
      shouldWarmTextOnly && textOnlyRenderKeyRef.current === expectedTextOnlyKey
        ? textOnlyCanvasRef.current
        : null;

    const hasMasks = pageModel.blocks.some(
      (b) => (b.isDeleted || b.isModified || b.text !== b.originalText) && b.source !== 'added'
    );
    if (hasMasks) {
      const streamRedactedOrigs =
        activeStreamRedactedIds && activeStreamRedactedIds.size > 0
          ? (pageModel.images ?? [])
              .filter((img) => activeStreamRedactedIds.has(img.id))
              .map((img) => img.originalRect ?? img)
          : [];

      if (streamRedactedOrigs.length === 0 || !matchedTextless) {
        applySmartMasksToCanvas(
          mCtx,
          matchedImageRedacted ?? srcCanvas,
          pageModel.blocks,
          renderedScale,
          matchedTextless,
          pageModel.images
        );
      } else {
        const blocksOutsideRedacted: TextBlock[] = [];
        const blocksInsideRedacted: TextBlock[] = [];
        for (const b of pageModel.blocks) {
          const hitsRedacted =
            (b.isDeleted || b.isModified || b.text !== b.originalText) &&
            b.source !== 'added' &&
            streamRedactedOrigs.some(
              (r) =>
                b.maskRect.x < r.x + r.width &&
                b.maskRect.x + b.maskRect.width > r.x &&
                b.maskRect.y < r.y + r.height &&
                b.maskRect.y + b.maskRect.height > r.y
            );
          if (hitsRedacted) {
            blocksInsideRedacted.push(b);
          } else {
            blocksOutsideRedacted.push(b);
          }
        }
        if (blocksOutsideRedacted.some((b) => b.isDeleted || b.isModified || b.text !== b.originalText)) {
          applySmartMasksToCanvas(
            mCtx,
            matchedImageRedacted ?? srcCanvas,
            blocksOutsideRedacted,
            renderedScale,
            matchedTextless,
            pageModel.images
          );
        }
        if (blocksInsideRedacted.length > 0) {
          applySmartMasksToCanvas(
            mCtx,
            matchedImageRedacted ?? srcCanvas,
            blocksInsideRedacted,
            renderedScale,
            null,
            pageModel.images
          );
        }
      }
    }

    const liftPlan = planForegroundBlocksOverImageEdits(
      pageModel.blocks,
      pageModel.images,
      activeStreamRedactedIds
    );

    if (liftPlan.partialOverlapBlocks.length > 0) {
      applyPartialImageOverlapMasks(
        mCtx,
        matchedImageRedacted ?? srcCanvas,
        pageModel.blocks,
        liftPlan.partialOverlapBlocks,
        renderedScale,
        matchedTextless
      );
    }

    // Rimuove dal canvas eventuale testo nativo originariamente nascosto dietro immagini opache spostate/rimosse
    if (liftPlan.occludedOrigBlocks.length > 0) {
      applyPartialImageOverlapMasks(
        mCtx,
        matchedImageRedacted ?? srcCanvas,
        pageModel.blocks,
        liftPlan.occludedOrigBlocks,
        renderedScale,
        null
      );
    }

    paintImageEditsOnCanvas(mCtx, pageModel.images, renderedScale, {
      streamRedactedIds: activeStreamRedactedIds,
      onAsyncImageLoaded: () => setAsyncImagePaintTick((v) => v + 1),
      sourceCanvas: matchedImageRedacted ?? srcCanvas,
      textlessCanvas: matchedTextless,
    });

    drawForegroundTextOverImageEdits(
      mCtx,
      pageModel.blocks,
      pageModel.images,
      renderedScale,
      {
        sourceCanvas: srcCanvas,
        textOnlyCanvas: matchedTextOnly,
        streamRedactedIds: activeStreamRedactedIds,
        excludeBlockId: editingBlockId ?? undefined,
        precomputed: liftPlan,
      }
    );

    drawModifiedBlocksTextOnCanvas(
      mCtx,
      pageModel.blocks,
      renderedScale,
      editingBlockId ?? undefined
    );
  }, [
    pageModel.blocks,
    pageModel.images,
    pageModel.originalPageIndex,
    pageModel.intrinsicRotation,
    pageModel.extraRotation,
    hasImageEdits,
    hasAnyPageOverlay,
    shouldWarmTextOnly,
    redactedIdsKey,
    redactedStreamImageIds,
    editingBlockId,
    renderedScale,
    renderVersion,
    textlessVersion,
    imageRedactedVersion,
    textOnlyVersion,
    asyncImagePaintTick,
    fontLoadTick,
    isNearViewport,
  ]);

  const displayWidth = pageModel.width * zoom;
  const displayHeight = pageModel.height * zoom;

  const selectedBlockIdSet = useMemo(() => new Set(selectedBlockIds), [selectedBlockIds]);
  const selectedImageIdSet = useMemo(() => new Set(selectedImageIds), [selectedImageIds]);
  const activeBlocksCount = useMemo(
    () =>
      interactiveBlocks.reduce(
        (acc, b) => (!b.isDeleted && !isEraseAreaMask(b) ? acc + 1 : acc),
        0
      ),
    [interactiveBlocks]
  );
  const activeImagesCount = useMemo(
    () => (pageModel.images ? pageModel.images.filter((img) => !img.isDeleted).length : 0),
    [pageModel.images]
  );

  const toPageCoords = (clientX: number, clientY: number, useCachedRect = false) => {
    const rect = useCachedRect
      ? (cachedStageRectRef.current ?? wrapperRef.current?.getBoundingClientRect())
      : wrapperRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * pageModel.width,
      y: ((clientY - rect.top) / rect.height) * pageModel.height,
    };
  };

  useEffect(() => {
    return () => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
      }
    };
  }, []);

  const sampleBg = (rect: { x: number; y: number; width: number; height: number }) => {
    if (!canvasRef.current || canvasRef.current.width === 0) return '#ffffff';
    return sampleBackgroundColorFromCanvas(canvasRef.current, rect, renderedScale);
  };

  const selectRangeBetween = (idxA: number, idxB: number) => {
    if (idxA < 0 || idxB < 0 || orderedActiveBlocks.length === 0) return;
    const lo = Math.min(idxA, idxB);
    const hi = Math.max(idxA, idxB);
    const ids = orderedActiveBlocks.slice(lo, hi + 1).map((b) => b.id);
    onSelectBlocks(pageIndex, ids, false);
  };

  const hydrateBlockIfNeeded = (block: TextBlock) => {
    if (
      !block.isModified &&
      !block.isDeleted &&
      block.source === 'native' &&
      canvasRef.current &&
      canvasRef.current.width > 0
    ) {
      const sampled = sampleTextAndBackgroundColors(
        canvasRef.current,
        block.maskRect,
        renderedScale
      );
      const deletedOverlayImg = pageModel.images?.find((img) => {
        if (!img.isDeleted) return false;
        const orig = img.originalRect ?? img;
        return (
          block.x < orig.x + orig.width &&
          block.x + block.width > orig.x &&
          block.y < orig.y + orig.height &&
          block.y + block.height > orig.y
        );
      });
      const effectiveBg = deletedOverlayImg
        ? deletedOverlayImg.backgroundColor || '#ffffff'
        : sampled.backgroundColor;
      const effectiveColor = ensureReadableTextColor(sampled.textColor, effectiveBg);
      onHydrateBlockColors(pageModel.id, block.id, {
        backgroundColor: effectiveBg,
        color: effectiveColor,
      });
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;

    stagePointerTypeRef.current = e.pointerType;
    suppressNextStageClickRef.current = false;
    cachedStageRectRef.current = wrapperRef.current?.getBoundingClientRect() ?? null;

    const pt = toPageCoords(e.clientX, e.clientY, true);

    if (tool === 'rangeSelect') {
      if (e.pointerType === 'touch') {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      const startIdx = findNearestBlockIndex(orderedActiveBlocks, pt.x, pt.y);
      if (startIdx !== -1) {
        if (e.shiftKey && rangeAnchorIdx !== null) {
          selectRangeBetween(rangeAnchorIdx, startIdx);
        } else {
          setRangeAnchorIdx(startIdx);
          setIsDraggingRange(true);
          onSelectBlocks(pageIndex, [orderedActiveBlocks[startIdx].id], false);
        }
      }
      return;
    }

    if (tool === 'addText') {
      if ((e.target as HTMLElement).dataset.textBlock === 'true') return;
      if (e.pointerType !== 'touch') {
        const bg = sampleBg({ x: pt.x, y: pt.y, width: 80, height: 18 });
        onAddTextBlockAt(pageModel.id, pt.x, pt.y, bg);
      }
      // On touch, handle in onClick so scrolling doesn't accidentally place text
      return;
    }

    if (tool === 'eraseArea') {
      if (e.pointerType === 'touch') {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      setDragBox({
        startX: pt.x,
        startY: pt.y,
        currentX: pt.x,
        currentY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        currentClientX: e.clientX,
        currentClientY: e.clientY,
      });
      return;
    }

    // In select/multiSelect: allow marquee drag even starting over unselected blocks; leave single-finger touch free for native pan scrolling
    if ((tool === 'select' || tool === 'multiSelect') && e.pointerType !== 'touch') {
      setDragBox({
        startX: pt.x,
        startY: pt.y,
        currentX: pt.x,
        currentY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        currentClientX: e.clientX,
        currentClientY: e.clientY,
      });
      return;
    }
  };

  const flushPointerMove = (moveEvt: { clientX: number; clientY: number; shiftKey: boolean }) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (rect) cachedStageRectRef.current = rect;

    if (imageTransform) {
      const pt = toPageCoords(moveEvt.clientX, moveEvt.clientY, true);
      const dx = pt.x - imageTransform.pointerStartX;
      const dy = pt.y - imageTransform.pointerStartY;
      const isInitial = !movedImageDuringDragRef.current;
      if (imageTransform.mode === 'move' && isInitial && Math.hypot(dx, dy) < 4) {
        return;
      }
      movedImageDuringDragRef.current = true;

      if (imageTransform.mode === 'move') {
        const clampedX = Math.max(
          0,
          Math.min(
            pageModel.width - Math.min(imageTransform.originRect.width, pageModel.width),
            imageTransform.originRect.x + dx
          )
        );
        const clampedY = Math.max(
          0,
          Math.min(
            pageModel.height - Math.min(imageTransform.originRect.height, pageModel.height),
            imageTransform.originRect.y + dy
          )
        );
        onMoveResizeImage(
          pageModel.id,
          imageTransform.imageId,
          {
            x: Number(clampedX.toFixed(2)),
            y: Number(clampedY.toFixed(2)),
            width: imageTransform.originRect.width,
            height: imageTransform.originRect.height,
          },
          isInitial
        );
      } else if (imageTransform.handle) {
        const nextRect = computeResizedImageRect(
          imageTransform.originRect,
          imageTransform.handle,
          dx,
          dy,
          pageModel.width,
          pageModel.height,
          !moveEvt.shiftKey
        );
        onMoveResizeImage(pageModel.id, imageTransform.imageId, nextRect, isInitial);
      }
      return;
    }

    if (movingBlocks) {
      const pt = toPageCoords(moveEvt.clientX, moveEvt.clientY, true);
      const rawDx = pt.x - movingBlocks.pointerStartX;
      const rawDy = pt.y - movingBlocks.pointerStartY;
      // Only commit move after a 6pt drag threshold so clicking/double-clicking never nudges the blocks
      const isInitialMove = !movedDuringDragRef.current;
      if (isInitialMove && Math.hypot(rawDx, rawDy) < 6) {
        return;
      }
      movedDuringDragRef.current = true;
      pendingClickNarrowRef.current = null;
      pendingMultiToggleRef.current = null;

      const clampedDx = Math.max(
        -movingBlocks.minOriginX,
        Math.min(pageModel.width - 10 - movingBlocks.maxOriginX, rawDx)
      );
      const clampedDy = Math.max(
        -movingBlocks.minOriginY,
        Math.min(pageModel.height - 10 - movingBlocks.maxOriginY, rawDy)
      );

      if (onMoveBlocks) {
        onMoveBlocks(
          pageModel.id,
          movingBlocks.origins.map((o) => ({
            blockId: o.blockId,
            x: o.originX + clampedDx,
            y: o.originY + clampedDy,
          })),
          isInitialMove
        );
      } else {
        const primaryOrigin =
          movingBlocks.origins.find((o) => o.blockId === movingBlocks.primaryBlockId) ??
          movingBlocks.origins[0];
        if (primaryOrigin) {
          onMoveBlock(
            pageModel.id,
            primaryOrigin.blockId,
            primaryOrigin.originX + clampedDx,
            primaryOrigin.originY + clampedDy,
            isInitialMove
          );
        }
      }
      return;
    }

    if (tool === 'rangeSelect' && isDraggingRange && rangeAnchorIdx !== null) {
      const pt = toPageCoords(moveEvt.clientX, moveEvt.clientY, true);
      const currIdx = findNearestBlockIndex(orderedActiveBlocks, pt.x, pt.y);
      if (currIdx !== -1) {
        selectRangeBetween(rangeAnchorIdx, currIdx);
      }
      return;
    }

    if (dragBox) {
      const pt = toPageCoords(moveEvt.clientX, moveEvt.clientY, true);
      setDragBox((prev) =>
        prev
          ? {
              ...prev,
              currentX: pt.x,
              currentY: pt.y,
              currentClientX: moveEvt.clientX,
              currentClientY: moveEvt.clientY,
            }
          : null
      );
    }
  };

  const flushPointerMoveRef = useRef(flushPointerMove);
  flushPointerMoveRef.current = flushPointerMove;

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (
      !imageTransform &&
      !movingBlocks &&
      !(tool === 'rangeSelect' && isDraggingRange && rangeAnchorIdx !== null) &&
      !dragBox
    ) {
      return;
    }

    pendingPointerMoveRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
    };
    if (moveRafRef.current === null) {
      moveRafRef.current = window.requestAnimationFrame(() => {
        moveRafRef.current = null;
        const pending = pendingPointerMoveRef.current;
        if (pending) {
          pendingPointerMoveRef.current = null;
          flushPointerMoveRef.current(pending);
        }
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    if (pendingPointerMoveRef.current) {
      const pending = pendingPointerMoveRef.current;
      pendingPointerMoveRef.current = null;
      flushPointerMoveRef.current(pending);
    }
    cachedStageRectRef.current = null;

    if (imageTransform) {
      if (movedImageDuringDragRef.current) {
        suppressNextStageClickRef.current = true;
      }
      movedImageDuringDragRef.current = false;
      setImageTransform(null);
      return;
    }

    if (movingBlocks) {
      if (movedDuringDragRef.current) {
        suppressNextStageClickRef.current = true;
      } else if (pendingMultiToggleRef.current) {
        onSelectBlocks(pageIndex, [pendingMultiToggleRef.current], true);
        suppressNextStageClickRef.current = true;
      } else if (pendingClickNarrowRef.current && selectedBlockIds.length > 1) {
        onSelectBlocks(pageIndex, [pendingClickNarrowRef.current], false);
        suppressNextStageClickRef.current = true;
      }
      pendingClickNarrowRef.current = null;
      pendingMultiToggleRef.current = null;
      movedDuringDragRef.current = false;
      setMovingBlocks(null);
      return;
    }

    if (isDraggingRange) {
      suppressNextStageClickRef.current = true;
      setIsDraggingRange(false);
      return;
    }

    if (!dragBox) return;
    const screenDragDist = Math.hypot(
      dragBox.currentClientX - dragBox.startClientX,
      dragBox.currentClientY - dragBox.startClientY
    );
    const minX = Math.min(dragBox.startX, dragBox.currentX);
    const minY = Math.min(dragBox.startY, dragBox.currentY);
    const w = Math.abs(dragBox.currentX - dragBox.startX);
    const h = Math.abs(dragBox.currentY - dragBox.startY);
    setDragBox(null);

    if (screenDragDist < 6 || (w < 2 && h < 2)) return;

    // Prevent the trailing click event from clearing the selection we just made
    suppressNextStageClickRef.current = true;

    if (tool === 'eraseArea') {
      const bg = sampleBg({ x: minX, y: minY, width: w, height: h });
      onEraseBlocksInRect(pageModel.id, { x: minX, y: minY, width: w, height: h }, bg);
      return;
    }

    if (tool === 'select' || tool === 'multiSelect') {
      const hits = computeMarqueeHits(interactiveBlocks, { x: minX, y: minY, width: w, height: h });

      if (hits.length > 0) {
        const isSingleAlreadySelectedInMulti =
          tool === 'multiSelect' && hits.length === 1 && selectedBlockIds.includes(hits[0]);
        if (!isSingleAlreadySelectedInMulti) {
          onSelectBlocks(
            pageIndex,
            hits,
            tool === 'multiSelect' || e.shiftKey || e.ctrlKey || e.metaKey
          );
        }
      } else {
        const imgHits = (pageModel.images ?? [])
          .filter((img) => {
            if (img.isDeleted) return false;
            const isThinLine = Math.min(img.width, img.height) <= 8;
            const pad = isThinLine ? 1.5 : 0;
            const ox =
              Math.min(img.x + img.width + pad, minX + w) - Math.max(img.x - pad, minX);
            const oy =
              Math.min(img.y + img.height + pad, minY + h) - Math.max(img.y - pad, minY);
            if (ox <= 0 || oy <= 0) return false;
            if (isThinLine) {
              const reqLength = Math.min(Math.max(img.width, img.height) * 0.35, 8);
              return img.width >= img.height ? ox >= reqLength : oy >= reqLength;
            }
            return ox * oy >= Math.min(img.width * img.height * 0.2, Math.max(16, w * h * 0.25));
          })
          .map((img) => img.id);

        if (imgHits.length > 0) {
          onSelectImages(
            pageIndex,
            imgHits,
            tool === 'multiSelect' || e.shiftKey || e.ctrlKey || e.metaKey
          );
        } else if (tool === 'select' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
          onSelectBlocks(pageIndex, [], false);
          onSelectImages(pageIndex, [], false);
        }
      }
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextStageClickRef.current) {
      suppressNextStageClickRef.current = false;
      return;
    }

    const pType = stagePointerTypeRef.current;
    stagePointerTypeRef.current = null;

    if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
    if ((e.target as HTMLElement).dataset.textBlock === 'true') return;
    if ((e.target as HTMLElement).closest('[data-image-selected="true"]')) return;

    if (tool === 'addText') {
      if (pType === 'touch') {
        const pt = toPageCoords(e.clientX, e.clientY);
        const bg = sampleBg({ x: pt.x, y: pt.y, width: 80, height: 18 });
        onAddTextBlockAt(pageModel.id, pt.x, pt.y, bg);
      }
      return;
    }

    if (tool === 'select' || tool === 'multiSelect') {
      const pt = toPageCoords(e.clientX, e.clientY);
      const hitBlock = pickBestBlockAtPoint(interactiveBlocks, pt.x, pt.y, pType, zoom);
      const hitImg = pickBestImageAtPoint(pageModel.images, pt.x, pt.y, zoom);
      const additive = tool === 'multiSelect' || e.shiftKey || e.ctrlKey || e.metaKey;

      const preferThinLine = Boolean(
        hitImg &&
          Math.min(hitImg.width, hitImg.height) <= 8 &&
          hitBlock &&
          pt.x >= hitImg.x - 2 &&
          pt.x <= hitImg.x + hitImg.width + 2 &&
          pt.y >= hitImg.y - 2 &&
          pt.y <= hitImg.y + hitImg.height + 2 &&
          (pt.y < hitBlock.y + hitBlock.height * 0.12 ||
            pt.y > hitBlock.y + hitBlock.height * 0.85 ||
            pt.x < hitBlock.x - 0.5 ||
            pt.x > hitBlock.x + hitBlock.width + 0.5)
      );

      if (hitBlock && !preferThinLine) {
        hydrateBlockIfNeeded(hitBlock);
        onSelectBlocks(pageIndex, [hitBlock.id], additive);
        return;
      }

      if (hitImg) {
        onSelectImages(pageIndex, [hitImg.id], additive);
        return;
      }

      if (tool === 'select' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        onSelectBlocks(pageIndex, [], false);
        onSelectImages(pageIndex, [], false);
      }
    }
  };

  const isMarqueeDragging = Boolean(
    dragBox &&
      Math.hypot(
        dragBox.currentClientX - dragBox.startClientX,
        dragBox.currentClientY - dragBox.startClientY
      ) >= 6
  );

  const normalizedDragRect =
    dragBox && isMarqueeDragging
      ? {
          left: Math.min(dragBox.startX, dragBox.currentX) * zoom,
          top: Math.min(dragBox.startY, dragBox.currentY) * zoom,
          width: Math.abs(dragBox.currentX - dragBox.startX) * zoom,
          height: Math.abs(dragBox.currentY - dragBox.startY) * zoom,
        }
      : null;

  const marqueePreviewIds = useMemo(() => {
    if (!dragBox || !isMarqueeDragging || (tool !== 'select' && tool !== 'multiSelect')) return null;
    const minX = Math.min(dragBox.startX, dragBox.currentX);
    const minY = Math.min(dragBox.startY, dragBox.currentY);
    const w = Math.abs(dragBox.currentX - dragBox.startX);
    const h = Math.abs(dragBox.currentY - dragBox.startY);
    return new Set(computeMarqueeHits(interactiveBlocks, { x: minX, y: minY, width: w, height: h }));
  }, [dragBox, isMarqueeDragging, tool, interactiveBlocks]);

  const isCompactViewport = typeof window !== 'undefined' && window.innerWidth < 768;
  const isTouchCompactViewport =
    isCompactViewport &&
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)')?.matches || 'ontouchstart' in window);

  // Touch drag tools lock browser pan on the page sheet so fingers can draw selection/erase boxes
  const usesTouchDrag = tool === 'eraseArea' || tool === 'rangeSelect';

  return (
    <div className="flex flex-col items-center">
      <div
        className="mb-1.5 flex w-full items-center justify-between gap-2 px-1 text-[11px] text-slate-200 dark:text-slate-300 sm:mb-2 sm:text-xs"
        style={{ maxWidth: `${displayWidth}px` }}
      >
        <span className="font-mono font-medium tabular-nums whitespace-nowrap">
          Pagina {pageIndex + 1}
        </span>
        <span className="truncate font-mono tabular-nums">
          {Math.round(pageModel.width)} × {Math.round(pageModel.height)} pt ·{' '}
          {activeBlocksCount} blocchi
          {activeImagesCount > 0 ? ` · ${activeImagesCount} img` : ''}
        </span>
      </div>

      <div
        ref={wrapperRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={() => {
          if (moveRafRef.current !== null) {
            window.cancelAnimationFrame(moveRafRef.current);
            moveRafRef.current = null;
          }
          pendingPointerMoveRef.current = null;
          cachedStageRectRef.current = null;
          setDragBox(null);
          setIsDraggingRange(false);
          setMovingBlocks(null);
          setImageTransform(null);
          pendingClickNarrowRef.current = null;
          pendingMultiToggleRef.current = null;
          movedDuringDragRef.current = false;
          movedImageDuringDragRef.current = false;
        }}
        onClick={handleStageClick}
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
        }}
        className={`relative select-none overflow-hidden rounded-sm bg-white shadow-lg ring-1 ring-slate-700/60 dark:ring-slate-700 ${
          usesTouchDrag ? 'touch-none' : 'touch-pan-x touch-pan-y'
        } ${
          tool === 'addText' || tool === 'rangeSelect'
            ? 'cursor-text'
            : tool === 'eraseArea'
              ? 'cursor-crosshair'
              : 'cursor-default'
        }`}
      >
        {/* Layer 1: Original PDF Canvas */}
        <canvas
          ref={canvasRef}
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
          }}
          className="pointer-events-none relative z-0 block"
        />

        {/* Layer 2: Image-redacted + smart text-erasure + moved images + modified text canvas */}
        <canvas
          ref={maskCanvasRef}
          style={
            hasAnyPageOverlay
              ? {
                  width: `${displayWidth}px`,
                  height: `${displayHeight}px`,
                }
              : undefined
          }
          className={
            hasAnyPageOverlay
              ? 'pointer-events-none absolute inset-0 z-0 block'
              : 'pointer-events-none hidden'
          }
        />

        {/* Layer 2.5 & 3.5: Recognized PDF image overlays (select, move, 8-handle resize) */}
        {isNearViewport &&
          pageModel.images?.map((img, imgIdx) => {
            if (img.isDeleted) return null;
            const isImgSelected = selectedImageIdSet.has(img.id);
            const canInteract = tool === 'select' || tool === 'multiSelect';
            const showResizeHandles =
              isImgSelected && canInteract && selectedImageIds.length === 1;
            const handles = showResizeHandles
              ? (img.id.startsWith('line_') || img.height <= 8) && img.width >= img.height * 2.5
                ? ALL_IMAGE_RESIZE_HANDLES.filter((h) => h.id === 'w' || h.id === 'e')
                : (img.id.startsWith('line_') || img.width <= 8) && img.height >= img.width * 2.5
                  ? ALL_IMAGE_RESIZE_HANDLES.filter((h) => h.id === 'n' || h.id === 's')
                  : ALL_IMAGE_RESIZE_HANDLES
              : null;

            return (
              <div
                key={img.id}
                data-image-overlay="true"
                data-image-selected={isImgSelected ? 'true' : undefined}
                onPointerDown={(e) => {
                  if (!e.isPrimary || !canInteract) return;
                  if (!isImgSelected) {
                    // Leave unselected images non-blocking on pointerdown so marquee & text blocks above work naturally;
                    // clicking empty image area selects it in handleStageClick.
                    return;
                  }
                  e.stopPropagation();
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  if (!canEditImages) {
                    onBlockedImageEdit?.();
                    return;
                  }
                  const pt = toPageCoords(e.clientX, e.clientY);
                  movedImageDuringDragRef.current = false;
                  setImageTransform({
                    mode: 'move',
                    imageId: img.id,
                    originRect: { x: img.x, y: img.y, width: img.width, height: img.height },
                    pointerStartX: pt.x,
                    pointerStartY: pt.y,
                  });
                }}
                style={(() => {
                  const rawW = img.width * zoom;
                  const rawH = img.height * zoom;
                  const boxW = Math.max(10, rawW);
                  const boxH = Math.max(10, rawH);
                  const left =
                    rawW < 10 ? (img.x + img.width / 2) * zoom - boxW / 2 : img.x * zoom;
                  const top =
                    rawH < 10 ? (img.y + img.height / 2) * zoom - boxH / 2 : img.y * zoom;
                  return {
                    left: `${left}px`,
                    top: `${top}px`,
                    width: `${boxW}px`,
                    height: `${boxH}px`,
                  };
                })()}
                className={`group/img absolute ${
                  isImgSelected
                    ? 'z-[12] cursor-move touch-none bg-emerald-500/[0.06] outline-2 outline-emerald-600'
                    : showTextFrames
                      ? 'pointer-events-none z-[5] rounded-[2px] border border-dashed border-emerald-500/45 bg-emerald-500/[0.015]'
                      : 'pointer-events-none z-[5]'
                }`}
              >
                {(showTextFrames || isImgSelected) && img.width * zoom >= 48 && img.height * zoom >= 20 && (
                  <span
                    className={`pointer-events-none inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] leading-none font-semibold text-white ${
                      isImgSelected ? 'bg-emerald-600' : 'bg-emerald-700/80'
                    }`}
                  >
                    <ImageIcon className="h-2.5 w-2.5" />
                    <span>Img {imgIdx + 1}</span>
                  </span>
                )}

                {handles &&
                  handles.map((h) => (
                    <div
                      key={h.id}
                      role="slider"
                      aria-label={`Ridimensiona immagine ${h.id}`}
                      aria-valuenow={Math.round(img.width)}
                      onPointerDown={(e) => {
                        if (!e.isPrimary) return;
                        e.stopPropagation();
                        if (!canEditImages) {
                          onBlockedImageEdit?.();
                          return;
                        }
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        const pt = toPageCoords(e.clientX, e.clientY);
                        movedImageDuringDragRef.current = false;
                        setImageTransform({
                          mode: 'resize',
                          handle: h.id,
                          imageId: img.id,
                          originRect: { x: img.x, y: img.y, width: img.width, height: img.height },
                          pointerStartX: pt.x,
                          pointerStartY: pt.y,
                        });
                      }}
                      className={`absolute h-3 w-3 rounded-[2px] border border-emerald-700 bg-white shadow-sm hover:scale-125 hover:bg-emerald-50 ${h.posClass} ${h.cursorClass}`}
                    />
                  ))}
              </div>
            );
          })}

        {/* Layer 3: Interactive text blocks */}
        {isNearViewport &&
          interactiveBlocks.map((block: TextBlock) => {
            const isSelected = selectedBlockIdSet.has(block.id);
            const isPreviewed = marqueePreviewIds?.has(block.id) ?? false;
            const isEditing = editingBlockId === block.id;

            if (isEraseAreaMask(block) || (block.isDeleted && !isSelected)) {
              return null;
            }

            const isVisualModified = !block.isDeleted && (block.isModified || block.source === 'added');
            const needsMetrics = isEditing || isVisualModified;
            const orientMeta = needsMetrics ? getEffectiveBlockOrientation(block) : undefined;
            const isVerticalOriented = Boolean(orientMeta && Math.abs(orientMeta.uy) > 0.55);
            const ux = orientMeta?.ux ?? 1;
            const uy = orientMeta?.uy ?? 0;
            const calSpanW = block.maskRect.width > 4 ? block.maskRect.width : block.width;
            const calSpanH = block.maskRect.height > 4 ? block.maskRect.height : block.height;
            const orientedSpanPt =
              isEditing && orientMeta
                ? Math.hypot(calSpanW * ux, calSpanH * uy)
                : calSpanW;
            const visualBounds =
              !isEditing && isVisualModified
                ? measureBlockVisualBounds(block, orientMeta)
                : null;
            const editingBounds =
              isEditing
                ? measureBlockVisualBounds(block, orientMeta)
                : null;
            const cssFont = isEditing ? resolveBlockCssFont(block) : null;
            const textareaLineHeight = 1.18;
            const effectiveFontSize = block.exactFontSize ?? block.fontSize;
            const visualFontPx = isEditing ? Math.max(4, effectiveFontSize * zoom) : 12;
            const textareaFontPx = isEditing
              ? isTouchCompactViewport
                ? Math.max(16, visualFontPx)
                : visualFontPx
              : 12;
            const iosAntiZoomScale =
              isEditing && textareaFontPx > 0 ? visualFontPx / textareaFontPx : 1;
            const editingCal = isEditing
              ? computeBlockTypographyCalibration(block, orientedSpanPt)
              : null;
            const combinedScaleX =
              (block.fontScaleX ?? 1) * (editingCal?.metricScaleX ?? 1);
            const totalTransformX = iosAntiZoomScale * combinedScaleX;
            const totalTransformY = iosAntiZoomScale;
            const fontRatio =
              isEditing && effectiveFontSize > 0 ? textareaFontPx / effectiveFontSize : zoom;
            const textareaWordSpacingPx = editingCal
              ? editingCal.spaceAdjustPt * fontRatio
              : 0;
            const textareaLetterSpacingPx = editingCal
              ? editingCal.letterSpacingPt * fontRatio
              : 0;
            const desiredVisualWidth = isEditing
              ? Math.max(
                  140,
                  Math.max(block.width, editingBounds?.width ?? block.width) * zoom + 28
                )
              : 140;
            const textareaMinWidthPx = desiredVisualWidth / Math.max(0.1, totalTransformX);
            const baseBaselineY =
              typeof block.baselineY === 'number' && Number.isFinite(block.baselineY)
                ? block.baselineY
                : block.y + effectiveFontSize * 0.82;
            const textareaTopOffsetPx =
              isEditing && !isVerticalOriented && cssFont
                ? (baseBaselineY - block.y) * zoom -
                  measureBaselineOffsetFromTop(cssFont, textareaFontPx, textareaLineHeight) *
                    iosAntiZoomScale
                : 0;

          return (
            <div
              key={block.id}
              data-text-block="true"
              onPointerDown={(e) => {
                if (!e.isPrimary) return;
                if (tool === 'rangeSelect') {
                  return;
                }
                if (tool !== 'select' && tool !== 'multiSelect') return;

                blockPointerTypeRef.current = e.pointerType;
                cachedStageRectRef.current = wrapperRef.current?.getBoundingClientRect() ?? null;
                const pt = toPageCoords(e.clientX, e.clientY, true);

                const buildMovingPayload = (primary: TextBlock) => {
                  const selectedList = interactiveBlocks.filter(
                    (b) => !b.isDeleted && !isEraseAreaMask(b) && selectedBlockIdSet.has(b.id)
                  );
                  const group = selectedList.some((b) => b.id === primary.id)
                    ? selectedList
                    : [primary];
                  let minOriginX = Infinity;
                  let minOriginY = Infinity;
                  let maxOriginX = -Infinity;
                  let maxOriginY = -Infinity;
                  const origins = group.map((b) => {
                    minOriginX = Math.min(minOriginX, b.x);
                    minOriginY = Math.min(minOriginY, b.y);
                    maxOriginX = Math.max(maxOriginX, b.x);
                    maxOriginY = Math.max(maxOriginY, b.y);
                    return { blockId: b.id, originX: b.x, originY: b.y };
                  });
                  return {
                    primaryBlockId: primary.id,
                    origins,
                    minOriginX,
                    minOriginY,
                    maxOriginX,
                    maxOriginY,
                    pointerStartX: pt.x,
                    pointerStartY: pt.y,
                  };
                };

                // Su touch: lascia scorrere liberamente la pagina sui blocchi non selezionati,
                // mentre consenti il trascinamento (anche di gruppo) sui blocchi già selezionati.
                if (e.pointerType === 'touch') {
                  if (!isEditing && isSelected) {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    hydrateBlockIfNeeded(block);
                    pendingMultiToggleRef.current = tool === 'multiSelect' ? block.id : null;
                    pendingClickNarrowRef.current = tool === 'select' ? block.id : null;
                    movedDuringDragRef.current = false;
                    setMovingBlocks(buildMovingPayload(block));
                  }
                  return;
                }

                const targetBlock =
                  pickBestBlockAtPoint(interactiveBlocks, pt.x, pt.y, e.pointerType, zoom) ?? block;
                hydrateBlockIfNeeded(targetBlock);

                const additive =
                  tool === 'multiSelect' || e.shiftKey || e.ctrlKey || e.metaKey;
                const alreadySelected = selectedBlockIdSet.has(targetBlock.id);

                if (!isEditing && alreadySelected) {
                  e.stopPropagation();
                  pendingMultiToggleRef.current = additive ? targetBlock.id : null;
                  pendingClickNarrowRef.current = additive ? null : targetBlock.id;
                  movedDuringDragRef.current = false;
                  setMovingBlocks(buildMovingPayload(targetBlock));
                  return;
                }

                onSelectBlocks(pageIndex, [targetBlock.id], additive);
              }}
              onClick={(e) => {
                if (tool !== 'select' && tool !== 'multiSelect') return;

                e.stopPropagation();
                if (suppressNextStageClickRef.current) {
                  suppressNextStageClickRef.current = false;
                  blockPointerTypeRef.current = null;
                  return;
                }
                const pType = blockPointerTypeRef.current;
                blockPointerTypeRef.current = null;

                // Desktop mouse/pen selection already ran in onPointerDown
                if (pType === 'mouse' || pType === 'pen') return;

                const pt = toPageCoords(e.clientX, e.clientY);
                const targetBlock =
                  pickBestBlockAtPoint(interactiveBlocks, pt.x, pt.y, pType, zoom) ?? block;
                hydrateBlockIfNeeded(targetBlock);

                const now = Date.now();
                const isDoubleTap =
                  lastTapRef.current &&
                  lastTapRef.current.blockId === targetBlock.id &&
                  now - lastTapRef.current.time < 360;

                if (isDoubleTap && !targetBlock.isDeleted) {
                  lastTapRef.current = null;
                  onSelectBlocks(pageIndex, [targetBlock.id], false);
                  onStartInlineEdit(pageIndex, targetBlock.id);
                  return;
                }

                lastTapRef.current = { blockId: targetBlock.id, time: now };
                const additive = tool === 'multiSelect';
                onSelectBlocks(pageIndex, [targetBlock.id], additive);
              }}
              onDoubleClick={(e) => {
                if (tool !== 'select' && tool !== 'multiSelect') return;
                e.stopPropagation();
                const pt = toPageCoords(e.clientX, e.clientY);
                const targetBlock =
                  pickBestBlockAtPoint(interactiveBlocks, pt.x, pt.y, 'mouse', zoom) ?? block;
                if (targetBlock.isDeleted) return;
                onSelectBlocks(pageIndex, [targetBlock.id], false);
                onStartInlineEdit(pageIndex, targetBlock.id);
              }}
              style={
                isEditing
                  ? {
                      left: `${block.x * zoom}px`,
                      top: `${block.y * zoom}px`,
                      minWidth: `${Math.max(4, (editingBounds?.width ?? block.width) * zoom)}px`,
                      minHeight: `${Math.max(4, (editingBounds?.height ?? block.height) * zoom)}px`,
                    }
                  : {
                      left: `${block.x * zoom}px`,
                      top: `${block.y * zoom}px`,
                      width: `${Math.max(4, (visualBounds?.width ?? block.width) * zoom)}px`,
                      height: `${Math.max(4, (visualBounds?.height ?? block.height) * zoom)}px`,
                    }
              }
              className={`group absolute ${
                isEditing
                  ? 'z-30 outline-2 outline-blue-600'
                  : isSelected || isPreviewed
                    ? tool === 'rangeSelect'
                      ? 'z-[25] rounded-xs bg-blue-600/18 outline-1 outline-blue-600/70'
                      : isSelected
                        ? 'z-[25] cursor-move touch-none bg-blue-600/12 outline-2 outline-blue-600'
                        : 'z-[25] bg-blue-600/12 outline-2 outline-blue-600'
                    : block.isDeleted
                      ? 'z-20 border border-dashed border-red-400/70 bg-red-50/25'
                      : showTextFrames || tool === 'multiSelect'
                        ? 'z-20 border border-dashed border-slate-400/55 hover:border-blue-500 hover:bg-blue-500/8'
                        : 'z-20 hover:bg-blue-500/8 hover:outline-1 hover:outline-blue-500/70'
              }`}
            >
              {/* Multi-select checkbox badge */}
              {tool === 'multiSelect' && !block.isDeleted && !isEditing && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -left-5 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded border transition-colors sm:-left-5 ${
                    isSelected
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-400 bg-white/95 text-transparent group-hover:border-blue-600'
                  }`}
                >
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}

              {isEditing && cssFont ? (
                <textarea
                  autoFocus
                  wrap="off"
                  value={block.text}
                  onFocus={(e) => {
                    if (block.source === 'added' && block.text === 'Nuovo testo') {
                      e.currentTarget.select();
                    }
                  }}
                  onChange={(e) => {
                    const bg = block.backgroundColor === '#ffffff' ? sampleBg(block.maskRect) : undefined;
                    onUpdateBlockText(pageModel.id, block.id, e.target.value, bg);
                  }}
                  onBlur={onFinishInlineEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      onFinishInlineEdit();
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      onFinishInlineEdit();
                    }
                  }}
                  style={{
                    position: 'relative',
                    top: `${textareaTopOffsetPx}px`,
                    fontSize: `${textareaFontPx}px`,
                    fontFamily: cssFont.fontFamily,
                    fontWeight: cssFont.fontWeight,
                    fontStyle: cssFont.fontStyle,
                    fontKerning: 'normal',
                    letterSpacing:
                      Math.abs(textareaLetterSpacingPx) > 0.01
                        ? `${textareaLetterSpacingPx}px`
                        : '0px',
                    wordSpacing:
                      Math.abs(textareaWordSpacingPx) > 0.01
                        ? `${textareaWordSpacingPx}px`
                        : '0px',
                    whiteSpace: 'pre',
                    boxSizing: 'content-box',
                    color: block.color,
                    backgroundColor: pageModel.images?.some(
                      (img) =>
                        !img.isDeleted &&
                        block.x < img.x + img.width &&
                        block.x + block.width > img.x &&
                        block.y < img.y + img.height &&
                        block.y + block.height > img.y
                    )
                      ? 'rgba(255, 255, 255, 0.25)'
                      : block.backgroundColor || '#ffffff',
                    lineHeight: textareaLineHeight,
                    minWidth: `${textareaMinWidthPx}px`,
                    ...(isVerticalOriented
                      ? { minHeight: `${Math.max(26, effectiveFontSize * zoom * 1.45)}px` }
                      : {}),
                    margin: 0,
                    padding: 0,
                    border: 0,
                    ...(Math.abs(totalTransformX - 1) > 0.004 ||
                    Math.abs(totalTransformY - 1) > 0.004
                      ? {
                          transform: `scale(${totalTransformX}, ${totalTransformY})`,
                          transformOrigin: 'left top',
                        }
                      : {}),
                  }}
                  rows={Math.max(1, block.text.split('\n').length)}
                  className="block resize rounded-xs p-0 border-0 shadow-md focus:outline-none"
                />
              ) : null}
            </div>
          );
        })}

        {/* Marquee selection / erase rectangle */}
        {isNearViewport && normalizedDragRect && (
          <div
            style={{
              left: `${normalizedDragRect.left}px`,
              top: `${normalizedDragRect.top}px`,
              width: `${normalizedDragRect.width}px`,
              height: `${normalizedDragRect.height}px`,
            }}
            className={`pointer-events-none absolute z-40 border ${
              tool === 'eraseArea'
                ? 'border-red-600 bg-red-600/15'
                : 'border-blue-600 bg-blue-600/12'
            }`}
          />
        )}
      </div>
    </div>
  );
});

import { ArrowLeft, Download, Loader2 } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Worker } from 'tesseract.js';
import { AccountMenuButton } from './components/AccountMenuButton';
import { DropzoneLanding } from './components/DropzoneLanding';
import {
  EditTutorialModal,
  hasVisibleEditaTutorialTargets,
  isEditTutorialDismissed,
  setEditTutorialDismissed,
} from './components/EditTutorialModal';
import { ExportModal } from './components/ExportModal';
import { FindReplaceModal } from './components/FindReplaceModal';
import { InspectorPanel } from './components/InspectorPanel';
import {
  CompactMobileThumbnailRail,
  PageThumbnailRail,
} from './components/PageThumbnailRail';
import { PdfPageCanvas } from './components/PdfPageCanvas';
import { PlanLimitModal } from './components/PlanLimitModal';
import { RegistrationGate } from './components/RegistrationGate';
import { ServiceHandoffMenu } from './components/ServiceHandoffMenu';
import { ServiceHubLanding } from './components/ServiceHubLanding';
import { AllServicesGridIcon, HiPdfLogoIcon } from './components/ServiceIcons';
import { StudioToolbar } from './components/StudioToolbar';
import { SuiteServiceWorkspace } from './components/SuiteServiceWorkspace';
import { ThemeToggleButton } from './components/ThemeToggleButton';
import {
  HeaderCompactOverflowMenu,
  HeaderDocumentInfoMenu,
  type HeaderOpenDocumentItem,
} from './components/TopNavMenus';
import { ZoomFloatingDock } from './components/ZoomFloatingDock';
import { useEntitlements } from './contexts/EntitlementContext';
import { useFirebase } from './contexts/FirebaseContext';
import type { EditorTool, PdfImageRegion, PdfPageModel, TextBlock } from './types/pdf';
import {
  createInitialSuiteWorkspacesState,
  SERVICE_LABELS,
  type SuiteServiceId,
  type SuiteWorkspacesState,
  type ToolServiceId,
} from './types/suite';
import {
  createOcrWorker,
  pageNeedsAutoTextRecognition,
  recognizeTextFromCanvasWithWorker,
  renderPageCanvasForAnalysis,
} from './utils/ocrEngine';
import { exportDocument, formatBytes } from './utils/pdfExporter';
import { clearRegisteredPdfFonts, resolveInheritedDocumentFont } from './utils/fontStyle';
import {
  clearDirtyFallbackTracking,
  ensureImageDataUrlsLoaded,
  paintImageEditsOnCanvas,
  sampleMedianBorderBackground,
  type HydratedImagePatch,
} from './utils/pdfImageExtractor';
import { segmentVisualImagesFromCanvas } from './utils/pdfImageSegmentation';
import { buildPdfJsDocumentParams } from './utils/pdfjsConfig';
import {
  clearPdfStreamLayerMetadata,
  createSamplePdfBytes,
  ensureReadableTextColor,
  generateId,
  hasGarbledNativeText,
  hydratePendingPdfPages,
  loadPdfDocument,
  loadTextOnlyPdfDocument,
  loadTextlessPdfDocument,
  rotateBlockOrientationMeta90CW,
  sampleBackgroundColorFromCanvas,
  sampleTextAndBackgroundColors,
} from './utils/pdfLoader';
import { inspectPdfSecurity } from './utils/pdfSecurity';
import {
  buildImageRedactedPdfBytes,
  type PdfImageRedactionZone,
} from './utils/pdfStreamRedactor';
import { inspectPdfQueueItem, stripExtension } from './utils/suiteTools';

function clonePages(pages: PdfPageModel[]): PdfPageModel[] {
  return pages.map((p) => ({
    ...p,
    blocks: p.blocks.map((b) => ({
      ...b,
      maskRect: { ...b.maskRect },
    })),
    images: p.images?.map((img) => ({
      ...img,
      originalRect: img.originalRect ? { ...img.originalRect } : undefined,
      pdfUserRect: img.pdfUserRect ? { ...img.pdfUserRect } : undefined,
      transformMatrix: img.transformMatrix
        ? ([...img.transformMatrix] as [number, number, number, number, number, number])
        : undefined,
    })),
  }));
}

function rotateRect90CW(
  rect: { x: number; y: number; width: number; height: number },
  oldPageHeight: number
) {
  return {
    x: oldPageHeight - (rect.y + rect.height),
    y: rect.x,
    width: rect.height,
    height: rect.width,
  };
}

function clampZoom(val: number): number {
  return Math.max(0.2, Math.min(3, Number(val.toFixed(2))));
}

function countDocumentEdits(docPages: PdfPageModel[]): number {
  return docPages.reduce(
    (acc, p) =>
      acc +
      p.blocks.filter((b) => b.isModified || b.isDeleted || b.source === 'added').length +
      (p.images?.filter((img) => img.isModified || img.isDeleted).length ?? 0),
    0
  );
}

function hasEditorDocumentChanges(
  docPages: PdfPageModel[],
  docInitialPages: PdfPageModel[],
  historyLen: number
): boolean {
  if (historyLen > 0) return true;
  if (docPages.length !== docInitialPages.length) return true;
  if (countDocumentEdits(docPages) > 0) return true;
  return docPages.some(
    (p, idx) =>
      p.extraRotation !== 0 ||
      (docInitialPages[idx] !== undefined && p.id !== docInitialPages[idx].id)
  );
}

interface SavedEditorDocSession {
  id: string;
  filename: string;
  originalBytes: Uint8Array;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  textlessPdfDoc: pdfjsLib.PDFDocumentProxy | null;
  textOnlyPdfDoc: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc: pdfjsLib.PDFDocumentProxy | null;
  redactedImageIdsByPage: Map<number, Set<string>>;
  lastSyncedImageRedactionSig: string;
  initialPages: PdfPageModel[];
  pages: PdfPageModel[];
  history: PdfPageModel[][];
  redoStack: PdfPageModel[][];
  activePageIndex: number;
  selectedPageId: string | null;
  selectedBlockIds: string[];
  selectedImageIds: string[];
  zoom: number;
  scrollTop: number;
  needsAutoAnalysis: boolean;
  isTrialDocument?: boolean;
}

interface UnifiedSessionPdfEntry extends HeaderOpenDocumentItem {
  source: 'editor' | 'suite';
  suiteFile?: File;
}

function makePdfIdentityKey(filename: string, bytesLength: number): string {
  return `${filename}::${bytesLength}`;
}

function destroySessionPdfDocs(session: {
  pdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  textlessPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  textOnlyPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
  imageRedactedPdfDoc?: pdfjsLib.PDFDocumentProxy | null;
}) {
  void session.pdfDoc?.loadingTask?.destroy?.();
  void session.textlessPdfDoc?.loadingTask?.destroy?.();
  void session.textOnlyPdfDoc?.loadingTask?.destroy?.();
  void session.imageRedactedPdfDoc?.loadingTask?.destroy?.();
}

const EMPTY_IDS: string[] = [];

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const savedEditorScrollRef = useRef<{ top: number; left: number }>({ top: 0, left: 0 });
  const prevActiveServiceRef = useRef<'home' | SuiteServiceId>('home');
  const pageElementRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Pinch-to-zoom & centered zoom scroll state
  const pinchSessionRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const pinchScaleRef = useRef(1);
  const pinchContainerRef = useRef<HTMLDivElement>(null);
  const wheelAccumRef = useRef(0);
  const wheelRafRef = useRef<number | null>(null);
  const pendingZoomScrollRef = useRef<{ centerYRatio: number } | null>(null);
  const pendingInitialFitRef = useRef(false);
  const gentleFocusTimerRef = useRef<number | null>(null);
  const lastProgrammaticScrollAtRef = useRef<number>(0);

  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const activeDocIdRef = useRef<string | null>(null);
  activeDocIdRef.current = activeDocId;
  const [openDocOrder, setOpenDocOrder] = useState<string[]>([]);
  const openDocOrderRef = useRef<string[]>([]);
  openDocOrderRef.current = openDocOrder;
  const savedSessionsRef = useRef<Map<string, SavedEditorDocSession>>(new Map());
  const [sessionsRevision, setSessionsRevision] = useState(0);
  const docTokensRef = useRef<Map<string, number>>(new Map());
  const fileOriginEditorDocIdRef = useRef<WeakMap<File, string>>(new WeakMap());
  const fileEditorSyncSigRef = useRef<WeakMap<File, string>>(new WeakMap());

  const [filename, setFilename] = useState<string>('');
  const filenameRef = useRef<string>('');
  filenameRef.current = filename;
  const [activeDocIsTrial, setActiveDocIsTrial] = useState(false);
  const activeDocIsTrialRef = useRef(false);
  activeDocIsTrialRef.current = activeDocIsTrial;
  const [originalBytes, setOriginalBytes] = useState<Uint8Array | null>(null);
  const originalBytesRef = useRef<Uint8Array | null>(null);
  originalBytesRef.current = originalBytes;
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  pdfDocRef.current = pdfDoc;
  const [textlessPdfDoc, setTextlessPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const textlessPdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  textlessPdfDocRef.current = textlessPdfDoc;
  const textlessInFlightRef = useRef<{
    token: number;
    promise: Promise<pdfjsLib.PDFDocumentProxy | null>;
  } | null>(null);
  const textlessLoadTokenRef = useRef(0);
  const [textOnlyPdfDoc, setTextOnlyPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const textOnlyPdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  textOnlyPdfDocRef.current = textOnlyPdfDoc;
  const textOnlyInFlightRef = useRef<{
    token: number;
    promise: Promise<pdfjsLib.PDFDocumentProxy | null>;
  } | null>(null);
  const textOnlyLoadTokenRef = useRef(0);
  const [imageRedactedPdfDoc, setImageRedactedPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(
    null
  );
  const imageRedactedPdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  imageRedactedPdfDocRef.current = imageRedactedPdfDoc;
  const [redactedImageIdsByPage, setRedactedImageIdsByPage] = useState<Map<number, Set<string>>>(
    () => new Map()
  );
  const redactedImageIdsByPageRef = useRef<Map<number, Set<string>>>(redactedImageIdsByPage);
  redactedImageIdsByPageRef.current = redactedImageIdsByPage;
  const imageRedactionTokenRef = useRef(0);
  const lastSyncedImageRedactionSigRef = useRef('');
  const [initialPages, setInitialPages] = useState<PdfPageModel[]>([]);
  const initialPagesRef = useRef<PdfPageModel[]>([]);
  initialPagesRef.current = initialPages;
  const [pages, setPages] = useState<PdfPageModel[]>([]);

  const [history, setHistory] = useState<PdfPageModel[][]>([]);
  const [redoStack, setRedoStack] = useState<PdfPageModel[][]>([]);

  const pagesRef = useRef<PdfPageModel[]>(pages);
  pagesRef.current = pages;
  const historyRef = useRef<PdfPageModel[][]>(history);
  historyRef.current = history;
  const redoStackRef = useRef<PdfPageModel[][]>(redoStack);
  redoStackRef.current = redoStack;

  const [activePageIndex, setActivePageIndex] = useState(0);
  const activePageIndexRef = useRef(activePageIndex);
  activePageIndexRef.current = activePageIndex;
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const selectedPageIdRef = useRef<string | null>(null);
  selectedPageIdRef.current = selectedPageId;
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const selectedBlockIdsRef = useRef<string[]>(selectedBlockIds);
  selectedBlockIdsRef.current = selectedBlockIds;
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([]);
  const selectedImageIdsRef = useRef<string[]>(selectedImageIds);
  selectedImageIdsRef.current = selectedImageIds;
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);

  const [tool, setTool] = useState<EditorTool>('select');
  const [zoom, setZoom] = useState<number>(1.05);
  const zoomRef = useRef<number>(1.05);
  zoomRef.current = zoom;
  const [showTextFrames, setShowTextFrames] = useState<boolean>(true);
  const {
    user,
    quickAccess,
    profile,
    registration,
    updateShowTextFramesPreference,
  } = useFirebase();
  const {
    canEditImages,
    tryConsumeTrialDocument,
    billingNotice,
    clearBillingFeedback,
  } = useEntitlements();
  const syncedTextFramesUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!profile) {
      syncedTextFramesUserRef.current = null;
      return;
    }
    if (syncedTextFramesUserRef.current !== profile.userId) {
      syncedTextFramesUserRef.current = profile.userId;
      setShowTextFrames(profile.showTextFrames);
    }
  }, [profile]);

  const [activeService, setActiveService] = useState<'home' | SuiteServiceId>('home');
  const activeServiceRef = useRef<'home' | SuiteServiceId>('home');
  activeServiceRef.current = activeService;
  const [serviceHistory, setServiceHistory] = useState<SuiteServiceId[]>([]);
  const serviceHistoryRef = useRef<SuiteServiceId[]>([]);
  serviceHistoryRef.current = serviceHistory;

  useEffect(() => {
    const el = mainScrollRef.current;
    if (activeService !== 'edit' || !pdfDoc || !el) return;
    const onScroll = () => {
      savedEditorScrollRef.current = { top: el.scrollTop, left: el.scrollLeft };
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
    };
  }, [activeService, pdfDoc]);

  useLayoutEffect(() => {
    const prevService = prevActiveServiceRef.current;
    prevActiveServiceRef.current = activeService;
    if (
      prevService !== 'edit' &&
      activeService === 'edit' &&
      pdfDoc &&
      mainScrollRef.current &&
      !pendingInitialFitRef.current
    ) {
      mainScrollRef.current.scrollTop = savedEditorScrollRef.current.top;
      mainScrollRef.current.scrollLeft = savedEditorScrollRef.current.left;
    }
  }, [activeService, pdfDoc]);
  const [suiteState, setSuiteState] = useState<SuiteWorkspacesState>(
    createInitialSuiteWorkspacesState
  );
  const suiteStateRef = useRef<SuiteWorkspacesState>(suiteState);
  suiteStateRef.current = suiteState;
  const [handoffLoadingMessage, setHandoffLoadingMessage] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [isPassingFromEditor, setIsPassingFromEditor] = useState(false);
  const isPassingFromEditorRef = useRef(false);
  isPassingFromEditorRef.current = isPassingFromEditor;
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRunningOcr, setIsRunningOcr] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [isAnalyzingImages, setIsAnalyzingImages] = useState(false);
  const autoAnalysisTokenRef = useRef(0);
  const [autoAnalysisStatus, setAutoAnalysisStatus] = useState<{
    label: string;
    current: number;
    total: number;
  } | null>(null);

  const [isFindOpen, setIsFindOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isEditTutorialOpen, setIsEditTutorialOpen] = useState(false);
  const hasAutoShownEditTutorialThisSessionRef = useRef(false);

  const isUserAuthenticated = Boolean(quickAccess || (user && registration));
  const isEditaWorkspaceVisible =
    isUserAuthenticated &&
    activeService === 'edit' &&
    Boolean(pdfDoc && originalBytes) &&
    !isLoading &&
    !handoffLoadingMessage;

  useEffect(() => {
    if (!isEditaWorkspaceVisible) {
      setIsEditTutorialOpen(false);
      return;
    }
    if (hasAutoShownEditTutorialThisSessionRef.current || isEditTutorialDismissed()) {
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let timerId: number | null = null;
    let attempts = 0;
    const maxAttempts = 12;

    const tryActivateWhenVisible = () => {
      if (cancelled) return;
      if (hasVisibleEditaTutorialTargets()) {
        hasAutoShownEditTutorialThisSessionRef.current = true;
        setIsEditTutorialOpen(true);
        return;
      }
      attempts += 1;
      if (attempts < maxAttempts) {
        timerId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(tryActivateWhenVisible);
        }, 80);
      }
    };

    rafId = window.requestAnimationFrame(tryActivateWhenVisible);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isEditaWorkspaceVisible]);

  // Mobile / Tablet adaptive drawers & desktop collapsible left thumbnails rail
  const [isPagesDrawerOpen, setIsPagesDrawerOpen] = useState(false);
  const [isDesktopPagesCollapsed, setIsDesktopPagesCollapsed] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);

  const applyCenteredZoom = useCallback((nextZoomOrFn: number | ((prev: number) => number)) => {
    const el = mainScrollRef.current;
    if (el && el.scrollHeight > 0) {
      pendingZoomScrollRef.current = {
        centerYRatio: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
      };
    }
    setZoom((prev) =>
      clampZoom(typeof nextZoomOrFn === 'function' ? nextZoomOrFn(prev) : nextZoomOrFn)
    );
  }, []);

  useLayoutEffect(() => {
    const el = mainScrollRef.current;
    if (!el || !pdfDoc) return;
    const pending = pendingZoomScrollRef.current;
    if (!pending) return;
    pendingZoomScrollRef.current = null;

    // Mantiene il foglio sempre centrato orizzontalmente rispetto al viewport durante lo zoom
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = maxScrollLeft / 2;

    if (el.scrollHeight > el.clientHeight) {
      const targetTop = pending.centerYRatio * el.scrollHeight - el.clientHeight / 2;
      el.scrollTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, targetTop));
    }
  }, [zoom, pdfDoc]);

  const computeFitZoom = useCallback(
    (targetPage?: { width: number; height: number } | number): number => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const railFallback = vw < 640 ? 64 : vw < 1024 ? 74 : 0;
      const containerWidth = mainScrollRef.current?.clientWidth ?? Math.max(180, vw - railFallback);
      const containerHeight = mainScrollRef.current?.clientHeight ?? Math.max(240, vh - 120);

      const horizontalPadding = vw < 640 ? 18 : vw < 1024 ? 36 : 72;
      const verticalOverhead = vw < 640 ? 124 : vw < 1024 ? 136 : 156;
      const availableW = Math.max(120, containerWidth - horizontalPadding);
      const availableH = Math.max(140, containerHeight - verticalOverhead);

      const active = pages[activePageIndex];
      const pageW =
        typeof targetPage === 'number'
          ? targetPage
          : (targetPage?.width ?? active?.width ?? 595);
      const pageH =
        typeof targetPage === 'number'
          ? (active?.height ?? Math.round(pageW * 1.414))
          : (targetPage?.height ?? active?.height ?? 842);

      const fitByWidth = availableW / Math.max(1, pageW);
      const fitByHeight = availableH / Math.max(1, pageH);
      const maxCap = vw < 1024 ? 1.35 : 1.25;
      return clampZoom(Math.min(maxCap, fitByWidth, fitByHeight));
    },
    [pages, activePageIndex]
  );

  useLayoutEffect(() => {
    if (
      activeService !== 'edit' ||
      !pendingInitialFitRef.current ||
      !pdfDoc ||
      !mainScrollRef.current ||
      pages.length === 0
    ) {
      return;
    }
    pendingInitialFitRef.current = false;
    const fitted = computeFitZoom(pages[0]);
    zoomRef.current = fitted;
    setZoom(fitted);
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
      const centeredLeft = Math.max(
        0,
        (mainScrollRef.current.scrollWidth - mainScrollRef.current.clientWidth) / 2
      );
      mainScrollRef.current.scrollLeft = centeredLeft;
      savedEditorScrollRef.current = { top: 0, left: centeredLeft };
    }
  }, [activeService, pdfDoc, pages, computeFitZoom]);

  const commitPages = useCallback((nextPages: PdfPageModel[]) => {
    const snapshot = clonePages(pagesRef.current);
    pagesRef.current = nextPages;
    const nextHistory = [...historyRef.current.slice(-24), snapshot];
    historyRef.current = nextHistory;
    redoStackRef.current = [];
    setHistory(nextHistory);
    setRedoStack([]);
    setPages(nextPages);
  }, []);

  const handleUndo = useCallback(() => {
    const currentHistory = historyRef.current;
    if (currentHistory.length === 0) return;
    const previous = currentHistory[currentHistory.length - 1];
    const nextHistory = currentHistory.slice(0, -1);
    const nextRedo = [...redoStackRef.current, clonePages(pagesRef.current)];

    historyRef.current = nextHistory;
    redoStackRef.current = nextRedo;
    pagesRef.current = previous;

    setHistory(nextHistory);
    setRedoStack(nextRedo);
    setPages(previous);
    selectedBlockIdsRef.current = [];
    setSelectedBlockIds([]);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
    setEditingBlockId(null);
  }, []);

  const handleRedo = useCallback(() => {
    const currentRedo = redoStackRef.current;
    if (currentRedo.length === 0) return;
    const next = currentRedo[currentRedo.length - 1];
    const nextRedo = currentRedo.slice(0, -1);
    const nextHistory = [...historyRef.current, clonePages(pagesRef.current)];

    redoStackRef.current = nextRedo;
    historyRef.current = nextHistory;
    pagesRef.current = next;

    setRedoStack(nextRedo);
    setHistory(nextHistory);
    setPages(next);
    selectedBlockIdsRef.current = [];
    setSelectedBlockIds([]);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
    setEditingBlockId(null);
  }, []);

  const ensureTextlessPdfDoc = useCallback(
    async (bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy | null> => {
      if (textlessPdfDocRef.current) return textlessPdfDocRef.current;
      const currentToken = textlessLoadTokenRef.current;
      if (
        textlessInFlightRef.current &&
        textlessInFlightRef.current.token === currentToken
      ) {
        return textlessInFlightRef.current.promise;
      }

      const promise = loadTextlessPdfDocument(bytes).then((tlDoc) => {
        if (textlessLoadTokenRef.current !== currentToken) {
          void tlDoc?.loadingTask?.destroy?.();
          return null;
        }
        textlessPdfDocRef.current = tlDoc;
        setTextlessPdfDoc((prev) => {
          if (prev && prev !== tlDoc) void prev?.loadingTask?.destroy?.();
          return tlDoc;
        });
        return tlDoc;
      });
      textlessInFlightRef.current = { token: currentToken, promise };
      return promise;
    },
    []
  );

  const ensureTextOnlyPdfDoc = useCallback(
    async (bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy | null> => {
      if (textOnlyPdfDocRef.current) return textOnlyPdfDocRef.current;
      const currentToken = textOnlyLoadTokenRef.current;
      if (
        textOnlyInFlightRef.current &&
        textOnlyInFlightRef.current.token === currentToken
      ) {
        return textOnlyInFlightRef.current.promise;
      }

      const promise = loadTextOnlyPdfDocument(bytes).then((toDoc) => {
        if (textOnlyLoadTokenRef.current !== currentToken) {
          void toDoc?.loadingTask?.destroy?.();
          return null;
        }
        textOnlyPdfDocRef.current = toDoc;
        setTextOnlyPdfDoc((prev) => {
          if (prev && prev !== toDoc) void prev?.loadingTask?.destroy?.();
          return toDoc;
        });
        return toDoc;
      });
      textOnlyInFlightRef.current = { token: currentToken, promise };
      return promise;
    },
    []
  );

  const applyHydrationOrAnalysisForDoc = useCallback(
    (
      docId: string,
      docToken: number,
      transform: (prevPages: PdfPageModel[]) => PdfPageModel[],
      updateInitial: boolean
    ) => {
      if (docTokensRef.current.get(docId) !== docToken) return;
      if (activeDocIdRef.current === docId) {
        const nextPages = transform(pagesRef.current);
        pagesRef.current = nextPages;
        setPages(nextPages);
        if (updateInitial) {
          setInitialPages((prev) => transform(prev));
        }
        return;
      }
      const saved = savedSessionsRef.current.get(docId);
      if (saved) {
        saved.pages = transform(saved.pages);
        if (updateInitial) {
          saved.initialPages = transform(saved.initialPages);
        }
        setSessionsRevision((r) => r + 1);
      }
    },
    []
  );

  const runAutoDocumentAnalysis = useCallback(
    async (
      doc: pdfjsLib.PDFDocumentProxy,
      _bytes: Uint8Array,
      docId: string,
      analysisToken: number,
      pendingHydrationPromise: Promise<unknown> | null
    ) => {
      const isCancelledOrInactive = () =>
        docTokensRef.current.get(docId) !== analysisToken ||
        activeDocIdRef.current !== docId ||
        autoAnalysisTokenRef.current !== analysisToken;

      // Attende che Pagina 1 completi il primo rendering e paint prima della scansione OCR in background
      await new Promise((resolve) => window.setTimeout(resolve, 90));
      if (isCancelledOrInactive()) return;

      const analyzedPageIds = new Set<string>();
      const workerBox: { current: Worker | null } = { current: null };

      const processQueue = async (candidates: PdfPageModel[]) => {
        const actionable = candidates.filter(
          (p) => !p.isLazyPending && !analyzedPageIds.has(p.id) && pageNeedsAutoTextRecognition(p)
        );
        if (actionable.length === 0) return;

        // Ordina le pagine OCR a partire da quella attiva
        const focusIdx = activePageIndexRef.current;
        const ordered = [...actionable].sort((a, b) => {
          const idxA = pagesRef.current.findIndex((x) => x.id === a.id);
          const idxB = pagesRef.current.findIndex((x) => x.id === b.id);
          return Math.abs(idxA - focusIdx) - Math.abs(idxB - focusIdx);
        });

        if (!workerBox.current) {
          setAutoAnalysisStatus({
            label: 'Scansione OCR testo automatica',
            current: 0,
            total: ordered.length,
          });
          workerBox.current = await createOcrWorker('ita+eng');
          if (isCancelledOrInactive()) return;
        }

        for (let stepIdx = 0; stepIdx < ordered.length; stepIdx++) {
          if (isCancelledOrInactive()) break;
          const targetMeta = ordered[stepIdx];
          analyzedPageIds.add(targetMeta.id);

          const latestPage = pagesRef.current.find((p) => p.id === targetMeta.id);
          if (!latestPage || latestPage.isLazyPending || !pageNeedsAutoTextRecognition(latestPage)) {
            continue;
          }

          setAutoAnalysisStatus({
            label: 'Scansione OCR testo automatica',
            current: stepIdx + 1,
            total: ordered.length,
          });

          const { canvas, scale } = await renderPageCanvasForAnalysis(doc, latestPage, 1.55, null);
          try {
            if (isCancelledOrInactive() || !workerBox.current) break;

            const addedOcrBlocks = await recognizeTextFromCanvasWithWorker(
              workerBox.current,
              canvas,
              scale,
              latestPage
            );
            if (isCancelledOrInactive()) break;
            const replaceGarbled = hasGarbledNativeText(latestPage.blocks);

            const applyRecognitionToPage = (p: PdfPageModel): PdfPageModel => {
              if (p.id !== targetMeta.id) return p;
              const preservedExisting = p.blocks.filter(
                (b) => b.source !== 'ocr' || b.isModified || b.isDeleted
              );
              const preservedIds = new Set(preservedExisting.map((b) => b.id));
              const freshOcr = addedOcrBlocks.filter(
                (nb) =>
                  !preservedIds.has(nb.id) &&
                  !preservedExisting.some(
                    (eb) =>
                      eb.source === 'ocr' &&
                      Math.abs(eb.maskRect.x - nb.maskRect.x) < 4 &&
                      Math.abs(eb.maskRect.y - nb.maskRect.y) < 4
                  )
              );
              const baseExisting = replaceGarbled
                ? preservedExisting.filter((b) => b.source === 'added' || b.isModified || b.isDeleted)
                : preservedExisting;
              const mergedBlocks = [...baseExisting, ...freshOcr];

              // Se la pagina era già stata segmentata prima che arrivassero i blocchi OCR,
              // rimuovi eventuali riquadri seg_* non modificati che catturavano testo appena riconosciuto.
              let cleanedImages = p.images;
              if (p.imagesSegmented && p.images && addedOcrBlocks.length > 0) {
                const activeOcr = mergedBlocks.filter((b) => !b.isDeleted && b.source === 'ocr');
                cleanedImages = p.images.filter((img) => {
                  if (img.isDeleted || img.isModified || !img.id.startsWith('seg_') || img.id.startsWith('seg_line_')) {
                    return true;
                  }
                  const imgArea = Math.max(1, img.width * img.height);
                  let coveredArea = 0;
                  for (const tb of activeOcr) {
                    const ox = Math.max(0, Math.min(img.x + img.width, tb.x + tb.width) - Math.max(img.x, tb.x));
                    const oy = Math.max(0, Math.min(img.y + img.height, tb.y + tb.height) - Math.max(img.y, tb.y));
                    coveredArea += ox * oy;
                  }
                  return coveredArea / imgArea < 0.48;
                });
              }

              return {
                ...p,
                blocks: mergedBlocks,
                images: cleanedImages,
                hasNativeText: p.hasNativeText || addedOcrBlocks.length > 0,
                ocrExecuted: true,
              };
            };

            applyHydrationOrAnalysisForDoc(
              docId,
              analysisToken,
              (prev) => prev.map(applyRecognitionToPage),
              true
            );
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }

          await new Promise((resolve) => window.setTimeout(resolve, 16));
        }
      };

      let completedAll = false;
      try {
        // Phase 1: Immediately run OCR on already-parsed pages (Pages 1 & 2)
        await processQueue(pagesRef.current);
        if (isCancelledOrInactive()) return;

        // Phase 2: Once remaining lazy pages finish hydrating, run OCR on them too
        if (pendingHydrationPromise) {
          await pendingHydrationPromise;
          if (isCancelledOrInactive()) return;
          await processQueue(pagesRef.current);
          if (isCancelledOrInactive()) return;
        }
        completedAll = true;
      } catch (err) {
        console.error('Scansione OCR automatica non completata:', err);
      } finally {
        if (workerBox.current) {
          void workerBox.current.terminate();
          workerBox.current = null;
        }
        if (autoAnalysisTokenRef.current === analysisToken) {
          setAutoAnalysisStatus(null);
        }
        if (!completedAll) {
          const saved = savedSessionsRef.current.get(docId);
          if (saved) saved.needsAutoAnalysis = true;
        }
      }
    },
    [applyHydrationOrAnalysisForDoc]
  );

  const snapshotActiveSession = useCallback(() => {
    const curId = activeDocIdRef.current;
    const curPdfDoc = pdfDocRef.current;
    const curBytes = originalBytesRef.current;
    if (!curId || !curPdfDoc || !curBytes) return;

    const currentPages = pagesRef.current;
    const stillNeedsAnalysis = currentPages.some(
      (p) => p.isLazyPending || pageNeedsAutoTextRecognition(p)
    );

    const snapshot: SavedEditorDocSession = {
      id: curId,
      filename: filenameRef.current,
      originalBytes: curBytes,
      pdfDoc: curPdfDoc,
      textlessPdfDoc: textlessPdfDocRef.current,
      textOnlyPdfDoc: textOnlyPdfDocRef.current,
      imageRedactedPdfDoc: imageRedactedPdfDocRef.current,
      redactedImageIdsByPage: new Map(redactedImageIdsByPageRef.current),
      lastSyncedImageRedactionSig: lastSyncedImageRedactionSigRef.current,
      initialPages: initialPagesRef.current,
      pages: currentPages,
      history: historyRef.current,
      redoStack: redoStackRef.current,
      activePageIndex: activePageIndexRef.current,
      selectedPageId: selectedPageIdRef.current,
      selectedBlockIds: selectedBlockIdsRef.current,
      selectedImageIds: selectedImageIdsRef.current,
      zoom: zoomRef.current,
      scrollTop: mainScrollRef.current?.scrollTop ?? 0,
      needsAutoAnalysis: stillNeedsAnalysis,
      isTrialDocument: activeDocIsTrialRef.current,
    };
    savedSessionsRef.current.set(curId, snapshot);
  }, []);

  const restoreSession = useCallback(
    (session: SavedEditorDocSession, preserveService = false) => {
      textlessLoadTokenRef.current += 1;
      textlessInFlightRef.current = null;
      textOnlyLoadTokenRef.current += 1;
      textOnlyInFlightRef.current = null;
      imageRedactionTokenRef.current += 1;
      const analysisToken = ++autoAnalysisTokenRef.current;
      docTokensRef.current.set(session.id, analysisToken);
      setAutoAnalysisStatus(null);
      pageElementRefs.current.clear();

      activeDocIdRef.current = session.id;
      setActiveDocId(session.id);

      lastSyncedImageRedactionSigRef.current = session.lastSyncedImageRedactionSig;
      originalBytesRef.current = session.originalBytes;
      setOriginalBytes(session.originalBytes);
      pdfDocRef.current = session.pdfDoc;
      setPdfDoc(session.pdfDoc);

      textlessPdfDocRef.current = session.textlessPdfDoc;
      setTextlessPdfDoc(session.textlessPdfDoc);
      textOnlyPdfDocRef.current = session.textOnlyPdfDoc;
      setTextOnlyPdfDoc(session.textOnlyPdfDoc);
      imageRedactedPdfDocRef.current = session.imageRedactedPdfDoc;
      setImageRedactedPdfDoc(session.imageRedactedPdfDoc);
      const restoredRedacted = new Map(session.redactedImageIdsByPage);
      redactedImageIdsByPageRef.current = restoredRedacted;
      setRedactedImageIdsByPage(restoredRedacted);

      filenameRef.current = session.filename;
      setFilename(session.filename);
      const restoredIsTrial = Boolean(session.isTrialDocument);
      activeDocIsTrialRef.current = restoredIsTrial;
      setActiveDocIsTrial(restoredIsTrial);
      initialPagesRef.current = session.initialPages;
      setInitialPages(session.initialPages);
      pagesRef.current = session.pages;
      setPages(session.pages);
      historyRef.current = session.history;
      setHistory(session.history);
      redoStackRef.current = session.redoStack;
      setRedoStack(session.redoStack);

      activePageIndexRef.current = session.activePageIndex;
      setActivePageIndex(session.activePageIndex);
      selectedPageIdRef.current = session.selectedPageId;
      setSelectedPageId(session.selectedPageId);
      selectedBlockIdsRef.current = session.selectedBlockIds;
      setSelectedBlockIds(session.selectedBlockIds);
      selectedImageIdsRef.current = session.selectedImageIds;
      setSelectedImageIds(session.selectedImageIds);
      setEditingBlockId(null);
      setTool('select');
      zoomRef.current = session.zoom;
      setZoom(session.zoom);
      setIsFindOpen(false);
      setIsExportOpen(false);
      setIsPagesDrawerOpen(false);
      setIsInspectorOpen(false);
      setLoadError(null);
      if (!preserveService) {
        setActiveService('edit');
      }

      const targetScrollTop = session.scrollTop;
      savedEditorScrollRef.current = { top: targetScrollTop, left: 0 };
      window.requestAnimationFrame(() => {
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTop = targetScrollTop;
        }
      });

      if (session.needsAutoAnalysis) {
        void runAutoDocumentAnalysis(
          session.pdfDoc,
          session.originalBytes,
          session.id,
          analysisToken,
          null
        );
      }
    },
    [runAutoDocumentAnalysis]
  );

  const createPageMergerForBatch = (
    byId: Map<string, PdfPageModel>
  ): ((cur: PdfPageModel) => PdfPageModel) => {
    return (cur: PdfPageModel): PdfPageModel => {
      const parsed = byId.get(cur.id);
      if (!parsed) return cur;
      const addedBlocks = cur.blocks.filter((b) => b.source === 'added');
      if (cur.extraRotation === 0) {
        return {
          ...parsed,
          blocks:
            addedBlocks.length > 0 ? [...parsed.blocks, ...addedBlocks] : parsed.blocks,
          isLazyPending: false,
        };
      }
      let rotated = parsed;
      const steps = ((cur.extraRotation / 90) % 4 + 4) % 4;
      for (let s = 0; s < steps; s++) {
        const oldH = rotated.height;
        rotated = {
          ...rotated,
          width: rotated.height,
          height: rotated.width,
          exactWidthPt: rotated.exactHeightPt,
          exactHeightPt: rotated.exactWidthPt,
          extraRotation: (rotated.extraRotation + 90) % 360,
          blocks: rotated.blocks.map((b) => {
            rotateBlockOrientationMeta90CW(b.id, b.height);
            const rotBox = rotateRect90CW(
              { x: b.x, y: b.y, width: b.width, height: b.height },
              oldH
            );
            const effFontSz = b.exactFontSize ?? b.fontSize;
            return {
              ...b,
              ...rotBox,
              baselineY: rotBox.y + Math.min(rotBox.height, effFontSz * 0.82),
              maskRect: rotateRect90CW(b.maskRect, oldH),
            };
          }),
          images: rotated.images?.map((img) => ({
            ...img,
            ...rotateRect90CW(img, oldH),
            originalRect: img.originalRect ? rotateRect90CW(img.originalRect, oldH) : undefined,
            extraRotation: ((img.extraRotation ?? 0) + 90) % 360,
          })),
        };
      }
      return {
        ...rotated,
        blocks: addedBlocks.length > 0 ? [...rotated.blocks, ...addedBlocks] : rotated.blocks,
        isLazyPending: false,
      };
    };
  };

  const openPdfBatch = useCallback(
    async (
      entries: Array<{ bytes: Uint8Array; name: string; sourceFile?: File }>,
      options?: { keepCurrentService?: boolean; isTrialDocument?: boolean; extraFiles?: File[] }
    ) => {
      if (entries.length === 0) return;
      const isTrialBatch = Boolean(options?.isTrialDocument);
      setIsLoading(true);
      setLoadError(null);

      try {
        const primary = entries[0];
        const {
          pdfDoc: doc,
          pages: parsedPages,
          pendingPages,
        } = await loadPdfDocument(primary.bytes, { initialPagesLimit: 1 });

        // Preserve any currently open active document before switching to the new one
        snapshotActiveSession();

        textlessLoadTokenRef.current += 1;
        textlessInFlightRef.current = null;
        textOnlyLoadTokenRef.current += 1;
        textOnlyInFlightRef.current = null;
        imageRedactionTokenRef.current += 1;
        lastSyncedImageRedactionSigRef.current = '';
        const analysisToken = ++autoAnalysisTokenRef.current;
        setAutoAnalysisStatus(null);
        pageElementRefs.current.clear();

        const primaryDocId = generateId('doc');
        if (primary.sourceFile) {
          fileOriginEditorDocIdRef.current.set(primary.sourceFile, primaryDocId);
        }
        docTokensRef.current.set(primaryDocId, analysisToken);

        activeDocIdRef.current = primaryDocId;
        setActiveDocId(primaryDocId);

        originalBytesRef.current = primary.bytes;
        setOriginalBytes(primary.bytes);
        pdfDocRef.current = doc;
        setPdfDoc(doc);
        textlessPdfDocRef.current = null;
        setTextlessPdfDoc(null);
        textOnlyPdfDocRef.current = null;
        setTextOnlyPdfDoc(null);
        imageRedactedPdfDocRef.current = null;
        setImageRedactedPdfDoc(null);
        const emptyRedacted = new Map<number, Set<string>>();
        redactedImageIdsByPageRef.current = emptyRedacted;
        setRedactedImageIdsByPage(emptyRedacted);

        filenameRef.current = primary.name;
        setFilename(primary.name);
        activeDocIsTrialRef.current = isTrialBatch;
        setActiveDocIsTrial(isTrialBatch);
        const clonedInit = clonePages(parsedPages);
        initialPagesRef.current = clonedInit;
        setInitialPages(clonedInit);
        pagesRef.current = parsedPages;
        setPages(parsedPages);
        historyRef.current = [];
        setHistory([]);
        redoStackRef.current = [];
        setRedoStack([]);
        activePageIndexRef.current = 0;
        setActivePageIndex(0);
        const firstPageId = parsedPages[0]?.id ?? null;
        selectedPageIdRef.current = firstPageId;
        setSelectedPageId(firstPageId);
        selectedBlockIdsRef.current = [];
        setSelectedBlockIds([]);
        selectedImageIdsRef.current = [];
        setSelectedImageIds([]);
        setEditingBlockId(null);
        setTool('select');
        setIsPagesDrawerOpen(false);
        setIsInspectorOpen(false);
        if (!options?.keepCurrentService) {
          setActiveService('edit');
        }

        let initialZoom = 1.05;
        if (window.innerWidth < 1024 && parsedPages[0]) {
          initialZoom = computeFitZoom(parsedPages[0]);
          pendingInitialFitRef.current = true;
        } else {
          pendingInitialFitRef.current = false;
        }
        zoomRef.current = initialZoom;
        setZoom(initialZoom);

        const immediateOrder = [...openDocOrderRef.current, primaryDocId];
        openDocOrderRef.current = immediateOrder;
        setOpenDocOrder(immediateOrder);
        setSessionsRevision((r) => r + 1);
        setIsLoading(false);

        savedEditorScrollRef.current = { top: 0, left: 0 };
        window.requestAnimationFrame(() => {
          if (mainScrollRef.current) {
            mainScrollRef.current.scrollTop = 0;
          }
        });

        const pendingHydrationPromise =
          pendingPages.length > 0
            ? hydratePendingPdfPages(
                doc,
                pendingPages,
                (parsedBatch) => {
                  const byId = new Map(parsedBatch.map((bp) => [bp.id, bp]));
                  applyHydrationOrAnalysisForDoc(
                    primaryDocId,
                    analysisToken,
                    (prev) => prev.map(createPageMergerForBatch(byId)),
                    true
                  );
                },
                () => docTokensRef.current.get(primaryDocId) !== analysisToken
              )
            : null;

        void runAutoDocumentAnalysis(
          doc,
          primary.bytes,
          primaryDocId,
          analysisToken,
          pendingHydrationPromise
        );

        const extraEntries = entries.slice(1);
        const extraFiles = options?.extraFiles ?? [];
        if (extraEntries.length > 0 || extraFiles.length > 0) {
          void (async () => {
            const registerExtraEntry = async (extra: {
              bytes: Uint8Array;
              name: string;
              sourceFile?: File;
            }) => {
              if (autoAnalysisTokenRef.current !== analysisToken) return;
              const extraParsed = await loadPdfDocument(extra.bytes, { initialPagesLimit: 1 });
              if (autoAnalysisTokenRef.current !== analysisToken) {
                void extraParsed.pdfDoc?.loadingTask?.destroy?.();
                return;
              }
              const extraDocId = generateId('doc');
              if (extra.sourceFile) {
                fileOriginEditorDocIdRef.current.set(extra.sourceFile, extraDocId);
              }
              docTokensRef.current.set(extraDocId, analysisToken);

              let extraZoom = 1.05;
              if (window.innerWidth < 1024 && extraParsed.pages[0]) {
                extraZoom = computeFitZoom(extraParsed.pages[0]);
              }

              savedSessionsRef.current.set(extraDocId, {
                id: extraDocId,
                filename: extra.name,
                originalBytes: extra.bytes,
                pdfDoc: extraParsed.pdfDoc,
                textlessPdfDoc: null,
                textOnlyPdfDoc: null,
                imageRedactedPdfDoc: null,
                redactedImageIdsByPage: new Map(),
                lastSyncedImageRedactionSig: '',
                initialPages: clonePages(extraParsed.pages),
                pages: extraParsed.pages,
                history: [],
                redoStack: [],
                activePageIndex: 0,
                selectedPageId: extraParsed.pages[0]?.id ?? null,
                selectedBlockIds: [],
                selectedImageIds: [],
                zoom: extraZoom,
                scrollTop: 0,
                needsAutoAnalysis: true,
                isTrialDocument: isTrialBatch,
              });

              const nextOrder = [...openDocOrderRef.current, extraDocId];
              openDocOrderRef.current = nextOrder;
              setOpenDocOrder(nextOrder);
              setSessionsRevision((r) => r + 1);

              if (extraParsed.pendingPages.length > 0) {
                void hydratePendingPdfPages(
                  extraParsed.pdfDoc,
                  extraParsed.pendingPages,
                  (parsedBatch) => {
                    const byId = new Map(parsedBatch.map((bp) => [bp.id, bp]));
                    applyHydrationOrAnalysisForDoc(
                      extraDocId,
                      analysisToken,
                      (prev) => prev.map(createPageMergerForBatch(byId)),
                      true
                    );
                  },
                  () => docTokensRef.current.get(extraDocId) !== analysisToken
                );
              }
            };

            try {
              for (const extra of extraEntries) {
                if (autoAnalysisTokenRef.current !== analysisToken) break;
                await registerExtraEntry(extra);
              }
              for (const file of extraFiles) {
                if (autoAnalysisTokenRef.current !== analysisToken) break;
                const bytes = new Uint8Array(await file.arrayBuffer());
                await registerExtraEntry({ bytes, name: file.name, sourceFile: file });
              }
            } catch (bgErr) {
              console.error('Errore caricamento file aggiuntivi:', bgErr);
            }
          })();
        }
      } catch (err) {
        setLoadError(
          err instanceof Error
            ? `Impossibile leggere il file PDF: ${err.message}`
            : 'Errore durante la lettura del file PDF.'
        );
      } finally {
        setIsLoading(false);
      }
    },
    [applyHydrationOrAnalysisForDoc, computeFitZoom, runAutoDocumentAnalysis, snapshotActiveSession]
  );

  const handleFilesSelected = useCallback(
    async (files: File[], options?: { keepCurrentService?: boolean }) => {
      const validFiles = files.filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (validFiles.length === 0) return;
      const firstFile = validFiles[0];
      const firstBytes = new Uint8Array(await firstFile.arrayBuffer());
      await openPdfBatch([{ bytes: firstBytes, name: firstFile.name, sourceFile: firstFile }], {
        ...options,
        extraFiles: validFiles.slice(1),
      });
    },
    [openPdfBatch]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      await handleFilesSelected([file]);
    },
    [handleFilesSelected]
  );

  const handleLoadSample = useCallback(async () => {
    tryConsumeTrialDocument();
    const sampleBytes = await createSamplePdfBytes();
    await openPdfBatch([{ bytes: sampleBytes, name: 'Relazione-Trimestrale-2026.pdf' }], {
      isTrialDocument: true,
    });
  }, [openPdfBatch, tryConsumeTrialDocument]);

  const registerPageRef = useCallback((pageId: string, el: HTMLDivElement | null) => {
    if (el) {
      pageElementRefs.current.set(pageId, el);
    } else {
      pageElementRefs.current.delete(pageId);
    }
  }, []);

  const scrollToPage = useCallback(
    (index: number) => {
      const target = pages[index];
      if (!target) return;
      lastProgrammaticScrollAtRef.current = Date.now();
      if (gentleFocusTimerRef.current !== null) {
        window.clearTimeout(gentleFocusTimerRef.current);
        gentleFocusTimerRef.current = null;
      }
      setActivePageIndex(index);
      const el = pageElementRefs.current.get(target.id);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [pages]
  );

  const scheduleGentleSelectionFocus = useCallback(
    (pageId: string, targetRect: { x: number; y: number; width: number; height: number }) => {
      if (gentleFocusTimerRef.current !== null) {
        window.clearTimeout(gentleFocusTimerRef.current);
        gentleFocusTimerRef.current = null;
      }
      if (Date.now() - lastProgrammaticScrollAtRef.current < 450) {
        return;
      }

      gentleFocusTimerRef.current = window.setTimeout(() => {
        gentleFocusTimerRef.current = null;
        window.requestAnimationFrame(() => {
          if (activeServiceRef.current !== 'edit') return;
          const el = mainScrollRef.current;
          const pageEl = pageElementRefs.current.get(pageId);
          if (!el || !pageEl) return;

          const containerRect = el.getBoundingClientRect();
          const pageRect = pageEl.getBoundingClientRect();
          if (containerRect.width <= 0 || containerRect.height <= 0 || pageRect.width <= 0) return;

          const currentZoom = zoomRef.current;
          const itemCenterX = pageRect.left + (targetRect.x + targetRect.width / 2) * currentZoom;
          const itemCenterY = pageRect.top + (targetRect.y + targetRect.height / 2) * currentZoom;

          if (
            itemCenterY < containerRect.top - 120 ||
            itemCenterY > containerRect.bottom + 120
          ) {
            return;
          }

          const targetViewX = containerRect.left + containerRect.width / 2;
          const targetViewY = containerRect.top + containerRect.height * 0.46;
          const offsetX = itemCenterX - targetViewX;
          const offsetY = itemCenterY - targetViewY;

          const deadX = Math.max(36, containerRect.width * 0.14);
          const deadY = Math.max(44, containerRect.height * 0.16);

          const rawDeltaX = Math.abs(offsetX) > deadX ? offsetX * 0.42 : 0;
          const rawDeltaY = Math.abs(offsetY) > deadY ? offsetY * 0.38 : 0;

          const maxShiftX = Math.min(140, containerRect.width * 0.28);
          const maxShiftY = Math.min(150, containerRect.height * 0.28);
          const deltaX = Math.max(-maxShiftX, Math.min(maxShiftX, rawDeltaX));
          const deltaY = Math.max(-maxShiftY, Math.min(maxShiftY, rawDeltaY));

          const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
          const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
          const nextLeft = Math.max(0, Math.min(maxScrollLeft, el.scrollLeft + deltaX));
          const nextTop = Math.max(0, Math.min(maxScrollTop, el.scrollTop + deltaY));

          if (Math.abs(nextLeft - el.scrollLeft) < 6 && Math.abs(nextTop - el.scrollTop) < 6) {
            return;
          }

          el.scrollTo({
            left: nextLeft,
            top: nextTop,
            behavior: 'smooth',
          });
        });
      }, 160);
    },
    []
  );

  // Native two-finger pinch-to-zoom & rAF-batched wheel zoom on main PDF scroll viewport
  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el || !pdfDoc) return;

    const getDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const originX = el.scrollLeft + el.clientWidth / 2;
        const originY = el.scrollTop + el.clientHeight / 2;
        if (pinchContainerRef.current) {
          pinchContainerRef.current.style.transformOrigin = `${originX}px ${originY}px`;
          pinchContainerRef.current.style.willChange = 'transform';
        }
        pinchSessionRef.current = {
          startDist: getDist(e.touches[0], e.touches[1]),
          startZoom: zoomRef.current,
        };
        pinchScaleRef.current = 1;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchSessionRef.current) {
        e.preventDefault();
        const currDist = getDist(e.touches[0], e.touches[1]);
        const rawRatio = currDist / Math.max(10, pinchSessionRef.current.startDist);
        const targetZoom = clampZoom(pinchSessionRef.current.startZoom * rawRatio);
        const clampedRatio = targetZoom / pinchSessionRef.current.startZoom;
        pinchScaleRef.current = clampedRatio;
        if (pinchContainerRef.current) {
          pinchContainerRef.current.style.transform = `scale(${clampedRatio})`;
        }
      }
    };

    const finishPinch = () => {
      if (!pinchSessionRef.current) return;
      const nextZoom = clampZoom(pinchSessionRef.current.startZoom * pinchScaleRef.current);
      pinchSessionRef.current = null;
      pinchScaleRef.current = 1;
      if (pinchContainerRef.current) {
        pinchContainerRef.current.style.transform = '';
        pinchContainerRef.current.style.transformOrigin = '';
        pinchContainerRef.current.style.willChange = '';
      }
      applyCenteredZoom(nextZoom);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const step = Math.max(-0.2, Math.min(0.2, -e.deltaY * 0.0025));
        if (Math.abs(step) > 0.0005) {
          wheelAccumRef.current += step;
          if (wheelRafRef.current === null) {
            wheelRafRef.current = window.requestAnimationFrame(() => {
              wheelRafRef.current = null;
              const delta = wheelAccumRef.current;
              wheelAccumRef.current = 0;
              if (Math.abs(delta) > 0.001) {
                applyCenteredZoom((z) => z + delta);
              }
            });
          }
        }
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', finishPinch, { passive: true });
    el.addEventListener('touchcancel', finishPinch, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finishPinch);
      el.removeEventListener('touchcancel', finishPinch);
      el.removeEventListener('wheel', onWheel);
      if (wheelRafRef.current !== null) {
        window.cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      wheelAccumRef.current = 0;
    };
  }, [pdfDoc, applyCenteredZoom]);

  const handleSelectBlocks = useCallback(
    (pageIndex: number, blockIds: string[], additive: boolean) => {
      const page = pagesRef.current[pageIndex];
      if (!page) return;
      setActivePageIndex(pageIndex);

      if (blockIds.length === 0 && !additive) {
        if (gentleFocusTimerRef.current !== null) {
          window.clearTimeout(gentleFocusTimerRef.current);
          gentleFocusTimerRef.current = null;
        }
        selectedBlockIdsRef.current = [];
        setSelectedBlockIds([]);
        selectedImageIdsRef.current = [];
        setSelectedImageIds([]);
        selectedPageIdRef.current = page.id;
        setSelectedPageId(page.id);
        setEditingBlockId(null);
        return;
      }

      if (blockIds.length > 0) {
        selectedImageIdsRef.current = [];
        setSelectedImageIds([]);
      }

      let resolvedSelection: string[];
      if (additive && selectedPageIdRef.current === page.id) {
        const set = new Set(selectedBlockIdsRef.current);
        blockIds.forEach((id) => {
          if (set.has(id) && blockIds.length === 1) {
            set.delete(id);
          } else {
            set.add(id);
          }
        });
        resolvedSelection = Array.from(set);
        selectedBlockIdsRef.current = resolvedSelection;
        setSelectedBlockIds(resolvedSelection);
        setEditingBlockId((cur) => (cur && !resolvedSelection.includes(cur) ? null : cur));
      } else {
        selectedPageIdRef.current = page.id;
        setSelectedPageId(page.id);
        resolvedSelection = blockIds;
        selectedBlockIdsRef.current = blockIds;
        setSelectedBlockIds(blockIds);
        setEditingBlockId((cur) => (cur && !blockIds.includes(cur) ? null : cur));
      }

      if (blockIds.length === 1 && resolvedSelection.includes(blockIds[0])) {
        const targetBlock = page.blocks.find((b) => b.id === blockIds[0]);
        if (targetBlock && !targetBlock.isDeleted) {
          scheduleGentleSelectionFocus(page.id, targetBlock);
        }
      }
    },
    [scheduleGentleSelectionFocus]
  );

  const handleSelectImages = useCallback(
    (pageIndex: number, imageIds: string[], additive: boolean) => {
      const page = pagesRef.current[pageIndex];
      if (!page) return;
      setActivePageIndex(pageIndex);
      setEditingBlockId(null);

      if (imageIds.length === 0 && !additive) {
        if (gentleFocusTimerRef.current !== null) {
          window.clearTimeout(gentleFocusTimerRef.current);
          gentleFocusTimerRef.current = null;
        }
        selectedImageIdsRef.current = [];
        setSelectedImageIds([]);
        selectedPageIdRef.current = page.id;
        setSelectedPageId(page.id);
        return;
      }

      if (imageIds.length > 0) {
        selectedBlockIdsRef.current = [];
        setSelectedBlockIds([]);
      }

      let resolvedSelection: string[];
      if (additive && selectedPageIdRef.current === page.id) {
        const set = new Set(selectedImageIdsRef.current);
        imageIds.forEach((id) => {
          if (set.has(id) && imageIds.length === 1) {
            set.delete(id);
          } else {
            set.add(id);
          }
        });
        resolvedSelection = Array.from(set);
        selectedImageIdsRef.current = resolvedSelection;
        setSelectedImageIds(resolvedSelection);
      } else {
        selectedPageIdRef.current = page.id;
        setSelectedPageId(page.id);
        resolvedSelection = imageIds;
        selectedImageIdsRef.current = imageIds;
        setSelectedImageIds(imageIds);
      }

      if (imageIds.length === 1 && resolvedSelection.includes(imageIds[0])) {
        const targetImg = page.images?.find((img) => img.id === imageIds[0]);
        if (targetImg && !targetImg.isDeleted) {
          scheduleGentleSelectionFocus(page.id, targetImg);
        }
      }
    },
    [scheduleGentleSelectionFocus]
  );

  const handleHydrateImages = useCallback(
    (pageId: string, patches: Record<string, HydratedImagePatch>) => {
      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId || !p.images || p.images.length === 0) return p;
        let changed = false;
        const nextImages = p.images.map((img) => {
          const patch = patches[img.id];
          if (!patch) return img;
          const nextUrl = img.imageDataUrl ?? patch.imageDataUrl;
          const nextBg = img.backgroundColor ?? patch.backgroundColor;
          const nextPixW = img.pixelWidth ?? patch.pixelWidth;
          const nextPixH = img.pixelHeight ?? patch.pixelHeight;
          const nextRot = patch.resetExtraRotation ? 0 : img.extraRotation;
          if (
            nextUrl === img.imageDataUrl &&
            nextBg === img.backgroundColor &&
            nextPixW === img.pixelWidth &&
            nextPixH === img.pixelHeight &&
            nextRot === img.extraRotation
          ) {
            return img;
          }
          changed = true;
          return {
            ...img,
            imageDataUrl: nextUrl,
            backgroundColor: nextBg,
            pixelWidth: nextPixW,
            pixelHeight: nextPixH,
            extraRotation: nextRot,
          };
        });
        return changed ? { ...p, images: nextImages } : p;
      });
      pagesRef.current = next;
      setPages(next);
    },
    []
  );

  const handleMoveResizeImage = useCallback(
    (
      pageId: string,
      imageId: string,
      rect: { x: number; y: number; width: number; height: number },
      recordHistory = false
    ) => {
      const currentPages = pagesRef.current;

      if (recordHistory) {
        const snapshot = clonePages(currentPages);
        const nextHistory = [...historyRef.current.slice(-24), snapshot];
        historyRef.current = nextHistory;
        redoStackRef.current = [];
        setHistory(nextHistory);
        setRedoStack([]);
      }

      const next = currentPages.map((p) => {
        if (p.id !== pageId || !p.images) return p;
        return {
          ...p,
          images: p.images.map((img) => {
            if (img.id !== imageId) return img;
            const origRect = img.originalRect ?? {
              x: img.x,
              y: img.y,
              width: img.width,
              height: img.height,
            };
            const isMoveOnly =
              Math.abs(rect.width - img.width) < 0.01 &&
              Math.abs(rect.height - img.height) < 0.01;
            const isThinLine =
              img.id.startsWith('line_') || Math.min(origRect.width, origRect.height) <= 8;
            const minW =
              isThinLine || origRect.width <= 10
                ? Math.max(0.25, Math.min(6, origRect.width))
                : 12;
            const minH =
              isThinLine || origRect.height <= 10
                ? Math.max(0.25, Math.min(6, origRect.height))
                : 12;
            const clampedW = isMoveOnly
              ? img.width
              : Math.max(minW, Math.min(p.width, rect.width));
            const clampedH = isMoveOnly
              ? img.height
              : Math.max(minH, Math.min(p.height, rect.height));
            const clampedX = Math.max(0, Math.min(p.width - Math.min(clampedW, p.width), rect.x));
            const clampedY = Math.max(0, Math.min(p.height - Math.min(clampedH, p.height), rect.y));
            return {
              ...img,
              originalRect: origRect,
              x: Number(clampedX.toFixed(2)),
              y: Number(clampedY.toFixed(2)),
              width: isMoveOnly ? img.width : Number(clampedW.toFixed(2)),
              height: isMoveOnly ? img.height : Number(clampedH.toFixed(2)),
              isModified: true,
            };
          }),
        };
      });
      pagesRef.current = next;
      setPages(next);
    },
    []
  );

  const handleUpdateImages = useCallback(
    (
      pageId: string,
      imageIds: string[],
      patch: Partial<PdfImageRegion>,
      recordHistory = true
    ) => {
      const idSet = new Set(imageIds);
      const currentPages = pagesRef.current;
      const nextPages = currentPages.map((p) => {
        if (p.id !== pageId || !p.images) return p;
        return {
          ...p,
          images: p.images.map((img) => {
            if (!idSet.has(img.id)) return img;
            const origRect = img.originalRect ?? {
              x: img.x,
              y: img.y,
              width: img.width,
              height: img.height,
            };
            return {
              ...img,
              originalRect: origRect,
              ...patch,
            };
          }),
        };
      });

      if (recordHistory) {
        const nextHistory = [...historyRef.current.slice(-24), clonePages(currentPages)];
        historyRef.current = nextHistory;
        redoStackRef.current = [];
        pagesRef.current = nextPages;
        setHistory(nextHistory);
        setRedoStack([]);
        setPages(nextPages);
      } else {
        pagesRef.current = nextPages;
        setPages(nextPages);
      }
    },
    []
  );

  const handleDeleteImages = useCallback(
    (pageId: string, imageIds: string[]) => {
      const idSet = new Set(imageIds);
      const pageEl = pageElementRefs.current.get(pageId);
      const canvas = pageEl?.querySelector('canvas') ?? null;
      const currentPages = pagesRef.current;
      const targetPage = currentPages.find((p) => p.id === pageId);
      const scale =
        canvas && canvas.width > 0 && targetPage ? canvas.width / targetPage.width : 1;

      const next = currentPages.map((p) => {
        if (p.id !== pageId || !p.images) return p;
        return {
          ...p,
          images: p.images.map((img) => {
            if (!idSet.has(img.id)) return img;
            const origRect = img.originalRect ?? {
              x: img.x,
              y: img.y,
              width: img.width,
              height: img.height,
            };
            const bg =
              img.backgroundColor ??
              (canvas && canvas.width > 0
                ? sampleMedianBorderBackground(canvas, origRect, scale)
                : '#ffffff');
            return {
              ...img,
              originalRect: origRect,
              backgroundColor: bg,
              isDeleted: true,
            };
          }),
        };
      });
      commitPages(next);
      selectedImageIdsRef.current = [];
      setSelectedImageIds([]);
    },
    [commitPages]
  );

  const handleRestoreImages = useCallback(
    (pageId: string, imageIds: string[]) => {
      const idSet = new Set(imageIds);
      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId || !p.images) return p;
        return {
          ...p,
          images: p.images.map((img) => {
            if (!idSet.has(img.id)) return img;
            const orig = img.originalRect ?? {
              x: img.x,
              y: img.y,
              width: img.width,
              height: img.height,
            };
            return {
              ...img,
              x: orig.x,
              y: orig.y,
              width: orig.width,
              height: orig.height,
              isModified: false,
              isDeleted: false,
            };
          }),
        };
      });
      commitPages(next);
    },
    [commitPages]
  );

  const handleBeginInspectorEdit = useCallback(() => {
    const snapshot = clonePages(pagesRef.current);
    const nextHistory = [...historyRef.current.slice(-24), snapshot];
    historyRef.current = nextHistory;
    redoStackRef.current = [];
    setHistory(nextHistory);
    setRedoStack([]);
  }, []);

  const handleUpdateBlocks = useCallback(
    (
      pageId: string,
      blockIds: string[],
      patch: Partial<TextBlock>,
      _historyLabel?: string,
      recordHistory = true
    ) => {
      const idSet = new Set(blockIds);
      const pageEl = pageElementRefs.current.get(pageId);
      const canvas = pageEl?.querySelector('canvas') ?? null;

      const applyPatch = (currentPages: PdfPageModel[]): PdfPageModel[] => {
        const targetPage = currentPages.find((p) => p.id === pageId);
        const scale =
          canvas && canvas.width > 0 && targetPage ? canvas.width / targetPage.width : 1;

        return currentPages.map((p) => {
          if (p.id !== pageId) return p;
          return {
            ...p,
            blocks: p.blocks.map((b) => {
              if (!idSet.has(b.id)) return b;
              let autoColors: Partial<TextBlock> = {};
              if (
                canvas &&
                canvas.width > 0 &&
                !b.isModified &&
                !b.isDeleted &&
                b.source === 'native' &&
                (patch.isModified || patch.text !== undefined)
              ) {
                const sampled = sampleTextAndBackgroundColors(canvas, b.maskRect, scale);
                const resolvedBg =
                  b.backgroundColor === '#ffffff' ? sampled.backgroundColor : b.backgroundColor;
                const resolvedColor =
                  patch.color ??
                  ensureReadableTextColor(
                    b.color === '#0f172a' ? sampled.textColor : b.color,
                    resolvedBg
                  );
                autoColors = {
                  backgroundColor: resolvedBg,
                  color: resolvedColor,
                };
              }
              // Se l'utente ripristina esplicitamente "Font originale" senza specificare stile,
              // ripristina anche peso e corsivo originali di ogni singolo blocco.
              const restoreStylePatch: Partial<TextBlock> =
                patch.useOriginalFont === true &&
                patch.isBold === undefined &&
                patch.isItalic === undefined
                  ? {
                      isBold: b.originalIsBold ?? b.isBold,
                      isItalic: b.originalIsItalic ?? b.isItalic,
                    }
                  : {};
              const syncedSizePatch: Partial<TextBlock> =
                patch.fontSize !== undefined ? { exactFontSize: patch.fontSize } : {};
              return { ...b, ...autoColors, ...patch, ...syncedSizePatch, ...restoreStylePatch };
            }),
          };
        });
      };

      const currentPages = pagesRef.current;
      const nextPages = applyPatch(currentPages);

      if (recordHistory) {
        const nextHistory = [...historyRef.current.slice(-24), clonePages(currentPages)];
        historyRef.current = nextHistory;
        redoStackRef.current = [];
        pagesRef.current = nextPages;
        setHistory(nextHistory);
        setRedoStack([]);
        setPages(nextPages);
      } else {
        pagesRef.current = nextPages;
        setPages(nextPages);
      }
    },
    []
  );

  const handleUpdateBlockTextInline = useCallback(
    (pageId: string, blockId: string, newText: string, sampledBg?: string) => {
      const pageEl = pageElementRefs.current.get(pageId);
      const canvas = pageEl?.querySelector('canvas') ?? null;
      const targetPage = pagesRef.current.find((p) => p.id === pageId);
      const scale =
        canvas && canvas.width > 0 && targetPage ? canvas.width / targetPage.width : 1;

      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          blocks: p.blocks.map((b) => {
            if (b.id !== blockId) return b;
            let resolvedBg = sampledBg ?? b.backgroundColor;
            let resolvedColor = b.color;
            if (canvas && canvas.width > 0 && !b.isModified && !b.isDeleted && b.source === 'native') {
              const sampled = sampleTextAndBackgroundColors(canvas, b.maskRect, scale);
              if (b.backgroundColor === '#ffffff' && !sampledBg) {
                resolvedBg = sampled.backgroundColor;
              }
              if (b.color === '#0f172a') {
                resolvedColor = ensureReadableTextColor(sampled.textColor, resolvedBg);
              }
            }
            const matchesOriginalPos =
              Math.abs(b.x - b.maskRect.x) < 0.1 && Math.abs(b.y - b.maskRect.y) < 0.1;
            const matchesOriginalStyle =
              (b.originalIsBold === undefined || b.isBold === b.originalIsBold) &&
              (b.originalIsItalic === undefined || b.isItalic === b.originalIsItalic);
            const revertsToOriginal =
              b.source !== 'added' &&
              newText === b.originalText &&
              matchesOriginalPos &&
              matchesOriginalStyle;
            return {
              ...b,
              text: newText,
              isModified: revertsToOriginal ? false : true,
              backgroundColor: revertsToOriginal ? b.backgroundColor : resolvedBg,
              color: revertsToOriginal ? b.color : resolvedColor,
            };
          }),
        };
      });
      pagesRef.current = next;
      setPages(next);
    },
    []
  );

  const handleStartInlineEdit = useCallback((pageIndex: number, blockId: string) => {
    const snapshot = clonePages(pagesRef.current);
    const nextHistory = [...historyRef.current.slice(-24), snapshot];
    historyRef.current = nextHistory;
    redoStackRef.current = [];
    setHistory(nextHistory);
    setRedoStack([]);

    const targetPage = pagesRef.current[pageIndex];
    if (targetPage) {
      const pageEl = pageElementRefs.current.get(targetPage.id);
      const canvas = pageEl?.querySelector('canvas') ?? null;
      const targetBlock = targetPage.blocks.find((b) => b.id === blockId);
      if (
        canvas &&
        canvas.width > 0 &&
        targetBlock &&
        !targetBlock.isModified &&
        !targetBlock.isDeleted &&
        targetBlock.source === 'native' &&
        (targetBlock.color === '#0f172a' || targetBlock.backgroundColor === '#ffffff')
      ) {
        const scale = canvas.width / targetPage.width;
        const sampled = sampleTextAndBackgroundColors(canvas, targetBlock.maskRect, scale);
        const resolvedBg =
          targetBlock.backgroundColor === '#ffffff'
            ? sampled.backgroundColor
            : targetBlock.backgroundColor;
        const resolvedColor = ensureReadableTextColor(
          targetBlock.color === '#0f172a' ? sampled.textColor : targetBlock.color,
          resolvedBg
        );
        const hydrated = pagesRef.current.map((p, idx) =>
          idx === pageIndex
            ? {
                ...p,
                blocks: p.blocks.map((b) =>
                  b.id === blockId
                    ? { ...b, backgroundColor: resolvedBg, color: resolvedColor }
                    : b
                ),
              }
            : p
        );
        pagesRef.current = hydrated;
        setPages(hydrated);
      }
    }

    if (targetPage) {
      selectedPageIdRef.current = targetPage.id;
      setSelectedPageId(targetPage.id);
    }
    setActivePageIndex(pageIndex);
    setEditingBlockId(blockId);
  }, []);

  const handleDeleteBlocks = useCallback(
    (pageId: string, blockIds: string[]) => {
      const idSet = new Set(blockIds);
      const pageEl = pageElementRefs.current.get(pageId);
      const canvas = pageEl?.querySelector('canvas') ?? null;
      const currentPages = pagesRef.current;
      const targetPage = currentPages.find((p) => p.id === pageId);
      const scale = canvas && canvas.width > 0 && targetPage ? canvas.width / targetPage.width : 1;

      const next = currentPages.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          blocks: p.blocks
            .filter((b) => !(idSet.has(b.id) && b.source === 'added'))
            .map((b) => {
              if (!idSet.has(b.id)) return b;
              const bg =
                canvas && canvas.width > 0 && b.backgroundColor === '#ffffff'
                  ? sampleBackgroundColorFromCanvas(canvas, b.maskRect, scale)
                  : b.backgroundColor;
              return { ...b, isDeleted: true, backgroundColor: bg };
            }),
        };
      });
      commitPages(next);
      selectedBlockIdsRef.current = [];
      setSelectedBlockIds([]);
      setEditingBlockId(null);
    },
    [commitPages]
  );

  const handleRestoreBlocks = useCallback(
    (pageId: string, blockIds: string[]) => {
      const idSet = new Set(blockIds);
      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          blocks: p.blocks.map((b) =>
            idSet.has(b.id)
              ? {
                  ...b,
                  text: b.originalText,
                  isDeleted: false,
                  isModified: false,
                  isBold: b.originalIsBold ?? b.isBold,
                  isItalic: b.originalIsItalic ?? b.isItalic,
                  useOriginalFont:
                    b.source === 'native' ||
                    b.source === 'ocr' ||
                    Boolean(b.pdfFontName || b.originalFontLabel || b.pdfBaseFontName)
                      ? true
                      : b.useOriginalFont,
                  x: b.maskRect.x,
                  y: b.maskRect.y,
                  baselineY:
                    (typeof b.baselineY === 'number' && Number.isFinite(b.baselineY)
                      ? b.baselineY
                      : b.y + (b.exactFontSize ?? b.fontSize) * 0.82) +
                    (b.maskRect.y - b.y),
                }
              : b
          ),
        };
      });
      commitPages(next);
    },
    [commitPages]
  );

  const handleDuplicateBlock = useCallback(
    (pageId: string, blockId: string) => {
      const next = pages.map((p) => {
        if (p.id !== pageId) return p;
        const src = p.blocks.find((b) => b.id === blockId);
        if (!src) return p;
        const copyId = generateId('add');
        const nextX = Math.max(0, Math.min(Math.max(0, p.width - src.width), src.x + 12));
        const nextY = Math.max(0, Math.min(Math.max(0, p.height - src.height), src.y + 18));
        const deltaY = nextY - src.y;
        const srcBaselineY =
          typeof src.baselineY === 'number' && Number.isFinite(src.baselineY)
            ? src.baselineY
            : src.y + (src.exactFontSize ?? src.fontSize) * 0.82;
        const copy: TextBlock = {
          ...src,
          id: copyId,
          x: nextX,
          y: nextY,
          baselineY: srcBaselineY + deltaY,
          isDeleted: false,
          isModified: true,
          source: 'added',
          maskRect: {
            x: nextX,
            y: nextY,
            width: src.width,
            height: src.height,
          },
        };
        setSelectedPageId(pageId);
        setSelectedBlockIds([copyId]);
        return { ...p, blocks: [...p.blocks, copy] };
      });
      commitPages(next);
    },
    [pages, commitPages]
  );

  const handleAddTextBlockAt = useCallback(
    (pageId: string, x: number, y: number, sampledBg: string) => {
      const inherited = resolveInheritedDocumentFont(pages, pageId, x, y);
      const blockY = Math.max(0, y - inherited.fontSize * 0.72);
      const blockH = Math.max(16, Number((inherited.fontSize * 1.25).toFixed(1)));
      const newId = generateId('add');
      const newBlock: TextBlock = {
        id: newId,
        pageId,
        x,
        y: blockY,
        width: 120,
        height: blockH,
        baselineY: y + inherited.fontSize * 0.13,
        originalText: '',
        text: 'Nuovo testo',
        fontSize: inherited.fontSize,
        exactFontSize: inherited.exactFontSize,
        fontScaleX: inherited.fontScaleX,
        fontFamily: inherited.fontFamily,
        isBold: inherited.isBold,
        isItalic: inherited.isItalic,
        pdfFontName: inherited.pdfFontName,
        pdfLoadedName: inherited.pdfLoadedName,
        pdfFallbackName: inherited.pdfFallbackName,
        pdfCssWeight: inherited.pdfCssWeight,
        pdfCssStyle: inherited.pdfCssStyle,
        pdfBaseFontName: inherited.pdfBaseFontName,
        pdfSystemCss: inherited.pdfSystemCss,
        pdfSystemLoadedName: inherited.pdfSystemLoadedName,
        originalFontLabel: inherited.originalFontLabel,
        hasEmbeddedFontFace: inherited.hasEmbeddedFontFace,
        originalIsBold: inherited.originalIsBold,
        originalIsItalic: inherited.originalIsItalic,
        useOriginalFont: inherited.useOriginalFont,
        color: ensureReadableTextColor(inherited.color, sampledBg),
        backgroundColor: sampledBg,
        isDeleted: false,
        isModified: true,
        source: 'added',
        maskRect: { x, y: blockY, width: 120, height: blockH },
      };

      const next = pages.map((p) =>
        p.id === pageId ? { ...p, blocks: [...p.blocks, newBlock] } : p
      );
      commitPages(next);
      setSelectedPageId(pageId);
      setSelectedBlockIds([newId]);
      setEditingBlockId(newId);
      setTool('select');
    },
    [pages, commitPages]
  );

  const handleMoveBlocks = useCallback(
    (
      pageId: string,
      moves: Array<{ blockId: string; x: number; y: number }>,
      recordHistory = false
    ) => {
      if (moves.length === 0) return;
      const currentPages = pagesRef.current;

      if (recordHistory) {
        const snapshot = clonePages(currentPages);
        const nextHistory = [...historyRef.current.slice(-24), snapshot];
        historyRef.current = nextHistory;
        redoStackRef.current = [];
        setHistory(nextHistory);
        setRedoStack([]);
      }

      const moveMap = new Map(moves.map((m) => [m.blockId, m]));
      const pageEl = pageElementRefs.current.get(pageId);
      const canvas = pageEl?.querySelector('canvas') ?? null;
      const targetPage = currentPages.find((p) => p.id === pageId);
      const scale =
        canvas && canvas.width > 0 && targetPage ? canvas.width / targetPage.width : 1;

      const next = currentPages.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          blocks: p.blocks.map((b) => {
            const targetMove = moveMap.get(b.id);
            if (!targetMove) return b;
            let autoColors: Partial<TextBlock> = {};
            if (
              canvas &&
              canvas.width > 0 &&
              !b.isModified &&
              !b.isDeleted &&
              b.source === 'native'
            ) {
              const sampled = sampleTextAndBackgroundColors(canvas, b.maskRect, scale);
              const resolvedBg =
                b.backgroundColor === '#ffffff' ? sampled.backgroundColor : b.backgroundColor;
              const resolvedColor = ensureReadableTextColor(
                b.color === '#0f172a' ? sampled.textColor : b.color,
                resolvedBg
              );
              autoColors = {
                backgroundColor: resolvedBg,
                color: resolvedColor,
              };
            }

            const clampedX = Math.max(0, Math.min(p.width - 10, targetMove.x));
            const clampedY = Math.max(0, Math.min(p.height - 10, targetMove.y));
            const deltaY = clampedY - b.y;
            const effFont = b.exactFontSize ?? b.fontSize;
            const curBaseline = Number.isFinite(b.baselineY) ? b.baselineY : b.y + effFont * 0.82;
            return {
              ...b,
              ...autoColors,
              x: clampedX,
              y: clampedY,
              baselineY: curBaseline + deltaY,
              isModified: true,
            };
          }),
        };
      });
      pagesRef.current = next;
      setPages(next);
    },
    []
  );

  const handleMoveBlock = useCallback(
    (pageId: string, blockId: string, newX: number, newY: number, recordHistory = false) => {
      handleMoveBlocks(pageId, [{ blockId, x: newX, y: newY }], recordHistory);
    },
    [handleMoveBlocks]
  );

  const handleHydrateBlockColors = useCallback(
    (pageId: string, blockId: string, colors: { backgroundColor: string; color: string }) => {
      const safeColor = ensureReadableTextColor(colors.color, colors.backgroundColor);
      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          blocks: p.blocks.map((b) =>
            b.id === blockId && !b.isModified && !b.isDeleted
              ? { ...b, backgroundColor: colors.backgroundColor, color: safeColor }
              : b
          ),
        };
      });
      pagesRef.current = next;
      setPages(next);
    },
    []
  );

  const handleEraseBlocksInRect = useCallback(
    (
      pageId: string,
      rect: { x: number; y: number; width: number; height: number },
      sampledBg: string
    ) => {
      const next = pagesRef.current.map((p) => {
        if (p.id !== pageId) return p;

        let hitAnyNative = false;
        let unionMinX = Infinity;
        let unionMinY = Infinity;
        let unionMaxX = -Infinity;
        let unionMaxY = -Infinity;

        const updatedBlocks = p.blocks
          .filter((b) => {
            const intersects =
              b.x < rect.x + rect.width &&
              b.x + b.width > rect.x &&
              b.y < rect.y + rect.height &&
              b.y + b.height > rect.y;
            return !(intersects && b.source === 'added');
          })
          .map((b) => {
            if (b.isDeleted) return b;
            const bx = b.maskRect.x;
            const by = b.maskRect.y;
            const bw = b.maskRect.width;
            const bh = b.maskRect.height;
            const intersects =
              (b.x < rect.x + rect.width &&
                b.x + b.width > rect.x &&
                b.y < rect.y + rect.height &&
                b.y + b.height > rect.y) ||
              (bx < rect.x + rect.width &&
                bx + bw > rect.x &&
                by < rect.y + rect.height &&
                by + bh > rect.y);
            if (intersects) {
              hitAnyNative = true;
              unionMinX = Math.min(unionMinX, bx);
              unionMinY = Math.min(unionMinY, by);
              unionMaxX = Math.max(unionMaxX, bx + bw);
              unionMaxY = Math.max(unionMaxY, by + bh);
              return { ...b, isDeleted: true, backgroundColor: sampledBg };
            }
            return b;
          });

        const extendsOutsideHitUnion =
          !hitAnyNative ||
          rect.x < unionMinX - 0.5 ||
          rect.y < unionMinY - 0.5 ||
          rect.x + rect.width > unionMaxX + 0.5 ||
          rect.y + rect.height > unionMaxY + 0.5;

        if (extendsOutsideHitUnion) {
          updatedBlocks.push({
            id: generateId('mask'),
            pageId,
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            baselineY: rect.y + rect.height,
            originalText: '',
            text: '',
            fontSize: 10,
            fontFamily: 'sans',
            isBold: false,
            isItalic: false,
            color: sampledBg,
            backgroundColor: sampledBg,
            isDeleted: false,
            isModified: true,
            source: 'native',
            maskRect: { ...rect },
          });
        }

        return { ...p, blocks: updatedBlocks };
      });

      commitPages(next);
      const updatedTargetPage = next.find((p) => p.id === pageId);
      if (updatedTargetPage && selectedPageIdRef.current === pageId) {
        const activeIds = new Set(
          updatedTargetPage.blocks.filter((b) => !b.isDeleted).map((b) => b.id)
        );
        const filteredSel = selectedBlockIdsRef.current.filter((id) => activeIds.has(id));
        if (filteredSel.length !== selectedBlockIdsRef.current.length) {
          selectedBlockIdsRef.current = filteredSel;
          setSelectedBlockIds(filteredSel);
        }
      }
    },
    [commitPages]
  );

  const handleMovePage = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (toIdx < 0 || toIdx >= pages.length) return;
      const next = clonePages(pages);
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      commitPages(next);
      setActivePageIndex(toIdx);
    },
    [pages, commitPages]
  );

  const handleRotatePage = useCallback(
    (index: number) => {
      const next = pages.map((p, idx) => {
        if (idx !== index) return p;
        const oldH = p.height;
        return {
          ...p,
          width: p.height,
          height: p.width,
          exactWidthPt: p.exactHeightPt,
          exactHeightPt: p.exactWidthPt,
          extraRotation: (p.extraRotation + 90) % 360,
          blocks: p.blocks.map((b) => {
            rotateBlockOrientationMeta90CW(b.id, b.height);
            const rotBox = rotateRect90CW(
              { x: b.x, y: b.y, width: b.width, height: b.height },
              oldH
            );
            const rotMask = rotateRect90CW(b.maskRect, oldH);
            const effFontSz = b.exactFontSize ?? b.fontSize;
            return {
              ...b,
              ...rotBox,
              baselineY: rotBox.y + Math.min(rotBox.height, effFontSz * 0.82),
              maskRect: rotMask,
            };
          }),
          images: p.images?.map((img) => {
            const rotCurr = rotateRect90CW(img, oldH);
            const rotOrig = img.originalRect ? rotateRect90CW(img.originalRect, oldH) : undefined;
            return {
              ...img,
              ...rotCurr,
              originalRect: rotOrig,
              extraRotation: ((img.extraRotation ?? 0) + 90) % 360,
            };
          }),
        };
      });
      commitPages(next);
    },
    [pages, commitPages]
  );

  const handleDeletePage = useCallback(
    (index: number) => {
      if (pages.length <= 1) return;
      const next = pages.filter((_, idx) => idx !== index);
      commitPages(next);
      setActivePageIndex(Math.max(0, Math.min(index, next.length - 1)));
      selectedBlockIdsRef.current = [];
      setSelectedBlockIds([]);
      selectedImageIdsRef.current = [];
      setSelectedImageIds([]);
    },
    [pages, commitPages]
  );

  const handleRunOcrOnPage = useCallback(
    async (pageIndex: number) => {
      if (!pdfDoc || isRunningOcr) return;
      const targetPage = pagesRef.current[pageIndex];
      if (!targetPage) return;

      setIsRunningOcr(true);
      setOcrProgress(5);
      let worker: Worker | null = null;
      try {
        const targetImages = targetPage.images ?? [];
        const hasImageEditsOnTarget = targetImages.some((img) => img.isDeleted || img.isModified);
        const activeImageRedactedDoc = imageRedactedPdfDocRef.current;
        const analysisDoc =
          hasImageEditsOnTarget && activeImageRedactedDoc ? activeImageRedactedDoc : pdfDoc;
        const streamRedactedIds =
          hasImageEditsOnTarget && activeImageRedactedDoc
            ? redactedImageIdsByPageRef.current.get(targetPage.originalPageIndex)
            : undefined;

        const { canvas, scale } = await renderPageCanvasForAnalysis(
          analysisDoc,
          targetPage,
          1.65,
          null
        );
        try {
          if (hasImageEditsOnTarget) {
            const preloadedImages = await ensureImageDataUrlsLoaded(targetImages);
            const snapCanvas = document.createElement('canvas');
            snapCanvas.width = canvas.width;
            snapCanvas.height = canvas.height;
            snapCanvas.getContext('2d')?.drawImage(canvas, 0, 0);
            try {
              const cCtx = canvas.getContext('2d', { willReadFrequently: true });
              if (cCtx) {
                paintImageEditsOnCanvas(cCtx, targetImages, scale, {
                  streamRedactedIds,
                  preloadedImages,
                  sourceCanvas: snapCanvas,
                  textlessCanvas: null,
                });
              }
            } finally {
              snapCanvas.width = 0;
              snapCanvas.height = 0;
            }
          }

          worker = await createOcrWorker('ita+eng', (p) => setOcrProgress(p));
          const ocrBlocks = await recognizeTextFromCanvasWithWorker(
            worker,
            canvas,
            scale,
            targetPage
          );

          const replaceGarbled = hasGarbledNativeText(targetPage.blocks);
          const preservedExisting = targetPage.blocks.filter(
            (b) => b.source !== 'ocr' || b.isModified || b.isDeleted
          );
          const baseBlocks = replaceGarbled
            ? preservedExisting.filter(
                (b) => b.source === 'added' || b.isModified || b.isDeleted
              )
            : preservedExisting;
          const baseIds = new Set(baseBlocks.map((b) => b.id));
          const freshOcr = ocrBlocks.filter(
            (nb) =>
              !baseIds.has(nb.id) &&
              !baseBlocks.some(
                (eb) =>
                  eb.source === 'ocr' &&
                  Math.abs(eb.maskRect.x - nb.maskRect.x) < 4 &&
                  Math.abs(eb.maskRect.y - nb.maskRect.y) < 4
              )
          );
          const combinedBlocks = [...baseBlocks, ...freshOcr];

          const next = pagesRef.current.map((p, idx) =>
            idx === pageIndex
              ? {
                  ...p,
                  ocrExecuted: true,
                  blocks: combinedBlocks,
                }
              : p
          );
          commitPages(next);
          if (selectedPageIdRef.current === targetPage.id) {
            const activeIds = new Set(
              combinedBlocks.filter((b) => !b.isDeleted).map((b) => b.id)
            );
            const filteredSel = selectedBlockIdsRef.current.filter((id) => activeIds.has(id));
            if (filteredSel.length !== selectedBlockIdsRef.current.length) {
              selectedBlockIdsRef.current = filteredSel;
              setSelectedBlockIds(filteredSel);
            }
          }
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        if (worker) {
          void worker.terminate();
        }
        setIsRunningOcr(false);
        setOcrProgress(0);
      }
    },
    [pdfDoc, isRunningOcr, commitPages]
  );

  const handleSegmentImagesOnPage = useCallback(
    async (pageIndex: number) => {
      if (!pdfDoc || isAnalyzingImages || isRunningOcr) return;
      const targetPage = pagesRef.current[pageIndex];
      if (!targetPage) return;

      setIsAnalyzingImages(true);
      try {
        const targetImages = targetPage.images ?? [];
        const hasImageEditsOnTarget = targetImages.some((img) => img.isDeleted || img.isModified);
        const activeImageRedactedDoc = imageRedactedPdfDocRef.current;
        const analysisDoc =
          hasImageEditsOnTarget && activeImageRedactedDoc ? activeImageRedactedDoc : pdfDoc;
        const streamRedactedIds =
          hasImageEditsOnTarget && activeImageRedactedDoc
            ? redactedImageIdsByPageRef.current.get(targetPage.originalPageIndex)
            : undefined;
        const prevTextlessDoc = textlessPdfDocRef.current;
        const tlDoc =
          targetPage.hasNativeText && originalBytes
            ? await ensureTextlessPdfDoc(originalBytes)
            : prevTextlessDoc;
        const { canvas, textlessCanvas, scale } = await renderPageCanvasForAnalysis(
          analysisDoc,
          targetPage,
          1.65,
          tlDoc
        );
        try {
          if (hasImageEditsOnTarget) {
            const preloadedImages = await ensureImageDataUrlsLoaded(targetImages);
            const snapCanvas = document.createElement('canvas');
            snapCanvas.width = canvas.width;
            snapCanvas.height = canvas.height;
            snapCanvas.getContext('2d')?.drawImage(canvas, 0, 0);

            let tlSnap: HTMLCanvasElement | null = null;
            if (textlessCanvas) {
              tlSnap = document.createElement('canvas');
              tlSnap.width = textlessCanvas.width;
              tlSnap.height = textlessCanvas.height;
              tlSnap.getContext('2d')?.drawImage(textlessCanvas, 0, 0);
            }

            try {
              const cCtx = canvas.getContext('2d', { willReadFrequently: true });
              if (cCtx) {
                paintImageEditsOnCanvas(cCtx, targetImages, scale, {
                  streamRedactedIds,
                  preloadedImages,
                  sourceCanvas: snapCanvas,
                  textlessCanvas: tlSnap,
                });
              }
              if (textlessCanvas) {
                const tCtx = textlessCanvas.getContext('2d', { willReadFrequently: true });
                const tlRedactedIds =
                  tlDoc && tlDoc === prevTextlessDoc && activeImageRedactedDoc
                    ? streamRedactedIds
                    : undefined;
                if (tCtx) {
                  paintImageEditsOnCanvas(tCtx, targetImages, scale, {
                    streamRedactedIds: tlRedactedIds,
                    preloadedImages,
                    sourceCanvas: tlSnap ?? snapCanvas,
                    textlessCanvas: tlSnap,
                  });
                }
              }
            } finally {
              snapCanvas.width = 0;
              snapCanvas.height = 0;
              if (tlSnap) {
                tlSnap.width = 0;
                tlSnap.height = 0;
              }
            }
          }

          // Esegui prima l'OCR se la pagina non è ancora stata analizzata così il testo (anche ruotato o vettoriale)
          // viene riconosciuto e separato prima di estrarre i riquadri immagine.
          let effectiveBlocks = targetPage.blocks;
          let didRunPreOcr = false;
          if (!targetPage.ocrExecuted && pageNeedsAutoTextRecognition(targetPage)) {
            let preWorker: Worker | null = null;
            try {
              preWorker = await createOcrWorker('ita+eng');
              const addedOcrBlocks = await recognizeTextFromCanvasWithWorker(
                preWorker,
                canvas,
                scale,
                targetPage
              );
              const replaceGarbled = hasGarbledNativeText(targetPage.blocks);
              const preservedExisting = targetPage.blocks.filter(
                (b) => b.source !== 'ocr' || b.isModified || b.isDeleted
              );
              const preservedIds = new Set(preservedExisting.map((b) => b.id));
              const freshOcr = addedOcrBlocks.filter(
                (nb) =>
                  !preservedIds.has(nb.id) &&
                  !preservedExisting.some(
                    (eb) =>
                      eb.source === 'ocr' &&
                      Math.abs(eb.maskRect.x - nb.maskRect.x) < 4 &&
                      Math.abs(eb.maskRect.y - nb.maskRect.y) < 4
                  )
              );
              const baseExisting = replaceGarbled
                ? preservedExisting.filter((b) => b.source === 'added' || b.isModified || b.isDeleted)
                : preservedExisting;
              effectiveBlocks = [...baseExisting, ...freshOcr];
              didRunPreOcr = true;
            } catch (ocrErr) {
              console.warn('OCR preliminare prima della segmentazione non riuscito:', ocrErr);
            } finally {
              if (preWorker) {
                void preWorker.terminate();
              }
            }
          }

          const segResult = segmentVisualImagesFromCanvas({
            sourceCanvas: canvas,
            pageWidth: targetPage.width,
            pageHeight: targetPage.height,
            textBlocks: effectiveBlocks,
            existingRegions: targetImages,
            textlessCanvas,
            forceReplaceExisting: true,
          });

          const nextRegions = segResult.didSegment ? segResult.regions : targetImages;
          const regionsChanged =
            nextRegions.length !== targetImages.length ||
            nextRegions.some(
              (r, i) =>
                r.id !== targetImages[i]?.id || Boolean(r.isDeleted) !== Boolean(targetImages[i]?.isDeleted)
            );
          if (regionsChanged || !targetPage.imagesSegmented || didRunPreOcr) {
            const next = pagesRef.current.map((p, idx) =>
              idx === pageIndex
                ? {
                    ...p,
                    ...(didRunPreOcr
                      ? {
                          blocks: effectiveBlocks,
                          hasNativeText: p.hasNativeText || effectiveBlocks.some((b) => !b.isDeleted),
                          ocrExecuted: true,
                        }
                      : {}),
                    imagesSegmented: true,
                    images: nextRegions,
                  }
                : p
            );
            commitPages(next);
          }
          if (selectedPageId === targetPage.id) {
            selectedImageIdsRef.current = [];
            setSelectedImageIds([]);
          }
        } finally {
          canvas.width = 0;
          canvas.height = 0;
          if (textlessCanvas) {
            textlessCanvas.width = 0;
            textlessCanvas.height = 0;
          }
        }
      } finally {
        setIsAnalyzingImages(false);
      }
    },
    [
      pdfDoc,
      originalBytes,
      isAnalyzingImages,
      isRunningOcr,
      selectedPageId,
      ensureTextlessPdfDoc,
      commitPages,
    ]
  );

  const handleSampleBackgroundForSelected = useCallback(() => {
    if (!selectedPageId || selectedBlockIds.length === 0) return;
    const pageEl = pageElementRefs.current.get(selectedPageId);
    const canvas = pageEl?.querySelector('canvas');
    const targetPage = pages.find((p) => p.id === selectedPageId);
    if (!canvas || canvas.width === 0 || !targetPage) return;

    const scale = canvas.width / targetPage.width;
    const idSet = new Set(selectedBlockIds);
    const next = pages.map((p) => {
      if (p.id !== selectedPageId) return p;
      return {
        ...p,
        blocks: p.blocks.map((b) =>
          idSet.has(b.id)
            ? {
                ...b,
                backgroundColor: sampleBackgroundColorFromCanvas(canvas, b.maskRect, scale),
              }
            : b
        ),
      };
    });
    commitPages(next);
  }, [selectedPageId, selectedBlockIds, pages, commitPages]);

  const handleSampleBackgroundForSelectedImages = useCallback(() => {
    if (!selectedPageId || selectedImageIds.length === 0) return;
    const pageEl = pageElementRefs.current.get(selectedPageId);
    const canvas = pageEl?.querySelector('canvas');
    const targetPage = pages.find((p) => p.id === selectedPageId);
    if (!canvas || canvas.width === 0 || !targetPage || !targetPage.images) return;

    const scale = canvas.width / targetPage.width;
    const idSet = new Set(selectedImageIds);
    const next = pages.map((p) => {
      if (p.id !== selectedPageId || !p.images) return p;
      return {
        ...p,
        images: p.images.map((img) => {
          if (!idSet.has(img.id)) return img;
          const origRect = img.originalRect ?? {
            x: img.x,
            y: img.y,
            width: img.width,
            height: img.height,
          };
          return {
            ...img,
            backgroundColor: sampleBackgroundColorFromCanvas(canvas, origRect, scale),
          };
        }),
      };
    });
    commitPages(next);
  }, [selectedPageId, selectedImageIds, pages, commitPages]);

  const handleReplaceAll = useCallback(
    (search: string, replacement: string, caseSensitive: boolean): number => {
      if (!search) return 0;
      let count = 0;
      const flags = caseSensitive ? 'g' : 'gi';
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);

      const next = pages.map((p) => {
        const pageEl = pageElementRefs.current.get(p.id);
        const canvas = pageEl?.querySelector('canvas') ?? null;
        const scale = canvas && canvas.width > 0 ? canvas.width / p.width : 1;
        return {
          ...p,
          blocks: p.blocks.map((b) => {
            if (b.isDeleted) return b;
            const matches = b.text.match(regex);
            if (!matches) return b;
            count += matches.length;
            let resolvedBg = b.backgroundColor;
            let resolvedColor = b.color;
            if (canvas && canvas.width > 0 && !b.isModified && b.source === 'native') {
              const sampled = sampleTextAndBackgroundColors(canvas, b.maskRect, scale);
              if (b.backgroundColor === '#ffffff') resolvedBg = sampled.backgroundColor;
              if (b.color === '#0f172a') {
                resolvedColor = ensureReadableTextColor(sampled.textColor, resolvedBg);
              }
            }
            return {
              ...b,
              text: b.text.replace(regex, replacement),
              backgroundColor: resolvedBg,
              color: resolvedColor,
              isModified: true,
            };
          }),
        };
      });

      if (count > 0) commitPages(next);
      return count;
    },
    [pages, commitPages]
  );

  const handleDeleteAllMatches = useCallback(
    (search: string, caseSensitive: boolean): number => {
      if (!search) return 0;
      let count = 0;
      const needle = caseSensitive ? search : search.toLowerCase();

      const next = pagesRef.current.map((p) => ({
        ...p,
        blocks: p.blocks.reduce<TextBlock[]>((acc, b) => {
          if (b.isDeleted) {
            acc.push(b);
            return acc;
          }
          const hay = caseSensitive ? b.text : b.text.toLowerCase();
          if (!hay.includes(needle)) {
            acc.push(b);
            return acc;
          }
          count += 1;
          if (b.source !== 'added') {
            acc.push({ ...b, isDeleted: true });
          }
          return acc;
        }, []),
      }));

      if (count > 0) {
        commitPages(next);
        const curPage = next.find((p) => p.id === selectedPageIdRef.current);
        if (curPage) {
          const activeIds = new Set(curPage.blocks.filter((b) => !b.isDeleted).map((b) => b.id));
          const filteredSel = selectedBlockIdsRef.current.filter((id) => activeIds.has(id));
          if (filteredSel.length !== selectedBlockIdsRef.current.length) {
            selectedBlockIdsRef.current = filteredSel;
            setSelectedBlockIds(filteredSel);
          }
        }
      }
      return count;
    },
    [commitPages]
  );

  const handleResetDocument = useCallback(() => {
    commitPages(clonePages(initialPages));
    selectedBlockIdsRef.current = [];
    setSelectedBlockIds([]);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
    setEditingBlockId(null);
  }, [initialPages, commitPages]);

  const clearLoadedPdfState = useCallback(() => {
    textlessLoadTokenRef.current += 1;
    textlessInFlightRef.current = null;
    textlessPdfDocRef.current = null;
    textOnlyLoadTokenRef.current += 1;
    textOnlyInFlightRef.current = null;
    textOnlyPdfDocRef.current = null;
    autoAnalysisTokenRef.current += 1;
    setAutoAnalysisStatus(null);
    imageRedactionTokenRef.current += 1;
    lastSyncedImageRedactionSigRef.current = '';
    savedEditorScrollRef.current = { top: 0, left: 0 };
    pageElementRefs.current.clear();

    activeDocIdRef.current = null;
    setActiveDocId(null);
    openDocOrderRef.current = [];
    setOpenDocOrder([]);
    for (const s of savedSessionsRef.current.values()) {
      destroySessionPdfDocs(s);
    }
    savedSessionsRef.current.clear();
    docTokensRef.current.clear();
    setSessionsRevision((r) => r + 1);

    destroySessionPdfDocs({
      pdfDoc: pdfDocRef.current,
      textlessPdfDoc: textlessPdfDocRef.current,
      textOnlyPdfDoc: textOnlyPdfDocRef.current,
      imageRedactedPdfDoc: imageRedactedPdfDocRef.current,
    });
    pdfDocRef.current = null;
    setPdfDoc(null);
    setTextlessPdfDoc(null);
    setTextOnlyPdfDoc(null);
    imageRedactedPdfDocRef.current = null;
    setImageRedactedPdfDoc(null);
    setRedactedImageIdsByPage(new Map());
    clearRegisteredPdfFonts();
    clearPdfStreamLayerMetadata();
    clearDirtyFallbackTracking();
    originalBytesRef.current = null;
    setOriginalBytes(null);
    filenameRef.current = '';
    setFilename('');
    initialPagesRef.current = [];
    setInitialPages([]);
    pagesRef.current = [];
    setPages([]);
    historyRef.current = [];
    setHistory([]);
    redoStackRef.current = [];
    setRedoStack([]);
    activePageIndexRef.current = 0;
    setActivePageIndex(0);
    selectedPageIdRef.current = null;
    setSelectedPageId(null);
    selectedBlockIdsRef.current = [];
    setSelectedBlockIds([]);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
    setEditingBlockId(null);
    setTool('select');
    setIsFindOpen(false);
    setIsExportOpen(false);
    setIsPagesDrawerOpen(false);
    setIsInspectorOpen(false);
    setLoadError(null);
  }, []);

  const handleSelectDocument = useCallback(
    (targetDocId: string) => {
      if (!targetDocId || targetDocId === activeDocIdRef.current) return;
      const targetSession = savedSessionsRef.current.get(targetDocId);
      if (!targetSession) return;
      snapshotActiveSession();
      savedSessionsRef.current.delete(targetDocId);
      restoreSession(targetSession);
      setSessionsRevision((r) => r + 1);
    },
    [restoreSession, snapshotActiveSession]
  );

  const handleRemoveDocument = useCallback(
    (targetDocId: string, preserveService = false) => {
      if (!targetDocId) return;
      docTokensRef.current.delete(targetDocId);
      const currentOrder = openDocOrderRef.current;
      const idx = currentOrder.indexOf(targetDocId);
      const nextOrder = currentOrder.filter((id) => id !== targetDocId);

      if (targetDocId !== activeDocIdRef.current) {
        const saved = savedSessionsRef.current.get(targetDocId);
        if (saved) {
          destroySessionPdfDocs(saved);
          savedSessionsRef.current.delete(targetDocId);
        }
        openDocOrderRef.current = nextOrder;
        setOpenDocOrder(nextOrder);
        setSessionsRevision((r) => r + 1);
        return;
      }

      if (nextOrder.length === 0) {
        clearLoadedPdfState();
        return;
      }

      destroySessionPdfDocs({
        pdfDoc: pdfDocRef.current,
        textlessPdfDoc: textlessPdfDocRef.current,
        textOnlyPdfDoc: textOnlyPdfDocRef.current,
        imageRedactedPdfDoc: imageRedactedPdfDocRef.current,
      });

      const fallbackId = nextOrder[Math.min(idx >= 0 ? idx : 0, nextOrder.length - 1)];
      const nextSession = savedSessionsRef.current.get(fallbackId);
      openDocOrderRef.current = nextOrder;
      setOpenDocOrder(nextOrder);

      if (!nextSession) {
        clearLoadedPdfState();
        return;
      }

      savedSessionsRef.current.delete(fallbackId);
      restoreSession(nextSession, preserveService);
      setSessionsRevision((r) => r + 1);
    },
    [clearLoadedPdfState, restoreSession]
  );

  const handleClearLoadedPdf = useCallback(() => {
    if (activeDocIdRef.current) {
      handleRemoveDocument(activeDocIdRef.current);
    } else {
      clearLoadedPdfState();
    }
  }, [clearLoadedPdfState, handleRemoveDocument]);

  const handleReturnToHome = useCallback(() => {
    setServiceHistory([]);
    setActiveService('home');
  }, []);

  const handleClearService = useCallback(
    (targetService: SuiteServiceId) => {
      setHandoffError(null);
      if (targetService === 'edit') {
        clearLoadedPdfState();
        return;
      }
      const fresh = createInitialSuiteWorkspacesState();
      setSuiteState((prev) => ({
        ...prev,
        [targetService]: fresh[targetService],
      }));
    },
    [clearLoadedPdfState]
  );

  const handleClearAllServices = useCallback(() => {
    setHandoffError(null);
    clearLoadedPdfState();
    setSuiteState(createInitialSuiteWorkspacesState());
  }, [clearLoadedPdfState]);

  const getCurrentEditorSyncSig = useCallback((): string => {
    if (!activeDocIdRef.current) return '';
    const pagesSig = pagesRef.current
      .map((p) => `${p.id}:${p.extraRotation}`)
      .join(',');
    return `${activeDocIdRef.current}:${historyRef.current.length}:${countDocumentEdits(pagesRef.current)}:${pagesSig}`;
  }, []);

  const getCurrentServicePdfFile = useCallback((): File | null => {
    const cur = activeServiceRef.current;
    const s = suiteStateRef.current;
    if (cur === 'compress') {
      if (s.compress.result) {
        const baseName = stripExtension(s.compress.file?.file.name ?? 'documento');
        return new File([new Uint8Array(s.compress.result.bytes)], `${baseName}-compresso.pdf`, {
          type: 'application/pdf',
        });
      }
      return s.compress.file?.file ?? null;
    }
    if (cur === 'security') {
      if (s.security.result) {
        return new File([new Uint8Array(s.security.result.bytes)], s.security.result.filename, {
          type: 'application/pdf',
        });
      }
      if (s.security.file && !s.security.info?.needsOpenPassword) {
        return s.security.file;
      }
      return null;
    }
    if (cur === 'convert') {
      if (s.convert.result && s.convert.result.filename.toLowerCase().endsWith('.pdf')) {
        return new File([s.convert.result.blob], s.convert.result.filename, {
          type: 'application/pdf',
        });
      }
      return (
        s.convert.files.find(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        ) ?? null
      );
    }
    if (cur === 'merge') {
      if (s.merge.result) {
        return new File([s.merge.result.blob], s.merge.result.filename, {
          type: 'application/pdf',
        });
      }
      return s.merge.queue[0]?.file ?? null;
    }
    return null;
  }, []);

  const handlePassFileToService = useCallback(
    async (
      targetService: SuiteServiceId,
      file: File,
      options?: { recordHistory?: boolean }
    ) => {
      setHandoffError(null);
      const shouldRecordHistory = options?.recordHistory !== false;
      const currentService = activeServiceRef.current;
      if (shouldRecordHistory) {
        setServiceHistory((prev) => {
          if (currentService === 'home' || currentService === targetService) return prev;
          if (prev[prev.length - 1] === currentService) return prev;
          return [...prev, currentService];
        });
      }
      setActiveService(targetService);

      if (targetService === 'edit') {
        const originDocId = fileOriginEditorDocIdRef.current.get(file);
        if (originDocId) {
          if (originDocId === activeDocIdRef.current && pdfDocRef.current) {
            return;
          }
          if (savedSessionsRef.current.has(originDocId)) {
            handleSelectDocument(originDocId);
            return;
          }
        }

        const targetKey = makePdfIdentityKey(file.name, file.size);
        const existingActive =
          pdfDocRef.current &&
          filenameRef.current &&
          originalBytesRef.current &&
          makePdfIdentityKey(filenameRef.current, originalBytesRef.current.length) === targetKey;
        if (existingActive) {
          if (activeDocIdRef.current) {
            fileOriginEditorDocIdRef.current.set(file, activeDocIdRef.current);
          }
          return;
        }
        for (const id of openDocOrderRef.current) {
          const saved = savedSessionsRef.current.get(id);
          if (
            saved &&
            makePdfIdentityKey(saved.filename, saved.originalBytes.length) === targetKey
          ) {
            fileOriginEditorDocIdRef.current.set(file, id);
            handleSelectDocument(id);
            return;
          }
        }
        await handleFileSelected(file);
        return;
      }

      setHandoffLoadingMessage(`Apertura file in ${SERVICE_LABELS[targetService]}...`);
      try {
        if (targetService === 'merge') {
          const fileKey = makePdfIdentityKey(file.name, file.size);
          const originDocId = fileOriginEditorDocIdRef.current.get(file);
          const currentQueue = suiteStateRef.current.merge.queue;
          const matchingByOriginIdx = originDocId
            ? currentQueue.findIndex(
                (q) => fileOriginEditorDocIdRef.current.get(q.file) === originDocId
              )
            : -1;
          if (
            matchingByOriginIdx >= 0 &&
            makePdfIdentityKey(
              currentQueue[matchingByOriginIdx].file.name,
              currentQueue[matchingByOriginIdx].bytesLength
            ) === fileKey
          ) {
            return;
          }
          if (
            matchingByOriginIdx < 0 &&
            currentQueue.some(
              (q) => makePdfIdentityKey(q.file.name, q.bytesLength) === fileKey
            )
          ) {
            return;
          }
          const item = await inspectPdfQueueItem(file);
          setSuiteState((prev) => {
            const originIdx = originDocId
              ? prev.merge.queue.findIndex(
                  (q) => fileOriginEditorDocIdRef.current.get(q.file) === originDocId
                )
              : -1;
            if (originIdx >= 0) {
              const updatedQueue = [...prev.merge.queue];
              updatedQueue[originIdx] = item;
              return {
                ...prev,
                merge: {
                  ...prev.merge,
                  queue: updatedQueue,
                  result: null,
                },
              };
            }
            if (
              prev.merge.queue.some(
                (q) => makePdfIdentityKey(q.file.name, q.bytesLength) === fileKey
              )
            ) {
              return prev;
            }
            return {
              ...prev,
              merge: {
                ...prev.merge,
                queue: [...prev.merge.queue, item],
                result: null,
              },
            };
          });
          return;
        }

        if (targetService === 'compress') {
          const info = await inspectPdfQueueItem(file);
          setSuiteState((prev) => ({
            ...prev,
            compress: {
              ...prev.compress,
              file: info,
              result: null,
              recorded: false,
            },
          }));
          return;
        }

        if (targetService === 'convert') {
          setSuiteState((prev) => {
            const isAlreadyFromPdf =
              prev.convert.presetId === 'pdf-to-png' ||
              prev.convert.presetId === 'pdf-to-jpeg' ||
              prev.convert.presetId === 'pdf-to-webp' ||
              prev.convert.presetId === 'pdf-to-docx' ||
              prev.convert.presetId === 'pdf-to-html' ||
              prev.convert.presetId === 'pdf-to-txt';
            return {
              ...prev,
              convert: {
                presetId: isAlreadyFromPdf ? prev.convert.presetId : 'pdf-to-png',
                files: [file],
                sourceKind: 'pdf',
                result: null,
              },
            };
          });
          return;
        }

        if (targetService === 'security') {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const inspection = await inspectPdfSecurity(bytes);
          setSuiteState((prev) => ({
            ...prev,
            security: {
              ...prev.security,
              file,
              bytes,
              info: inspection,
              mode: inspection.isEncrypted ? 'unlock' : 'lock',
              unlockPassword: '',
              result: null,
            },
          }));
        }
      } catch (err) {
        console.error('Errore durante il passaggio del file al servizio:', err);
        setHandoffError(
          err instanceof Error
            ? `Impossibile aprire il PDF nel servizio: ${err.message}`
            : 'Errore durante il passaggio del file al servizio selezionato.'
        );
      } finally {
        setHandoffLoadingMessage(null);
      }
    },
    [handleFileSelected, handleSelectDocument]
  );

  // Signature strictly keyed on WHICH images are modified or deleted (never coordinates),
  // so moving/resizing runs smoothly at 60fps without rebuilding the stream-redacted PDF per frame.
  const imageRedactionSignature = useMemo(() => {
    const parts: string[] = [];
    for (const p of pages) {
      const ids = (p.images ?? [])
        .filter((img) => (img.isModified || img.isDeleted) && Boolean(img.pdfUserRect))
        .map((img) => img.id)
        .sort();
      if (ids.length > 0) {
        parts.push(`${p.originalPageIndex}:${ids.join(',')}`);
      }
    }
    return parts.sort().join('|');
  }, [pages]);

  const hasNativeTextEdits = useMemo(
    () =>
      pages.some((p) =>
        p.blocks.some(
          (b) =>
            (b.isDeleted || b.isModified || b.text !== b.originalText) &&
            b.source === 'native'
        )
      ),
    [pages]
  );
  const hasNativeTextEditsRef = useRef(hasNativeTextEdits);
  hasNativeTextEditsRef.current = hasNativeTextEdits;

  const hasAnyImageEdits = useMemo(
    () =>
      pages.some((p) =>
        Boolean(p.images?.some((img) => img.isModified || img.isDeleted))
      ),
    [pages]
  );

  // Build textlessPdfDoc lazily ONLY once user edits/deletes native text
  useEffect(() => {
    if (!originalBytes || !pdfDoc || !hasNativeTextEdits) return;
    if (textlessPdfDocRef.current || imageRedactionSignature) return;
    void ensureTextlessPdfDoc(originalBytes);
  }, [originalBytes, pdfDoc, hasNativeTextEdits, imageRedactionSignature, ensureTextlessPdfDoc]);

  // Build pure vector textOnlyPdfDoc lazily as soon as an image is selected or edited
  // so native text above sliding/edited images preserves 100% original spacing and glyph sizes
  useEffect(() => {
    if (!originalBytes || !pdfDoc || (!hasAnyImageEdits && selectedImageIds.length === 0)) return;
    if (textOnlyPdfDocRef.current) return;
    void ensureTextOnlyPdfDoc(originalBytes);
  }, [originalBytes, pdfDoc, hasAnyImageEdits, selectedImageIds.length, ensureTextOnlyPdfDoc]);

  useEffect(() => {
    return () => {
      if (gentleFocusTimerRef.current !== null) {
        window.clearTimeout(gentleFocusTimerRef.current);
        gentleFocusTimerRef.current = null;
      }
      textlessLoadTokenRef.current += 1;
      textOnlyLoadTokenRef.current += 1;
      autoAnalysisTokenRef.current += 1;
      imageRedactionTokenRef.current += 1;
      docTokensRef.current.clear();
      destroySessionPdfDocs({
        pdfDoc: pdfDocRef.current,
        textlessPdfDoc: textlessPdfDocRef.current,
        textOnlyPdfDoc: textOnlyPdfDocRef.current,
        imageRedactedPdfDoc: imageRedactedPdfDocRef.current,
      });
      for (const s of savedSessionsRef.current.values()) {
        destroySessionPdfDocs(s);
      }
      savedSessionsRef.current.clear();
    };
  }, []);

  // Keep background imageRedactedPdfDoc & textlessPdfDoc synchronized when images are edited/deleted/restored
  useEffect(() => {
    if (!originalBytes || !pdfDoc) return;
    if (imageRedactionSignature === lastSyncedImageRedactionSigRef.current) return;

    let cancelled = false;
    const irToken = ++imageRedactionTokenRef.current;
    const tlToken = ++textlessLoadTokenRef.current;
    textlessInFlightRef.current = null;

    const timer = window.setTimeout(() => {
      if (cancelled) return;

      if (!imageRedactionSignature) {
        lastSyncedImageRedactionSigRef.current = '';
        setImageRedactedPdfDoc((prev) => {
          void prev?.loadingTask?.destroy?.();
          return null;
        });
        setRedactedImageIdsByPage(new Map());
        if (hasNativeTextEditsRef.current || textlessPdfDocRef.current) {
          void loadTextlessPdfDocument(originalBytes).then((tlDoc) => {
            if (cancelled || textlessLoadTokenRef.current !== tlToken) {
              void tlDoc?.loadingTask?.destroy?.();
              return;
            }
            textlessPdfDocRef.current = tlDoc;
            setTextlessPdfDoc((prev) => {
              if (prev && prev !== tlDoc) void prev?.loadingTask?.destroy?.();
              return tlDoc;
            });
          });
        }
        return;
      }

      const zonesByPage = new Map<number, PdfImageRedactionZone[]>();
      for (const p of pagesRef.current) {
        for (const img of p.images ?? []) {
          if ((img.isModified || img.isDeleted) && img.pdfUserRect) {
            const zList = zonesByPage.get(p.originalPageIndex) ?? [];
            zList.push({
              imageId: img.id,
              minX: img.pdfUserRect.minX,
              minY: img.pdfUserRect.minY,
              maxX: img.pdfUserRect.maxX,
              maxY: img.pdfUserRect.maxY,
              isLine: img.id.startsWith('line_'),
            });
            zonesByPage.set(p.originalPageIndex, zList);
          }
        }
      }

      void (async () => {
        try {
          const { bytes: redactedBytes, redactedImageIdsByPage: streamRedactedIds } =
            await buildImageRedactedPdfBytes(originalBytes, zonesByPage);
          if (cancelled || imageRedactionTokenRef.current !== irToken) return;

          const redactedDoc = await pdfjsLib.getDocument(
            buildPdfJsDocumentParams({ data: redactedBytes.slice() })
          ).promise;
          if (cancelled || imageRedactionTokenRef.current !== irToken) {
            void redactedDoc?.loadingTask?.destroy?.();
            return;
          }

          lastSyncedImageRedactionSigRef.current = imageRedactionSignature;
          setRedactedImageIdsByPage(streamRedactedIds);
          setImageRedactedPdfDoc((prev) => {
            if (prev && prev !== redactedDoc) void prev?.loadingTask?.destroy?.();
            return redactedDoc;
          });

          if (hasNativeTextEditsRef.current || textlessPdfDocRef.current) {
            const tlDoc = await loadTextlessPdfDocument(originalBytes, zonesByPage);
            if (cancelled || textlessLoadTokenRef.current !== tlToken) {
              void tlDoc?.loadingTask?.destroy?.();
              return;
            }
            textlessPdfDocRef.current = tlDoc;
            setTextlessPdfDoc((prev) => {
              if (prev && prev !== tlDoc) void prev?.loadingTask?.destroy?.();
              return tlDoc;
            });
          }
        } catch (err) {
          console.error('Errore sincronizzazione immagini nel PDF:', err);
        }
      })();
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [originalBytes, pdfDoc, imageRedactionSignature]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeService !== 'edit' || !pdfDoc) return;
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsFindOpen(true);
        return;
      }

      if (isTyping) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        const currentPage = pages[activePageIndex];
        if (currentPage) {
          e.preventDefault();
          const allIds = currentPage.blocks
            .filter((b) => !b.isDeleted && !(b.source === 'native' && b.originalText === '' && b.text === ''))
            .map((b) => b.id);
          setSelectedPageId(currentPage.id);
          selectedBlockIdsRef.current = allIds;
          setSelectedBlockIds(allIds);
          selectedImageIdsRef.current = [];
          setSelectedImageIds([]);
        }
        return;
      }

      if (e.key === 'Escape' && (selectedBlockIds.length > 0 || selectedImageIds.length > 0)) {
        selectedBlockIdsRef.current = [];
        setSelectedBlockIds([]);
        selectedImageIdsRef.current = [];
        setSelectedImageIds([]);
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedPageId) {
        if (selectedBlockIds.length > 0) {
          e.preventDefault();
          handleDeleteBlocks(selectedPageId, selectedBlockIds);
          return;
        }
        if (selectedImageIds.length > 0) {
          e.preventDefault();
          handleDeleteImages(selectedPageId, selectedImageIds);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeService,
    pdfDoc,
    pages,
    activePageIndex,
    selectedPageId,
    selectedBlockIds,
    selectedImageIds,
    handleUndo,
    handleRedo,
    handleDeleteBlocks,
    handleDeleteImages,
  ]);

  const activePage = pages[activePageIndex] ?? null;

  const selectedPageIndex = useMemo(() => {
    if (!selectedPageId) return -1;
    return pages.findIndex((p) => p.id === selectedPageId);
  }, [pages, selectedPageId]);

  const selectedPage = selectedPageIndex >= 0 ? pages[selectedPageIndex] : null;

  const selectedBlocks = useMemo(() => {
    if (!selectedPage || selectedBlockIds.length === 0) return [];
    const idSet = new Set(selectedBlockIds);
    return selectedPage.blocks.filter((b) => idSet.has(b.id));
  }, [selectedPage, selectedBlockIds]);

  const selectedImages = useMemo(() => {
    if (!selectedPage || !selectedPage.images || selectedImageIds.length === 0) return [];
    const idSet = new Set(selectedImageIds);
    return selectedPage.images.filter((img) => idSet.has(img.id));
  }, [selectedPage, selectedImageIds]);

  const totalEditsCount = useMemo(() => countDocumentEdits(pages), [pages]);

  const allSessionPdfEntries = useMemo<UnifiedSessionPdfEntry[]>(() => {
    const list: UnifiedSessionPdfEntry[] = [];
    const seenKeys = new Set<string>();

    for (const id of openDocOrder) {
      if (id === activeDocId && pdfDoc && filename) {
        const bytesLength = originalBytes?.length ?? 0;
        seenKeys.add(makePdfIdentityKey(filename, bytesLength));
        list.push({
          id,
          filename,
          pageCount: pages.length,
          bytesLength,
          editsCount: totalEditsCount,
          source: 'editor',
        });
      } else {
        const saved = savedSessionsRef.current.get(id);
        if (saved) {
          seenKeys.add(makePdfIdentityKey(saved.filename, saved.originalBytes.length));
          list.push({
            id: saved.id,
            filename: saved.filename,
            pageCount: saved.pages.length,
            bytesLength: saved.originalBytes.length,
            editsCount: countDocumentEdits(saved.pages),
            source: 'editor',
          });
        }
      }
    }

    const openEditorIdSet = new Set(openDocOrder);

    const pushSuiteFile = (file: File, pageCount = 0) => {
      const originId = fileOriginEditorDocIdRef.current.get(file);
      if (originId && openEditorIdSet.has(originId)) return;
      const key = makePdfIdentityKey(file.name, file.size);
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      list.push({
        id: `suite:${key}`,
        filename: file.name,
        pageCount,
        bytesLength: file.size,
        editsCount: 0,
        source: 'suite',
        suiteFile: file,
      });
    };

    for (const item of suiteState.merge.queue) {
      pushSuiteFile(item.file, item.pageCount);
    }
    if (suiteState.compress.file) {
      pushSuiteFile(suiteState.compress.file.file, suiteState.compress.file.pageCount);
    }
    for (const f of suiteState.convert.files) {
      if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
        pushSuiteFile(f, 0);
      }
    }
    if (suiteState.security.file) {
      pushSuiteFile(suiteState.security.file, suiteState.security.info?.pageCount ?? 0);
    }

    return list;
  }, [
    openDocOrder,
    activeDocId,
    pdfDoc,
    filename,
    pages.length,
    originalBytes,
    totalEditsCount,
    sessionsRevision,
    suiteState.merge.queue,
    suiteState.compress.file,
    suiteState.convert.files,
    suiteState.security.file,
    suiteState.security.info?.pageCount,
  ]);

  const headerOpenDocuments = useMemo<HeaderOpenDocumentItem[]>(
    () =>
      allSessionPdfEntries.map(({ id: docId, filename: docName, pageCount, bytesLength, editsCount }) => ({
        id: docId,
        filename: docName,
        pageCount,
        bytesLength,
        editsCount,
      })),
    [allSessionPdfEntries]
  );

  const resolveSharedPdfFile = useCallback(
    async (entry: UnifiedSessionPdfEntry): Promise<File | null> => {
      if (entry.source === 'suite' && entry.suiteFile) {
        return entry.suiteFile;
      }

      const isActiveEditorDoc = entry.id === activeDocIdRef.current;
      const saved = isActiveEditorDoc ? null : savedSessionsRef.current.get(entry.id);
      const targetPdfDoc = isActiveEditorDoc ? pdfDocRef.current : saved?.pdfDoc;
      const targetBytes = isActiveEditorDoc ? originalBytesRef.current : saved?.originalBytes;
      const targetPages = isActiveEditorDoc ? pagesRef.current : saved?.pages;
      const targetInitialPages = isActiveEditorDoc ? initialPagesRef.current : saved?.initialPages;
      const targetHistoryLen = isActiveEditorDoc ? historyRef.current.length : saved?.history.length ?? 0;
      const targetActiveIdx = isActiveEditorDoc ? activePageIndexRef.current : saved?.activePageIndex ?? 0;
      const targetName = isActiveEditorDoc ? filenameRef.current : saved?.filename;

      if (!targetPdfDoc || !targetBytes || !targetPages || !targetInitialPages) {
        return null;
      }

      const safeName = targetName?.toLowerCase().endsWith('.pdf')
        ? targetName
        : `${targetName || 'documento'}.pdf`;
      const hasAnyEdits = hasEditorDocumentChanges(
        targetPages,
        targetInitialPages,
        targetHistoryLen
      );
      const docSig = `${entry.id}:${targetHistoryLen}:${countDocumentEdits(targetPages)}:${targetPages.map((p) => `${p.id}:${p.extraRotation}`).join(',')}`;

      if (!hasAnyEdits) {
        const cleanFile = new File([new Uint8Array(targetBytes)], safeName, {
          type: 'application/pdf',
        });
        fileOriginEditorDocIdRef.current.set(cleanFile, entry.id);
        fileEditorSyncSigRef.current.set(cleanFile, docSig);
        return cleanFile;
      }

      const res = await exportDocument({
        originalPdfBytes: targetBytes,
        pdfDoc: targetPdfDoc,
        pages: targetPages,
        config: {
          format: 'pdf',
          pdfMode: 'original-size',
          dpi: 150,
          imageQuality: 0.9,
          preserveOriginalImageQuality: true,
          compressStreams: true,
          colorMode: 'original',
          pageRangeMode: 'all',
          customPageRange: '',
          filename: safeName,
        },
        currentPageIndex: targetActiveIdx,
        skipDownload: true,
      });

      const editedFile = new File([res.blob], safeName, { type: 'application/pdf' });
      fileOriginEditorDocIdRef.current.set(editedFile, entry.id);
      fileEditorSyncSigRef.current.set(editedFile, docSig);
      return editedFile;
    },
    []
  );

  const handleSelectHeaderOrSharedPdf = useCallback(
    async (targetId: string) => {
      const entry = allSessionPdfEntries.find((item) => item.id === targetId);
      if (!entry) return;

      if (activeService === 'edit') {
        if (entry.source === 'editor') {
          handleSelectDocument(entry.id);
        } else if (entry.suiteFile) {
          await handlePassFileToService('edit', entry.suiteFile);
        }
        return;
      }

      if (activeService === 'home') return;

      if (
        activeService === 'merge' &&
        suiteState.merge.queue.some(
          (q) => makePdfIdentityKey(q.file.name, q.bytesLength) === makePdfIdentityKey(entry.filename, entry.bytesLength)
        )
      ) {
        return;
      }

      setHandoffError(null);
      setHandoffLoadingMessage(`Apertura file in ${SERVICE_LABELS[activeService]}...`);
      try {
        const file = await resolveSharedPdfFile(entry);
        if (!file) return;
        await handlePassFileToService(activeService, file);
      } catch (err) {
        console.error('Errore apertura PDF condiviso:', err);
        setHandoffError(
          err instanceof Error
            ? `Impossibile aprire il PDF nel servizio: ${err.message}`
            : 'Errore durante la selezione del PDF.'
        );
      } finally {
        setHandoffLoadingMessage(null);
      }
    },
    [
      activeService,
      allSessionPdfEntries,
      handleFileSelected,
      handlePassFileToService,
      handleSelectDocument,
      resolveSharedPdfFile,
      suiteState.merge.queue,
    ]
  );

  const handleRemoveHeaderDocument = useCallback(
    (targetId: string) => {
      const entry = allSessionPdfEntries.find((item) => item.id === targetId);
      if (!entry) return;

      if (entry.source === 'editor') {
        handleRemoveDocument(targetId, activeService !== 'edit');
        return;
      }

      const targetKey = makePdfIdentityKey(entry.filename, entry.bytesLength);
      setSuiteState((prev) => {
        const nextMergeQueue = prev.merge.queue.filter(
          (q) => makePdfIdentityKey(q.file.name, q.bytesLength) !== targetKey
        );
        const removeCompress =
          prev.compress.file &&
          makePdfIdentityKey(prev.compress.file.file.name, prev.compress.file.bytesLength) === targetKey;
        const nextConvertFiles = prev.convert.files.filter(
          (f) => makePdfIdentityKey(f.name, f.size) !== targetKey
        );
        const removeSecurity =
          prev.security.file &&
          makePdfIdentityKey(prev.security.file.name, prev.security.file.size) === targetKey;

        return {
          ...prev,
          merge:
            nextMergeQueue.length !== prev.merge.queue.length
              ? { ...prev.merge, queue: nextMergeQueue, result: null }
              : prev.merge,
          compress: removeCompress
            ? { ...prev.compress, file: null, result: null, recorded: false }
            : prev.compress,
          convert:
            nextConvertFiles.length !== prev.convert.files.length
              ? {
                  ...prev.convert,
                  files: nextConvertFiles,
                  sourceKind: nextConvertFiles.length > 0 ? prev.convert.sourceKind : null,
                  result: null,
                }
              : prev.convert,
          security: removeSecurity
            ? {
                ...prev.security,
                file: null,
                bytes: null,
                info: null,
                unlockPassword: '',
                result: null,
              }
            : prev.security,
        };
      });
    },
    [activeService, allSessionPdfEntries, handleRemoveDocument]
  );

  const handleAddAllLoadedPdfsToMerge = useCallback(async () => {
    if (allSessionPdfEntries.length === 0) return;
    setHandoffError(null);
    setHandoffLoadingMessage('Aggiunta dei PDF caricati in Unisci.PDF...');
    try {
      const currentQueue = suiteStateRef.current.merge.queue;
      const existingKeys = new Set(
        currentQueue.map((q) => makePdfIdentityKey(q.file.name, q.bytesLength))
      );
      const existingByOrigin = new Map<string, number>();
      currentQueue.forEach((q, idx) => {
        const originId = fileOriginEditorDocIdRef.current.get(q.file);
        if (originId) existingByOrigin.set(originId, idx);
      });

      const entryHasEditorChanges = (entry: UnifiedSessionPdfEntry): boolean => {
        if (entry.source !== 'editor') return false;
        if (entry.editsCount > 0) return true;
        if (entry.id === activeDocIdRef.current) {
          return hasEditorDocumentChanges(
            pagesRef.current,
            initialPagesRef.current,
            historyRef.current.length
          );
        }
        const saved = savedSessionsRef.current.get(entry.id);
        return saved
          ? hasEditorDocumentChanges(saved.pages, saved.initialPages, saved.history.length)
          : false;
      };

      const entriesToResolve = allSessionPdfEntries.filter((entry) => {
        const key = makePdfIdentityKey(entry.filename, entry.bytesLength);
        if (entry.source === 'editor') {
          if (entryHasEditorChanges(entry)) return true;
          return !existingKeys.has(key) && !existingByOrigin.has(entry.id);
        }
        return !existingKeys.has(key);
      });
      if (entriesToResolve.length === 0) return;

      const resolvedFiles = (
        await Promise.all(
          entriesToResolve.map(async (entry) => {
            const file = await resolveSharedPdfFile(entry);
            return file ? { entry, file } : null;
          })
        )
      ).filter((x): x is { entry: UnifiedSessionPdfEntry; file: File } => Boolean(x));
      if (resolvedFiles.length === 0) return;

      const replacements: Array<{ originId: string; file: File }> = [];
      const additions: File[] = [];
      for (const { entry, file } of resolvedFiles) {
        const resolvedKey = makePdfIdentityKey(file.name, file.size);
        if (entry.source === 'editor' && existingByOrigin.has(entry.id)) {
          const prevIdx = existingByOrigin.get(entry.id)!;
          const prevItem = currentQueue[prevIdx];
          if (
            prevItem &&
            makePdfIdentityKey(prevItem.file.name, prevItem.bytesLength) !== resolvedKey
          ) {
            replacements.push({ originId: entry.id, file });
          }
          continue;
        }
        if (!existingKeys.has(resolvedKey)) {
          existingKeys.add(resolvedKey);
          additions.push(file);
        }
      }

      if (replacements.length === 0 && additions.length === 0) return;

      const [replacedItems, addedItems] = await Promise.all([
        Promise.all(
          replacements.map(async ({ originId, file }) => ({
            originId,
            item: await inspectPdfQueueItem(file),
          }))
        ),
        Promise.all(additions.map(inspectPdfQueueItem)),
      ]);

      setSuiteState((prev) => {
        const nextQueue = [...prev.merge.queue];
        for (const { originId, item } of replacedItems) {
          const idx = nextQueue.findIndex(
            (q) => fileOriginEditorDocIdRef.current.get(q.file) === originId
          );
          if (idx >= 0) {
            nextQueue[idx] = item;
          } else {
            nextQueue.push(item);
          }
        }
        const latestKeys = new Set(
          nextQueue.map((q) => makePdfIdentityKey(q.file.name, q.bytesLength))
        );
        for (const item of addedItems) {
          const key = makePdfIdentityKey(item.file.name, item.bytesLength);
          if (!latestKeys.has(key)) {
            latestKeys.add(key);
            nextQueue.push(item);
          }
        }
        return {
          ...prev,
          merge: {
            ...prev.merge,
            queue: nextQueue,
            result: null,
          },
        };
      });
    } catch (err) {
      console.error('Errore aggiunta multipla a Unisci.PDF:', err);
      setHandoffError(
        err instanceof Error
          ? `Impossibile aggiungere tutti i PDF: ${err.message}`
          : 'Impossibile aggiungere i PDF caricati a Unisci.PDF.'
      );
    } finally {
      setHandoffLoadingMessage(null);
    }
  }, [allSessionPdfEntries, resolveSharedPdfFile]);

  const handleHeaderUploadFiles = useCallback(
    async (files: File[]) => {
      const validFiles = files.filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (validFiles.length === 0) return;
      const keepCurrentService = activeService !== 'edit' && activeService !== 'home';
      await handleFilesSelected(validFiles, { keepCurrentService });

      if (!keepCurrentService) return;

      if (activeService === 'merge') {
        const existingKeys = new Set(
          suiteState.merge.queue.map((q) => makePdfIdentityKey(q.file.name, q.bytesLength))
        );
        const missing = validFiles.filter(
          (f) => !existingKeys.has(makePdfIdentityKey(f.name, f.size))
        );
        if (missing.length > 0) {
          const items = await Promise.all(missing.map(inspectPdfQueueItem));
          setSuiteState((prev) => ({
            ...prev,
            merge: {
              ...prev.merge,
              queue: [...prev.merge.queue, ...items],
              result: null,
            },
          }));
        }
      } else {
        await handlePassFileToService(activeService, validFiles[0]);
      }
    },
    [activeService, handleFilesSelected, handlePassFileToService, suiteState.merge.queue]
  );

  const headerActiveDocMeta = useMemo(() => {
    if (activeService === 'edit') {
      return {
        activeDocumentId: activeDocId ?? '',
        filename: filename ?? '',
        pageCount: pages.length,
        bytesLength: originalBytes?.length ?? 0,
        editsCount: totalEditsCount,
      };
    }

    const matchByFile = (file: File) => {
      const originId = fileOriginEditorDocIdRef.current.get(file);
      if (originId) {
        const byOrigin = allSessionPdfEntries.find((e) => e.id === originId);
        if (byOrigin) return byOrigin;
      }
      const key = makePdfIdentityKey(file.name, file.size);
      return allSessionPdfEntries.find(
        (e) => makePdfIdentityKey(e.filename, e.bytesLength) === key
      );
    };

    if (activeService === 'compress' && suiteState.compress.file) {
      const matched = matchByFile(suiteState.compress.file.file);
      return {
        activeDocumentId: matched?.id ?? '',
        filename: suiteState.compress.file.file.name,
        pageCount: suiteState.compress.file.pageCount,
        bytesLength: suiteState.compress.file.bytesLength,
        editsCount: matched?.editsCount ?? 0,
      };
    }

    if (activeService === 'security' && suiteState.security.file) {
      const matched = matchByFile(suiteState.security.file);
      return {
        activeDocumentId: matched?.id ?? '',
        filename: suiteState.security.file.name,
        pageCount: suiteState.security.info?.pageCount ?? matched?.pageCount ?? 0,
        bytesLength: suiteState.security.file.size,
        editsCount: matched?.editsCount ?? 0,
      };
    }

    if (activeService === 'convert') {
      const pdfFile = suiteState.convert.files.find(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (pdfFile) {
        const matched = matchByFile(pdfFile);
        return {
          activeDocumentId: matched?.id ?? '',
          filename: pdfFile.name,
          pageCount: matched?.pageCount ?? 0,
          bytesLength: pdfFile.size,
          editsCount: matched?.editsCount ?? 0,
        };
      }
    }

    return {
      activeDocumentId: '',
      filename: '',
      pageCount: 0,
      bytesLength: 0,
      editsCount: 0,
    };
  }, [
    activeDocId,
    activeService,
    allSessionPdfEntries,
    filename,
    originalBytes,
    pages.length,
    suiteState.compress.file,
    suiteState.convert.files,
    suiteState.security.file,
    suiteState.security.info?.pageCount,
    totalEditsCount,
  ]);

  const previousService =
    serviceHistory.length > 0 ? serviceHistory[serviceHistory.length - 1] : null;

  const activeServiceStatuses = useMemo<Partial<Record<SuiteServiceId, string>>>(() => {
    const statuses: Partial<Record<SuiteServiceId, string>> = {};
    if (pdfDoc && filename) {
      statuses.edit =
        openDocOrder.length > 1 ? `${openDocOrder.length} PDF aperti` : 'Documento aperto';
    }
    if (suiteState.merge.queue.length > 0) {
      statuses.merge =
        suiteState.merge.queue.length === 1
          ? '1 PDF in coda'
          : `${suiteState.merge.queue.length} PDF in coda`;
    }
    if (suiteState.compress.file) {
      statuses.compress = suiteState.compress.result ? 'PDF compresso pronto' : '1 PDF caricato';
    }
    if (suiteState.convert.files.length > 0) {
      statuses.convert =
        suiteState.convert.files.length === 1
          ? '1 file caricato'
          : `${suiteState.convert.files.length} file caricati`;
    }
    if (suiteState.security.file) {
      statuses.security = suiteState.security.result ? 'PDF elaborato' : '1 PDF caricato';
    }
    return statuses;
  }, [
    pdfDoc,
    filename,
    openDocOrder.length,
    suiteState.merge.queue.length,
    suiteState.compress.file,
    suiteState.compress.result,
    suiteState.convert.files.length,
    suiteState.security.file,
    suiteState.security.result,
  ]);

  const canResetDocument = useMemo(
    () =>
      totalEditsCount > 0 ||
      history.length > 0 ||
      pages.length !== initialPages.length ||
      pages.some(
        (p, idx) => p.extraRotation !== 0 || (initialPages[idx] && p.id !== initialPages[idx].id)
      ),
    [totalEditsCount, history.length, pages, initialPages]
  );

  const handleSwitchServiceDirectly = useCallback(
    (targetService: SuiteServiceId) => {
      setHandoffError(null);
      const currentService = activeServiceRef.current;
      setServiceHistory((prev) => {
        if (currentService === 'home' || currentService === targetService) return prev;
        if (prev[prev.length - 1] === currentService) return prev;
        return [...prev, currentService];
      });
      setActiveService(targetService);
    },
    []
  );

  const handlePassFromEditorToService = useCallback(
    async (targetService: ToolServiceId, options?: { recordHistory?: boolean }) => {
      if (isPassingFromEditorRef.current) return;
      const shouldRecordHistory = options?.recordHistory !== false;
      if (!pdfDoc || !originalBytes) {
        if (shouldRecordHistory) {
          handleSwitchServiceDirectly(targetService);
        } else {
          setHandoffError(null);
          setActiveService(targetService);
        }
        return;
      }
      setHandoffError(null);
      isPassingFromEditorRef.current = true;
      setIsPassingFromEditor(true);
      try {
        if (targetService === 'merge') {
          if (shouldRecordHistory) {
            const currentService = activeServiceRef.current;
            setServiceHistory((prev) => {
              if (currentService === 'home' || currentService === targetService) return prev;
              if (prev[prev.length - 1] === currentService) return prev;
              return [...prev, currentService];
            });
          }
          setActiveService('merge');
          await handleAddAllLoadedPdfsToMerge();
          return;
        }

        const currentSig = getCurrentEditorSyncSig();
        const existingTargetFile =
          targetService === 'compress'
            ? suiteStateRef.current.compress.file?.file
            : targetService === 'security'
              ? suiteStateRef.current.security.file
              : targetService === 'convert'
                ? suiteStateRef.current.convert.files.length === 1
                  ? suiteStateRef.current.convert.files[0]
                  : null
                : null;
        if (
          existingTargetFile &&
          activeDocIdRef.current &&
          fileOriginEditorDocIdRef.current.get(existingTargetFile) === activeDocIdRef.current &&
          fileEditorSyncSigRef.current.get(existingTargetFile) === currentSig
        ) {
          if (shouldRecordHistory) {
            handleSwitchServiceDirectly(targetService);
          } else {
            setHandoffError(null);
            setActiveService(targetService);
          }
          return;
        }

        const hasAnyEdits = hasEditorDocumentChanges(pages, initialPages, historyRef.current.length);
        const safeName = filename?.toLowerCase().endsWith('.pdf')
          ? filename
          : `${filename || 'documento'}.pdf`;
        let fileToPass: File;
        if (hasAnyEdits) {
          const res = await exportDocument({
            originalPdfBytes: originalBytes,
            pdfDoc,
            pages,
            config: {
              format: 'pdf',
              pdfMode: 'original-size',
              dpi: 150,
              imageQuality: 0.9,
              preserveOriginalImageQuality: true,
              compressStreams: true,
              colorMode: 'original',
              pageRangeMode: 'all',
              customPageRange: '',
              filename: safeName,
            },
            currentPageIndex: activePageIndex,
            skipDownload: true,
          });
          fileToPass = new File([res.blob], safeName, {
            type: 'application/pdf',
          });
        } else {
          fileToPass = new File([new Uint8Array(originalBytes)], safeName, {
            type: 'application/pdf',
          });
        }
        if (activeDocIdRef.current) {
          fileOriginEditorDocIdRef.current.set(fileToPass, activeDocIdRef.current);
          fileEditorSyncSigRef.current.set(fileToPass, currentSig);
        }
        await handlePassFileToService(targetService, fileToPass, {
          recordHistory: shouldRecordHistory,
        });
      } catch (err) {
        console.error('Errore passaggio documento da Edita.PDF:', err);
        setHandoffError(
          err instanceof Error
            ? `Impossibile passare il documento: ${err.message}`
            : 'Impossibile passare il documento al servizio selezionato.'
        );
      } finally {
        isPassingFromEditorRef.current = false;
        setIsPassingFromEditor(false);
      }
    },
    [
      pdfDoc,
      originalBytes,
      pages,
      initialPages,
      filename,
      activePageIndex,
      getCurrentEditorSyncSig,
      handleAddAllLoadedPdfsToMerge,
      handlePassFileToService,
      handleSwitchServiceDirectly,
    ]
  );

  const hasHeaderHandoffPdf = useMemo(() => {
    if (activeService === 'edit' && pdfDoc && originalBytes) return true;
    if (activeService === 'compress' && (suiteState.compress.result || suiteState.compress.file)) {
      return true;
    }
    if (
      activeService === 'security' &&
      (suiteState.security.result ||
        (suiteState.security.file && !suiteState.security.info?.needsOpenPassword))
    ) {
      return true;
    }
    if (
      activeService === 'convert' &&
      (suiteState.convert.result?.filename.toLowerCase().endsWith('.pdf') ||
        suiteState.convert.files.some(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        ))
    ) {
      return true;
    }
    if (
      activeService === 'merge' &&
      (suiteState.merge.result || suiteState.merge.queue.length > 0)
    ) {
      return true;
    }
    const lockedSecurityKey =
      suiteState.security.file &&
      suiteState.security.info?.needsOpenPassword &&
      !suiteState.security.result
        ? makePdfIdentityKey(suiteState.security.file.name, suiteState.security.file.size)
        : null;
    if (!lockedSecurityKey) {
      return allSessionPdfEntries.length > 0;
    }
    return allSessionPdfEntries.some(
      (e) => makePdfIdentityKey(e.filename, e.bytesLength) !== lockedSecurityKey
    );
  }, [activeService, allSessionPdfEntries, originalBytes, pdfDoc, suiteState]);

  const handleTopHandoffToService = useCallback(
    async (target: SuiteServiceId) => {
      if (target === activeService) return;

      if (activeService === 'edit' && pdfDoc && originalBytes && target !== 'edit') {
        await handlePassFromEditorToService(target);
        return;
      }

      if (activeService === 'compress') {
        if (suiteState.compress.result) {
          const baseName = stripExtension(suiteState.compress.file?.file.name ?? 'documento');
          const compressedFile = new File(
            [new Uint8Array(suiteState.compress.result.bytes)],
            `${baseName}-compresso.pdf`,
            { type: 'application/pdf' }
          );
          await handlePassFileToService(target, compressedFile);
          return;
        }
        if (suiteState.compress.file) {
          await handlePassFileToService(target, suiteState.compress.file.file);
          return;
        }
      }

      if (activeService === 'security') {
        if (suiteState.security.result) {
          const secFile = new File(
            [new Uint8Array(suiteState.security.result.bytes)],
            suiteState.security.result.filename,
            { type: 'application/pdf' }
          );
          await handlePassFileToService(target, secFile);
          return;
        }
        if (suiteState.security.file && !suiteState.security.info?.needsOpenPassword) {
          await handlePassFileToService(target, suiteState.security.file);
          return;
        }
      }

      if (activeService === 'convert') {
        if (
          suiteState.convert.result &&
          suiteState.convert.result.filename.toLowerCase().endsWith('.pdf')
        ) {
          const convertedPdf = new File(
            [suiteState.convert.result.blob],
            suiteState.convert.result.filename,
            { type: 'application/pdf' }
          );
          await handlePassFileToService(target, convertedPdf);
          return;
        }
        const convertPdfFile = suiteState.convert.files.find(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        );
        if (convertPdfFile) {
          await handlePassFileToService(target, convertPdfFile);
          return;
        }
      }

      if (activeService === 'merge') {
        if (suiteState.merge.result) {
          const mergedPdf = new File(
            [suiteState.merge.result.blob],
            suiteState.merge.result.filename,
            { type: 'application/pdf' }
          );
          await handlePassFileToService(target, mergedPdf);
          return;
        }
        if (suiteState.merge.queue.length > 0) {
          if (target === 'edit') {
            const matchingEditorDocId = suiteState.merge.queue
              .map((q) => {
                const originId = fileOriginEditorDocIdRef.current.get(q.file);
                if (
                  originId &&
                  (originId === activeDocIdRef.current || savedSessionsRef.current.has(originId))
                ) {
                  return originId;
                }
                const key = makePdfIdentityKey(q.file.name, q.bytesLength);
                if (
                  pdfDocRef.current &&
                  originalBytesRef.current &&
                  makePdfIdentityKey(filenameRef.current, originalBytesRef.current.length) === key
                ) {
                  return activeDocIdRef.current;
                }
                for (const id of openDocOrderRef.current) {
                  const saved = savedSessionsRef.current.get(id);
                  if (
                    saved &&
                    makePdfIdentityKey(saved.filename, saved.originalBytes.length) === key
                  ) {
                    return id;
                  }
                }
                return null;
              })
              .find((id): id is string => Boolean(id));

            if (matchingEditorDocId) {
              handleSwitchServiceDirectly('edit');
              if (matchingEditorDocId !== activeDocIdRef.current) {
                handleSelectDocument(matchingEditorDocId);
              }
              return;
            }
            if (suiteState.merge.queue.length > 1) {
              handleSwitchServiceDirectly('edit');
              await handleFilesSelected(suiteState.merge.queue.map((q) => q.file));
              return;
            }
          }
          await handlePassFileToService(target, suiteState.merge.queue[0].file);
          return;
        }
      }

      const lockedSecurityKey =
        suiteState.security.file &&
        suiteState.security.info?.needsOpenPassword &&
        !suiteState.security.result
          ? makePdfIdentityKey(suiteState.security.file.name, suiteState.security.file.size)
          : null;
      const handoffCandidates = lockedSecurityKey
        ? allSessionPdfEntries.filter(
            (e) => makePdfIdentityKey(e.filename, e.bytesLength) !== lockedSecurityKey
          )
        : allSessionPdfEntries;

      if (handoffCandidates.length > 0) {
        const preferredEntry =
          handoffCandidates.find((e) => e.id === activeDocIdRef.current) ??
          handoffCandidates[0];

        if (target === 'edit' && preferredEntry.source === 'editor') {
          handleSwitchServiceDirectly('edit');
          if (preferredEntry.id !== activeDocIdRef.current) {
            handleSelectDocument(preferredEntry.id);
          }
          return;
        }

        if (target === 'merge') {
          handleSwitchServiceDirectly('merge');
          await handleAddAllLoadedPdfsToMerge();
          return;
        }

        setHandoffError(null);
        setHandoffLoadingMessage(`Apertura file in ${SERVICE_LABELS[target]}...`);
        try {
          const sharedFile = await resolveSharedPdfFile(preferredEntry);
          if (sharedFile) {
            await handlePassFileToService(target, sharedFile);
            return;
          }
        } catch (err) {
          setHandoffError(
            err instanceof Error
              ? `Impossibile passare il documento: ${err.message}`
              : 'Impossibile passare il documento al servizio selezionato.'
          );
          return;
        } finally {
          setHandoffLoadingMessage(null);
        }
      }

      handleSwitchServiceDirectly(target);
    },
    [
      activeService,
      allSessionPdfEntries,
      handleAddAllLoadedPdfsToMerge,
      handleFilesSelected,
      handlePassFileToService,
      handlePassFromEditorToService,
      handleSelectDocument,
      handleSwitchServiceDirectly,
      originalBytes,
      pdfDoc,
      resolveSharedPdfFile,
      suiteState,
    ]
  );

  const doesServiceHoldStaleEditorDoc = useCallback(
    (targetService: ToolServiceId): boolean => {
      if (!pdfDocRef.current || !originalBytesRef.current || !activeDocIdRef.current) return false;
      const hasEdits = hasEditorDocumentChanges(
        pagesRef.current,
        initialPagesRef.current,
        historyRef.current.length
      );
      if (!hasEdits) return false;

      const currentSig = getCurrentEditorSyncSig();
      const origKey = makePdfIdentityKey(filenameRef.current, originalBytesRef.current.length);
      const isLinkedFile = (f: File | null | undefined): boolean => {
        if (!f) return false;
        const originId = fileOriginEditorDocIdRef.current.get(f);
        if (originId === activeDocIdRef.current) {
          return fileEditorSyncSigRef.current.get(f) !== currentSig;
        }
        if (!originId && makePdfIdentityKey(f.name, f.size) === origKey) {
          return true;
        }
        return false;
      };

      const s = suiteStateRef.current;
      if (targetService === 'compress') return isLinkedFile(s.compress.file?.file);
      if (targetService === 'security') return isLinkedFile(s.security.file);
      if (targetService === 'convert') {
        return s.convert.files.length === 1 && isLinkedFile(s.convert.files[0]);
      }
      if (targetService === 'merge') {
        return s.merge.queue.some((q) => isLinkedFile(q.file));
      }
      return false;
    },
    [getCurrentEditorSyncSig]
  );

  const handleSelectServiceFromHome = useCallback(
    (service: SuiteServiceId) => {
      setServiceHistory([]);
      if (service !== 'edit' && doesServiceHoldStaleEditorDoc(service)) {
        void handlePassFromEditorToService(service, { recordHistory: false });
        return;
      }
      setActiveService(service);
    },
    [doesServiceHoldStaleEditorDoc, handlePassFromEditorToService]
  );

  const handleNavigateBackService = useCallback(() => {
    const prev = serviceHistoryRef.current;
    if (prev.length === 0) return;
    const target = prev[prev.length - 1];
    setServiceHistory(prev.slice(0, -1));

    const s = suiteStateRef.current;
    const isTargetEmpty =
      target === 'edit'
        ? !pdfDocRef.current || !originalBytesRef.current
        : target === 'merge'
          ? s.merge.queue.length === 0 && !s.merge.result
          : target === 'compress'
            ? !s.compress.file && !s.compress.result
            : target === 'convert'
              ? s.convert.files.length === 0 && !s.convert.result
              : !s.security.file && !s.security.result;

    if (
      target !== 'edit' &&
      (isTargetEmpty || doesServiceHoldStaleEditorDoc(target)) &&
      activeServiceRef.current === 'edit' &&
      pdfDocRef.current &&
      originalBytesRef.current
    ) {
      void handlePassFromEditorToService(target, { recordHistory: false });
      return;
    }

    if (isTargetEmpty) {
      const currentFile = getCurrentServicePdfFile();
      if (currentFile) {
        void handlePassFileToService(target, currentFile, { recordHistory: false });
        return;
      }
    }

    setHandoffError(null);
    setActiveService(target);
  }, [
    doesServiceHoldStaleEditorDoc,
    getCurrentServicePdfFile,
    handlePassFileToService,
    handlePassFromEditorToService,
  ]);

  const handleFinishInlineEdit = useCallback(() => setEditingBlockId(null), []);
  const handleBlockedImageEdit = useCallback(() => {}, []);
  const handleToggleDesktopPagesCollapsed = useCallback(
    () => setIsDesktopPagesCollapsed((v) => !v),
    []
  );
  const handleOpenPagesDrawer = useCallback(() => setIsPagesDrawerOpen(true), []);
  const handleOpenInspector = useCallback(() => setIsInspectorOpen(true), []);
  const handleOpenFind = useCallback(() => setIsFindOpen(true), []);
  const handleOpenEditTutorial = useCallback(() => setIsEditTutorialOpen(true), []);
  const handleToggleTextFrames = useCallback(() => {
    setShowTextFrames((prev) => {
      const nextVal = !prev;
      void updateShowTextFramesPreference(nextVal).catch((err) => {
        console.error('Aggiornamento preferenza cornici testo non riuscito:', err);
      });
      return nextVal;
    });
  }, [updateShowTextFramesPreference]);
  const handleClearSelection = useCallback(() => {
    selectedBlockIdsRef.current = [];
    setSelectedBlockIds([]);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
  }, []);
  const handleZoomOutClick = useCallback(
    () => applyCenteredZoom((z) => z - 0.15),
    [applyCenteredZoom]
  );
  const handleZoomInClick = useCallback(
    () => applyCenteredZoom((z) => z + 0.15),
    [applyCenteredZoom]
  );
  const handleResetZoom100Click = useCallback(() => applyCenteredZoom(1), [applyCenteredZoom]);
  const handleFitZoomClick = useCallback(() => {
    const target = pagesRef.current[activePageIndexRef.current];
    const nextFit = computeFitZoom(target);
    zoomRef.current = nextFit;
    setZoom(nextFit);
    window.requestAnimationFrame(() => {
      const el = mainScrollRef.current;
      if (el) {
        el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
      }
      if (target) {
        const pageEl = pageElementRefs.current.get(target.id);
        pageEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }, [computeFitZoom]);
  const handleRunOcrActivePage = useCallback(
    () => handleRunOcrOnPage(activePageIndexRef.current),
    [handleRunOcrOnPage]
  );
  const handleSegmentImagesActivePage = useCallback(
    () => handleSegmentImagesOnPage(activePageIndexRef.current),
    [handleSegmentImagesOnPage]
  );
  const handleResumeEditorFromHome = useCallback(
    () => handleSelectServiceFromHome('edit'),
    [handleSelectServiceFromHome]
  );
  const handleInspectorSelectSingleBlock = useCallback(
    (pageIdx: number, blockId: string) => {
      scrollToPage(pageIdx);
      handleSelectBlocks(pageIdx, [blockId], false);
    },
    [scrollToPage, handleSelectBlocks]
  );
  const handleInspectorSelectSingleImage = useCallback(
    (pageIdx: number, imageId: string) => {
      scrollToPage(pageIdx);
      handleSelectImages(pageIdx, [imageId], false);
    },
    [scrollToPage, handleSelectImages]
  );
  const handleTopHandoffAction = useCallback(
    (target: SuiteServiceId) => {
      void handleTopHandoffToService(target);
    },
    [handleTopHandoffToService]
  );

  const handleToolbarDeleteBlocks = useCallback(() => {
    if (selectedPageIdRef.current) {
      handleDeleteBlocks(selectedPageIdRef.current, selectedBlockIdsRef.current);
    }
  }, [handleDeleteBlocks]);

  const handleToolbarRestoreBlocks = useCallback(() => {
    if (selectedPageIdRef.current) {
      handleRestoreBlocks(selectedPageIdRef.current, selectedBlockIdsRef.current);
    }
  }, [handleRestoreBlocks]);

  const handleToolbarSelectAllBlocks = useCallback(() => {
    const pid = selectedPageIdRef.current;
    if (!pid) return;
    const target = pagesRef.current.find((p) => p.id === pid);
    if (!target) return;
    const nextIds = target.blocks
      .filter(
        (b) =>
          !b.isDeleted &&
          !(b.source === 'native' && b.originalText === '' && b.text === '')
      )
      .map((b) => b.id);
    selectedBlockIdsRef.current = nextIds;
    setSelectedBlockIds(nextIds);
    selectedImageIdsRef.current = [];
    setSelectedImageIds([]);
  }, []);

  const handleToolbarUpdateBlockStyle = useCallback(
    (patch: Partial<TextBlock>) => {
      if (selectedPageIdRef.current) {
        handleUpdateBlocks(selectedPageIdRef.current, selectedBlockIdsRef.current, patch);
      }
    },
    [handleUpdateBlocks]
  );

  const handleToolbarDeleteImages = useCallback(() => {
    if (selectedPageIdRef.current) {
      handleDeleteImages(selectedPageIdRef.current, selectedImageIdsRef.current);
    }
  }, [handleDeleteImages]);

  const handleToolbarRestoreImages = useCallback(() => {
    if (selectedPageIdRef.current) {
      handleRestoreImages(selectedPageIdRef.current, selectedImageIdsRef.current);
    }
  }, [handleRestoreImages]);

  const totalActiveBlocksOnSelectedPage = useMemo(() => {
    if (!selectedPageId) return 0;
    const target = pages.find((p) => p.id === selectedPageId);
    if (!target) return 0;
    let count = 0;
    for (const b of target.blocks) {
      if (
        !b.isDeleted &&
        !(b.source === 'native' && b.originalText === '' && b.text === '')
      ) {
        count++;
      }
    }
    return count;
  }, [pages, selectedPageId]);

  const activeServiceLabel =
    activeService === 'home' ? null : SERVICE_LABELS[activeService];

  if (!quickAccess && (!user || !registration)) {
    return <RegistrationGate />;
  }

  return (
    <div className="app-ambient-bg flex h-[100dvh] flex-col overflow-hidden text-slate-900 transition-colors duration-100 dark:text-slate-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) void handleHeaderUploadFiles(files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Top Navigation Bar — Clean 3-zone layout with zero duplicate actions across Desktop, Tablet & Mobile */}
      {activeService !== 'home' && (
        <header className="relative z-40 flex h-13 w-full min-w-0 max-w-full shrink-0 items-center justify-between gap-1.5 overflow-x-clip border-b border-slate-200/90 bg-white px-2 dark:border-slate-800 dark:bg-slate-900 sm:h-14 sm:gap-3 sm:px-5 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-initial sm:gap-2.5">
            {(activeService === 'edit' && pdfDoc && filename) || headerOpenDocuments.length > 0 ? (
              <HeaderDocumentInfoMenu
                activeService={activeService}
                activeServiceLabel={activeServiceLabel ?? undefined}
                activeDocumentId={headerActiveDocMeta.activeDocumentId}
                documents={headerOpenDocuments}
                filename={headerActiveDocMeta.filename}
                pageCount={headerActiveDocMeta.pageCount}
                bytesLength={headerActiveDocMeta.bytesLength}
                editsCount={headerActiveDocMeta.editsCount}
                onSelectDocument={(id) => void handleSelectHeaderOrSharedPdf(id)}
                onRemoveDocument={handleRemoveHeaderDocument}
                onUploadPdf={() => fileInputRef.current?.click()}
                onClearPdf={handleClearLoadedPdf}
              />
            ) : (
              <>
                <a
                  href="#home"
                  onClick={(e) => {
                    e.preventDefault();
                    handleReturnToHome();
                  }}
                  title="Torna al menu principale servizi Hi.PDF"
                  className="inline-flex shrink-0 items-center gap-1.5 font-display text-[16px] font-bold tracking-tight text-slate-900 transition-opacity hover:opacity-85 dark:text-slate-100 whitespace-nowrap sm:gap-2.5 sm:text-[19px]"
                >
                  <HiPdfLogoIcon className="h-8.5 w-8.5 shrink-0 sm:h-9.5 sm:w-9.5" />
                  <span>Hi.PDF</span>
                </a>
                {activeServiceLabel && (
                  <>
                    <span aria-hidden="true" className="select-none text-slate-300 dark:text-slate-600">
                      /
                    </span>
                    <span className="truncate text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {activeServiceLabel}
                    </span>
                  </>
                )}
              </>
            )}
          </div>

          {/* Center Navigation — Desktop inline only (handled by Menu dropdown on Mobile & Tablet) */}
          <nav
            aria-label="Navigazione servizi"
            className="hidden shrink-0 items-center gap-1.5 lg:flex 2xl:absolute 2xl:left-1/2 2xl:-translate-x-1/2"
          >
            {previousService && (
              <button
                type="button"
                onClick={handleNavigateBackService}
                title={`Torna a ${SERVICE_LABELS[previousService]}`}
                className="inline-flex min-h-[32px] max-w-[160px] cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200/90 bg-blue-50/90 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-blue-700 shadow-2xs transition-colors duration-100 hover:border-blue-300 hover:bg-blue-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/90 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Torna a {SERVICE_LABELS[previousService]}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleReturnToHome}
              title="Tutti i servizi Hi.PDF"
              className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/90 bg-slate-50/85 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-colors duration-100 hover:border-slate-300 hover:bg-white hover:text-slate-900 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <AllServicesGridIcon className="h-4 w-4 shrink-0" />
              <span>TUTTI I SERVIZI</span>
            </button>
            <ServiceHandoffMenu
              currentService={activeService}
              variant="header"
              showDirectEditButton={false}
              align="left"
              label="PASSA A"
              menuHeading={hasHeaderHandoffPdf ? 'Passa documento a...' : 'Vai a servizio'}
              buttonTitle={
                hasHeaderHandoffPdf
                  ? 'Passa il documento a un altro servizio Hi.PDF'
                  : 'Passa a un altro servizio Hi.PDF'
              }
              isBusy={isPassingFromEditor || Boolean(handoffLoadingMessage)}
              disabled={isLoading}
              onSelectTarget={(target) => {
                void handleTopHandoffToService(target);
              }}
            />
          </nav>

          {/* Right Utility & Primary Action */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggleButton className="hidden min-h-[32px] py-1 lg:inline-flex" />
            <AccountMenuButton compactOnMobile className="min-h-[32px]" />

            {activeService === 'edit' && pdfDoc && (
              <button
                type="button"
                onClick={() => setIsExportOpen(true)}
                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors duration-100 hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap shrink-0 sm:min-h-[34px] sm:gap-2 sm:px-3.5"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="md:hidden lg:inline xl:hidden">ESPORTA</span>
                <span className="hidden md:inline lg:hidden xl:inline">ESPORTA DOCUMENTO</span>
              </button>
            )}

            <HeaderCompactOverflowMenu
              activeService={activeService}
              previousService={previousService}
              onNavigateBackService={handleNavigateBackService}
              onReturnToHome={handleReturnToHome}
              onSwitchService={(target) => {
                void handleTopHandoffToService(target);
              }}
              onReturnToMainEditor={() => handleSwitchServiceDirectly('edit')}
              mainEditorFilename={
                pdfDoc && originalBytes ? filename || 'Documento principale' : null
              }
              isPassingToService={isPassingFromEditor || Boolean(handoffLoadingMessage)}
              disabled={isLoading}
              hasLoadedEditorPdf={hasHeaderHandoffPdf}
            />
          </div>
        </header>
      )}

      {activeService === 'home' && (
        <ServiceHubLanding
          onSelectService={handleSelectServiceFromHome}
          onResumeEditor={pdfDoc ? handleResumeEditorFromHome : undefined}
          activeServiceStatuses={activeServiceStatuses}
          onClearService={handleClearService}
          onClearAllServices={handleClearAllServices}
        />
      )}

      {activeService !== 'home' && activeService !== 'edit' && (
        <div
          key={activeService}
          className="animate-service-stage-enter flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <SuiteServiceWorkspace
            service={activeService}
            suiteState={suiteState}
            setSuiteState={setSuiteState}
            previousService={previousService}
            onBackToPreviousService={handleNavigateBackService}
            handoffLoadingMessage={handoffLoadingMessage}
            onBackHome={handleReturnToHome}
            onSelectService={handleTopHandoffAction}
            onPassFileToService={handlePassFileToService}
          />
        </div>
      )}

      {activeService === 'edit' && (!pdfDoc || !originalBytes) && (
        <div className="animate-service-stage-enter flex min-h-0 flex-1 flex-col overflow-hidden">
          <DropzoneLanding
            onFileSelected={handleFileSelected}
            onFilesSelected={handleFilesSelected}
            onLoadSample={handleLoadSample}
            isLoading={isLoading}
            errorMessage={loadError}
            previousService={previousService}
            onBackToPreviousService={handleNavigateBackService}
            onReturnToHome={handleReturnToHome}
            onSelectService={handleTopHandoffAction}
          />
        </div>
      )}

      {pdfDoc && originalBytes && (
        <div
          className={
            activeService === 'edit'
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <StudioToolbar
            tool={tool}
            onSelectTool={setTool}
            canUndo={history.length > 0}
            canRedo={redoStack.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            showTextFrames={showTextFrames}
            onToggleTextFrames={handleToggleTextFrames}
            activePageIndex={activePageIndex}
            totalPages={pages.length}
            selectedBlocksCount={selectedBlocks.length + selectedImages.length}
            selectedBlocks={selectedBlocks}
            totalActiveBlocksOnPage={totalActiveBlocksOnSelectedPage}
            onDeleteSelectedBlocks={selectedPageId ? handleToolbarDeleteBlocks : undefined}
            onRestoreSelectedBlocks={selectedPageId ? handleToolbarRestoreBlocks : undefined}
            onSelectAllBlocksOnPage={selectedPageId ? handleToolbarSelectAllBlocks : undefined}
            onUpdateSelectedBlockStyle={selectedPageId ? handleToolbarUpdateBlockStyle : undefined}
            selectedImages={selectedImages}
            selectedPageIndex={
              selectedPageId
                ? Math.max(
                    0,
                    pages.findIndex((p) => p.id === selectedPageId)
                  )
                : activePageIndex
            }
            onDeleteSelectedImages={selectedPageId ? handleToolbarDeleteImages : undefined}
            onRestoreSelectedImages={selectedPageId ? handleToolbarRestoreImages : undefined}
            onClearSelection={handleClearSelection}
            totalEditsCount={totalEditsCount}
            canResetDocument={canResetDocument}
            onOpenFind={handleOpenFind}
            onResetDocument={handleResetDocument}
            onOpenPagesDrawer={handleOpenPagesDrawer}
            onOpenInspector={handleOpenInspector}
          />

          {/* 3-Column Studio Body */}
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {/* Mobile & Tablet (<1024px) Slim Collapsible Mini-Thumbnails Rail */}
            <CompactMobileThumbnailRail
              pdfDoc={pdfDoc}
              textlessPdfDoc={textlessPdfDoc}
              imageRedactedPdfDoc={imageRedactedPdfDoc}
              redactedImageIdsByPage={redactedImageIdsByPage}
              pages={pages}
              activePageIndex={activePageIndex}
              onSelectPage={scrollToPage}
              onOpenFullDrawer={handleOpenPagesDrawer}
            />

            {/* Desktop (>=1024px) Left Rail: Collapsible Page Thumbnails */}
            <div className="hidden h-full shrink-0 lg:flex">
              <PageThumbnailRail
                pdfDoc={pdfDoc}
                textlessPdfDoc={textlessPdfDoc}
                imageRedactedPdfDoc={imageRedactedPdfDoc}
                redactedImageIdsByPage={redactedImageIdsByPage}
                pages={pages}
                activePageIndex={activePageIndex}
                onSelectPage={scrollToPage}
                onMovePage={handleMovePage}
                onRotatePage={handleRotatePage}
                onDeletePage={handleDeletePage}
                isCollapsed={isDesktopPagesCollapsed}
                onToggleCollapse={handleToggleDesktopPagesCollapsed}
              />
            </div>

            {/* Center Column: Stationary PDF Viewport (selection actions integrated into top toolbar) */}
            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
              <main
                ref={mainScrollRef}
                className="touch-pan-surface flex-1 overflow-auto bg-[#4B5563] dark:bg-slate-950"
              >
                <div
                  key={activeDocId ?? 'active-pdf-pages'}
                  ref={pinchContainerRef}
                  className="mx-auto flex w-max min-w-full flex-col items-center gap-6 px-3 pt-5 pb-28 sm:gap-8 sm:px-6 sm:pt-7 sm:pb-20 lg:px-10 lg:pt-10 lg:pb-20"
                >
                  {pages.map((pageModel, idx) => (
                    <PdfPageCanvas
                      key={pageModel.id}
                      pdfDoc={pdfDoc}
                      textlessPdfDoc={textlessPdfDoc}
                      imageRedactedPdfDoc={imageRedactedPdfDoc}
                      textOnlyPdfDoc={textOnlyPdfDoc}
                      redactedStreamImageIds={redactedImageIdsByPage.get(
                        pageModel.originalPageIndex
                      )}
                      pageModel={pageModel}
                      pageIndex={idx}
                      zoom={zoom}
                      tool={tool}
                      showTextFrames={showTextFrames}
                      selectedBlockIds={selectedPageId === pageModel.id ? selectedBlockIds : EMPTY_IDS}
                      selectedImageIds={selectedPageId === pageModel.id ? selectedImageIds : EMPTY_IDS}
                      editingBlockId={selectedPageId === pageModel.id ? editingBlockId : null}
                      isWorkspaceActive={activeService === 'edit'}
                      onBecomeVisible={setActivePageIndex}
                      onSelectBlocks={handleSelectBlocks}
                      onSelectImages={handleSelectImages}
                      onStartInlineEdit={handleStartInlineEdit}
                      onUpdateBlockText={handleUpdateBlockTextInline}
                      onFinishInlineEdit={handleFinishInlineEdit}
                      onAddTextBlockAt={handleAddTextBlockAt}
                      onMoveBlock={handleMoveBlock}
                      onMoveBlocks={handleMoveBlocks}
                      onMoveResizeImage={handleMoveResizeImage}
                      onEraseBlocksInRect={handleEraseBlocksInRect}
                      onHydrateBlockColors={handleHydrateBlockColors}
                      onHydrateImages={handleHydrateImages}
                      registerPageRef={registerPageRef}
                      canEditImages={canEditImages}
                      onBlockedImageEdit={handleBlockedImageEdit}
                    />
                  ))}
                </div>
              </main>

              {isPassingFromEditor && (
                <div className="pointer-events-none absolute inset-x-0 bottom-16 z-30 flex justify-center px-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 shadow-lg dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                    <span>Preparazione PDF per il servizio selezionato...</span>
                  </div>
                </div>
              )}

              {autoAnalysisStatus && !isPassingFromEditor && (
                <div className="pointer-events-none absolute inset-x-0 bottom-16 z-30 flex justify-center px-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 shadow-lg dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                    <span>
                      {autoAnalysisStatus.label}
                      {autoAnalysisStatus.total > 0 && autoAnalysisStatus.current > 0
                        ? ` (${autoAnalysisStatus.current}/${autoAnalysisStatus.total})`
                        : '...'}
                    </span>
                  </div>
                </div>
              )}

              <ZoomFloatingDock
                zoomPercent={Math.round(zoom * 100)}
                activePageIndex={activePageIndex}
                totalPages={pages.length}
                isRunningOcr={isRunningOcr}
                ocrProgress={ocrProgress}
                isAnalyzingImages={isAnalyzingImages}
                onZoomOut={handleZoomOutClick}
                onZoomIn={handleZoomInClick}
                onFitZoom={handleFitZoomClick}
                onResetZoom100={handleResetZoom100Click}
                onRunOcr={handleRunOcrActivePage}
                onSegmentImages={handleSegmentImagesActivePage}
                onOpenTutorial={handleOpenEditTutorial}
              />
            </div>

            {/* Desktop (>=1024px) Right Inspector Panel (matches left rail width for exact centering) */}
            <div className="hidden h-full lg:flex">
              <InspectorPanel
                activePage={activePage}
                activePageIndex={activePageIndex}
                selectedPage={selectedPage}
                selectedPageIndex={selectedPageIndex}
                selectedBlocks={selectedBlocks}
                selectedImages={selectedImages}
                onBeginEditSession={handleBeginInspectorEdit}
                onUpdateBlocks={handleUpdateBlocks}
                onDeleteBlocks={handleDeleteBlocks}
                onRestoreBlocks={handleRestoreBlocks}
                onDuplicateBlock={handleDuplicateBlock}
                onSelectSingleBlock={handleInspectorSelectSingleBlock}
                onUpdateImages={handleUpdateImages}
                onDeleteImages={handleDeleteImages}
                onRestoreImages={handleRestoreImages}
                onSelectSingleImage={handleInspectorSelectSingleImage}
                onSampleBackgroundForSelectedImages={handleSampleBackgroundForSelectedImages}
                onSampleBackgroundForSelected={handleSampleBackgroundForSelected}
                canEditImages={canEditImages}
                onBlockedImageEdit={handleBlockedImageEdit}
              />
            </div>

            {/* Off-canvas Left Drawer for Page Thumbnails (<1024px) */}
            {activeService === 'edit' && isPagesDrawerOpen && (
              <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Miniature pagine">
                <div
                  className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px] dark:bg-slate-950/70"
                  onClick={() => setIsPagesDrawerOpen(false)}
                />
                <div className="relative z-10 h-full w-64 max-w-[82vw] shadow-2xl">
                  <PageThumbnailRail
                    pdfDoc={pdfDoc}
                    textlessPdfDoc={textlessPdfDoc}
                    imageRedactedPdfDoc={imageRedactedPdfDoc}
                    redactedImageIdsByPage={redactedImageIdsByPage}
                    pages={pages}
                    activePageIndex={activePageIndex}
                    onSelectPage={(idx) => {
                      scrollToPage(idx);
                      setIsPagesDrawerOpen(false);
                    }}
                    onMovePage={handleMovePage}
                    onRotatePage={handleRotatePage}
                    onDeletePage={handleDeletePage}
                    onClose={() => setIsPagesDrawerOpen(false)}
                  />
                </div>
              </div>
            )}

            {/* Mobile & Tablet Drawer (<1024px) for Inspector */}
            {activeService === 'edit' && isInspectorOpen && (
              <div
                className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end lg:hidden"
                role="dialog"
                aria-modal="true"
                aria-label="Proprietà testo e ispezione"
              >
                <div
                  className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px] dark:bg-slate-950/70"
                  onClick={() => setIsInspectorOpen(false)}
                />
                <div className="relative z-10 h-[78dvh] max-h-[86dvh] w-full overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-slate-900 md:h-full md:max-h-none md:w-80 md:rounded-none">
                  <InspectorPanel
                    activePage={activePage}
                    activePageIndex={activePageIndex}
                    selectedPage={selectedPage}
                    selectedPageIndex={selectedPageIndex}
                    selectedBlocks={selectedBlocks}
                    selectedImages={selectedImages}
                    onBeginEditSession={handleBeginInspectorEdit}
                    onUpdateBlocks={handleUpdateBlocks}
                    onDeleteBlocks={handleDeleteBlocks}
                    onRestoreBlocks={handleRestoreBlocks}
                    onDuplicateBlock={handleDuplicateBlock}
                    onSelectSingleBlock={(pageIdx, blockId) => {
                      scrollToPage(pageIdx);
                      handleSelectBlocks(pageIdx, [blockId], false);
                      setIsInspectorOpen(false);
                    }}
                    onUpdateImages={handleUpdateImages}
                    onDeleteImages={handleDeleteImages}
                    onRestoreImages={handleRestoreImages}
                    onSelectSingleImage={(pageIdx, imageId) => {
                      scrollToPage(pageIdx);
                      handleSelectImages(pageIdx, [imageId], false);
                      setIsInspectorOpen(false);
                    }}
                    onSampleBackgroundForSelectedImages={handleSampleBackgroundForSelectedImages}
                    onSampleBackgroundForSelected={handleSampleBackgroundForSelected}
                    canEditImages={canEditImages}
                    onBlockedImageEdit={handleBlockedImageEdit}
                    onClose={() => setIsInspectorOpen(false)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Find & Replace Modal */}
      <FindReplaceModal
        isOpen={isFindOpen}
        pages={pages}
        onClose={() => setIsFindOpen(false)}
        onSelectMatch={(pageIndex, blockId) => {
          scrollToPage(pageIndex);
          handleSelectBlocks(pageIndex, [blockId], false);
        }}
        onReplaceAll={handleReplaceAll}
        onDeleteAllMatches={handleDeleteAllMatches}
      />

      {/* Export & Quality Modal */}
      {pdfDoc && originalBytes && (
        <ExportModal
          isOpen={isExportOpen}
          onClose={() => setIsExportOpen(false)}
          originalPdfBytes={originalBytes}
          pdfDoc={pdfDoc}
          pages={pages}
          currentPageIndex={activePageIndex}
          initialFilename={filename}
          isTrialDocument={activeDocIsTrial}
        />
      )}

      {/* 3-Step Edita Anchored Callout Tour */}
      <EditTutorialModal
        isOpen={isEditTutorialOpen && isEditaWorkspaceVisible}
        onClose={(dontShowAgain) => {
          setEditTutorialDismissed(dontShowAgain);
          setIsEditTutorialOpen(false);
        }}
      />

      {handoffLoadingMessage && !isPassingFromEditor && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 shadow-lg dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
            <span>{handoffLoadingMessage}</span>
          </div>
        </div>
      )}

      {handoffError && (
        <div className="pointer-events-auto fixed inset-x-0 bottom-6 z-50 flex justify-center px-3">
          <div
            role="alert"
            className="inline-flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 shadow-lg dark:border-red-900 dark:bg-red-950 dark:text-red-300"
          >
            <span>{handoffError}</span>
            <button
              type="button"
              onClick={() => setHandoffError(null)}
              className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase hover:bg-red-100 dark:hover:bg-red-900/60"
            >
              Chiudi
            </button>
          </div>
        </div>
      )}

      {billingNotice && (
        <div className="pointer-events-auto fixed inset-x-0 bottom-6 z-[60] flex justify-center px-3">
          <div
            role="status"
            className={`inline-flex max-w-xl items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg ${
              billingNotice.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100'
                : billingNotice.tone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'
                  : 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100'
            }`}
          >
            <span>{billingNotice.message}</span>
            <button
              type="button"
              onClick={clearBillingFeedback}
              className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold uppercase opacity-80 hover:opacity-100"
            >
              Chiudi
            </button>
          </div>
        </div>
      )}

      {/* Plan Limits Modal (attivo solo quando il bypass proprietario è disattivato o aperto dal menu account) */}
      <PlanLimitModal />
    </div>
  );
}

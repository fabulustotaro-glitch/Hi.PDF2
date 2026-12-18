export type FontFamilyKind = 'sans' | 'serif' | 'mono';

export type TextSource = 'native' | 'ocr' | 'added';

export interface TextBlockOrientation {
  ux: number;
  uy: number;
  dxFromBoxX: number;
  dyFromBoxY: number;
}

export interface TextBlock {
  id: string;
  pageId: string;
  /** Top-left X in viewport points (scale = 1) */
  x: number;
  /** Top-left Y in viewport points (scale = 1) */
  y: number;
  /** Width in viewport points (scale = 1) */
  width: number;
  /** Height in viewport points (scale = 1) */
  height: number;
  /** Baseline Y in viewport points (scale = 1) */
  baselineY: number;
  /** Text reading orientation & baseline anchor offset from block top-left */
  orientation?: TextBlockOrientation;
  originalText: string;
  text: string;
  fontSize: number;
  /** Exact unrounded font size in viewport points as extracted from PDF text matrix */
  exactFontSize?: number;
  /** Original font size before user resizing, for proportional calibration & restore */
  originalFontSize?: number;
  /** Original baselineY - y offset before user resizing */
  originalBaselineOffset?: number;
  /** Horizontal scaling ratio (runScale / upScale) from PDF text matrix when condensed/expanded */
  fontScaleX?: number;
  fontFamily: FontFamilyKind;
  isBold: boolean;
  isItalic: boolean;
  /** Exact PDFjs loaded font family name (registered in document.fonts when embedded) */
  pdfFontName?: string;
  /** Exact fontObj.loadedName used by PDF.js CanvasGraphics */
  pdfLoadedName?: string;
  /** Exact fontObj.fallbackName used by PDF.js CanvasGraphics (sans-serif / serif / monospace) */
  pdfFallbackName?: string;
  /** Exact CSS font-weight value passed by PDF.js CanvasGraphics (400 / 700 / 900) */
  pdfCssWeight?: number;
  /** Exact CSS font-style value passed by PDF.js CanvasGraphics ('normal' | 'italic') */
  pdfCssStyle?: 'normal' | 'italic';
  /** Raw clean BaseFont name extracted from PDF (without subset tag e.g. TimesNewRomanPS-BoldMT) */
  pdfBaseFontName?: string;
  /** Exact CSS typeface string used by PDF.js when rendering non-embedded/system fonts */
  pdfSystemCss?: string;
  /** Exact systemFontInfo.loadedName registered by PDF.js in PDF.js document.fonts */
  pdfSystemLoadedName?: string;
  /** Clean readable name of the original PDF font (without subset prefix or style suffix) */
  originalFontLabel?: string;
  /** True when pdfjs registered an actual embedded OpenType/TrueType FontFace */
  hasEmbeddedFontFace?: boolean;
  originalIsBold?: boolean;
  originalIsItalic?: boolean;
  /** Keep using original document font when editing (true by default for PDF text) */
  useOriginalFont?: boolean;
  color: string;
  backgroundColor: string;
  isDeleted: boolean;
  isModified: boolean;
  source: TextSource;
  /** Original bounding box to mask when text is modified or deleted */
  maskRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface PdfPageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfImageRegion {
  id: string;
  /** Top-left X in viewport points (scale = 1) */
  x: number;
  /** Top-left Y in viewport points (scale = 1) */
  y: number;
  /** Width in viewport points (scale = 1) */
  width: number;
  /** Height in viewport points (scale = 1) */
  height: number;
  kind: 'xobject' | 'inline' | 'mask' | 'segmented';
  /** True when isolated via visual segmentation from a full-page/composite raster or vector layer */
  isSegmentedSubImage?: boolean;
  /** Original bounding box at load time (for erasing old spot & restoring; rotated with page) */
  originalRect?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Unrotated PDF user-space bounding box [minX, minY, maxX, maxY] for stream-level removal */
  pdfUserRect?: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  /** PDF.js XObject identifier for extracting clean bitmap from page.objs */
  pdfObjId?: string;
  /** 6-element viewport*CTM matrix at load time for exact image orientation */
  transformMatrix?: [number, number, number, number, number, number];
  /** Native pixel dimensions when known */
  pixelWidth?: number;
  pixelHeight?: number;
  /** Clean PNG DataURL extracted without overlapping text */
  imageDataUrl?: string;
  /** Additional 90deg CW rotation steps applied via user page rotation after extraction */
  extraRotation?: number;
  /** Sampled background fill behind originalRect for clean fallback erasure */
  backgroundColor?: string;
  /** True when user moved or resized the image */
  isModified?: boolean;
  /** True when user deleted the image permanently */
  isDeleted?: boolean;
}

export interface PdfPageModel {
  id: string;
  /** 0-based index in the original loaded PDF */
  originalPageIndex: number;
  /** Intrinsic width at scale=1 (taking current rotation into account) */
  width: number;
  /** Intrinsic height at scale=1 (taking current rotation into account) */
  height: number;
  /** Exact visible page width in typographic points */
  exactWidthPt: number;
  /** Exact visible page height in typographic points */
  exactHeightPt: number;
  /** Original unrotated PDF MediaBox in points */
  originalMediaBox: PdfPageBox;
  /** Original unrotated PDF CropBox in points */
  originalCropBox: PdfPageBox;
  /** Original unrotated visible box (MediaBox intersected with CropBox, matching pdfjs page.view) */
  originalVisibleBox?: PdfPageBox;
  /** Whether the source PDF page explicitly defined a /CropBox */
  hasExplicitCropBox?: boolean;
  /** PDF /UserUnit multiplier (defaults to 1) */
  userUnit?: number;
  /** Additional user rotation in degrees (0, 90, 180, 270) */
  extraRotation: number;
  /** Intrinsic PDF rotation in degrees */
  intrinsicRotation: number;
  blocks: TextBlock[];
  /** Faithfully recognized independent PDF images on the page */
  images?: PdfImageRegion[];
  /** True once visual sub-image segmentation has analyzed this page */
  imagesSegmented?: boolean;
  /** Highest effective native DPI of embedded images on this page (for lossless export fidelity) */
  maxNativeImageDpi?: number;
  ocrExecuted: boolean;
  hasNativeText: boolean;
  /** True while full text/image extraction is deferred to background hydration */
  isLazyPending?: boolean;
}

export type EditorTool = 'select' | 'multiSelect' | 'rangeSelect' | 'addText' | 'eraseArea';

export type ExportFormat =
  | 'pdf'
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'docx'
  | 'txt'
  | 'html';

export type PdfExportMode = 'original-size' | 'clean-release';

export type CleanReleaseDpi = 96 | 150 | 300;

export type ColorMode = 'original' | 'grayscale' | 'high-contrast';

export interface ExportConfig {
  format: ExportFormat;
  pdfMode: PdfExportMode;
  /** Real rendering resolution in DPI (96 / 150 / 300) */
  dpi: number;
  /** 0.1 to 1.0 */
  imageQuality: number;
  /** Preserve native embedded image resolution and 100% quality during export */
  preserveOriginalImageQuality?: boolean;
  /** Optimize PDF streams */
  compressStreams: boolean;
  colorMode: ColorMode;
  pageRangeMode: 'all' | 'current' | 'custom';
  customPageRange: string;
  filename: string;
}

export interface PdfSecurityReport {
  mode: PdfExportMode;
  removedOperatorsCount: number;
  removedFontsCount: number;
  removedAnnotationsCount: number;
  prunedGlyphMappingsCount: number;
  removedOrphanObjectsCount: number;
  rasterizedPagesCount: number;
  metadataScrubbed: boolean;
  verifiedClean: boolean;
}

export interface DocumentHistoryEntry {
  pages: PdfPageModel[];
  label: string;
}

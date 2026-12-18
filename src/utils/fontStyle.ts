import type { FontFamilyKind, PdfPageModel, TextBlock } from '../types/pdf';

function fallbackStack(kind: FontFamilyKind): string {
  if (kind === 'serif') return '"Times New Roman", "Liberation Serif", Times, Georgia, serif';
  if (kind === 'mono') return '"Courier New", "Liberation Mono", Courier, "JetBrains Mono", monospace';
  return 'Helvetica, Arial, "Liberation Sans", sans-serif';
}

function sanitizeCssFontName(name: string): string {
  return name.replace(/["\\]/g, '').trim();
}

interface FontEquivalentMapping {
  displayName: string;
  kind: FontFamilyKind;
  equivalents: string[];
}

/**
 * Mappatura intelligente dei font PostScript/PDF più diffusi verso font di sistema
 * e famiglie metricamente compatibili (es. Calibri -> Carlito, Cambria -> Caladea,
 * TimesNewRomanPSMT -> Times New Roman, ArialMT -> Arial).
 */
const FONT_EQUIVALENTS: Record<string, FontEquivalentMapping> = {
  timesnewroman: {
    displayName: 'Times New Roman',
    kind: 'serif',
    equivalents: ['Times New Roman', 'Liberation Serif', 'Nimbus Roman', 'Times', 'Georgia'],
  },
  timesroman: {
    displayName: 'Times New Roman',
    kind: 'serif',
    equivalents: ['Times New Roman', 'Times', 'Liberation Serif', 'Nimbus Roman', 'Georgia'],
  },
  times: {
    displayName: 'Times New Roman',
    kind: 'serif',
    equivalents: ['Times New Roman', 'Times', 'Liberation Serif', 'Georgia'],
  },
  arial: {
    displayName: 'Arial',
    kind: 'sans',
    equivalents: ['Arial', 'Liberation Sans', 'Helvetica', 'Nimbus Sans'],
  },
  arialnarrow: {
    displayName: 'Arial Narrow',
    kind: 'sans',
    equivalents: ['Arial Narrow', 'Liberation Sans Narrow', 'Arial', 'Helvetica'],
  },
  helvetica: {
    displayName: 'Helvetica',
    kind: 'sans',
    equivalents: ['Helvetica', 'Arial', 'Liberation Sans', 'Nimbus Sans'],
  },
  helveticaneue: {
    displayName: 'Helvetica Neue',
    kind: 'sans',
    equivalents: ['Helvetica Neue', 'Helvetica', 'Arial', 'Liberation Sans'],
  },
  couriernew: {
    displayName: 'Courier New',
    kind: 'mono',
    equivalents: ['Courier New', 'Liberation Mono', 'Courier', 'Nimbus Mono PS'],
  },
  courier: {
    displayName: 'Courier',
    kind: 'mono',
    equivalents: ['Courier New', 'Courier', 'Liberation Mono', 'Nimbus Mono PS'],
  },
  calibri: {
    displayName: 'Calibri',
    kind: 'sans',
    equivalents: ['Calibri', 'Carlito', 'Liberation Sans', 'Arial'],
  },
  carlito: {
    displayName: 'Carlito',
    kind: 'sans',
    equivalents: ['Carlito', 'Calibri', 'Liberation Sans', 'Arial'],
  },
  cambria: {
    displayName: 'Cambria',
    kind: 'serif',
    equivalents: ['Cambria', 'Caladea', 'Georgia', 'Times New Roman'],
  },
  caladea: {
    displayName: 'Caladea',
    kind: 'serif',
    equivalents: ['Caladea', 'Cambria', 'Georgia', 'Times New Roman'],
  },
  georgia: {
    displayName: 'Georgia',
    kind: 'serif',
    equivalents: ['Georgia', 'Liberation Serif', 'Times New Roman'],
  },
  garamond: {
    displayName: 'Garamond',
    kind: 'serif',
    equivalents: ['EB Garamond', 'Garamond', 'Georgia', 'Times New Roman'],
  },
  ebgaramond: {
    displayName: 'EB Garamond',
    kind: 'serif',
    equivalents: ['EB Garamond', 'Garamond', 'Georgia', 'Times New Roman'],
  },
  palatino: {
    displayName: 'Palatino',
    kind: 'serif',
    equivalents: ['Palatino Linotype', 'Palatino', 'Book Antiqua', 'Georgia'],
  },
  palatinolinotype: {
    displayName: 'Palatino Linotype',
    kind: 'serif',
    equivalents: ['Palatino Linotype', 'Palatino', 'Book Antiqua', 'Georgia'],
  },
  bookantiqua: {
    displayName: 'Book Antiqua',
    kind: 'serif',
    equivalents: ['Book Antiqua', 'Palatino Linotype', 'Palatino', 'Georgia'],
  },
  baskerville: {
    displayName: 'Baskerville',
    kind: 'serif',
    equivalents: ['Baskerville', 'Libre Baskerville', 'Georgia', 'Times New Roman'],
  },
  minionpro: {
    displayName: 'Minion Pro',
    kind: 'serif',
    equivalents: ['Minion Pro', 'Georgia', 'Times New Roman'],
  },
  myriadpro: {
    displayName: 'Myriad Pro',
    kind: 'sans',
    equivalents: ['Myriad Pro', 'Segoe UI', 'Arial', 'Helvetica'],
  },
  verdana: {
    displayName: 'Verdana',
    kind: 'sans',
    equivalents: ['Verdana', 'DejaVu Sans', 'Geneva', 'Arial'],
  },
  tahoma: {
    displayName: 'Tahoma',
    kind: 'sans',
    equivalents: ['Tahoma', 'DejaVu Sans', 'Arial'],
  },
  trebuchetms: {
    displayName: 'Trebuchet MS',
    kind: 'sans',
    equivalents: ['Trebuchet MS', 'Liberation Sans', 'Arial'],
  },
  segoeui: {
    displayName: 'Segoe UI',
    kind: 'sans',
    equivalents: ['Segoe UI', 'Roboto', 'Inter', 'Arial'],
  },
  consolas: {
    displayName: 'Consolas',
    kind: 'mono',
    equivalents: ['Consolas', 'Liberation Mono', 'Courier New'],
  },
  menlo: {
    displayName: 'Menlo',
    kind: 'mono',
    equivalents: ['Menlo', 'Monaco', 'Liberation Mono', 'Courier New'],
  },
  monaco: {
    displayName: 'Monaco',
    kind: 'mono',
    equivalents: ['Monaco', 'Menlo', 'Liberation Mono', 'Courier New'],
  },
  jetbrainsmono: {
    displayName: 'JetBrains Mono',
    kind: 'mono',
    equivalents: ['JetBrains Mono', 'Liberation Mono', 'Courier New'],
  },
  firacode: {
    displayName: 'Fira Code',
    kind: 'mono',
    equivalents: ['Fira Code', 'Fira Mono', 'Liberation Mono', 'Courier New'],
  },
  dejavusans: {
    displayName: 'DejaVu Sans',
    kind: 'sans',
    equivalents: ['DejaVu Sans', 'Liberation Sans', 'Arial'],
  },
  dejavuserif: {
    displayName: 'DejaVu Serif',
    kind: 'serif',
    equivalents: ['DejaVu Serif', 'Liberation Serif', 'Times New Roman'],
  },
  dejavusansmono: {
    displayName: 'DejaVu Sans Mono',
    kind: 'mono',
    equivalents: ['DejaVu Sans Mono', 'Liberation Mono', 'Courier New'],
  },
  liberationsans: {
    displayName: 'Liberation Sans',
    kind: 'sans',
    equivalents: ['Liberation Sans', 'Arial', 'Helvetica'],
  },
  liberationserif: {
    displayName: 'Liberation Serif',
    kind: 'serif',
    equivalents: ['Liberation Serif', 'Times New Roman', 'Georgia'],
  },
  liberationmono: {
    displayName: 'Liberation Mono',
    kind: 'mono',
    equivalents: ['Liberation Mono', 'Courier New', 'Courier'],
  },
  roboto: {
    displayName: 'Roboto',
    kind: 'sans',
    equivalents: ['Roboto', 'Arial', 'Helvetica'],
  },
  opensans: {
    displayName: 'Open Sans',
    kind: 'sans',
    equivalents: ['Open Sans', 'Segoe UI', 'Arial'],
  },
  lato: {
    displayName: 'Lato',
    kind: 'sans',
    equivalents: ['Lato', 'Arial', 'Helvetica'],
  },
  inter: {
    displayName: 'Inter',
    kind: 'sans',
    equivalents: ['Inter', 'Roboto', 'Arial'],
  },
  notosans: {
    displayName: 'Noto Sans',
    kind: 'sans',
    equivalents: ['Noto Sans', 'Roboto', 'Arial'],
  },
  notoserif: {
    displayName: 'Noto Serif',
    kind: 'serif',
    equivalents: ['Noto Serif', 'Georgia', 'Times New Roman'],
  },
  cmr: {
    displayName: 'Computer Modern Serif',
    kind: 'serif',
    equivalents: ['Latin Modern Roman', 'CMU Serif', 'Times New Roman', 'Georgia'],
  },
  cmbx: {
    displayName: 'Computer Modern Serif',
    kind: 'serif',
    equivalents: ['Latin Modern Roman', 'CMU Serif', 'Times New Roman', 'Georgia'],
  },
  cmti: {
    displayName: 'Computer Modern Serif',
    kind: 'serif',
    equivalents: ['Latin Modern Roman', 'CMU Serif', 'Times New Roman', 'Georgia'],
  },
  cmtt: {
    displayName: 'Computer Modern Mono',
    kind: 'mono',
    equivalents: ['Latin Modern Mono', 'CMU Typewriter Text', 'Courier New'],
  },
  din: {
    displayName: 'DIN',
    kind: 'sans',
    equivalents: ['Bahnschrift', 'DIN Alternate', 'Arial Narrow', 'Roboto', 'Arial'],
  },
  dinpro: {
    displayName: 'DIN Pro',
    kind: 'sans',
    equivalents: ['DIN Pro', 'Bahnschrift', 'DIN Alternate', 'Roboto', 'Arial'],
  },
  ffdin: {
    displayName: 'FF DIN',
    kind: 'sans',
    equivalents: ['Bahnschrift', 'DIN Alternate', 'Arial Narrow', 'Arial'],
  },
  bahnschrift: {
    displayName: 'Bahnschrift',
    kind: 'sans',
    equivalents: ['Bahnschrift', 'DIN Alternate', 'Arial Narrow', 'Arial'],
  },
  robotocondensed: {
    displayName: 'Roboto Condensed',
    kind: 'sans',
    equivalents: ['Roboto Condensed', 'Arial Narrow', 'Liberation Sans Narrow', 'Roboto', 'Arial'],
  },
  helveticacondensed: {
    displayName: 'Helvetica Condensed',
    kind: 'sans',
    equivalents: ['Helvetica Condensed', 'Arial Narrow', 'Liberation Sans Narrow', 'Helvetica'],
  },
  arialcondensed: {
    displayName: 'Arial Condensed',
    kind: 'sans',
    equivalents: ['Arial Narrow', 'Liberation Sans Narrow', 'Arial', 'Helvetica'],
  },
  swis721: {
    displayName: 'Swis721',
    kind: 'sans',
    equivalents: ['Swis721', 'Helvetica', 'Arial', 'Liberation Sans'],
  },
  swis721bt: {
    displayName: 'Swis721 BT',
    kind: 'sans',
    equivalents: ['Swis721 BT', 'Helvetica', 'Arial', 'Liberation Sans'],
  },
  swis721ltbt: {
    displayName: 'Swis721 Lt BT',
    kind: 'sans',
    equivalents: ['Swis721 Lt BT', 'Helvetica', 'Arial', 'Liberation Sans'],
  },
  swis721cnbt: {
    displayName: 'Swis721 Cn BT',
    kind: 'sans',
    equivalents: ['Swis721 Cn BT', 'Arial Narrow', 'Liberation Sans Narrow', 'Helvetica'],
  },
  swis721bdcnbt: {
    displayName: 'Swis721 BdCn BT',
    kind: 'sans',
    equivalents: ['Swis721 BdCn BT', 'Arial Narrow', 'Liberation Sans Narrow', 'Helvetica'],
  },
  eurostile: {
    displayName: 'Eurostile',
    kind: 'sans',
    equivalents: ['Eurostile', 'Microgramma', 'Bahnschrift', 'Arial'],
  },
  franklingothic: {
    displayName: 'Franklin Gothic',
    kind: 'sans',
    equivalents: ['Franklin Gothic Medium', 'Libre Franklin', 'Arial', 'Helvetica'],
  },
  futura: {
    displayName: 'Futura',
    kind: 'sans',
    equivalents: ['Futura', 'Century Gothic', 'Arial', 'Helvetica'],
  },
  centurygothic: {
    displayName: 'Century Gothic',
    kind: 'sans',
    equivalents: ['Century Gothic', 'Futura', 'Arial', 'Helvetica'],
  },
  univers: {
    displayName: 'Univers',
    kind: 'sans',
    equivalents: ['Univers', 'Helvetica', 'Arial', 'Liberation Sans'],
  },
  frutiger: {
    displayName: 'Frutiger',
    kind: 'sans',
    equivalents: ['Frutiger', 'Segoe UI', 'Myriad Pro', 'Arial'],
  },
  gillsans: {
    displayName: 'Gill Sans',
    kind: 'sans',
    equivalents: ['Gill Sans', 'Segoe UI', 'Arial'],
  },
  ubuntu: {
    displayName: 'Ubuntu',
    kind: 'sans',
    equivalents: ['Ubuntu', 'Segoe UI', 'Roboto', 'Arial'],
  },
  sourcesanspro: {
    displayName: 'Source Sans Pro',
    kind: 'sans',
    equivalents: ['Source Sans 3', 'Source Sans Pro', 'Roboto', 'Arial'],
  },
  sourcesans3: {
    displayName: 'Source Sans 3',
    kind: 'sans',
    equivalents: ['Source Sans 3', 'Source Sans Pro', 'Roboto', 'Arial'],
  },
  sourceserifpro: {
    displayName: 'Source Serif Pro',
    kind: 'serif',
    equivalents: ['Source Serif 4', 'Source Serif Pro', 'Georgia', 'Times New Roman'],
  },
  sourcecodepro: {
    displayName: 'Source Code Pro',
    kind: 'mono',
    equivalents: ['Source Code Pro', 'Consolas', 'Liberation Mono', 'Courier New'],
  },
  ocra: {
    displayName: 'OCR-A',
    kind: 'mono',
    equivalents: ['OCR A Extended', 'Consolas', 'Liberation Mono', 'Courier New'],
  },
  ocrb: {
    displayName: 'OCR-B',
    kind: 'mono',
    equivalents: ['OCR B', 'Consolas', 'Liberation Mono', 'Courier New'],
  },
  isocp: {
    displayName: 'ISOCP',
    kind: 'sans',
    equivalents: ['ISOCP', 'ISOCPEUR', 'Isocteur', 'Bahnschrift', 'Arial', 'Helvetica'],
  },
  isocp2: {
    displayName: 'ISOCP2',
    kind: 'sans',
    equivalents: ['ISOCP2', 'ISOCP', 'ISOCPEUR', 'Bahnschrift', 'Arial'],
  },
  isocp3: {
    displayName: 'ISOCP3',
    kind: 'sans',
    equivalents: ['ISOCP3', 'ISOCP', 'ISOCPEUR', 'Bahnschrift', 'Arial'],
  },
  isocpeur: {
    displayName: 'ISOCPEUR',
    kind: 'sans',
    equivalents: ['ISOCPEUR', 'Isocteur', 'Bahnschrift', 'Arial', 'Helvetica'],
  },
  isocteur: {
    displayName: 'Isocteur',
    kind: 'sans',
    equivalents: ['Isocteur', 'ISOCPEUR', 'Bahnschrift', 'Arial'],
  },
  simplex: {
    displayName: 'Simplex',
    kind: 'sans',
    equivalents: ['Simplex', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  romans: {
    displayName: 'RomanS',
    kind: 'sans',
    equivalents: ['RomanS', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  romand: {
    displayName: 'RomanD',
    kind: 'serif',
    equivalents: ['RomanD', 'Times New Roman', 'Liberation Serif', 'Georgia'],
  },
  romant: {
    displayName: 'RomanT',
    kind: 'serif',
    equivalents: ['RomanT', 'Times New Roman', 'Liberation Serif', 'Georgia'],
  },
  romanc: {
    displayName: 'RomanC',
    kind: 'serif',
    equivalents: ['RomanC', 'Times New Roman', 'Liberation Serif', 'Georgia'],
  },
  complex: {
    displayName: 'Complex',
    kind: 'sans',
    equivalents: ['Complex', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  italicc: {
    displayName: 'ItalicC',
    kind: 'serif',
    equivalents: ['ItalicC', 'Times New Roman', 'Georgia'],
  },
  italict: {
    displayName: 'ItalicT',
    kind: 'serif',
    equivalents: ['ItalicT', 'Times New Roman', 'Georgia'],
  },
  monotxt: {
    displayName: 'Monotxt',
    kind: 'mono',
    equivalents: ['Monotxt', 'Courier New', 'Liberation Mono', 'Consolas'],
  },
  technic: {
    displayName: 'Technic',
    kind: 'sans',
    equivalents: ['Technic', 'Bahnschrift', 'Arial', 'Helvetica'],
  },
  txt: {
    displayName: 'TXT',
    kind: 'mono',
    equivalents: ['TXT', 'Courier New', 'Liberation Mono', 'Arial'],
  },
  cityblueprint: {
    displayName: 'CityBlueprint',
    kind: 'sans',
    equivalents: ['CityBlueprint', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  countryblueprint: {
    displayName: 'CountryBlueprint',
    kind: 'sans',
    equivalents: ['CountryBlueprint', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  architxt: {
    displayName: 'Architxt',
    kind: 'sans',
    equivalents: ['Architxt', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  stylus: {
    displayName: 'Stylus BT',
    kind: 'sans',
    equivalents: ['Stylus BT', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  stylusbt: {
    displayName: 'Stylus BT',
    kind: 'sans',
    equivalents: ['Stylus BT', 'Arial Narrow', 'Arial', 'Helvetica'],
  },
  bankgothic: {
    displayName: 'Bank Gothic',
    kind: 'sans',
    equivalents: ['Bank Gothic', 'Eurostile', 'Arial', 'Helvetica'],
  },
  gdt: {
    displayName: 'GDT',
    kind: 'sans',
    equivalents: ['GDT', 'ISOCPEUR', 'Arial', 'Helvetica'],
  },
  amgdt: {
    displayName: 'AMGDT',
    kind: 'sans',
    equivalents: ['AMGDT', 'ISOCPEUR', 'Arial', 'Helvetica'],
  },
  monospace821: {
    displayName: 'Monospace821',
    kind: 'mono',
    equivalents: ['Monospace821', 'Courier New', 'Liberation Mono', 'Consolas'],
  },
};

export interface NormalizedPdfFont {
  rawBaseName: string;
  displayName: string;
  detectedKind: FontFamilyKind | null;
  detectedBold: boolean;
  detectedItalic: boolean;
  equivalentStack: string[];
}

/**
 * Normalizza un nome font PDF/PostScript (es. "BCDFEE+TimesNewRomanPS-BoldItalicMT",
 * "Calibri,Bold", "CMR10", "Arial-BoldMT") estraendo famiglia leggibile, stile e
 * una lista ordinata di font equivalenti per CSS/Canvas.
 */
export function normalizePdfFontName(rawName: string): NormalizedPdfFont {
  const cleanRaw = sanitizeCssFontName(rawName).replace(/^[A-Z]{6}\+/, '').trim();
  if (!cleanRaw) {
    return {
      rawBaseName: '',
      displayName: '',
      detectedKind: null,
      detectedBold: false,
      detectedItalic: false,
      equivalentStack: [],
    };
  }

  const lower = cleanRaw.toLowerCase();
  const detectedBold =
    /(?:bold|black|heavy|semibold|demibold|demi|extrabold|ultrabold|[-_,](?:bd|b)(?:$|[-_,0-9])|cmbx|lmbx)/i.test(
      lower
    );
  const detectedItalic =
    /(?:italic|oblique|slant|[-_,](?:it|obl|i)(?:$|[-_,0-9])|cmti|cmsl)/i.test(lower);

  // Rimuove suffissi di stile PostScript/TrueType separati da '-' o ',' o attaccati a PS*MT,
  // oltre a indici numerici di sottoinsieme generati da plotter CAD (es. "ISOCPEUR,0", "ArialMT_00", "Simplex-01")
  const stripped = cleanRaw
    .replace(/,(?:BoldItalic|Bold|Italic|Oblique|Regular|Medium|SemiBold|DemiBold|Light|Black|Heavy|\d+).*$/i, '')
    .replace(
      /(?:PS)?-(?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Slanted|Regular|Roman|Medium|SemiBold|Semibold|DemiBold|Demi|Light|ExtraLight|Thin|Black|Heavy|Book|Bd|It|Obl)*(?:MT|PS|Std|Pro)?(?:[-_,]\d+)?$/i,
      ''
    )
    .replace(/(?:PS)?MT(?:[-_,]\d+)?$/i, '')
    .replace(/PS(?:[-_,]\d+)?$/i, '')
    .replace(/[-_,]\d{1,3}$/, '')
    .trim();

  // Rimuove eventuale numero dimensione TeX finale (es. CMR10 -> CMR)
  const texPrefix = stripped.replace(/\d+$/, '');
  const compactKey = stripped.toLowerCase().replace(/[^a-z0-9]/g, '');
  const texKey = texPrefix.toLowerCase().replace(/[^a-z0-9]/g, '');

  const mapped = FONT_EQUIVALENTS[compactKey] || FONT_EQUIVALENTS[texKey];
  if (mapped) {
    return {
      rawBaseName: cleanRaw,
      displayName: mapped.displayName,
      detectedKind: mapped.kind,
      detectedBold,
      detectedItalic,
      equivalentStack: mapped.equivalents,
    };
  }

  // Fallback intelligente per font sconosciuti (es. "AcmeCorpSans" -> "Acme Corp Sans")
  const spacedCamel = stripped
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let detectedKind: FontFamilyKind | null = null;
  if (/(?:mono|courier|consola|typewriter|fixed|code|menlo|monaco|inconsolata|monotxt|ocr[- ]?[ab]|cmtt|lmtt)/i.test(lower)) {
    detectedKind = 'mono';
  } else if (
    /(?:serif|times|georgia|garamond|palatino|cambria|caladea|baskerville|bodoni|charter|minion|caslon|didot|century(?!\s*gothic)|antiqua|romand|romant|romanc|italicc|italict|cmr|cmbx|cmti|lmroman)/i.test(
      lower
    )
  ) {
    detectedKind = 'serif';
  } else if (
    /(?:sans|arial|helvetica|calibri|carlito|verdana|tahoma|segoe|roboto|inter|lato|open sans|noto sans|myriad|futura|gill|frutiger|trebuchet|ubuntu|din|bahn|isocp|isocteur|simplex|romans|complex|technic|swis|univers|eurostile|cityblueprint|countryblueprint|architxt|stylus)/i.test(
      lower
    )
  ) {
    detectedKind = 'sans';
  }

  const stack: string[] = [];
  if (spacedCamel) stack.push(spacedCamel);
  if (stripped && stripped !== spacedCamel) stack.push(stripped);
  if (cleanRaw && cleanRaw !== stripped && cleanRaw !== spacedCamel) stack.push(cleanRaw);

  return {
    rawBaseName: cleanRaw,
    displayName: spacedCamel || stripped || cleanRaw,
    detectedKind,
    detectedBold,
    detectedItalic,
    equivalentStack: stack,
  };
}

const glyphSupportCache = new Map<string, boolean>();
const directUnicodeSupportCache = new Map<string, boolean>();
const spaceSupportCache = new Map<string, 'valid' | 'absent' | 'broken'>();
let probeCtx: CanvasRenderingContext2D | null | undefined;
const notdefSignatureCache = new Map<string, string>();

function getProbeContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (probeCtx === undefined) {
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 48;
    probeCtx = c.getContext('2d', { willReadFrequently: true });
  }
  return probeCtx;
}

const pdfFontGlyphMaps = new Map<string, Map<string, string>>();
const fontFaceLoadedListeners = new Set<() => void>();
const pendingFaceLoads = new WeakSet<FontFace>();
let standardFallbackFontsPromise: Promise<boolean> | null = null;

function getLocalStandardFontUrl(filename: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const rawBase = import.meta.env.BASE_URL || '/';
    const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
    const rootUrl = new URL(normalizedBase, window.location.origin);
    return new URL(`pdfjs/standard_fonts/${filename}`, rootUrl).href;
  } catch {
    return `/pdfjs/standard_fonts/${filename}`;
  }
}

async function ensureStandardWebFallbackFonts(): Promise<boolean> {
  if (typeof document === 'undefined' || !('fonts' in document) || typeof FontFace === 'undefined') {
    return false;
  }
  if (!standardFallbackFontsPromise) {
    standardFallbackFontsPromise = (async () => {
      const variants: Array<{ file: string; weight: string; style: string }> = [
        { file: 'LiberationSans-Regular.ttf', weight: '400', style: 'normal' },
        { file: 'LiberationSans-Bold.ttf', weight: '700', style: 'normal' },
        { file: 'LiberationSans-Italic.ttf', weight: '400', style: 'italic' },
        { file: 'LiberationSans-BoldItalic.ttf', weight: '700', style: 'italic' },
      ];
      let loadedAny = false;
      const tasks = variants.map(async ({ file, weight, style }) => {
        for (const existing of document.fonts) {
          const fam = existing.family.replace(/^["']|["']$/g, '').trim().toLowerCase();
          if (
            fam === 'liberation sans' &&
            parseFaceWeight(existing.weight) === Number(weight) &&
            isFaceItalic(existing.style) === (style === 'italic') &&
            existing.status === 'loaded'
          ) {
            return;
          }
        }
        const url = getLocalStandardFontUrl(file);
        if (!url) return;
        try {
          const face = new FontFace('Liberation Sans', `url("${url}")`, { weight, style });
          document.fonts.add(face);
          await face.load();
          loadedAny = true;
        } catch {
          // Non-fatal fallback to system sans-serif
        }
      });
      await Promise.all(tasks);
      if (loadedAny) {
        notifyFontFaceLoaded();
      }
      return loadedAny;
    })();
  }
  return standardFallbackFontsPromise;
}

export function subscribeFontFaceLoaded(listener: () => void): () => void {
  fontFaceLoadedListeners.add(listener);
  return () => {
    fontFaceLoadedListeners.delete(listener);
  };
}

function notifyFontFaceLoaded(): void {
  for (const listener of fontFaceLoadedListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

function parseFaceWeight(weight: string | undefined): number {
  const w = String(weight || '').toLowerCase().trim();
  if (!w || w === 'normal' || w === 'auto') return 400;
  if (w === 'bold') return 700;
  const num = parseInt(w, 10);
  return Number.isFinite(num) && num > 0 ? num : 400;
}

function isFaceItalic(style: string | undefined): boolean {
  const s = String(style || '').toLowerCase().trim();
  return s === 'italic' || s.startsWith('oblique');
}

function getMatchingFontFace(
  fontName: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): FontFace | null {
  if (typeof document === 'undefined' || !('fonts' in document)) return null;
  const clean = sanitizeCssFontName(fontName);
  if (!clean) return null;

  let best: FontFace | null = null;
  let bestScore = -Infinity;

  for (const face of document.fonts) {
    const faceFamily = face.family.replace(/^["']|["']$/g, '').trim();
    if (faceFamily !== clean) continue;

    let score =
      face.status === 'loaded'
        ? 100
        : face.status === 'loading'
          ? 50
          : face.status === 'unloaded'
            ? 20
            : -1000;

    if (weightHint !== undefined) {
      score += 45 - Math.abs(parseFaceWeight(face.weight) - weightHint) / 25;
    }
    if (styleHint !== undefined) {
      score += isFaceItalic(face.style) === (styleHint === 'italic') ? 70 : 0;
    }

    if (score > bestScore) {
      bestScore = score;
      best = face;
    }
  }
  return best;
}

export function isFontLoadedInDocument(
  fontName: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): boolean {
  const face = getMatchingFontFace(fontName, weightHint, styleHint);
  if (!face) return false;
  if ((face.status === 'unloaded' || face.status === 'loading') && !pendingFaceLoads.has(face)) {
    pendingFaceLoads.add(face);
    void face
      .load()
      .then(() => {
        notifyFontFaceLoaded();
      })
      .catch(() => {});
  }
  return face.status === 'loaded';
}

const siblingPdfFontsRegistry = new Map<string, Set<string>>();
const siblingFamilyKeysMap = new Map<string, Set<string>>();
const pdfFontBinaries = new Map<string, Uint8Array>();
const siblingPdfFontBinaries = new Map<string, string[]>();
const binaryFamilyKeysMap = new Map<string, Set<string>>();

export function clearRegisteredPdfFonts(): void {
  siblingPdfFontsRegistry.clear();
  siblingFamilyKeysMap.clear();
  pdfFontBinaries.clear();
  siblingPdfFontBinaries.clear();
  binaryFamilyKeysMap.clear();
  pdfFontGlyphMaps.clear();
  glyphSupportCache.clear();
  directUnicodeSupportCache.clear();
  spaceSupportCache.clear();
  notdefSignatureCache.clear();
}

function getPdfDocFontPrefix(fontName: string | undefined): string | null {
  if (!fontName) return null;
  const clean = sanitizeCssFontName(fontName);
  const match = clean.match(/^(g_d\d+_)/);
  return match ? match[1] : null;
}

function getBlockPdfDocPrefix(block: TextBlock): string | null {
  return (
    getPdfDocFontPrefix(block.pdfLoadedName) ??
    getPdfDocFontPrefix(block.pdfFontName) ??
    getPdfDocFontPrefix(block.pdfSystemLoadedName)
  );
}

function matchesBlockDocPrefix(candidateName: string, blockDocPrefix: string | null): boolean {
  if (!blockDocPrefix) return true;
  const candPrefix = getPdfDocFontPrefix(candidateName);
  return !candPrefix || candPrefix === blockDocPrefix;
}

function getBinaryBucketKeys(
  baseName: string | undefined,
  weight?: number,
  style?: 'normal' | 'italic',
  isBold?: boolean,
  isItalic?: boolean
): { family: string; keys: string[]; style: 'normal' | 'italic' } {
  if (!baseName) return { family: '', keys: [], style: 'normal' };
  const norm = normalizePdfFontName(baseName);
  const fam = (norm.displayName || baseName).toLowerCase();
  if (!fam) return { family: '', keys: [], style: 'normal' };
  const effStyle: 'normal' | 'italic' =
    style ?? (isItalic || norm.detectedItalic ? 'italic' : 'normal');
  const effBold = Boolean(isBold || norm.detectedBold || (weight !== undefined && weight >= 600));
  const weights = new Set<number>([effBold ? 700 : 400]);
  if (weight !== undefined && Number.isFinite(weight) && weight > 0) {
    weights.add(weight >= 800 ? 900 : weight >= 600 ? 700 : 400);
  }
  return {
    family: fam,
    style: effStyle,
    keys: Array.from(weights).map((w) => `${fam}::${w}::${effStyle}`),
  };
}

export function registerPdfFontBinary(
  fontNames: Array<string | undefined>,
  data: Uint8Array | null | undefined,
  meta?: {
    baseName?: string;
    weight?: number;
    style?: 'normal' | 'italic';
    isBold?: boolean;
    isItalic?: boolean;
  }
): void {
  if (!data || data.byteLength < 64) return;
  const cleanNames = Array.from(
    new Set(
      fontNames
        .map((n) => (n ? sanitizeCssFontName(n) : ''))
        .filter((n) => n.length > 0)
    )
  );
  if (cleanNames.length === 0) return;

  let sharedCopy: Uint8Array | null = null;
  let canonicalKey: string | null = null;

  for (const name of cleanNames) {
    const existing = pdfFontBinaries.get(name);
    if (!existing) {
      if (!sharedCopy) {
        sharedCopy = new Uint8Array(data);
      }
      pdfFontBinaries.set(name, sharedCopy);
      if (!canonicalKey) {
        canonicalKey = name;
      }
    } else if (!canonicalKey && existing.byteLength === data.byteLength) {
      canonicalKey = name;
    }
  }

  const bucketInfo = getBinaryBucketKeys(
    meta?.baseName,
    meta?.weight,
    meta?.style,
    meta?.isBold,
    meta?.isItalic
  );
  if (bucketInfo.keys.length > 0) {
    const siblingKey = canonicalKey ?? cleanNames[0];
    let famKeys = binaryFamilyKeysMap.get(bucketInfo.family);
    if (!famKeys) {
      famKeys = new Set<string>();
      binaryFamilyKeysMap.set(bucketInfo.family, famKeys);
    }
    for (const bKey of bucketInfo.keys) {
      famKeys.add(bKey);
      let list = siblingPdfFontBinaries.get(bKey);
      if (!list) {
        list = [];
        siblingPdfFontBinaries.set(bKey, list);
      }
      if (!list.includes(siblingKey)) {
        list.push(siblingKey);
      }
    }
  }
}

export function getPdfFontBinary(fontName: string | undefined): Uint8Array | undefined {
  if (!fontName) return undefined;
  return pdfFontBinaries.get(sanitizeCssFontName(fontName));
}

export interface EmbeddedFontBinaryCandidate {
  fontKey: string;
  bytes: Uint8Array;
  isPrimary: boolean;
}

export function getCandidateEmbeddedFontBinaries(
  block: TextBlock
): EmbeddedFontBinaryCandidate[] {
  if (block.useOriginalFont === false) return [];

  const styleDiffersFromOriginal =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);

  const rawBase = block.pdfBaseFontName || block.originalFontLabel;
  const candidates: EmbeddedFontBinaryCandidate[] = [];
  const seenKeys = new Set<string>();
  const seenBuffers = new Set<Uint8Array>();

  const pushKey = (rawKey: string | undefined, isPrimary: boolean) => {
    if (!rawKey) return;
    const clean = sanitizeCssFontName(rawKey);
    if (!clean || seenKeys.has(clean)) return;
    const bytes = pdfFontBinaries.get(clean);
    if (!bytes || seenBuffers.has(bytes)) return;
    seenKeys.add(clean);
    seenBuffers.add(bytes);
    candidates.push({ fontKey: clean, bytes, isPrimary });
  };

  const blockDocPrefix = getBlockPdfDocPrefix(block);

  if (!styleDiffersFromOriginal) {
    pushKey(block.pdfFontName, true);
    pushKey(block.pdfLoadedName, true);
    pushKey(block.pdfSystemLoadedName, true);

    if (rawBase) {
      const bucketInfo = getBinaryBucketKeys(
        rawBase,
        block.pdfCssWeight,
        block.pdfCssStyle,
        block.isBold,
        block.isItalic
      );
      for (const bKey of bucketInfo.keys) {
        const list = siblingPdfFontBinaries.get(bKey);
        if (!list) continue;
        for (const sibKey of list) {
          if (matchesBlockDocPrefix(sibKey, blockDocPrefix)) {
            pushKey(sibKey, false);
          }
        }
      }
      // Fallback rilassato su altri subset della stessa identica famiglia font nello stesso documento
      const allFamKeys = binaryFamilyKeysMap.get(bucketInfo.family);
      if (allFamKeys) {
        const sameStyleKeys: string[] = [];
        const otherStyleKeys: string[] = [];
        for (const fk of allFamKeys) {
          if (bucketInfo.keys.includes(fk)) continue;
          if (fk.endsWith(`::${bucketInfo.style}`)) {
            sameStyleKeys.push(fk);
          } else {
            otherStyleKeys.push(fk);
          }
        }
        for (const fk of [...sameStyleKeys, ...otherStyleKeys]) {
          const list = siblingPdfFontBinaries.get(fk);
          if (!list) continue;
          for (const sibKey of list) {
            if (matchesBlockDocPrefix(sibKey, blockDocPrefix)) {
              pushKey(sibKey, false);
            }
          }
        }
      }
    }
    return candidates;
  }

  // Se l'utente ha cambiato Bold/Italic manualmente, usa un font incorporato fratello SOLO se
  // possiede davvero il nuovo peso/stile richiesto nello stesso documento; altrimenti delega al fallback compatibile.
  if (rawBase) {
    const targetWeight = block.isBold ? 700 : 400;
    const targetStyle: 'normal' | 'italic' = block.isItalic ? 'italic' : 'normal';
    const norm = normalizePdfFontName(rawBase);
    const fam = (norm.displayName || rawBase).toLowerCase();
    const list = siblingPdfFontBinaries.get(`${fam}::${targetWeight}::${targetStyle}`);
    if (list) {
      for (const sibKey of list) {
        if (matchesBlockDocPrefix(sibKey, blockDocPrefix)) {
          pushKey(sibKey, true);
        }
      }
    }
  }

  return candidates;
}

export function getEffectiveFontFamilyKind(block: TextBlock): FontFamilyKind {
  if (block.useOriginalFont === false) {
    return block.fontFamily;
  }
  const rawName = block.pdfBaseFontName || block.originalFontLabel || '';
  const norm = normalizePdfFontName(rawName);
  return norm.detectedKind ?? block.fontFamily;
}

export function registerPdfFontGlyphMap(
  fontName: string | undefined,
  unicode: string,
  fontChar: string
): void {
  if (!fontName || !unicode || !fontChar) return;
  // Non rimappare mai spazi o caratteri di spaziatura su glifi PUA interni
  if (/^\s+$/.test(unicode)) return;
  const cleanName = sanitizeCssFontName(fontName);
  if (!cleanName) return;

  let map = pdfFontGlyphMaps.get(cleanName);
  if (!map) {
    map = new Map<string, string>();
    pdfFontGlyphMaps.set(cleanName, map);
  }
  if (!map.has(unicode)) {
    map.set(unicode, fontChar);
  }
  const nfc = unicode.normalize('NFC');
  if (nfc && !map.has(nfc)) {
    map.set(nfc, fontChar);
  }
}

export function getPdfFontGlyphMap(fontName: string | undefined): Map<string, string> | undefined {
  if (!fontName) return undefined;
  return pdfFontGlyphMaps.get(sanitizeCssFontName(fontName));
}

export function registerDocumentPdfFontFamily(
  baseName: string | undefined,
  weight: number,
  style: 'normal' | 'italic',
  loadedFontName: string | undefined
): void {
  if (!baseName || !loadedFontName) return;
  const norm = normalizePdfFontName(baseName);
  const famName = (norm.displayName || baseName).toLowerCase();
  const familyKey = `${famName}::${weight}::${style}`;
  let set = siblingPdfFontsRegistry.get(familyKey);
  if (!set) {
    set = new Set<string>();
    siblingPdfFontsRegistry.set(familyKey, set);
  }
  set.add(sanitizeCssFontName(loadedFontName));

  let keySet = siblingFamilyKeysMap.get(famName);
  if (!keySet) {
    keySet = new Set<string>();
    siblingFamilyKeysMap.set(famName, keySet);
  }
  keySet.add(familyKey);
}

function getSiblingPdfFontNames(block: TextBlock): string[] {
  const rawBase = block.pdfBaseFontName || block.originalFontLabel;
  if (!rawBase) return [];
  const norm = normalizePdfFontName(rawBase);
  const familyName = (norm.displayName || rawBase).toLowerCase();
  const weights = new Set<number>([
    block.pdfCssWeight ?? (block.isBold ? 700 : 400),
    block.isBold ? 700 : 400,
    400,
  ]);
  const style = block.pdfCssStyle ?? (block.isItalic ? 'italic' : 'normal');
  const exclude = new Set<string>(
    [block.pdfFontName, block.pdfLoadedName, block.pdfSystemLoadedName]
      .filter((v): v is string => Boolean(v))
      .map((v) => sanitizeCssFontName(v))
  );

  const blockDocPrefix = getBlockPdfDocPrefix(block);
  const result: string[] = [];
  const seen = new Set<string>();
  const pushFromKey = (key: string) => {
    const set = siblingPdfFontsRegistry.get(key);
    if (!set) return;
    for (const name of set) {
      if (name && !exclude.has(name) && !seen.has(name) && matchesBlockDocPrefix(name, blockDocPrefix)) {
        seen.add(name);
        result.push(name);
      }
    }
  };

  const exactKeys: string[] = [];
  for (const w of weights) {
    const key = `${familyName}::${w}::${style}`;
    exactKeys.push(key);
    pushFromKey(key);
  }

  // Fallback su altri subset della stessa famiglia font (solo se lo stile non è stato cambiato manualmente)
  const styleDiffers =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);
  if (!styleDiffers) {
    const allFamKeys = siblingFamilyKeysMap.get(familyName);
    if (allFamKeys) {
      for (const fk of allFamKeys) {
        if (!exactKeys.includes(fk) && fk.endsWith(`::${style}`)) {
          pushFromKey(fk);
        }
      }
      for (const fk of allFamKeys) {
        if (!exactKeys.includes(fk) && !fk.endsWith(`::${style}`)) {
          pushFromKey(fk);
        }
      }
    }
  }

  return result;
}

/**
 * Attende il caricamento in memoria di tutti i FontFace incorporati da PDF.js
 * associati ai blocchi della pagina (fondamentale in esportazione per pagine non ancora mostrate).
 * Restituisce true se almeno un nuovo FontFace è stato appena caricato.
 */
export async function ensureBlockFontsLoaded(blocks: TextBlock[]): Promise<boolean> {
  if (typeof document === 'undefined' || !('fonts' in document)) return false;
  const standardPromise = ensureStandardWebFallbackFonts();
  const targetNames = new Set<string>();
  for (const b of blocks) {
    if (b.pdfFontName) targetNames.add(sanitizeCssFontName(b.pdfFontName));
    if (b.pdfLoadedName) targetNames.add(sanitizeCssFontName(b.pdfLoadedName));
    if (b.pdfSystemLoadedName) targetNames.add(sanitizeCssFontName(b.pdfSystemLoadedName));
    for (const sib of getSiblingPdfFontNames(b)) {
      targetNames.add(sib);
    }
  }

  const promises: Promise<FontFace>[] = [];
  if (targetNames.size > 0) {
    for (const face of document.fonts) {
      const faceFamily = face.family.replace(/^["']|["']$/g, '').trim();
      if (targetNames.has(faceFamily) && (face.status === 'unloaded' || face.status === 'loading')) {
        promises.push(face.load().catch(() => face));
      }
    }
  }
  const [stdLoaded] = await Promise.all([
    standardPromise,
    promises.length > 0 ? Promise.all(promises) : Promise.resolve([]),
  ]);
  if (promises.length > 0 || stdLoaded) {
    if (promises.length > 0) {
      notifyFontFaceLoaded();
    }
    return true;
  }
  return false;
}

function measureWithFont(
  ctx: CanvasRenderingContext2D,
  cssFont: string,
  ch: string
): {
  inkPixels: number;
  signature: string;
  width: number;
} {
  ctx.clearRect(0, 0, 48, 48);
  ctx.font = cssFont;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000000';
  const metrics = ctx.measureText(ch);
  ctx.fillText(ch, 6, 32);

  const data = ctx.getImageData(0, 0, 48, 48).data;
  let inkPixels = 0;
  let hash = 0;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a > 4) {
      inkPixels++;
      hash = (hash * 31 + ((i >> 2) ^ a)) | 0;
    }
  }
  return {
    inkPixels,
    signature: `${inkPixels}:${hash}`,
    width: metrics.width,
  };
}

function probeLoadedFontSpace(
  fontName: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): 'valid' | 'absent' | 'broken' {
  if (!isFontLoadedInDocument(fontName, weightHint, styleHint)) return 'absent';

  const ctx = getProbeContext();
  if (!ctx) return 'valid';

  const clean = sanitizeCssFontName(fontName);
  const face = getMatchingFontFace(clean, weightHint, styleHint);
  const faceStyle = face?.style && face.style !== 'auto' ? face.style : (styleHint ?? 'normal');
  const faceWeight =
    face?.weight && face.weight !== 'auto'
      ? face.weight
      : weightHint !== undefined
        ? String(weightHint)
        : 'normal';

  const cacheKey = `${clean}::${faceStyle}::${faceWeight}`;
  const cached = spaceSupportCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const monoProbe = measureWithFont(ctx, `${faceStyle} ${faceWeight} 22px "${clean}", monospace`, ' ');
  const serifProbe = measureWithFont(ctx, `${faceStyle} ${faceWeight} 22px "${clean}", serif`, ' ');

  let result: 'valid' | 'absent' | 'broken';
  if (monoProbe.inkPixels > 0 || serifProbe.inkPixels > 0) {
    // Space renders visible pixels (e.g. .notdef box)
    result = 'broken';
  } else if (Math.abs(monoProbe.width - serifProbe.width) <= 0.25) {
    // Embedded font explicitly provides the space glyph; validate non-zero normal advance
    result = monoProbe.width >= 2.2 && monoProbe.width <= 26 ? 'valid' : 'broken';
  } else {
    // Subset font lacks U+0020 in cmap; CSS falls back automatically, Canvas needs explicit space font
    result = 'absent';
  }

  spaceSupportCache.set(cacheKey, result);
  return result;
}

export function canLoadedFontRenderSpace(
  fontName: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): boolean {
  return probeLoadedFontSpace(fontName, weightHint, styleHint) === 'valid';
}

function canLoadedFontRenderUnicodeDirect(
  fontName: string,
  ch: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): boolean {
  if (/^\s+$/.test(ch)) return canLoadedFontRenderSpace(fontName, weightHint, styleHint);
  if (!isFontLoadedInDocument(fontName, weightHint, styleHint)) return false;

  const ctx = getProbeContext();
  if (!ctx) return false;

  const clean = sanitizeCssFontName(fontName);
  const face = getMatchingFontFace(clean, weightHint, styleHint);
  const faceStyle = face?.style && face.style !== 'auto' ? face.style : (styleHint ?? 'normal');
  const faceWeight =
    face?.weight && face.weight !== 'auto'
      ? face.weight
      : weightHint !== undefined
        ? String(weightHint)
        : 'normal';

  const cacheKey = `${clean}::${faceStyle}::${faceWeight}::${ch}`;
  const cached = directUnicodeSupportCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let notdefSig = notdefSignatureCache.get(`${clean}::${faceStyle}::${faceWeight}`);
  if (notdefSig === undefined) {
    notdefSig = measureWithFont(
      ctx,
      `${faceStyle} ${faceWeight} 22px "${clean}", monospace`,
      '\uFFFF'
    ).signature;
    notdefSignatureCache.set(`${clean}::${faceStyle}::${faceWeight}`, notdefSig);
  }

  const monoProbe = measureWithFont(ctx, `${faceStyle} ${faceWeight} 22px "${clean}", monospace`, ch);
  const serifProbe = measureWithFont(ctx, `${faceStyle} ${faceWeight} 22px "${clean}", serif`, ch);

  const ok =
    monoProbe.signature === serifProbe.signature &&
    monoProbe.inkPixels > 0 &&
    monoProbe.width > 0.2 &&
    monoProbe.signature !== notdefSig;

  directUnicodeSupportCache.set(cacheKey, ok);
  return ok;
}

/**
 * Verifica se il FontFace incorporato da PDF.js contiene un glifo visibile valido
 * per il carattere o sequenza `ch` (eventualmente tradotto nel codice PUA del subset).
 */
export function canLoadedFontRenderChar(
  fontName: string,
  ch: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): boolean {
  if (/^\s+$/.test(ch)) {
    return canLoadedFontRenderSpace(fontName, weightHint, styleHint);
  }
  if (!isFontLoadedInDocument(fontName, weightHint, styleHint)) return false;

  const ctx = getProbeContext();
  if (!ctx) return false;

  const clean = sanitizeCssFontName(fontName);
  const face = getMatchingFontFace(clean, weightHint, styleHint);
  const faceStyle = face?.style && face.style !== 'auto' ? face.style : (styleHint ?? 'normal');
  const faceWeight =
    face?.weight && face.weight !== 'auto'
      ? face.weight
      : weightHint !== undefined
        ? String(weightHint)
        : 'normal';

  const glyphMap = getPdfFontGlyphMap(clean);
  const mappedChar = glyphMap?.get(ch) ?? glyphMap?.get(ch.normalize('NFC')) ?? ch;

  const cacheKey = `${clean}::${faceStyle}::${faceWeight}::${ch}::${mappedChar}`;
  const cached = glyphSupportCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let notdefSig = notdefSignatureCache.get(`${clean}::${faceStyle}::${faceWeight}`);
  if (notdefSig === undefined) {
    notdefSig = measureWithFont(
      ctx,
      `${faceStyle} ${faceWeight} 22px "${clean}", monospace`,
      '\uFFFF'
    ).signature;
    notdefSignatureCache.set(`${clean}::${faceStyle}::${faceWeight}`, notdefSig);
  }

  const monoProbe = measureWithFont(
    ctx,
    `${faceStyle} ${faceWeight} 22px "${clean}", monospace`,
    mappedChar
  );
  const serifProbe = measureWithFont(
    ctx,
    `${faceStyle} ${faceWeight} 22px "${clean}", serif`,
    mappedChar
  );

  const renderedByEmbeddedFont = monoProbe.signature === serifProbe.signature;
  const hasVisibleInk = monoProbe.inkPixels > 0 && monoProbe.width > 0.2;
  const notMissingGlyph = monoProbe.signature !== notdefSig;

  const ok = renderedByEmbeddedFont && hasVisibleInk && notMissingGlyph;
  glyphSupportCache.set(cacheKey, ok);
  return ok;
}

function getCandidatePrimaryFontNames(block: TextBlock): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const raw of [block.pdfFontName, block.pdfLoadedName, block.pdfSystemLoadedName]) {
    const clean = raw ? sanitizeCssFontName(raw) : '';
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      candidates.push(clean);
    }
  }
  return candidates;
}

function buildFallbackFontStack(
  block: TextBlock,
  styleDiffersFromOriginal = false
): {
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
} {
  const rawName = block.pdfBaseFontName || block.originalFontLabel || '';
  const norm = normalizePdfFontName(rawName);
  const effectiveKind = norm.detectedKind ?? block.fontFamily;
  const genericFallback = fallbackStack(effectiveKind);

  // Quando PDF.js usa un system FontFace non incorporato, rispetta esattamente peso e stile CSS di PDF.js
  const systemLoadedReady =
    Boolean(block.pdfSystemLoadedName) &&
    isFontLoadedInDocument(block.pdfSystemLoadedName!, block.pdfCssWeight, block.pdfCssStyle);
  if (block.pdfSystemCss && (systemLoadedReady || !block.hasEmbeddedFontFace)) {
    const sysWeight = !styleDiffersFromOriginal
      ? (block.pdfCssWeight ?? (block.isBold ? 700 : 400))
      : (block.isBold ? 700 : 400);
    const sysStyle: 'normal' | 'italic' = !styleDiffersFromOriginal
      ? (block.pdfCssStyle ?? (block.isItalic ? 'italic' : 'normal'))
      : (block.isItalic ? 'italic' : 'normal');
    return {
      fontFamily: `${block.pdfSystemCss}, ${genericFallback}`,
      fontWeight: sysWeight,
      fontStyle: sysStyle,
    };
  }

  // Nei font di sistema/fallback generici (Helvetica, Times New Roman, ecc.) i pesi bold/italic
  // NON sono "cotti" nel nome famiglia, quindi occorre sempre applicare >=600/700 e italic quando attivi,
  // preservando fedelmente eventuali pesi intermedi (500, 600, 800, 900) rilevati sul PDF o via OCR.
  const preserveOriginalCss = block.useOriginalFont !== false && !styleDiffersFromOriginal;
  const fontWeight = preserveOriginalCss && block.pdfCssWeight !== undefined
    ? block.isBold
      ? (block.pdfCssWeight >= 600 ? block.pdfCssWeight : 700)
      : block.pdfCssWeight
    : block.isBold
      ? 700
      : 400;
  const fontStyle: 'normal' | 'italic' = preserveOriginalCss && block.pdfCssStyle !== undefined
    ? block.pdfCssStyle
    : block.isItalic
      ? 'italic'
      : 'normal';

  if (!styleDiffersFromOriginal && block.pdfLoadedName && block.pdfFallbackName) {
    const cleanLoaded = sanitizeCssFontName(block.pdfLoadedName);
    const cleanFb = sanitizeCssFontName(block.pdfFallbackName);
    if (cleanLoaded && cleanFb && isFontLoadedInDocument(cleanLoaded, fontWeight, fontStyle)) {
      return {
        fontFamily: `"${cleanLoaded}", ${cleanFb}`,
        fontWeight: block.pdfCssWeight ?? (block.isBold ? 700 : 400),
        fontStyle: block.pdfCssStyle ?? (block.isItalic ? 'italic' : 'normal'),
      };
    }
  }

  const seen = new Set<string>();
  const parts: string[] = [];
  const pushUnique = (name: string) => {
    const clean = sanitizeCssFontName(name);
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    parts.push(`"${clean}"`);
  };

  for (const eq of norm.equivalentStack) {
    pushUnique(eq);
  }
  if (block.originalFontLabel) {
    pushUnique(block.originalFontLabel);
  }
  parts.push(genericFallback);

  return {
    fontFamily: parts.join(', '),
    fontWeight,
    fontStyle,
  };
}

function getEmbeddedCssModifiers(
  fontName: string,
  block: TextBlock,
  styleDiffersFromOriginal: boolean
): { fontWeight: number; fontStyle: 'normal' | 'italic' } {
  const face = getMatchingFontFace(fontName, block.pdfCssWeight, block.pdfCssStyle);
  // PDF.js disegna sui FontFace incorporati passando esplicitamente bold/900/italic a ctx.font
  // in base a fontObj.black / fontObj.bold / fontObj.italic. Usiamo gli stessi identici valori
  // quando lo stile non è stato cambiato manualmente dall'utente.
  let fontWeight = styleDiffersFromOriginal
    ? (block.isBold ? 700 : 400)
    : (block.pdfCssWeight ?? (block.isBold && !block.originalIsBold ? 700 : 400));
  let fontStyle: 'normal' | 'italic' = styleDiffersFromOriginal
    ? (block.isItalic ? 'italic' : 'normal')
    : (block.pdfCssStyle ?? (block.isItalic && !block.originalIsItalic ? 'italic' : 'normal'));

  if (face && !styleDiffersFromOriginal && block.pdfCssWeight === undefined) {
    const fw = String(face.weight || '').toLowerCase();
    if (fw === 'bold' || fw === '700' || fw === '800' || fw === '900') {
      fontWeight = Number(fw) || 700;
    }
    const fs = String(face.style || '').toLowerCase().trim();
    if (fs === 'italic' || fs.startsWith('oblique')) {
      fontStyle = 'italic';
    }
  }
  return { fontWeight, fontStyle };
}

function isFontSafeForDirectCssTextarea(
  fontName: string,
  sampleText: string,
  weightHint?: number,
  styleHint?: 'normal' | 'italic'
): boolean {
  if (!isFontLoadedInDocument(fontName, weightHint, styleHint)) return false;
  if (probeLoadedFontSpace(fontName, weightHint, styleHint) === 'broken') {
    return false;
  }
  const nonWsChars = Array.from(sampleText).filter((ch) => !/\s/.test(ch));
  if (nonWsChars.length === 0) return true;
  const probeSample = nonWsChars.slice(0, 18);
  let directOk = 0;
  for (const ch of probeSample) {
    if (canLoadedFontRenderUnicodeDirect(fontName, ch, weightHint, styleHint)) {
      directOk++;
    }
  }
  // Se il subset usa codifica PUA interna (es. < 45% dei caratteri diretti a codepoint Unicode),
  // usare il FontFace PUA grezzo nella <textarea> causerebbe font misti o spazi sfalsati;
  // la <textarea> usa lo stack equivalente calibrato mentre Canvas/PDF mantengono i glifi PUA originali.
  return directOk / probeSample.length >= 0.45;
}

/**
 * Risolve font-family, font-weight e font-style CSS/Canvas per l'editing inline (<textarea>),
 * mantenendo il FontFace originale del PDF o la specifica esatta usata da PDF.js.
 */
export function resolveBlockCssFont(block: TextBlock): {
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
} {
  if (
    block.useOriginalFont !== false &&
    (block.pdfFontName || block.pdfLoadedName || block.pdfSystemLoadedName || block.originalFontLabel || block.pdfBaseFontName)
  ) {
    const styleDiffersFromOriginal =
      (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
      (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);

    const fb = buildFallbackFontStack(block, styleDiffersFromOriginal);
    const sampleText = block.originalText || block.text || '';
    const loadedPrimary = getCandidatePrimaryFontNames(block).find((name) =>
      isFontLoadedInDocument(name, block.pdfCssWeight, block.pdfCssStyle)
    );

    // Se l'utente ha rimosso manualmente bold/italic da un font i cui glifi nativi erano già bold/italic,
    // passiamo al fallback per rendere effettivo il cambio di stile; in tutti gli altri casi manteniamo il FontFace originale.
    const unboldedIntrinsicBold =
      styleDiffersFromOriginal &&
      Boolean(block.originalIsBold) &&
      !block.isBold &&
      (block.pdfCssWeight ?? 400) < 600;
    const unitalicizedIntrinsicItalic =
      styleDiffersFromOriginal &&
      Boolean(block.originalIsItalic) &&
      !block.isItalic &&
      (block.pdfCssStyle ?? 'normal') === 'normal';

    if (loadedPrimary && !unboldedIntrinsicBold && !unitalicizedIntrinsicItalic) {
      const mods = getEmbeddedCssModifiers(loadedPrimary, block, styleDiffersFromOriginal);
      const safeSiblings = getSiblingPdfFontNames(block).filter((s) => {
        if (s === loadedPrimary) return false;
        const sibMods = getEmbeddedCssModifiers(s, block, styleDiffersFromOriginal);
        return isFontSafeForDirectCssTextarea(s, sampleText, sibMods.fontWeight, sibMods.fontStyle);
      });
      if (isFontSafeForDirectCssTextarea(loadedPrimary, sampleText, mods.fontWeight, mods.fontStyle)) {
        const stackParts = [`"${loadedPrimary}"`, ...safeSiblings.map((s) => `"${s}"`), fb.fontFamily];
        return {
          fontFamily: stackParts.join(', '),
          fontWeight: mods.fontWeight,
          fontStyle: mods.fontStyle,
        };
      }
      if (safeSiblings.length > 0) {
        const sibMods = getEmbeddedCssModifiers(safeSiblings[0], block, styleDiffersFromOriginal);
        const stackParts = [...safeSiblings.map((s) => `"${s}"`), fb.fontFamily];
        return {
          fontFamily: stackParts.join(', '),
          fontWeight: sibMods.fontWeight,
          fontStyle: sibMods.fontStyle,
        };
      }
    }

    return fb;
  }

  const styleDiffersFromOriginal =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);
  const preserveOriginalCss = block.useOriginalFont !== false && !styleDiffersFromOriginal;
  const fallbackWeight = preserveOriginalCss && block.pdfCssWeight !== undefined
    ? block.isBold
      ? (block.pdfCssWeight >= 600 ? block.pdfCssWeight : 700)
      : block.pdfCssWeight
    : block.isBold
      ? 700
      : 400;
  const fallbackStyle: 'normal' | 'italic' = preserveOriginalCss && block.pdfCssStyle !== undefined
    ? block.pdfCssStyle
    : block.isItalic
      ? 'italic'
      : 'normal';

  return {
    fontFamily: fallbackStack(block.fontFamily),
    fontWeight: fallbackWeight,
    fontStyle: fallbackStyle,
  };
}

export interface FontTextRun {
  text: string;
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  usesEmbeddedFont?: boolean;
}

/**
 * Suddivide una riga in run omogenei per mantenere il FontFace originale del PDF
 * su tutti i caratteri supportati dal subset incorporato (o da subset fratelli dello stesso font),
 * traducendo eventuali glifi PUA dei subset TrueType/OpenType e ricorrendo allo stack
 * equivalente solo per glifi effettivamente assenti nel PDF.
 */
export function splitTextLineIntoFontRuns(block: TextBlock, lineText: string): FontTextRun[] {
  if (!lineText) return [];

  const styleDiffersFromOriginal =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);

  const wantsOriginal = block.useOriginalFont !== false;
  const unboldedIntrinsicBold =
    styleDiffersFromOriginal &&
    Boolean(block.originalIsBold) &&
    !block.isBold &&
    (block.pdfCssWeight ?? 400) < 600;
  const unitalicizedIntrinsicItalic =
    styleDiffersFromOriginal &&
    Boolean(block.originalIsItalic) &&
    !block.isItalic &&
    (block.pdfCssStyle ?? 'normal') === 'normal';

  const candidatePrimaries = wantsOriginal && !unboldedIntrinsicBold && !unitalicizedIntrinsicItalic
    ? getCandidatePrimaryFontNames(block).filter((name) =>
        isFontLoadedInDocument(name, block.pdfCssWeight, block.pdfCssStyle)
      )
    : [];

  const fb = buildFallbackFontStack(block, styleDiffersFromOriginal);
  if (candidatePrimaries.length === 0) {
    return [
      {
        text: lineText,
        fontFamily:
          wantsOriginal &&
          (block.pdfFontName || block.pdfLoadedName || block.pdfSystemLoadedName || block.originalFontLabel || block.pdfBaseFontName)
            ? fb.fontFamily
            : fallbackStack(block.fontFamily),
        fontWeight: fb.fontWeight,
        fontStyle: fb.fontStyle,
        usesEmbeddedFont: false,
      },
    ];
  }

  const primaryAnchor = candidatePrimaries[0];
  const loadedSiblings = getSiblingPdfFontNames(block).filter(
    (s) => !candidatePrimaries.includes(s) && isFontLoadedInDocument(s, block.pdfCssWeight, block.pdfCssStyle)
  );
  const allLoadedFonts = [...candidatePrimaries, ...loadedSiblings];

  const getStyleForFont = (fontName: string) => {
    const mods = getEmbeddedCssModifiers(fontName, block, styleDiffersFromOriginal);
    return {
      key: `emb:${fontName}`,
      style: {
        fontFamily: `"${fontName}", ${fb.fontFamily}`,
        fontWeight: mods.fontWeight,
        fontStyle: mods.fontStyle,
        usesEmbeddedFont: true,
      },
    };
  };

  const tryMatchAt = (
    chars: string[],
    pos: number
  ): {
    consumedCount: number;
    emittedText: string;
    key: string;
    style: Omit<FontTextRun, 'text'>;
  } => {
    // Prova prima eventuali legature a 3 o 2 caratteri (ffi, ffl, fi, fl, ff) se presenti nella mappa glifi del subset
    for (const fontName of allLoadedFonts) {
      const gMap = getPdfFontGlyphMap(fontName);
      if (gMap) {
        for (const len of [3, 2]) {
          if (pos + len <= chars.length) {
            const seq = chars.slice(pos, pos + len).join('');
            if (!/\s/.test(seq) && (gMap.has(seq) || gMap.has(seq.normalize('NFC')))) {
              const mods = getEmbeddedCssModifiers(fontName, block, styleDiffersFromOriginal);
              if (canLoadedFontRenderChar(fontName, seq, mods.fontWeight, mods.fontStyle)) {
                const fontChar = gMap.get(seq) ?? gMap.get(seq.normalize('NFC')) ?? seq;
                return {
                  consumedCount: len,
                  emittedText: fontChar,
                  ...getStyleForFont(fontName),
                };
              }
            }
          }
        }
      }
    }

    const ch = chars[pos];
    for (const fontName of allLoadedFonts) {
      const mods = getEmbeddedCssModifiers(fontName, block, styleDiffersFromOriginal);
      if (canLoadedFontRenderChar(fontName, ch, mods.fontWeight, mods.fontStyle)) {
        const gMap = getPdfFontGlyphMap(fontName);
        const mapped = gMap?.get(ch) ?? gMap?.get(ch.normalize('NFC')) ?? ch;
        return {
          consumedCount: 1,
          emittedText: mapped,
          ...getStyleForFont(fontName),
        };
      }
    }

    return {
      consumedCount: 1,
      emittedText: ch,
      key: 'fallback',
      style: { ...fb, usesEmbeddedFont: false },
    };
  };

  type MatchResolution = {
    consumedCount: number;
    emittedText: string;
    key: string;
    style: Omit<FontTextRun, 'text'>;
  };

  const normalizedLineText = lineText.replace(/[\u00A0\u2007\u202F]/g, ' ');
  const resolveSpaceMatch = (activeKey: string | null): MatchResolution => {
    if (activeKey && activeKey.startsWith('emb:')) {
      const activeFont = activeKey.slice(4);
      const mods = getEmbeddedCssModifiers(activeFont, block, styleDiffersFromOriginal);
      if (canLoadedFontRenderSpace(activeFont, mods.fontWeight, mods.fontStyle)) {
        return {
          consumedCount: 1,
          emittedText: ' ',
          ...getStyleForFont(activeFont),
        };
      }
    }
    for (const fontName of allLoadedFonts) {
      const mods = getEmbeddedCssModifiers(fontName, block, styleDiffersFromOriginal);
      if (canLoadedFontRenderSpace(fontName, mods.fontWeight, mods.fontStyle)) {
        return {
          consumedCount: 1,
          emittedText: ' ',
          ...getStyleForFont(fontName),
        };
      }
    }
    return {
      consumedCount: 1,
      emittedText: ' ',
      key: 'fallback',
      style: { ...fb, usesEmbeddedFont: false },
    };
  };

  const isEditedBlock = block.text !== block.originalText || block.source === 'added';
  const resolveTokenRuns = (token: string): FontTextRun[] => {
    const tokenChars = Array.from(token);
    if (tokenChars.length === 0) return [];
    const resolvedItems: Array<{ text: string; key: string; style: Omit<FontTextRun, 'text'> }> = [];
    let tIdx = 0;
    let hasFallbackBasicChar = false;
    let hasEmbeddedChar = false;
    while (tIdx < tokenChars.length) {
      const ch = tokenChars[tIdx];
      const isWs = /\s/.test(ch);
      const prevKey =
        resolvedItems.length > 0 ? resolvedItems[resolvedItems.length - 1].key : null;
      const res = isWs ? resolveSpaceMatch(prevKey) : tryMatchAt(tokenChars, tIdx);
      if (res.key === 'fallback') {
        if (/[A-Za-z0-9\u00C0-\u024F]/.test(ch)) {
          hasFallbackBasicChar = true;
        }
      } else {
        hasEmbeddedChar = true;
      }
      resolvedItems.push({ text: res.emittedText, key: res.key, style: res.style });
      tIdx += res.consumedCount;
    }

    // Se un blocco modificato ha una parola spezzata tra subset incompleto e fallback su lettere/numeri base,
    // rendi l'intera parola uniforme col fallback per evitare stacchi di stile dentro la parola stessa.
    if (isEditedBlock && hasFallbackBasicChar && hasEmbeddedChar && !/^\s+$/.test(token)) {
      return [{ text: token, ...fb, usesEmbeddedFont: false }];
    }

    const tokenRuns: FontTextRun[] = [];
    let curKey: string | null = null;
    let curStyle: Omit<FontTextRun, 'text'> | null = null;
    let curText = '';
    for (const item of resolvedItems) {
      if (curKey === null) {
        curKey = item.key;
        curStyle = item.style;
        curText = item.text;
      } else if (item.key === curKey) {
        curText += item.text;
      } else {
        tokenRuns.push({ text: curText, ...curStyle! });
        curKey = item.key;
        curStyle = item.style;
        curText = item.text;
      }
    }
    if (curText && curStyle) {
      tokenRuns.push({ text: curText, ...curStyle });
    }
    return tokenRuns;
  };

  const runs: FontTextRun[] = [];
  const rawTokens = normalizedLineText.match(/\s+|\S+/g) ?? [normalizedLineText];
  for (const tok of rawTokens) {
    for (const r of resolveTokenRuns(tok)) {
      const prev = runs[runs.length - 1];
      if (
        prev &&
        prev.fontFamily === r.fontFamily &&
        prev.fontWeight === r.fontWeight &&
        prev.fontStyle === r.fontStyle &&
        Boolean(prev.usesEmbeddedFont) === Boolean(r.usesEmbeddedFont)
      ) {
        prev.text += r.text;
      } else {
        runs.push(r);
      }
    }
  }

  return runs;
}

export interface InheritedDocumentFont {
  fontSize: number;
  exactFontSize?: number;
  fontScaleX?: number;
  fontFamily: FontFamilyKind;
  isBold: boolean;
  isItalic: boolean;
  pdfFontName?: string;
  pdfLoadedName?: string;
  pdfFallbackName?: string;
  pdfCssWeight?: number;
  pdfCssStyle?: 'normal' | 'italic';
  pdfBaseFontName?: string;
  pdfSystemCss?: string;
  pdfSystemLoadedName?: string;
  originalFontLabel?: string;
  hasEmbeddedFontFace?: boolean;
  originalIsBold?: boolean;
  originalIsItalic?: boolean;
  useOriginalFont: boolean;
  color: string;
}

/**
 * Misura la distanza esatta in pixel dal top di una line-box CSS alla baseline alfabetica
 * del font specificato, così la textarea di editing mantiene la baseline identica al PDF.
 */
export function measureBaselineOffsetFromTop(
  cssFont: { fontFamily: string; fontWeight: number; fontStyle: 'normal' | 'italic' },
  fontSizePx: number,
  lineHeightRatio: number
): number {
  const ctx = getProbeContext();
  if (!ctx) return fontSizePx * 0.85;
  ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${fontSizePx}px ${cssFont.fontFamily}`;
  const m = ctx.measureText('Hg');
  const asc =
    typeof m.fontBoundingBoxAscent === 'number' && m.fontBoundingBoxAscent > 0
      ? m.fontBoundingBoxAscent
      : typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0
        ? m.actualBoundingBoxAscent
        : fontSizePx * 0.82;
  const desc =
    typeof m.fontBoundingBoxDescent === 'number' && m.fontBoundingBoxDescent >= 0
      ? m.fontBoundingBoxDescent
      : typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent >= 0
        ? m.actualBoundingBoxDescent
        : fontSizePx * 0.2;
  const lineBoxH = fontSizePx * lineHeightRatio;
  const glyphBoxH = asc + desc;
  return (lineBoxH - glyphBoxH) / 2 + asc;
}

export interface BlockTypographyCalibration {
  spaceAdjustPt: number;
  letterSpacingPt: number;
  metricScaleX: number;
}

const ZERO_TYPOGRAPHY_CALIBRATION: BlockTypographyCalibration = {
  spaceAdjustPt: 0,
  letterSpacingPt: 0,
  metricScaleX: 1,
};

/**
 * Calcola la calibrazione intrinseca (spaziatura parole, tracking caratteri e rapporto metrico X)
 * confrontando `block.originalText` rispetto alla larghezza reale nel PDF (`orientedSpanPt`).
 * Rimane invariante anche dopo che `block.text` viene modificato dall'utente, evitando salti
 * di spaziatura o larghezza su qualunque PDF.
 */
export function computeBlockTypographyCalibration(
  block: TextBlock,
  orientedSpanPt?: number
): BlockTypographyCalibration {
  if (
    (block.source !== 'native' && block.source !== 'ocr') ||
    block.useOriginalFont === false ||
    !block.originalText ||
    block.originalText.includes('\n')
  ) {
    return ZERO_TYPOGRAPHY_CALIBRATION;
  }

  const isOcr = block.source === 'ocr';
  const effectiveSize = block.exactFontSize ?? block.fontSize;
  const origSize =
    typeof block.originalFontSize === 'number' &&
    Number.isFinite(block.originalFontSize) &&
    block.originalFontSize > 0.5
      ? block.originalFontSize
      : effectiveSize;
  const sizeRatio = origSize > 0.5 ? effectiveSize / origSize : 1;
  const spanPt =
    orientedSpanPt ??
    (block.maskRect.width > 4 ? block.maskRect.width : block.width);
  if (
    spanPt <= 4 ||
    origSize <= 0.5 ||
    (spanPt < origSize * 1.1 && block.originalText.trim().length > 2)
  ) {
    return ZERO_TYPOGRAPHY_CALIBRATION;
  }

  const ctx = getProbeContext();
  if (!ctx) return ZERO_TYPOGRAPHY_CALIBRATION;

  const origStyleBlock: TextBlock = {
    ...block,
    fontSize: origSize,
    exactFontSize: origSize,
    isBold: block.originalIsBold ?? block.isBold,
    isItalic: block.originalIsItalic ?? block.isItalic,
  };
  const styleDiffersFromOriginal =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic);

  const normalizedOrig = block.originalText.replace(/[\u00A0\u2007\u202F]/g, ' ');
  const measurePx = Math.max(16, Math.min(100, origSize));
  const sizeScale = origSize / measurePx;
  const baseScaleX = block.fontScaleX ?? 1;

  const runs = splitTextLineIntoFontRuns(origStyleBlock, normalizedOrig);
  let naturalPt = 0;
  for (const run of runs) {
    ctx.font = `${run.fontStyle} ${run.fontWeight} ${measurePx}px ${run.fontFamily}`;
    naturalPt += ctx.measureText(run.text).width * sizeScale;
  }

  const targetLocalPt = spanPt / Math.max(0.001, baseScaleX);
  if (naturalPt <= 1 || targetLocalPt <= 1 || targetLocalPt < naturalPt * (isOcr ? 0.65 : 0.52)) {
    return ZERO_TYPOGRAPHY_CALIBRATION;
  }

  const deltaPt = targetLocalPt - naturalPt;
  let origSpaceCount = 0;
  const chars = Array.from(normalizedOrig);
  for (const ch of chars) {
    if (ch === ' ') origSpaceCount++;
  }
  const origCharCount = chars.length;

  const maxSpaceDeltaRatio = isOcr ? 0.18 : 0.22;
  const minSpaceClamp = -0.14 * origSize;
  const maxSpaceClamp = (isOcr ? 0.3 : 0.45) * origSize;

  let spaceAdjustPt = 0;
  if (origSpaceCount > 0 && Math.abs(deltaPt) / targetLocalPt <= maxSpaceDeltaRatio) {
    const rawSpace = deltaPt / origSpaceCount;
    const clamped = Math.max(minSpaceClamp, Math.min(maxSpaceClamp, rawSpace));
    if (Math.abs(clamped) >= 0.012 * origSize || Math.abs(deltaPt) >= 0.35) {
      spaceAdjustPt = clamped;
    }
  }

  const residualPt = deltaPt - spaceAdjustPt * origSpaceCount;
  const usesEmbedded = runs.length > 0 && runs.every((r) => Boolean(r.usesEmbeddedFont));
  let letterSpacingPt = 0;
  let metricScaleX = 1;

  if (usesEmbedded) {
    if (
      origSpaceCount === 0 &&
      origCharCount >= 3 &&
      Math.abs(residualPt) > 0.45 &&
      Math.abs(residualPt) / targetLocalPt <= 0.38
    ) {
      const perGap = residualPt / (origCharCount - 1);
      if (Math.abs(perGap) >= 0.012 * origSize) {
        letterSpacingPt = Math.max(-0.06 * origSize, Math.min(0.35 * origSize, perGap));
      }
    } else if (
      origSpaceCount > 0 &&
      origCharCount >= 4 &&
      Math.abs(residualPt) > 0.6 &&
      Math.abs(residualPt) / targetLocalPt > 0.03
    ) {
      const perGap = residualPt / (origCharCount - 1);
      if (Math.abs(perGap) >= 0.012 * origSize && Math.abs(perGap) <= 0.25 * origSize) {
        letterSpacingPt = perGap;
      }
    }
  } else {
    if (
      origSpaceCount === 0 &&
      origCharCount >= 4 &&
      residualPt > 0.5 &&
      residualPt / targetLocalPt > (isOcr ? 0.16 : 0.14) &&
      residualPt / targetLocalPt <= (isOcr ? 0.38 : 0.42)
    ) {
      const perGap = residualPt / (origCharCount - 1);
      if (perGap >= 0.03 * origSize) {
        letterSpacingPt = Math.min(0.38 * origSize, perGap);
      }
    } else if (!styleDiffersFromOriginal && Math.abs(residualPt) > 0.35) {
      const adjustedLocalPt = Math.max(1, naturalPt + spaceAdjustPt * origSpaceCount);
      const rawFit = targetLocalPt / adjustedLocalPt;
      if (Math.abs(rawFit - 1) > 0.008) {
        const minFit = isOcr ? 0.9 : 0.88;
        const maxFit = isOcr ? 1.1 : 1.12;
        metricScaleX = Math.max(minFit, Math.min(maxFit, rawFit));
      }
    }
  }

  return {
    spaceAdjustPt: spaceAdjustPt * sizeRatio,
    letterSpacingPt: letterSpacingPt * sizeRatio,
    metricScaleX,
  };
}

function measureCalibratedRunLinePt(
  ctx: CanvasRenderingContext2D,
  block: TextBlock,
  line: string,
  cal: BlockTypographyCalibration
): number {
  const effectiveSize = block.exactFontSize ?? block.fontSize;
  const measurePx = Math.max(16, Math.min(100, effectiveSize));
  const sizeScale = effectiveSize / measurePx;
  const runs = splitTextLineIntoFontRuns(block, line);

  let localW = 0;
  let totalChars = 0;
  let spaceCount = 0;
  for (const run of runs) {
    ctx.font = `${run.fontStyle} ${run.fontWeight} ${measurePx}px ${run.fontFamily}`;
    localW += ctx.measureText(run.text).width * sizeScale;
    const rChars = Array.from(run.text);
    totalChars += rChars.length;
    for (const ch of rChars) {
      if (ch === ' ') spaceCount++;
    }
  }
  localW += spaceCount * cal.spaceAdjustPt;
  if (totalChars > 1 && Math.abs(cal.letterSpacingPt) > 0.001) {
    localW += (totalChars - 1) * cal.letterSpacingPt;
  }
  return localW * cal.metricScaleX;
}

/**
 * Calcola le dimensioni visive (in punti PDF) di un blocco modificato o aggiunto
 * in modo che il riquadro interattivo si adatti esattamente a testo, font e dimensione correnti.
 */
export function measureBlockVisualBounds(
  block: TextBlock,
  orientation?: { ux: number; uy: number }
): { width: number; height: number } {
  const effectiveSize = block.exactFontSize ?? block.fontSize;
  const scaleX = block.fontScaleX ?? 1;
  const lines = block.text.split('\n');
  const lineStep = effectiveSize * 1.18;
  const isVerticalOriented = Boolean(orientation && Math.abs(orientation.uy) > 0.55);

  const origSize =
    typeof block.originalFontSize === 'number' && Number.isFinite(block.originalFontSize)
      ? block.originalFontSize
      : effectiveSize;
  const sizeChanged =
    block.originalFontSize !== undefined && Math.abs(effectiveSize - origSize) > 0.05;
  const styleChanged =
    (block.originalIsBold !== undefined && block.isBold !== block.originalIsBold) ||
    (block.originalIsItalic !== undefined && block.isItalic !== block.originalIsItalic) ||
    block.useOriginalFont === false;
  const textChanged = block.text !== block.originalText || block.source === 'added';

  const origWidth = block.maskRect.width > 4 ? block.maskRect.width : block.width;
  const origHeight = block.maskRect.height > 4 ? block.maskRect.height : block.height;

  if (!textChanged && !sizeChanged && !styleChanged && lines.length === 1 && block.originalText !== '' && origWidth > 4) {
    return { width: origWidth, height: origHeight };
  }

  const ctx = getProbeContext();
  let ascPt = effectiveSize * 0.85;
  let descPt = effectiveSize * 0.24;
  if (ctx) {
    const cssFont = resolveBlockCssFont(block);
    const probePx = Math.max(16, Math.min(100, effectiveSize));
    const probeScale = effectiveSize / probePx;
    ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${probePx}px ${cssFont.fontFamily}`;
    const m = ctx.measureText('Hg');
    if (typeof m.fontBoundingBoxAscent === 'number' && m.fontBoundingBoxAscent > 0) {
      ascPt = Math.max(ascPt, m.fontBoundingBoxAscent * probeScale);
    } else if (typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0) {
      ascPt = Math.max(ascPt, m.actualBoundingBoxAscent * probeScale);
    }
    if (typeof m.fontBoundingBoxDescent === 'number' && m.fontBoundingBoxDescent >= 0) {
      descPt = Math.max(descPt, m.fontBoundingBoxDescent * probeScale);
    } else if (typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent >= 0) {
      descPt = Math.max(descPt, m.actualBoundingBoxDescent * probeScale);
    }
  }

  const isUprightHorizontal =
    !orientation || (orientation.ux > 0.55 && Math.abs(orientation.uy) <= 0.55);
  const baseOffset =
    isUprightHorizontal &&
    typeof block.baselineY === 'number' &&
    Number.isFinite(block.baselineY)
      ? Math.max(effectiveSize * 0.65, block.baselineY - block.y)
      : Math.max(ascPt, effectiveSize * 0.82);
  const lineBlockHeight = Math.max(
    effectiveSize * 1.18,
    baseOffset + Math.max(0, lines.length - 1) * lineStep + descPt,
    lines.length === 1 ? ascPt + descPt : 0
  );

  const orientedSpanPt = orientation
    ? Math.hypot(
        (block.maskRect.width > 4 ? block.maskRect.width : block.width) * orientation.ux,
        (block.maskRect.height > 4 ? block.maskRect.height : block.height) * orientation.uy
      )
    : origWidth;

  if (!ctx) {
    const estRatio = origSize > 0.5 ? effectiveSize / origSize : 1;
    const origSpan = isVerticalOriented ? origHeight : origWidth;
    const maxLineChars = Math.max(1, ...lines.map((l) => l.length));
    const estW = textChanged
      ? Math.max(8, maxLineChars * effectiveSize * 0.54 * scaleX + 1.5)
      : Math.max(8, origSpan * estRatio);
    return isVerticalOriented
      ? { width: Math.max(8, lineBlockHeight), height: estW }
      : { width: estW, height: lineBlockHeight };
  }

  const cal = computeBlockTypographyCalibration(block, orientedSpanPt);
  let maxLineWidth = 0;
  for (const line of lines) {
    if (!line) continue;
    const lineW = measureCalibratedRunLinePt(ctx, block, line, cal) * scaleX;
    if (lineW > maxLineWidth) maxLineWidth = lineW;
  }

  const measuredSpanW = Math.max(8, maxLineWidth + 1.5);
  if (isVerticalOriented) {
    return {
      width: Math.max(8, lineBlockHeight),
      height: measuredSpanW,
    };
  }

  return {
    width: measuredSpanW,
    height: lineBlockHeight,
  };
}

/**
 * Misura la larghezza esatta di una riga (senza fontScaleX) con gli stessi FontFace e fallback
 * usati dalla preview Canvas, per calibrare la metrica in export quando il font nativo fa fallback.
 */
export function measurePreviewLineAdvancePt(
  block: TextBlock,
  lineText: string,
  orientedSpanPt?: number
): number | null {
  if (!lineText) return 0;
  const ctx = getProbeContext();
  if (!ctx) return null;
  const cal = computeBlockTypographyCalibration(block, orientedSpanPt);
  return measureCalibratedRunLinePt(ctx, block, lineText, cal);
}

function findDominantFontInBlocks(blocks: TextBlock[]): TextBlock | null {
  const candidates = blocks.filter(
    (b) => !b.isDeleted && b.text.trim().length > 0 && (b.source === 'native' || b.pdfFontName || b.originalFontLabel)
  );
  const pool = candidates.length > 0 ? candidates : blocks.filter((b) => !b.isDeleted && b.text.trim().length > 0);
  if (pool.length === 0) return null;

  const buckets = new Map<string, { weight: number; sample: TextBlock }>();
  for (const b of pool) {
    const key = [
      b.pdfFontName ?? '',
      b.pdfBaseFontName ?? b.originalFontLabel ?? '',
      b.fontFamily,
      Math.round(b.fontSize * 2) / 2,
      b.isBold ? 1 : 0,
      b.isItalic ? 1 : 0,
    ].join('|');
    const score = Math.max(1, b.text.trim().length);
    const prev = buckets.get(key);
    if (prev) {
      prev.weight += score;
    } else {
      buckets.set(key, { weight: score, sample: b });
    }
  }

  let best: { weight: number; sample: TextBlock } | null = null;
  for (const entry of buckets.values()) {
    if (!best || entry.weight > best.weight) {
      best = entry;
    }
  }
  return best?.sample ?? pool[0];
}

/**
 * Rileva il font originale del documento da applicare automaticamente quando l'utente
 * inserisce un nuovo blocco di testo: eredita il blocco nativo più vicino al clic (entro 110pt)
 * oppure il font dominante della pagina/documento, evitando di sovrascrivere con un font generico.
 */
export function resolveInheritedDocumentFont(
  allPages: PdfPageModel[],
  pageId: string,
  x: number,
  y: number
): InheritedDocumentFont {
  const targetPage = allPages.find((p) => p.id === pageId);
  const pageBlocks = (targetPage?.blocks ?? []).filter(
    (b) => !b.isDeleted && b.text.trim().length > 0
  );

  // Preferisci blocchi nativi / con metadati font del PDF rispetto a blocchi temporanei senza font
  const fontAwareBlocks = pageBlocks.filter(
    (b) => b.source === 'native' || Boolean(b.pdfFontName || b.originalFontLabel)
  );
  const searchPool = fontAwareBlocks.length > 0 ? fontAwareBlocks : pageBlocks;

  let nearest: TextBlock | null = null;
  let nearestScore = Infinity;

  for (const b of searchPool) {
    const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - (b.x + b.width) : 0;
    const dy = y < b.y ? b.y - y : y > b.y + b.height ? y - (b.y + b.height) : 0;
    const score = dy * 2.5 + dx;
    if (score < nearestScore) {
      nearestScore = score;
      nearest = b;
    }
  }

  // Se il clic è vicino a una riga esistente (<= 110pt), eredita esattamente stile/dimensione di quella riga;
  // altrimenti usa il font dominante del corpo del documento.
  let chosen: TextBlock | null = nearest && nearestScore <= 110 ? nearest : findDominantFontInBlocks(searchPool);
  if (!chosen) {
    for (const p of allPages) {
      chosen = findDominantFontInBlocks(p.blocks);
      if (chosen) break;
    }
  }

  if (!chosen) {
    return {
      fontSize: 12,
      fontFamily: 'sans',
      isBold: false,
      isItalic: false,
      useOriginalFont: false,
      color: '#0f172a',
    };
  }

  const hasOriginalRef = Boolean(
    chosen.pdfFontName || chosen.pdfLoadedName || chosen.pdfSystemLoadedName || chosen.originalFontLabel || chosen.pdfBaseFontName
  );
  return {
    fontSize: chosen.fontSize,
    exactFontSize: chosen.exactFontSize,
    fontScaleX: chosen.fontScaleX,
    fontFamily: chosen.fontFamily,
    isBold: chosen.isBold,
    isItalic: chosen.isItalic,
    pdfFontName: chosen.pdfFontName,
    pdfLoadedName: chosen.pdfLoadedName,
    pdfFallbackName: chosen.pdfFallbackName,
    pdfCssWeight: chosen.pdfCssWeight,
    pdfCssStyle: chosen.pdfCssStyle,
    pdfBaseFontName: chosen.pdfBaseFontName,
    pdfSystemCss: chosen.pdfSystemCss,
    pdfSystemLoadedName: chosen.pdfSystemLoadedName,
    originalFontLabel: chosen.originalFontLabel,
    hasEmbeddedFontFace: chosen.hasEmbeddedFontFace,
    originalIsBold: chosen.originalIsBold ?? chosen.isBold,
    originalIsItalic: chosen.originalIsItalic ?? chosen.isItalic,
    useOriginalFont: hasOriginalRef ? chosen.useOriginalFont !== false : false,
    color: chosen.color || '#0f172a',
  };
}

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFPage,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
} from 'pdf-lib';

/**
 * Rappresenta un rettangolo di redazione nello spazio utente nativo della pagina PDF (pt).
 */
export interface PdfRedactionZone {
  blockId: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PdfImageRedactionZone {
  imageId: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  isLine?: boolean;
}

export interface StreamRedactionStats {
  removedOperatorsCount: number;
  removedFontsCount: number;
  removedAnnotationsCount: number;
  prunedGlyphMappingsCount: number;
  removedOrphanObjectsCount: number;
  redactedBlockIds: Set<string>;
  invisibleRedactedBlockIds: Set<string>;
}

type Matrix6 = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix6 = [1, 0, 0, 1, 0, 0];

/**
 * Moltiplica due matrici 2D affini [a, b, c, d, e, f] in convenzione row-vector PDF:
 * [x y 1] * M_inner * M_outer
 */
function multiplyMatrix(inner: Matrix6, outer: Matrix6): Matrix6 {
  return [
    inner[0] * outer[0] + inner[1] * outer[2],
    inner[0] * outer[1] + inner[1] * outer[3],
    inner[2] * outer[0] + inner[3] * outer[2],
    inner[2] * outer[1] + inner[3] * outer[3],
    inner[4] * outer[0] + inner[5] * outer[2] + outer[4],
    inner[4] * outer[1] + inner[5] * outer[3] + outer[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

type TokenKind =
  | 'number'
  | 'name'
  | 'string'
  | 'hex'
  | 'array'
  | 'dict'
  | 'operator'
  | 'inlineImage';

interface StreamToken {
  kind: TokenKind;
  start: number;
  end: number;
  numValue?: number;
  textValue?: string;
  items?: StreamToken[];
}

const ASCII_ENCODER = new TextEncoder();

function isWhitespace(b: number): boolean {
  return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function isDelimiter(b: number): boolean {
  return (
    b === 0x28 || // (
    b === 0x29 || // )
    b === 0x3c || // <
    b === 0x3e || // >
    b === 0x5b || // [
    b === 0x5d || // ]
    b === 0x7b || // {
    b === 0x7d || // }
    b === 0x2f || // /
    b === 0x25 // %
  );
}

function bytesToAscii(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Decodifica una stringa PDF letterale "(...)" nei singoli codici byte (0..255).
 */
function extractLiteralStringCharCodes(bytes: Uint8Array, start: number, end: number): number[] {
  const codes: number[] = [];
  let i = start + 1;
  const limit = Math.max(i, end - 1);
  while (i < limit) {
    const b = bytes[i];
    if (b === 0x5c) {
      i++;
      if (i >= limit) break;
      const esc = bytes[i];
      if (esc === 0x6e) {
        codes.push(0x0a);
        i++;
      } else if (esc === 0x72) {
        codes.push(0x0d);
        i++;
      } else if (esc === 0x74) {
        codes.push(0x09);
        i++;
      } else if (esc === 0x62) {
        codes.push(0x08);
        i++;
      } else if (esc === 0x66) {
        codes.push(0x0c);
        i++;
      } else if (esc === 0x0d) {
        i++;
        if (i < limit && bytes[i] === 0x0a) i++;
      } else if (esc === 0x0a) {
        i++;
      } else if (esc >= 0x30 && esc <= 0x37) {
        let oct = esc - 0x30;
        let count = 1;
        while (count < 3 && i + 1 < limit && bytes[i + 1] >= 0x30 && bytes[i + 1] <= 0x37) {
          i++;
          oct = (oct << 3) + (bytes[i] - 0x30);
          count++;
        }
        codes.push(oct & 0xff);
        i++;
      } else {
        codes.push(esc);
        i++;
      }
    } else {
      codes.push(b);
      i++;
    }
  }
  return codes;
}

/**
 * Decodifica una stringa esadecimale PDF "<...>" in byte (0..255).
 */
function extractHexStringBytes(bytes: Uint8Array, start: number, end: number): number[] {
  const hexChars: number[] = [];
  for (let i = start + 1; i < end - 1; i++) {
    const b = bytes[i];
    if (
      (b >= 0x30 && b <= 0x39) ||
      (b >= 0x41 && b <= 0x46) ||
      (b >= 0x61 && b <= 0x66)
    ) {
      hexChars.push(b);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < hexChars.length; i += 2) {
    const h1 = String.fromCharCode(hexChars[i]);
    const h2 = i + 1 < hexChars.length ? String.fromCharCode(hexChars[i + 1]) : '0';
    out.push(parseInt(h1 + h2, 16));
  }
  return out;
}

/**
 * Tokenizer byte-level per PDF Content Stream.
 * Preserva gli offset esatti nella sequenza Uint8Array originale senza alterare byte binari.
 */
function tokenizeContentStream(bytes: Uint8Array): StreamToken[] {
  const tokens: StreamToken[] = [];
  const len = bytes.length;
  let i = 0;

  const skipWsAndComments = () => {
    while (i < len) {
      const b = bytes[i];
      if (isWhitespace(b)) {
        i++;
      } else if (b === 0x25) {
        while (i < len && bytes[i] !== 0x0a && bytes[i] !== 0x0d) {
          i++;
        }
      } else {
        break;
      }
    }
  };

  const readToken = (): StreamToken | null => {
    skipWsAndComments();
    if (i >= len) return null;

    const start = i;
    const b = bytes[i];

    // Stringa letterale (...)
    if (b === 0x28) {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const ch = bytes[i];
        if (ch === 0x5c) {
          i += 2;
          continue;
        }
        if (ch === 0x28) depth++;
        else if (ch === 0x29) depth--;
        i++;
      }
      return { kind: 'string', start, end: i };
    }

    // Stringa esadecimale <...> oppure Dizionario <<...>>
    if (b === 0x3c) {
      if (i + 1 < len && bytes[i + 1] === 0x3c) {
        i += 2;
        let dictDepth = 1;
        while (i < len && dictDepth > 0) {
          if (bytes[i] === 0x28) {
            let strDepth = 1;
            i++;
            while (i < len && strDepth > 0) {
              if (bytes[i] === 0x5c) {
                i += 2;
                continue;
              }
              if (bytes[i] === 0x28) strDepth++;
              else if (bytes[i] === 0x29) strDepth--;
              i++;
            }
          } else if (bytes[i] === 0x3c && i + 1 < len && bytes[i + 1] === 0x3c) {
            dictDepth++;
            i += 2;
          } else if (bytes[i] === 0x3e && i + 1 < len && bytes[i + 1] === 0x3e) {
            dictDepth--;
            i += 2;
          } else {
            i++;
          }
        }
        return { kind: 'dict', start, end: i };
      } else {
        i++;
        while (i < len && bytes[i] !== 0x3e) {
          i++;
        }
        if (i < len) i++;
        return { kind: 'hex', start, end: i };
      }
    }

    // Array [...]
    if (b === 0x5b) {
      i++;
      const items: StreamToken[] = [];
      while (i < len) {
        skipWsAndComments();
        if (i >= len) break;
        if (bytes[i] === 0x5d) {
          i++;
          break;
        }
        const sub = readToken();
        if (sub) items.push(sub);
        else break;
      }
      return { kind: 'array', start, end: i, items };
    }

    // Nome /...
    if (b === 0x2f) {
      i++;
      const nameStart = i;
      while (i < len && !isWhitespace(bytes[i]) && !isDelimiter(bytes[i])) {
        i++;
      }
      const rawName = bytesToAscii(bytes, nameStart, i);
      const decodedName = rawName.replace(/#([0-9A-Fa-f]{2})/g, (_, h) =>
        String.fromCharCode(parseInt(h, 16))
      );
      return { kind: 'name', start, end: i, textValue: decodedName };
    }

    if (isDelimiter(b)) {
      i++;
      return { kind: 'operator', start, end: i, textValue: String.fromCharCode(b) };
    }

    while (i < len && !isWhitespace(bytes[i]) && !isDelimiter(bytes[i])) {
      i++;
    }
    const word = bytesToAscii(bytes, start, i);

    // Immagini inline: BI ... ID <dati binari> EI
    if (word === 'BI') {
      while (i < len) {
        skipWsAndComments();
        if (i + 1 < len && bytes[i] === 0x49 && bytes[i + 1] === 0x44) {
          const afterId = i + 2;
          if (afterId >= len || isWhitespace(bytes[afterId])) {
            i = afterId + (afterId < len ? 1 : 0);
            break;
          }
        }
        const sub = readToken();
        if (!sub) break;
      }
      while (i < len - 1) {
        if (
          isWhitespace(bytes[i]) &&
          i + 2 < len &&
          bytes[i + 1] === 0x45 &&
          bytes[i + 2] === 0x49 &&
          (i + 3 >= len || isWhitespace(bytes[i + 3]))
        ) {
          i += 3;
          break;
        }
        i++;
      }
      return { kind: 'inlineImage', start, end: i };
    }

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      return { kind: 'number', start, end: i, numValue: parseFloat(word) };
    }

    return { kind: 'operator', start, end: i, textValue: word };
  };

  while (i < len) {
    const tok = readToken();
    if (!tok) break;
    tokens.push(tok);
  }

  return tokens;
}

interface ParsedFontMetrics {
  firstChar: number;
  widths: number[] | null;
  isType0: boolean;
  defaultW: number;
  cidWidths: Map<number, number> | null;
}

function getInheritedResources(owner: PDFDict | null): PDFDict | undefined {
  let cursor: PDFDict | undefined = owner ?? undefined;
  for (let hop = 0; hop < 10 && cursor; hop++) {
    const res = cursor.lookupMaybe(PDFName.of('Resources'), PDFDict);
    if (res) return res;
    cursor = cursor.lookupMaybe(PDFName.of('Parent'), PDFDict);
  }
  return undefined;
}

function getFontMetrics(
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  fontName: string,
  cache: Map<string, ParsedFontMetrics>
): ParsedFontMetrics {
  const cached = cache.get(fontName);
  if (cached) return cached;

  const info: ParsedFontMetrics = {
    firstChar: 0,
    widths: null,
    isType0: false,
    defaultW: 520,
    cidWidths: null,
  };

  try {
    const findFontObj = (owner: PDFDict | null): PDFDict | null => {
      if (!owner) return null;
      const res = getInheritedResources(owner);
      const fontDict = res?.lookupMaybe(PDFName.of('Font'), PDFDict);
      return fontName && fontDict ? (fontDict.lookupMaybe(PDFName.of(fontName), PDFDict) ?? null) : null;
    };

    const fontObj = findFontObj(primaryDict) ?? findFontObj(fallbackDict);
    const ctx = (fontObj ?? primaryDict).context;

    if (fontObj) {
      const subtype = fontObj.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype === 'Type0') {
        info.isType0 = true;
        info.defaultW = 550;
        const cidMap = new Map<number, number>();
        const descendants = fontObj.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
        const desc =
          descendants && descendants.size() > 0
            ? ctx.lookupMaybe(descendants.get(0), PDFDict)
            : null;
        if (desc) {
          const dw = desc.lookupMaybe(PDFName.of('DW'), PDFNumber)?.asNumber();
          if (dw && dw > 0 && dw <= 1200) {
            info.defaultW = dw;
          }
          const wArr = desc.lookupMaybe(PDFName.of('W'), PDFArray);
          if (wArr) {
            let idx = 0;
            while (idx + 1 < wArr.size()) {
              const firstNum = ctx.lookupMaybe(wArr.get(idx), PDFNumber);
              if (!firstNum) {
                idx++;
                continue;
              }
              const cStart = firstNum.asNumber();
              const second = ctx.lookup(wArr.get(idx + 1));
              if (second instanceof PDFArray) {
                for (let k = 0; k < second.size(); k++) {
                  const wNum = ctx.lookupMaybe(second.get(k), PDFNumber);
                  if (wNum) cidMap.set(cStart + k, wNum.asNumber());
                }
                idx += 2;
              } else if (second instanceof PDFNumber && idx + 2 < wArr.size()) {
                const cEnd = second.asNumber();
                const wNum = ctx.lookupMaybe(wArr.get(idx + 2), PDFNumber);
                if (wNum) {
                  for (let c = cStart; c <= cEnd; c++) {
                    cidMap.set(c, wNum.asNumber());
                  }
                }
                idx += 3;
              } else {
                idx++;
              }
            }
          }
        }
        if (cidMap.size > 0) {
          info.cidWidths = cidMap;
        }
      } else {
        const fc = fontObj.lookupMaybe(PDFName.of('FirstChar'), PDFNumber)?.asNumber() ?? 0;
        const wArr = fontObj.lookupMaybe(PDFName.of('Widths'), PDFArray);
        if (wArr && wArr.size() > 0) {
          const list: number[] = [];
          for (let k = 0; k < wArr.size(); k++) {
            const num = ctx.lookupMaybe(wArr.get(k), PDFNumber);
            list.push(num ? num.asNumber() : 500);
          }
          info.firstChar = fc;
          info.widths = list;
        }
      }
    }
  } catch {
    // Fallback silenzioso su ampiezza media
  }

  cache.set(fontName, info);
  return info;
}

/**
 * Estrae i codici carattere/glifo da un token stringa tenendo conto di font 1-byte vs Type0 2-byte.
 */
function extractTokenGlyphCodes(
  streamBytes: Uint8Array,
  tok: StreamToken,
  isType0: boolean
): number[] {
  const rawBytes =
    tok.kind === 'string'
      ? extractLiteralStringCharCodes(streamBytes, tok.start, tok.end)
      : extractHexStringBytes(streamBytes, tok.start, tok.end);

  if (!isType0) return rawBytes;

  // Type0 (Identity-H / CID 16-bit): 2 byte per glifo
  const codes: number[] = [];
  for (let i = 0; i < rawBytes.length; i += 2) {
    const hi = rawBytes[i];
    const lo = i + 1 < rawBytes.length ? rawBytes[i + 1] : 0;
    codes.push((hi << 8) | lo);
  }
  return codes;
}

/**
 * Calcola la larghezza in unità di testo PDF per un token stringa usando le tabelle /Widths o /W (Type0).
 */
function measureTokenAdvanceTextSpace(
  streamBytes: Uint8Array,
  tok: StreamToken,
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  fontName: string,
  fontSize: number,
  th: number,
  tc: number,
  tw: number,
  resolverCache: Map<string, ParsedFontMetrics>
): number {
  const info = getFontMetrics(primaryDict, fallbackDict, fontName, resolverCache);
  const codes = extractTokenGlyphCodes(streamBytes, tok, info.isType0);
  if (codes.length === 0) return 0;

  if (info.isType0) {
    let total = 0;
    for (const cid of codes) {
      const w = info.cidWidths?.get(cid) ?? info.defaultW;
      total += ((w / 1000) * Math.abs(fontSize) + tc + (cid === 0x20 ? tw : 0)) * th;
    }
    return total;
  }

  let total = 0;
  for (const code of codes) {
    let w = 520;
    if (info.widths) {
      const idx = code - info.firstChar;
      if (idx >= 0 && idx < info.widths.length) {
        w = info.widths[idx];
      }
    }
    const charAdv = ((w / 1000) * Math.abs(fontSize) + tc + (code === 0x20 ? tw : 0)) * th;
    total += charAdv;
  }
  return total;
}

/**
 * Verifica se il riquadro del glifo/stringa in spazio pagina PDF interseca una zona di redazione.
 * Supporta anche testo ruotato calcolando tutti e 4 gli angoli trasformati da TRM.
 */
function findMatchingRedactionZone(
  zones: PdfRedactionZone[],
  tm: Matrix6,
  ctm: Matrix6,
  advanceTextSpace: number,
  fontSize: number
): PdfRedactionZone | null {
  const trm = multiplyMatrix(tm, ctm);
  // Non forzare un minimo di 4pt: PDF di Word/Chrome spesso usano "1 Tf" con scala in Tm
  const absSize = Math.abs(fontSize) || 12;

  const [x00, y00] = applyMatrix(trm, 0, -absSize * 0.18);
  const [x10, y10] = applyMatrix(trm, advanceTextSpace, -absSize * 0.18);
  const [x11, y11] = applyMatrix(trm, advanceTextSpace, absSize * 0.78);
  const [x01, y01] = applyMatrix(trm, 0, absSize * 0.78);

  const tMinX = Math.min(x00, x10, x11, x01);
  const tMaxX = Math.max(x00, x10, x11, x01);
  const tMinY = Math.min(y00, y10, y11, y01);
  const tMaxY = Math.max(y00, y10, y11, y01);
  const centerX = (tMinX + tMaxX) / 2;
  const centerY = (tMinY + tMaxY) / 2;
  const boxW = Math.max(1, tMaxX - tMinX);
  const boxH = Math.max(1, tMaxY - tMinY);

  for (const z of zones) {
    const overlapX = Math.max(0, Math.min(tMaxX, z.maxX + 0.8) - Math.max(tMinX, z.minX - 0.8));
    const overlapY = Math.max(0, Math.min(tMaxY, z.maxY + 0.8) - Math.max(tMinY, z.minY - 0.8));
    if (overlapX <= 0 || overlapY <= 0) continue;

    const zW = Math.max(1, z.maxX - z.minX);
    const zH = Math.max(1, z.maxY - z.minY);
    const strongOverlapY =
      overlapY >= Math.min(boxH, zH) * 0.4 || (centerY >= z.minY - 0.8 && centerY <= z.maxY + 0.8);
    // Avoid wiping an entire multi-word line/run or neighboring word when the redaction zone only grazes it
    const isMuchWiderRun = boxW > zW * 1.45 && boxW > 18;
    const strongOverlapX = isMuchWiderRun
      ? overlapX >= boxW * 0.62
      : overlapX >= boxW * 0.52 ||
        (overlapX >= zW * 0.68 && boxW <= zW * 1.35) ||
        (centerX >= z.minX - 0.6 && centerX <= z.maxX + 0.6 && boxW <= zW * 1.35);

    if (strongOverlapX && strongOverlapY) {
      return z;
    }
  }
  return null;
}

interface RedactStreamResult {
  bytes: Uint8Array;
  modified: boolean;
  removedOps: number;
  usedFonts: Set<string>;
  usedCodesByFont: Map<string, Set<number>>;
  redactedBlockIds: Set<string>;
  invisibleRedactedBlockIds: Set<string>;
}

/**
 * Esegue la scansione di uno stream PDF decodificato, rimuovendo fisicamente gli operatori
 * Tj / TJ / ' / " che ricadono nelle zone di redazione e tracciando i codici glifo superstiti.
 */
function redactDecodedStream(
  bytes: Uint8Array,
  zones: PdfRedactionZone[],
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  initialCtm: Matrix6,
  pageRefStack: Set<string>,
  onFormXObject?: (xObjName: string, currentCtm: Matrix6) => void
): RedactStreamResult {
  const tokens = tokenizeContentStream(bytes);
  const resolverCache = new Map<string, ParsedFontMetrics>();

  const chunks: Uint8Array[] = [];
  let cursor = 0;
  let modified = false;
  let removedOps = 0;
  const usedFonts = new Set<string>();
  const redactedBlockIds = new Set<string>();
  const invisibleRedactedBlockIds = new Set<string>();

  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  const stateStack: Array<{
    ctm: Matrix6;
    font: string;
    tfs: number;
    tc: number;
    tw: number;
    th: number;
    tl: number;
    trMode: number;
  }> = [];

  let currentFont = '';
  let tfs = 12;
  let tc = 0;
  let tw = 0;
  let th = 1;
  let tl = 0;
  let trMode = 0;
  let tm: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;
  let tlm: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;
  let operands: StreamToken[] = [];

  // Traccia i blocchi Marked Content (BDC/BMC ... EMC) per rimuovere eventuali /ActualText o /Alt sul testo redatto
  const mcStack: Array<{
    tagName?: string;
    propTok?: StreamToken;
    bdcTok?: StreamToken;
    redactedInside: boolean;
  }> = [];
  const redactedBdcInlineSpans: Array<{ start: number; end: number; tagName: string }> = [];
  const redactedPropertyNames = new Set<string>();

  const markRedactionInsideMc = () => {
    for (const frame of mcStack) {
      frame.redactedInside = true;
    }
  };

  const emitOriginalUpTo = (endPos: number) => {
    if (endPos > cursor) {
      chunks.push(bytes.subarray(cursor, endPos));
      cursor = endPos;
    }
  };

  const replaceSpanWith = (spanStart: number, spanEnd: number, replacementAscii: string) => {
    emitOriginalUpTo(spanStart);
    chunks.push(ASCII_ENCODER.encode(replacementAscii));
    cursor = spanEnd;
    modified = true;
  };

  for (const tok of tokens) {
    if (tok.kind !== 'operator') {
      operands.push(tok);
      continue;
    }

    const op = tok.textValue || '';
    const stmtStart = operands.length > 0 ? operands[0].start : tok.start;
    const stmtEnd = tok.end;

    if (op === 'q') {
      stateStack.push({
        ctm: [...ctm] as Matrix6,
        font: currentFont,
        tfs,
        tc,
        tw,
        th,
        tl,
        trMode,
      });
    } else if (op === 'Q') {
      const prev = stateStack.pop();
      if (prev) {
        ctm = prev.ctm;
        currentFont = prev.font;
        tfs = prev.tfs;
        tc = prev.tc;
        tw = prev.tw;
        th = prev.th;
        tl = prev.tl;
        trMode = prev.trMode;
      }
    } else if (op === 'cm' && operands.length >= 6) {
      const m: Matrix6 = [
        operands[operands.length - 6].numValue ?? 1,
        operands[operands.length - 5].numValue ?? 0,
        operands[operands.length - 4].numValue ?? 0,
        operands[operands.length - 3].numValue ?? 1,
        operands[operands.length - 2].numValue ?? 0,
        operands[operands.length - 1].numValue ?? 0,
      ];
      ctm = multiplyMatrix(m, ctm);
    } else if (op === 'BT') {
      tm = [...IDENTITY_MATRIX] as Matrix6;
      tlm = [...IDENTITY_MATRIX] as Matrix6;
    } else if (op === 'Tf' && operands.length >= 2) {
      currentFont = operands[operands.length - 2].textValue || '';
      tfs = operands[operands.length - 1].numValue ?? 12;
      if (currentFont) usedFonts.add(currentFont);
    } else if (op === 'Tc' && operands.length >= 1) {
      tc = operands[operands.length - 1].numValue ?? 0;
    } else if (op === 'Tw' && operands.length >= 1) {
      tw = operands[operands.length - 1].numValue ?? 0;
    } else if (op === 'Tz' && operands.length >= 1) {
      th = (operands[operands.length - 1].numValue ?? 100) / 100;
    } else if (op === 'TL' && operands.length >= 1) {
      tl = operands[operands.length - 1].numValue ?? 0;
    } else if (op === 'Tr' && operands.length >= 1) {
      trMode = operands[operands.length - 1].numValue ?? 0;
    } else if (op === 'Tm' && operands.length >= 6) {
      const m: Matrix6 = [
        operands[operands.length - 6].numValue ?? 1,
        operands[operands.length - 5].numValue ?? 0,
        operands[operands.length - 4].numValue ?? 0,
        operands[operands.length - 3].numValue ?? 1,
        operands[operands.length - 2].numValue ?? 0,
        operands[operands.length - 1].numValue ?? 0,
      ];
      tm = m;
      tlm = [...m] as Matrix6;
    } else if ((op === 'Td' || op === 'TD') && operands.length >= 2) {
      const tx = operands[operands.length - 2].numValue ?? 0;
      const ty = operands[operands.length - 1].numValue ?? 0;
      if (op === 'TD') tl = -ty;
      tlm = multiplyMatrix([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm] as Matrix6;
    } else if (op === 'T*') {
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -tl], tlm);
      tm = [...tlm] as Matrix6;
    } else if (op === 'BDC' && operands.length >= 2) {
      const tagTok = operands[operands.length - 2];
      const propTok = operands[operands.length - 1];
      mcStack.push({
        tagName: tagTok.textValue,
        propTok,
        bdcTok: tok,
        redactedInside: false,
      });
    } else if (op === 'BMC') {
      mcStack.push({ redactedInside: false });
    } else if (op === 'EMC') {
      const closed = mcStack.pop();
      if (closed?.redactedInside) {
        if (closed.propTok?.kind === 'dict' && closed.bdcTok && closed.tagName) {
          redactedBdcInlineSpans.push({
            start: closed.propTok.start,
            end: closed.bdcTok.end,
            tagName: closed.tagName,
          });
        } else if (closed.propTok?.kind === 'name' && closed.propTok.textValue) {
          redactedPropertyNames.add(closed.propTok.textValue);
        }
      }
    } else if (op === 'Do' && operands.length >= 1) {
      const xObjName = operands[operands.length - 1].textValue;
      if (xObjName && onFormXObject && !pageRefStack.has(xObjName)) {
        onFormXObject(xObjName, ctm);
      }
    } else if (op === 'Tj' && operands.length >= 1) {
      const strTok = operands[operands.length - 1];
      const adv = measureTokenAdvanceTextSpace(
        bytes,
        strTok,
        primaryDict,
        fallbackDict,
        currentFont,
        tfs,
        th,
        tc,
        tw,
        resolverCache
      );
      const hit = findMatchingRedactionZone(zones, tm, ctm, adv, tfs);
      if (hit) {
        removedOps++;
        redactedBlockIds.add(hit.blockId);
        if (trMode === 3) invisibleRedactedBlockIds.add(hit.blockId);
        markRedactionInsideMc();
        // Advance Tm WITHOUT mutating Tlm (using TJ numeric shift instead of Td)
        const denom = Math.abs(tfs) * th;
        if (Math.abs(denom) >= 0.05) {
          const tjShift = -Math.round((adv / denom) * 1000);
          replaceSpanWith(stmtStart, stmtEnd, tjShift !== 0 ? ` [${tjShift}] TJ ` : ' ');
        } else {
          const nextTm = multiplyMatrix([1, 0, 0, 1, adv, 0], tm);
          replaceSpanWith(
            stmtStart,
            stmtEnd,
            ` ${nextTm[0].toFixed(4)} ${nextTm[1].toFixed(4)} ${nextTm[2].toFixed(4)} ${nextTm[3].toFixed(4)} ${nextTm[4].toFixed(2)} ${nextTm[5].toFixed(2)} Tm `
          );
        }
      }
      tm = multiplyMatrix([1, 0, 0, 1, adv, 0], tm);
    } else if (op === "'" && operands.length >= 1) {
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -tl], tlm);
      tm = [...tlm] as Matrix6;
      const strTok = operands[operands.length - 1];
      const adv = measureTokenAdvanceTextSpace(
        bytes,
        strTok,
        primaryDict,
        fallbackDict,
        currentFont,
        tfs,
        th,
        tc,
        tw,
        resolverCache
      );
      const hit = findMatchingRedactionZone(zones, tm, ctm, adv, tfs);
      if (hit) {
        removedOps++;
        redactedBlockIds.add(hit.blockId);
        if (trMode === 3) invisibleRedactedBlockIds.add(hit.blockId);
        markRedactionInsideMc();
        const denom = Math.abs(tfs) * th;
        if (Math.abs(denom) >= 0.05) {
          const tjShift = -Math.round((adv / denom) * 1000);
          replaceSpanWith(stmtStart, stmtEnd, tjShift !== 0 ? ` T* [${tjShift}] TJ ` : ' T* ');
        } else {
          replaceSpanWith(stmtStart, stmtEnd, ' T* ');
        }
      }
      tm = multiplyMatrix([1, 0, 0, 1, adv, 0], tm);
    } else if (op === '"' && operands.length >= 3) {
      tw = operands[operands.length - 3].numValue ?? tw;
      tc = operands[operands.length - 2].numValue ?? tc;
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -tl], tlm);
      tm = [...tlm] as Matrix6;
      const strTok = operands[operands.length - 1];
      const adv = measureTokenAdvanceTextSpace(
        bytes,
        strTok,
        primaryDict,
        fallbackDict,
        currentFont,
        tfs,
        th,
        tc,
        tw,
        resolverCache
      );
      const hit = findMatchingRedactionZone(zones, tm, ctm, adv, tfs);
      if (hit) {
        removedOps++;
        redactedBlockIds.add(hit.blockId);
        if (trMode === 3) invisibleRedactedBlockIds.add(hit.blockId);
        markRedactionInsideMc();
        const denom = Math.abs(tfs) * th;
        if (Math.abs(denom) >= 0.05) {
          const tjShift = -Math.round((adv / denom) * 1000);
          replaceSpanWith(
            stmtStart,
            stmtEnd,
            tjShift !== 0 ? ` ${tw} Tw ${tc} Tc T* [${tjShift}] TJ ` : ` ${tw} Tw ${tc} Tc T* `
          );
        } else {
          replaceSpanWith(stmtStart, stmtEnd, ` ${tw} Tw ${tc} Tc T* `);
        }
      }
      tm = multiplyMatrix([1, 0, 0, 1, adv, 0], tm);
    } else if (op === 'TJ' && operands.length >= 1) {
      const arrTok = operands[operands.length - 1];
      if (arrTok.kind === 'array' && arrTok.items) {
        let localTm: Matrix6 = [...tm] as Matrix6;
        let totalAdv = 0;
        let anyRemovedInArray = false;
        let keptStringsCount = 0;

        for (const item of arrTok.items) {
          if (item.kind === 'number') {
            const n = item.numValue ?? 0;
            const shift = -(n / 1000) * Math.abs(tfs) * th;
            localTm = multiplyMatrix([1, 0, 0, 1, shift, 0], localTm);
            totalAdv += shift;
          } else if (item.kind === 'string' || item.kind === 'hex') {
            const adv = measureTokenAdvanceTextSpace(
              bytes,
              item,
              primaryDict,
              fallbackDict,
              currentFont,
              tfs,
              th,
              tc,
              tw,
              resolverCache
            );
            const hit = findMatchingRedactionZone(zones, localTm, ctm, adv, tfs);
            if (hit) {
              anyRemovedInArray = true;
              removedOps++;
              redactedBlockIds.add(hit.blockId);
              if (trMode === 3) invisibleRedactedBlockIds.add(hit.blockId);
              markRedactionInsideMc();
            } else {
              keptStringsCount++;
            }
            localTm = multiplyMatrix([1, 0, 0, 1, adv, 0], localTm);
            totalAdv += adv;
          }
        }

        if (anyRemovedInArray) {
          if (keptStringsCount === 0) {
            const denom = Math.abs(tfs) * th;
            if (Math.abs(denom) >= 0.05) {
              const tjShift = -Math.round((totalAdv / denom) * 1000);
              replaceSpanWith(stmtStart, stmtEnd, tjShift !== 0 ? ` [${tjShift}] TJ ` : ' ');
            } else {
              const nextTm = multiplyMatrix([1, 0, 0, 1, totalAdv, 0], tm);
              replaceSpanWith(
                stmtStart,
                stmtEnd,
                ` ${nextTm[0].toFixed(4)} ${nextTm[1].toFixed(4)} ${nextTm[2].toFixed(4)} ${nextTm[3].toFixed(4)} ${nextTm[4].toFixed(2)} ${nextTm[5].toFixed(2)} Tm `
              );
            }
          } else {
            // Ricostruisci l'array TJ mantenendo intatti esclusivamente i byte binari degli item non rimossi
            emitOriginalUpTo(arrTok.start);
            chunks.push(ASCII_ENCODER.encode('['));
            let subTm: Matrix6 = [...tm] as Matrix6;
            for (const item of arrTok.items) {
              if (item.kind === 'number') {
                chunks.push(bytes.subarray(item.start, item.end));
                chunks.push(ASCII_ENCODER.encode(' '));
                const n = item.numValue ?? 0;
                subTm = multiplyMatrix([1, 0, 0, 1, -(n / 1000) * Math.abs(tfs) * th, 0], subTm);
              } else if (item.kind === 'string' || item.kind === 'hex') {
                const adv = measureTokenAdvanceTextSpace(
                  bytes,
                  item,
                  primaryDict,
                  fallbackDict,
                  currentFont,
                  tfs,
                  th,
                  tc,
                  tw,
                  resolverCache
                );
                const hit = findMatchingRedactionZone(zones, subTm, ctm, adv, tfs);
                if (hit) {
                  const denom = Math.abs(tfs) * th;
                  if (Math.abs(denom) >= 0.05) {
                    const tjAdvanceNum = -Math.round((adv / denom) * 1000);
                    if (tjAdvanceNum !== 0) {
                      chunks.push(ASCII_ENCODER.encode(`${tjAdvanceNum} `));
                    }
                  }
                } else {
                  chunks.push(bytes.subarray(item.start, item.end));
                  chunks.push(ASCII_ENCODER.encode(' '));
                }
                subTm = multiplyMatrix([1, 0, 0, 1, adv, 0], subTm);
              }
            }
            chunks.push(ASCII_ENCODER.encode('] TJ'));
            cursor = stmtEnd;
            modified = true;
          }
        }
        tm = localTm;
      }
    }

    operands = [];
  }

  emitOriginalUpTo(bytes.length);

  let out = bytes;
  if (modified) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
  }

  // Ricalcola i font e i codici glifo effettivamente utilizzati dagli operatori di testo superstiti
  const cleanTokens = modified ? tokenizeContentStream(out) : tokens;
  const remainingFonts = new Set<string>();
  const usedCodesByFont = new Map<string, Set<number>>();
  let activeFont = '';
  const fontStack: string[] = [];

  const recordTokenCodes = (tok: StreamToken) => {
    if (!activeFont) return;
    remainingFonts.add(activeFont);
    const metrics = getFontMetrics(primaryDict, fallbackDict, activeFont, resolverCache);
    let set = usedCodesByFont.get(activeFont);
    if (!set) {
      set = new Set<number>();
      usedCodesByFont.set(activeFont, set);
    }
    if (tok.kind === 'string' || tok.kind === 'hex') {
      for (const c of extractTokenGlyphCodes(out, tok, metrics.isType0)) {
        set.add(c);
      }
    } else if (tok.kind === 'array' && tok.items) {
      for (const item of tok.items) {
        if (item.kind === 'string' || item.kind === 'hex') {
          for (const c of extractTokenGlyphCodes(out, item, metrics.isType0)) {
            set.add(c);
          }
        }
      }
    }
  };

  for (let idx = 0; idx < cleanTokens.length; idx++) {
    const t = cleanTokens[idx];
    if (t.kind !== 'operator') continue;
    if (t.textValue === 'q') {
      fontStack.push(activeFont);
    } else if (t.textValue === 'Q') {
      activeFont = fontStack.pop() ?? '';
    } else if (t.textValue === 'Tf' && idx >= 2) {
      const fTok = cleanTokens[idx - 2];
      if (fTok.kind === 'name' && fTok.textValue) {
        activeFont = fTok.textValue;
      }
    } else if (
      (t.textValue === 'Tj' || t.textValue === 'TJ' || t.textValue === "'" || t.textValue === '"') &&
      idx >= 1
    ) {
      recordTokenCodes(cleanTokens[idx - 1]);
    }
  }

  if (!modified) {
    return {
      bytes,
      modified: false,
      removedOps: 0,
      usedFonts: remainingFonts,
      usedCodesByFont,
      redactedBlockIds,
      invisibleRedactedBlockIds,
    };
  }

  // Pulisci eventuali proprietà /ActualText o /Alt nei dizionari /Resources/Properties referenziati dai blocchi redatti
  if (redactedPropertyNames.size > 0) {
    try {
      const resDict = primaryDict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      const propsDict = resDict?.lookupMaybe(PDFName.of('Properties'), PDFDict);
      if (propsDict) {
        for (const pName of redactedPropertyNames) {
          const propObj = propsDict.lookupMaybe(PDFName.of(pName), PDFDict);
          if (propObj) {
            propObj.delete(PDFName.of('ActualText'));
            propObj.delete(PDFName.of('Alt'));
            propObj.delete(PDFName.of('E'));
          }
        }
      }
    } catch {
      // Ignora errori su Properties non standard
    }
  }

  // Rimuovi operatori Tf orfani e dizionari BDC inline contenenti /ActualText o /Alt su blocchi redatti
  const cleanupSpans: Array<{ start: number; end: number; replacement: string }> = [];

  for (let idx = 2; idx < cleanTokens.length; idx++) {
    const t = cleanTokens[idx];
    if (t.kind === 'operator' && t.textValue === 'Tf') {
      const fTok = cleanTokens[idx - 2];
      const sizeTok = cleanTokens[idx - 1];
      if (
        fTok.kind === 'name' &&
        sizeTok.kind === 'number' &&
        fTok.textValue &&
        !remainingFonts.has(fTok.textValue)
      ) {
        cleanupSpans.push({ start: fTok.start, end: t.end, replacement: ' ' });
      }
    }
  }

  if (redactedBdcInlineSpans.length > 0) {
    for (let idx = 2; idx < cleanTokens.length; idx++) {
      const t = cleanTokens[idx];
      if (t.kind === 'operator' && t.textValue === 'BDC') {
        const tagTok = cleanTokens[idx - 2];
        const propTok = cleanTokens[idx - 1];
        if (propTok.kind === 'dict' && tagTok.kind === 'name') {
          const dictAscii = bytesToAscii(out, propTok.start, propTok.end);
          if (dictAscii.includes('/ActualText') || dictAscii.includes('/Alt')) {
            // Sostituisci "<< ... >> BDC" con "BMC" mantenendo bilanciato EMC ma eliminando le stringhe /ActualText
            cleanupSpans.push({ start: propTok.start, end: t.end, replacement: 'BMC' });
          }
        }
      }
    }
  }

  cleanupSpans.sort((a, b) => a.start - b.start);

  let finalOut = out;
  if (cleanupSpans.length > 0) {
    const tfChunks: Uint8Array[] = [];
    let cPos = 0;
    for (const sp of cleanupSpans) {
      if (sp.start < cPos) continue;
      if (sp.start > cPos) tfChunks.push(out.subarray(cPos, sp.start));
      tfChunks.push(ASCII_ENCODER.encode(sp.replacement));
      cPos = sp.end;
    }
    if (cPos < out.length) tfChunks.push(out.subarray(cPos));
    let fLen = 0;
    for (const c of tfChunks) fLen += c.length;
    finalOut = new Uint8Array(fLen);
    let fOff = 0;
    for (const c of tfChunks) {
      finalOut.set(c, fOff);
      fOff += c.length;
    }
  }

  return {
    bytes: finalOut,
    modified: true,
    removedOps,
    usedFonts: remainingFonts,
    usedCodesByFont,
    redactedBlockIds,
    invisibleRedactedBlockIds,
  };
}

/**
 * Rimuove da una mappa CMap /ToUnicode le voci bfchar/bfrange relative a codici glifo non più usati,
 * clonando il dizionario font e lo stream ToUnicode per non alterare altre pagine.
 */
function pruneUnusedCodesFromToUnicodeStream(
  cmapText: string,
  usedCodes: Set<number>
): { rewritten: string; removedCount: number } {
  let removedCount = 0;
  let result = cmapText;

  // 1. Espandi eventuali bfrange in bfchar filtrate solo sui codici ancora presenti
  result = result.replace(
    /(\d+)\s+beginbfrange([\s\S]*?)endbfrange/g,
    (_full, _count, body: string) => {
      const keptLines: string[] = [];
      const rangeRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g;
      let match: RegExpExecArray | null;
      while ((match = rangeRegex.exec(body)) !== null) {
        const startCode = parseInt(match[1], 16);
        const endCode = parseInt(match[2], 16);
        const hexWidth = Math.max(2, match[1].length);

        if (endCode - startCode > 512) {
          // Range molto esteso: mantienilo invariato per evitare espansioni eccessive
          keptLines.push(match[0]);
          continue;
        }

        if (match[3]) {
          let dstCode = parseInt(match[3], 16);
          const dstWidth = Math.max(4, match[3].length);
          for (let c = startCode; c <= endCode; c++) {
            if (usedCodes.has(c)) {
              const srcHex = c.toString(16).toUpperCase().padStart(hexWidth, '0');
              const dstHex = dstCode.toString(16).toUpperCase().padStart(dstWidth, '0');
              keptLines.push(`<${srcHex}> <${srcHex}> <${dstHex}>`);
            } else {
              removedCount++;
            }
            dstCode++;
          }
        } else if (match[4]) {
          const items = match[4].match(/<[0-9A-Fa-f]+>/g) ?? [];
          for (let offset = 0; offset <= endCode - startCode && offset < items.length; offset++) {
            const c = startCode + offset;
            if (usedCodes.has(c)) {
              const srcHex = c.toString(16).toUpperCase().padStart(hexWidth, '0');
              keptLines.push(`<${srcHex}> <${srcHex}> ${items[offset]}`);
            } else {
              removedCount++;
            }
          }
        }
      }

      if (keptLines.length === 0) return '';
      return `${keptLines.length} beginbfrange\n${keptLines.join('\n')}\nendbfrange`;
    }
  );

  // 2. Filtra le voci singole beginbfchar
  result = result.replace(
    /(\d+)\s+beginbfchar([\s\S]*?)endbfchar/g,
    (_full, _count, body: string) => {
      const keptLines: string[] = [];
      const pairRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let match: RegExpExecArray | null;
      while ((match = pairRegex.exec(body)) !== null) {
        const code = parseInt(match[1], 16);
        if (usedCodes.has(code)) {
          keptLines.push(match[0]);
        } else {
          removedCount++;
        }
      }
      if (keptLines.length === 0) return '';
      return `${keptLines.length} beginbfchar\n${keptLines.join('\n')}\nendbfchar`;
    }
  );

  return { rewritten: result, removedCount };
}

/**
 * Per i font rimasti parzialmente in uso sulla pagina modificata, clona il dizionario /Font
 * e rimuove da /ToUnicode e /Encoding/Differences i codici carattere usati solo nel testo eliminato.
 */
function pruneGlyphMappingsInActiveFonts(
  pdfDoc: PDFDocument,
  resourcesDict: PDFDict | undefined,
  usedCodesByFont: Map<string, Set<number>>
): number {
  if (!resourcesDict || usedCodesByFont.size === 0) return 0;
  const fontDict = resourcesDict.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fontDict) return 0;

  const ctx = pdfDoc.context;
  let prunedTotal = 0;

  for (const [fontName, usedCodes] of usedCodesByFont.entries()) {
    if (usedCodes.size === 0) continue;
    const rawFontEntry = fontDict.get(PDFName.of(fontName));
    const fontObj = ctx.lookup(rawFontEntry);
    if (!(fontObj instanceof PDFDict)) continue;

    let clonedFontDict: PDFDict | null = null;
    const ensureClonedFont = (): PDFDict => {
      if (clonedFontDict) return clonedFontDict;
      clonedFontDict = fontObj.clone(ctx);
      const clonedRef = ctx.register(clonedFontDict);
      fontDict.set(PDFName.of(fontName), clonedRef);
      return clonedFontDict;
    };

    // 1. Pulisci /ToUnicode CMap dai caratteri non più presenti nello stream
    const toUnicodeObj = fontObj.get(PDFName.of('ToUnicode'));
    const toUnicodeStream = ctx.lookup(toUnicodeObj);
    if (toUnicodeStream instanceof PDFRawStream) {
      try {
        const rawCmap = decodePDFRawStream(toUnicodeStream).decode();
        const cmapText = bytesToAscii(rawCmap, 0, rawCmap.length);
        const { rewritten, removedCount } = pruneUnusedCodesFromToUnicodeStream(cmapText, usedCodes);
        if (removedCount > 0) {
          const targetFont = ensureClonedFont();
          const newCmapStream = ctx.flateStream(ASCII_ENCODER.encode(rewritten));
          const newCmapRef = ctx.register(newCmapStream);
          targetFont.set(PDFName.of('ToUnicode'), newCmapRef);
          prunedTotal += removedCount;
        }
      } catch {
        // Ignora CMap non decodificabili
      }
    }

    // 2. Pulisci /Encoding /Differences rimuovendo i nomi glifo dei codici eliminati
    const encObj = fontObj.get(PDFName.of('Encoding'));
    const encDict = ctx.lookup(encObj);
    if (encDict instanceof PDFDict) {
      const diffArr = encDict.lookupMaybe(PDFName.of('Differences'), PDFArray);
      if (diffArr && diffArr.size() > 0) {
        const newDiffs: PDFObject[] = [];
        let codeCursor = 0;
        let removedDiffs = 0;
        let pendingRunStart = -1;
        let pendingNames: PDFName[] = [];

        const flushRun = () => {
          if (pendingNames.length > 0 && pendingRunStart >= 0) {
            newDiffs.push(PDFNumber.of(pendingRunStart));
            for (const n of pendingNames) newDiffs.push(n);
          }
          pendingRunStart = -1;
          pendingNames = [];
        };

        for (let i = 0; i < diffArr.size(); i++) {
          const item = ctx.lookup(diffArr.get(i));
          if (item instanceof PDFNumber) {
            flushRun();
            codeCursor = item.asNumber();
          } else if (item instanceof PDFName) {
            if (usedCodes.has(codeCursor)) {
              if (pendingRunStart === -1) pendingRunStart = codeCursor;
              pendingNames.push(item);
            } else {
              flushRun();
              removedDiffs++;
            }
            codeCursor++;
          }
        }
        flushRun();

        if (removedDiffs > 0) {
          const targetFont = ensureClonedFont();
          const clonedEnc = encDict.clone(ctx);
          const rebuiltArr = ctx.obj([]);
          for (const entry of newDiffs) rebuiltArr.push(entry);
          clonedEnc.set(PDFName.of('Differences'), rebuiltArr);
          targetFont.set(PDFName.of('Encoding'), ctx.register(clonedEnc));
          prunedTotal += removedDiffs;
        }
      }
    }
  }

  return prunedTotal;
}

/**
 * Raccoglie ricorsivamente tutti i PDFRef raggiungibili a partire da un oggetto PDF radice.
 */
function collectReachableRefs(
  ctx: PDFDocument['context'],
  rootObj: PDFObject | undefined,
  reachable: Set<string>
): void {
  const stack: PDFObject[] = rootObj ? [rootObj] : [];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    if (current instanceof PDFRef) {
      const key = current.toString();
      if (reachable.has(key)) continue;
      reachable.add(key);
      const resolved = ctx.lookup(current);
      if (resolved) stack.push(resolved);
      continue;
    }

    if (current instanceof PDFArray) {
      for (let i = 0; i < current.size(); i++) {
        stack.push(current.get(i));
      }
      continue;
    }

    if (current instanceof PDFDict) {
      for (const [, val] of current.entries()) {
        stack.push(val);
      }
      continue;
    }

    if (current instanceof PDFRawStream) {
      for (const [, val] of current.dict.entries()) {
        stack.push(val);
      }
    }
  }
}

/**
 * Rimuove fisicamente dal Content Stream della pagina (e da eventuali Form XObject innestati)
 * tutti gli operatori stringa/testo corrispondenti alle zone di redazione, appiattisce/elimina
 * le annotazioni sovrapposte e rimuove da /Resources/Font eventuali font e mappature glifo orfane.
 */
export function redactPdfPageContentStream(
  pdfDoc: PDFDocument,
  page: PDFPage,
  zones: PdfRedactionZone[],
  compressStreams: boolean
): StreamRedactionStats {
  const stats: StreamRedactionStats = {
    removedOperatorsCount: 0,
    removedFontsCount: 0,
    removedAnnotationsCount: 0,
    prunedGlyphMappingsCount: 0,
    removedOrphanObjectsCount: 0,
    redactedBlockIds: new Set<string>(),
    invisibleRedactedBlockIds: new Set<string>(),
  };

  if (zones.length === 0) return stats;

  const ctx = pdfDoc.context;
  const pageDict = page.node;
  ensureOwnPageResources(pdfDoc, pageDict);
  const usedFontsAcrossPage = new Set<string>();
  const usedCodesAcrossPage = new Map<string, Set<number>>();

  const mergeUsedCodes = (src: Map<string, Set<number>>) => {
    for (const [fName, codes] of src.entries()) {
      let target = usedCodesAcrossPage.get(fName);
      if (!target) {
        target = new Set<number>();
        usedCodesAcrossPage.set(fName, target);
      }
      codes.forEach((c) => target!.add(c));
    }
  };

  const processFormXObject = (
    ownerDict: PDFDict,
    xObjName: string,
    currentCtm: Matrix6,
    visited: Set<string>,
    depth = 0
  ) => {
    if (depth > 6) return;
    try {
      const resources =
        getInheritedResources(ownerDict) ?? getInheritedResources(pageDict);
      const xObjDict = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      if (!xObjDict) return;
      const refOrObj = xObjDict.get(PDFName.of(xObjName));
      const xStream = ctx.lookup(refOrObj);
      if (!(xStream instanceof PDFRawStream)) return;
      const subtype = xStream.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype !== 'Form') return;

      let formMatrix: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;
      const mArr = xStream.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
      if (mArr && mArr.size() === 6) {
        formMatrix = [
          ctx.lookupMaybe(mArr.get(0), PDFNumber)?.asNumber() ?? 1,
          ctx.lookupMaybe(mArr.get(1), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(2), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(3), PDFNumber)?.asNumber() ?? 1,
          ctx.lookupMaybe(mArr.get(4), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(5), PDFNumber)?.asNumber() ?? 0,
        ];
      }

      const combinedCtm = multiplyMatrix(formMatrix, currentCtm);
      const decoded = decodePDFRawStream(xStream).decode();
      const nextVisited = new Set(visited);
      nextVisited.add(xObjName);

      const res = redactDecodedStream(
        decoded,
        zones,
        xStream.dict,
        ownerDict,
        combinedCtm,
        nextVisited,
        (nestedName, nestedCtm) =>
          processFormXObject(xStream.dict, nestedName, nestedCtm, nextVisited, depth + 1)
      );

      if (!xStream.dict.has(PDFName.of('Resources'))) {
        res.usedFonts.forEach((f) => usedFontsAcrossPage.add(f));
        mergeUsedCodes(res.usedCodesByFont);
      }

      if (res.modified) {
        stats.removedOperatorsCount += res.removedOps;
        res.redactedBlockIds.forEach((id) => stats.redactedBlockIds.add(id));
        res.invisibleRedactedBlockIds.forEach((id) => stats.invisibleRedactedBlockIds.add(id));

        const newDictEntries: Record<string, PDFObject> = {};
        for (const [k, v] of xStream.dict.entries()) {
          const keyName = k.decodeText();
          if (keyName === 'Length' || keyName === 'Filter' || keyName === 'DecodeParms') continue;
          newDictEntries[keyName] = v;
        }
        const replacementStream = compressStreams
          ? ctx.flateStream(res.bytes, newDictEntries)
          : ctx.stream(res.bytes, newDictEntries);
        const newRef = ctx.register(replacementStream);
        xObjDict.set(PDFName.of(xObjName), newRef);

        const formRes = xStream.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (formRes) {
          stats.prunedGlyphMappingsCount += pruneGlyphMappingsInActiveFonts(
            pdfDoc,
            formRes,
            res.usedCodesByFont
          );
        }
      }
    } catch {
      // Non fatale su XObject non standard
    }
  };

  // Decodifica e concatena tutti i Content Stream della pagina (singolo o array) per preservare lo stato grafico continuo
  const rawContentsObj = pageDict.get(PDFName.of('Contents'));
  const resolvedContents = ctx.lookup(rawContentsObj);
  const decodedParts: Uint8Array[] = [];

  if (resolvedContents instanceof PDFRawStream) {
    try {
      decodedParts.push(decodePDFRawStream(resolvedContents).decode());
    } catch {
      // Ignora stream non decodificabili
    }
  } else if (resolvedContents instanceof PDFArray) {
    for (let i = 0; i < resolvedContents.size(); i++) {
      const item = ctx.lookup(resolvedContents.get(i));
      if (item instanceof PDFRawStream) {
        try {
          decodedParts.push(decodePDFRawStream(item).decode());
          decodedParts.push(ASCII_ENCODER.encode('\n'));
        } catch {
          // Ignora singolo sotto-stream corrotto
        }
      }
    }
  }

  if (decodedParts.length > 0) {
    let totalBytes = 0;
    for (const p of decodedParts) totalBytes += p.length;
    const combinedStreamBytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const p of decodedParts) {
      combinedStreamBytes.set(p, offset);
      offset += p.length;
    }

    try {
      const res = redactDecodedStream(
        combinedStreamBytes,
        zones,
        pageDict,
        null,
        IDENTITY_MATRIX,
        new Set<string>(),
        (xName, curCtm) => processFormXObject(pageDict, xName, curCtm, new Set<string>(), 1)
      );

      res.usedFonts.forEach((f) => usedFontsAcrossPage.add(f));
      mergeUsedCodes(res.usedCodesByFont);

      if (res.modified) {
        stats.removedOperatorsCount += res.removedOps;
        res.redactedBlockIds.forEach((id) => stats.redactedBlockIds.add(id));
        res.invisibleRedactedBlockIds.forEach((id) => stats.invisibleRedactedBlockIds.add(id));
        const newStream = compressStreams ? ctx.flateStream(res.bytes) : ctx.stream(res.bytes);
        const newRef = ctx.register(newStream);
        // Sostituisci /Contents con il nuovo stream redatto (il vecchio stream orfano verrà eliminato dal GC finale)
        pageDict.set(PDFName.of('Contents'), newRef);
      }
    } catch {
      // Se lo stream usa un filtro sconosciuto, interverrà il fallback di sicurezza
    }
  }

  // Pulizia dei font orfani da /Resources/Font e rimozione dei codici carattere eliminati dai font superstiti
  if (stats.removedOperatorsCount > 0) {
    try {
      const resources = getInheritedResources(pageDict);
      const fontDict = resources?.lookupMaybe(PDFName.of('Font'), PDFDict);
      if (fontDict) {
        const keysToDelete: PDFName[] = [];
        for (const [key] of fontDict.entries()) {
          const name = key.decodeText();
          if (!usedFontsAcrossPage.has(name)) {
            keysToDelete.push(key);
          }
        }
        for (const key of keysToDelete) {
          fontDict.delete(key);
          stats.removedFontsCount++;
        }
      }

      stats.prunedGlyphMappingsCount += pruneGlyphMappingsInActiveFonts(
        pdfDoc,
        resources,
        usedCodesAcrossPage
      );
    } catch {
      // Ignora errori nella pulizia font
    }
  }

  // Rimuovi annotazioni (/Annots: link, note, widget, popup) che ricadono nell'area redatta
  try {
    const annots = pageDict.Annots();
    if (annots && annots.size() > 0) {
      for (let i = annots.size() - 1; i >= 0; i--) {
        const annotDict = ctx.lookupMaybe(annots.get(i), PDFDict);
        const rectArr = annotDict?.lookupMaybe(PDFName.of('Rect'), PDFArray);
        if (!rectArr || rectArr.size() !== 4) continue;
        const ax1 = ctx.lookupMaybe(rectArr.get(0), PDFNumber)?.asNumber() ?? 0;
        const ay1 = ctx.lookupMaybe(rectArr.get(1), PDFNumber)?.asNumber() ?? 0;
        const ax2 = ctx.lookupMaybe(rectArr.get(2), PDFNumber)?.asNumber() ?? 0;
        const ay2 = ctx.lookupMaybe(rectArr.get(3), PDFNumber)?.asNumber() ?? 0;
        const aMinX = Math.min(ax1, ax2);
        const aMinY = Math.min(ay1, ay2);
        const aMaxX = Math.max(ax1, ax2);
        const aMaxY = Math.max(ay1, ay2);

        const hitsZone = zones.some(
          (z) => aMinX <= z.maxX && aMaxX >= z.minX && aMinY <= z.maxY && aMaxY >= z.minY
        );
        if (hitsZone) {
          annots.remove(i);
          stats.removedAnnotationsCount++;
        }
      }
      if (annots.size() === 0) {
        pageDict.delete(PDFName.of('Annots'));
      }
    }
  } catch {
    // Ignora errori su annotazioni malformate
  }

  // Rimuovi metadati e dati strutturali privati a livello di pagina
  pageDict.delete(PDFName.of('Metadata'));
  pageDict.delete(PDFName.of('PieceInfo'));
  pageDict.delete(PDFName.of('StructParents'));

  return stats;
}

/**
 * Pulisce in modo irreversibile metadati del documento, stream XMP, StructTreeRoot (testo nascosto
 * per accessibilità/tag), PieceInfo, AcroForm ed elimina fisicamente tutti gli oggetti indiretti
 * divenuti orfani (vecchi Content Stream non redatti, font eliminati, tabelle /ToUnicode e stream FontFile).
 */
export function pruneOrphanPdfObjects(pdfDoc: PDFDocument): number {
  const ctx = pdfDoc.context;
  const catalog = pdfDoc.catalog;

  const reachable = new Set<string>();
  if (ctx.trailerInfo.Root instanceof PDFObject) {
    collectReachableRefs(ctx, ctx.trailerInfo.Root, reachable);
  }
  collectReachableRefs(ctx, catalog, reachable);
  const infoRef = ctx.trailerInfo.Info;
  if (infoRef instanceof PDFObject) {
    collectReachableRefs(ctx, infoRef, reachable);
  }

  const refsToDelete: PDFRef[] = [];
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      refsToDelete.push(ref);
    }
  }

  for (const ref of refsToDelete) {
    ctx.delete(ref);
  }

  return refsToDelete.length;
}

export function scrubPdfDocumentMetadataAndOrphans(pdfDoc: PDFDocument): number {
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('');
  pdfDoc.setProducer('');

  const catalog = pdfDoc.catalog;

  catalog.delete(PDFName.of('Metadata'));
  catalog.delete(PDFName.of('StructTreeRoot'));
  catalog.delete(PDFName.of('MarkInfo'));
  catalog.delete(PDFName.of('PieceInfo'));
  catalog.delete(PDFName.of('AcroForm'));
  catalog.delete(PDFName.of('Outlines'));
  catalog.delete(PDFName.of('Names'));
  catalog.delete(PDFName.of('Dests'));

  for (const page of pdfDoc.getPages()) {
    page.node.delete(PDFName.of('Metadata'));
    page.node.delete(PDFName.of('PieceInfo'));
    page.node.delete(PDFName.of('StructParents'));
  }

  return pruneOrphanPdfObjects(pdfDoc);
}

/**
 * Ispeziona a livello binario/stream tutti gli oggetti indiretti del PDF esportato
 * per verificare che nessuna stringa eliminata sia ancora presente in chiaro o esadecimale.
 */
export async function findRawStreamLeakedPageIndices(
  exportedPdfBytes: Uint8Array,
  pageHiddenNeedles: Array<{ pageIndex: number; needles: string[] }>
): Promise<number[]> {
  const leaked = new Set<number>();
  if (pageHiddenNeedles.length === 0) return [];

  try {
    const doc = await pdfjsLibCheckOrPdfLibLoad(exportedPdfBytes);
    const pages = doc.getPages();

    const toUpperHexLatin1 = (s: string) => {
      let h = '';
      for (let i = 0; i < s.length; i++) {
        h += (s.charCodeAt(i) & 0xff).toString(16).toUpperCase().padStart(2, '0');
      }
      return h;
    };

    const toUpperHexUtf16Be = (s: string) => {
      let h = '';
      for (let i = 0; i < s.length; i++) {
        h += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
      }
      return h;
    };

    const objMap = new Map<string, PDFObject>();
    for (const [r, o] of doc.context.enumerateIndirectObjects()) {
      objMap.set(r.toString(), o);
    }

    for (const entry of pageHiddenNeedles) {
      const page = pages[entry.pageIndex];
      if (!page || entry.needles.length === 0) continue;

      const refsOnPage = new Set<string>();
      collectReachableRefs(doc.context, page.node, refsOnPage);

      let decodedText = '';
      let decodedUpperHex = '';

      for (const refStr of refsOnPage) {
        const obj = objMap.get(refStr);
        if (obj instanceof PDFRawStream) {
          try {
            const bytes = decodePDFRawStream(obj).decode();
            const latin1 = bytesToAscii(bytes, 0, bytes.length);
            decodedText += latin1 + '\n';
            decodedUpperHex += latin1.toUpperCase() + '\n';
          } catch {
            // ignore non-flate stream
          }
        }
      }

      for (const needle of entry.needles) {
        if (needle.length < 4) continue;
        if (
          decodedText.includes(needle) ||
          decodedUpperHex.includes(toUpperHexLatin1(needle)) ||
          decodedUpperHex.includes(toUpperHexUtf16Be(needle))
        ) {
          leaked.add(entry.pageIndex);
          break;
        }
      }
    }
  } catch {
    // Non bloccare l'esportazione
  }

  return Array.from(leaked);
}

async function pdfjsLibCheckOrPdfLibLoad(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true });
}

/**
 * Verifica se il quadrato unitario [0,0]..[1,1] trasformato dalla CTM corrente corrisponde
 * a una delle zone immagine marcate per eliminazione o spostamento.
 */
function findMatchingImageZone(
  zones: PdfImageRedactionZone[],
  ctm: Matrix6
): PdfImageRedactionZone | null {
  const [x00, y00] = applyMatrix(ctm, 0, 0);
  const [x10, y10] = applyMatrix(ctm, 1, 0);
  const [x01, y01] = applyMatrix(ctm, 0, 1);
  const [x11, y11] = applyMatrix(ctm, 1, 1);

  const iMinX = Math.min(x00, x10, x01, x11);
  const iMaxX = Math.max(x00, x10, x01, x11);
  const iMinY = Math.min(y00, y10, y01, y11);
  const iMaxY = Math.max(y00, y10, y01, y11);
  const iW = Math.max(1, iMaxX - iMinX);
  const iH = Math.max(1, iMaxY - iMinY);

  for (const z of zones) {
    const zW = Math.max(1, z.maxX - z.minX);
    const zH = Math.max(1, z.maxY - z.minY);

    const exactBounds =
      Math.abs(iMinX - z.minX) <= 3.0 &&
      Math.abs(iMaxX - z.maxX) <= 3.0 &&
      Math.abs(iMinY - z.minY) <= 3.0 &&
      Math.abs(iMaxY - z.maxY) <= 3.0;
    if (exactBounds) return z;

    const overlapX = Math.max(0, Math.min(iMaxX, z.maxX + 1) - Math.max(iMinX, z.minX - 1));
    const overlapY = Math.max(0, Math.min(iMaxY, z.maxY + 1) - Math.max(iMinY, z.minY - 1));
    if (overlapX <= 0 || overlapY <= 0) continue;

    if (
      overlapX >= Math.max(iW, zW) * 0.72 &&
      overlapY >= Math.max(iH, zH) * 0.72
    ) {
      return z;
    }
  }
  return null;
}

interface RedactImagesStreamResult {
  bytes: Uint8Array;
  modified: boolean;
  removedOps: number;
  usedImageXObjects: Set<string>;
  redactedImageIds: Set<string>;
}

function resolveXObjectStream(
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  tertiaryDict: PDFDict | null,
  xObjName: string
): PDFRawStream | null {
  const ctx = primaryDict.context;
  const checkOwner = (owner: PDFDict | null): PDFRawStream | null => {
    if (!owner) return null;
    const res = getInheritedResources(owner);
    const xObjDict = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xObjDict) return null;
    const refOrObj = xObjDict.get(PDFName.of(xObjName));
    const resolved = ctx.lookup(refOrObj);
    return resolved instanceof PDFRawStream ? resolved : null;
  };
  return checkOwner(primaryDict) ?? checkOwner(fallbackDict) ?? checkOwner(tertiaryDict);
}

function resolveExtGStateLineWidth(
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  tertiaryDict: PDFDict | null,
  gsName: string
): number | null {
  const ctx = primaryDict.context;
  const checkOwner = (owner: PDFDict | null): number | null => {
    if (!owner) return null;
    const res = getInheritedResources(owner);
    const gsDict = res?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    if (!gsDict) return null;
    const entry = gsDict.get(PDFName.of(gsName));
    const resolved = ctx.lookupMaybe(entry, PDFDict);
    if (!resolved) return null;
    const lwNum = resolved.lookupMaybe(PDFName.of('LW'), PDFNumber);
    return lwNum ? lwNum.asNumber() : null;
  };
  return checkOwner(primaryDict) ?? checkOwner(fallbackDict) ?? checkOwner(tertiaryDict);
}

interface TrackedPathSubpath {
  ops: Array<{ start: number; end: number }>;
  pts: Array<[number, number]>;
  hasCurve: boolean;
  isRect: boolean;
}

const IMAGE_REDACT_PATH_PAINT_OPS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const IMAGE_REDACT_FILL_ONLY_OPS = new Set(['f', 'F', 'f*']);

function downgradeImplicitClosePaintOp(op: string): string {
  if (op === 's') return 'S';
  if (op === 'b') return 'B';
  if (op === 'b*') return 'B*';
  return op;
}

function matchSubpathToLineZone(
  sub: TrackedPathSubpath,
  ctm: Matrix6,
  effHalfStroke: number,
  lineZones: PdfImageRedactionZone[]
): PdfImageRedactionZone | null {
  if (sub.hasCurve || sub.pts.length < 2 || lineZones.length === 0) return null;

  let uMinX = Infinity;
  let uMinY = Infinity;
  let uMaxX = -Infinity;
  let uMaxY = -Infinity;
  const uPts: Array<[number, number]> = [];
  for (const [px, py] of sub.pts) {
    const [ux, uy] = applyMatrix(ctm, px, py);
    uPts.push([ux, uy]);
    if (ux < uMinX) uMinX = ux;
    if (ux > uMaxX) uMaxX = ux;
    if (uy < uMinY) uMinY = uy;
    if (uy > uMaxY) uMaxY = uy;
  }

  const uW = uMaxX - uMinX;
  const uH = uMaxY - uMinY;
  const isSingleSegment =
    !sub.isRect &&
    (uPts.length === 2 ||
      (uPts.length === 3 && Math.hypot(uPts[0][0] - uPts[2][0], uPts[0][1] - uPts[2][1]) < 0.6));
  const isCompactMultiCurve =
    !isSingleSegment &&
    !sub.isRect &&
    (sub.hasCurve || sub.pts.length >= 3) &&
    Math.max(uW, uH) < 320;

  if (!isSingleSegment && !isCompactMultiCurve && Math.min(uW, uH) > 10) return null;
  if (sub.isRect && uW > 12 && uH > 12) return null;

  const sMinX = uMinX - effHalfStroke;
  const sMaxX = uMaxX + effHalfStroke;
  const sMinY = uMinY - effHalfStroke;
  const sMaxY = uMaxY + effHalfStroke;
  const sW = Math.max(0.1, sMaxX - sMinX);
  const sH = Math.max(0.1, sMaxY - sMinY);

  for (const z of lineZones) {
    const zW = Math.max(0.1, z.maxX - z.minX);
    const zH = Math.max(0.1, z.maxY - z.minY);
    const tol = Math.max(2.0, effHalfStroke + 1.4);

    if (zW >= zH && zH <= 12 && zW >= 12) {
      if (sH > Math.max(12, zH + tol * 2)) continue;
      if (sMinY < z.minY - tol || sMaxY > z.maxY + tol) continue;
      const ox = Math.min(sMaxX, z.maxX + tol) - Math.max(sMinX, z.minX - tol);
      if (ox <= 0) continue;
      const containedDash =
        sMinX >= z.minX - tol && sMaxX <= z.maxX + tol && sW <= zW + tol * 2;
      if (containedDash || ox >= Math.max(sW, zW) * 0.72) {
        return z;
      }
    } else if (zH > zW && zW <= 12 && zH >= 12) {
      if (sW > Math.max(12, zW + tol * 2)) continue;
      if (sMinX < z.minX - tol || sMaxX > z.maxX + tol) continue;
      const oy = Math.min(sMaxY, z.maxY + tol) - Math.max(sMinY, z.minY - tol);
      if (oy <= 0) continue;
      const containedDash =
        sMinY >= z.minY - tol && sMaxY <= z.maxY + tol && sH <= zH + tol * 2;
      if (containedDash || oy >= Math.max(sH, zH) * 0.72) {
        return z;
      }
    } else if (isSingleSegment) {
      if (
        sMinX < z.minX - tol ||
        sMaxX > z.maxX + tol ||
        sMinY < z.minY - tol ||
        sMaxY > z.maxY + tol
      ) {
        continue;
      }
      const ox = Math.min(sMaxX, z.maxX + tol) - Math.max(sMinX, z.minX - tol);
      const oy = Math.min(sMaxY, z.maxY + tol) - Math.max(sMinY, z.minY - tol);
      if (ox >= Math.max(sW, zW) * 0.65 && oy >= Math.max(sH, zH) * 0.65) {
        return z;
      }
    } else if (isCompactMultiCurve && zW < 340 && zH < 340 && Math.min(zW, zH) >= 12) {
      const curveTol = Math.max(tol, 3.5);
      if (
        sMinX >= z.minX - curveTol &&
        sMaxX <= z.maxX + curveTol &&
        sMinY >= z.minY - curveTol &&
        sMaxY <= z.maxY + curveTol &&
        sW <= zW + curveTol * 2 &&
        sH <= zH + curveTol * 2
      ) {
        return z;
      }
    }
  }

  return null;
}

function redactImagesInDecodedStream(
  bytes: Uint8Array,
  zones: PdfImageRedactionZone[],
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null,
  tertiaryDict: PDFDict | null,
  initialCtm: Matrix6,
  pageRefStack: Set<string>,
  onFormXObject?: (xObjName: string, currentCtm: Matrix6) => void
): RedactImagesStreamResult {
  const isLineZone = (z: PdfImageRedactionZone) =>
    z.isLine === true || z.imageId.startsWith('line_');
  const rasterZones = zones.filter((z) => !isLineZone(z));
  const lineZones = zones.filter(isLineZone);

  const tokens = tokenizeContentStream(bytes);
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  let modified = false;
  let removedOps = 0;
  const usedImageXObjects = new Set<string>();
  const redactedImageIds = new Set<string>();

  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  let lineWidth = 1;
  const stack: Array<{ ctm: Matrix6; lineWidth: number }> = [];
  let operands: StreamToken[] = [];

  let pathStart = -1;
  let subpaths: TrackedPathSubpath[] = [];
  let curSubpath: TrackedPathSubpath | null = null;
  let hasClip = false;

  const resetPathState = () => {
    pathStart = -1;
    subpaths = [];
    curSubpath = null;
    hasClip = false;
  };

  const emitOriginalUpTo = (pos: number) => {
    if (pos > cursor) {
      chunks.push(bytes.subarray(cursor, pos));
      cursor = pos;
    }
  };

  for (const tok of tokens) {
    if (tok.kind === 'inlineImage') {
      resetPathState();
      const hit = rasterZones.length > 0 ? findMatchingImageZone(rasterZones, ctm) : null;
      if (hit) {
        emitOriginalUpTo(tok.start);
        chunks.push(ASCII_ENCODER.encode(' '));
        cursor = tok.end;
        modified = true;
        removedOps++;
        redactedImageIds.add(hit.imageId);
      }
      operands = [];
      continue;
    }

    if (tok.kind !== 'operator') {
      operands.push(tok);
      continue;
    }

    const op = tok.textValue || '';
    const stmtStart = operands.length > 0 ? operands[0].start : tok.start;

    if (op === 'q') {
      resetPathState();
      stack.push({ ctm: [...ctm] as Matrix6, lineWidth });
    } else if (op === 'Q') {
      resetPathState();
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        lineWidth = prev.lineWidth;
      } else {
        ctm = [...initialCtm] as Matrix6;
        lineWidth = 1;
      }
    } else if (op === 'cm' && operands.length >= 6) {
      resetPathState();
      const m: Matrix6 = [
        operands[operands.length - 6].numValue ?? 1,
        operands[operands.length - 5].numValue ?? 0,
        operands[operands.length - 4].numValue ?? 0,
        operands[operands.length - 3].numValue ?? 1,
        operands[operands.length - 2].numValue ?? 0,
        operands[operands.length - 1].numValue ?? 0,
      ];
      ctm = multiplyMatrix(m, ctm);
    } else if (op === 'w' && operands.length >= 1) {
      const lw = operands[operands.length - 1].numValue;
      if (typeof lw === 'number' && Number.isFinite(lw)) {
        lineWidth = Math.max(0.1, lw);
      }
    } else if (op === 'gs' && operands.length >= 1) {
      const gsName = operands[operands.length - 1].textValue;
      if (gsName) {
        const lw = resolveExtGStateLineWidth(primaryDict, fallbackDict, tertiaryDict, gsName);
        if (typeof lw === 'number' && Number.isFinite(lw)) {
          lineWidth = Math.max(0.1, lw);
        }
      }
    } else if (op === 'm' && operands.length >= 2) {
      if (pathStart < 0) pathStart = stmtStart;
      const x = operands[operands.length - 2].numValue ?? 0;
      const y = operands[operands.length - 1].numValue ?? 0;
      curSubpath = {
        ops: [{ start: stmtStart, end: tok.end }],
        pts: [[x, y]],
        hasCurve: false,
        isRect: false,
      };
      subpaths.push(curSubpath);
    } else if (op === 'l' && operands.length >= 2) {
      if (pathStart < 0) pathStart = stmtStart;
      const x = operands[operands.length - 2].numValue ?? 0;
      const y = operands[operands.length - 1].numValue ?? 0;
      if (!curSubpath) {
        curSubpath = {
          ops: [{ start: stmtStart, end: tok.end }],
          pts: [[x, y]],
          hasCurve: false,
          isRect: false,
        };
        subpaths.push(curSubpath);
      } else {
        curSubpath.ops.push({ start: stmtStart, end: tok.end });
        curSubpath.pts.push([x, y]);
      }
    } else if (
      (op === 'c' && operands.length >= 6) ||
      ((op === 'v' || op === 'y') && operands.length >= 4)
    ) {
      if (pathStart < 0) pathStart = stmtStart;
      const len = operands.length;
      if (curSubpath) {
        curSubpath.hasCurve = true;
        curSubpath.ops.push({ start: stmtStart, end: tok.end });
        if (op === 'c') {
          curSubpath.pts.push([operands[len - 6].numValue ?? 0, operands[len - 5].numValue ?? 0]);
        }
        curSubpath.pts.push([operands[len - 4].numValue ?? 0, operands[len - 3].numValue ?? 0]);
        curSubpath.pts.push([operands[len - 2].numValue ?? 0, operands[len - 1].numValue ?? 0]);
      }
    } else if (op === 'h') {
      if (curSubpath) {
        curSubpath.ops.push({ start: stmtStart, end: tok.end });
      }
    } else if (op === 're' && operands.length >= 4) {
      if (pathStart < 0) pathStart = stmtStart;
      const x = operands[operands.length - 4].numValue ?? 0;
      const y = operands[operands.length - 3].numValue ?? 0;
      const w = operands[operands.length - 2].numValue ?? 0;
      const h = operands[operands.length - 1].numValue ?? 0;
      curSubpath = {
        ops: [{ start: stmtStart, end: tok.end }],
        pts: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
        hasCurve: false,
        isRect: true,
      };
      subpaths.push(curSubpath);
    } else if (op === 'W' || op === 'W*') {
      hasClip = true;
    } else if (op === 'n') {
      resetPathState();
    } else if (IMAGE_REDACT_PATH_PAINT_OPS.has(op)) {
      if (!hasClip && lineZones.length > 0 && pathStart >= 0 && subpaths.length > 0) {
        const det = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
        const ctmScale = det > 1e-6 ? Math.sqrt(det) : Math.hypot(ctm[0], ctm[1]) || 1;
        const effHalfStroke = IMAGE_REDACT_FILL_ONLY_OPS.has(op)
          ? 0
          : Math.min(8, Math.max(0.1, lineWidth * ctmScale)) * 0.5;

        const keptSubpaths: TrackedPathSubpath[] = [];
        const matchedIdsInPath: string[] = [];
        let lastOriginalKept = false;

        for (let sIdx = 0; sIdx < subpaths.length; sIdx++) {
          const sub = subpaths[sIdx];
          const hit = matchSubpathToLineZone(sub, ctm, effHalfStroke, lineZones);
          if (hit) {
            matchedIdsInPath.push(hit.imageId);
          } else {
            keptSubpaths.push(sub);
            if (sIdx === subpaths.length - 1) lastOriginalKept = true;
          }
        }

        if (matchedIdsInPath.length > 0) {
          emitOriginalUpTo(pathStart);
          if (keptSubpaths.length === 0) {
            chunks.push(ASCII_ENCODER.encode(' '));
          } else {
            const keptParts: string[] = [];
            for (const kSub of keptSubpaths) {
              for (const slice of kSub.ops) {
                keptParts.push(bytesToAscii(bytes, slice.start, slice.end));
              }
            }
            const paintOpOut = lastOriginalKept ? op : downgradeImplicitClosePaintOp(op);
            chunks.push(ASCII_ENCODER.encode(` ${keptParts.join(' ')} ${paintOpOut} `));
          }
          cursor = tok.end;
          modified = true;
          removedOps += matchedIdsInPath.length;
          for (const id of matchedIdsInPath) {
            redactedImageIds.add(id);
          }
        }
      }
      resetPathState();
    } else if (op === 'Do' && operands.length >= 1) {
      resetPathState();
      const nameTok = operands[operands.length - 1];
      const xObjName = nameTok.textValue;
      if (xObjName && !pageRefStack.has(xObjName)) {
        const xStream = resolveXObjectStream(primaryDict, fallbackDict, tertiaryDict, xObjName);
        const subtype = xStream?.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
        if (subtype === 'Form') {
          onFormXObject?.(xObjName, ctm);
        } else if (subtype === 'Image') {
          const hit = rasterZones.length > 0 ? findMatchingImageZone(rasterZones, ctm) : null;
          if (hit) {
            emitOriginalUpTo(nameTok.start);
            chunks.push(ASCII_ENCODER.encode(' '));
            cursor = tok.end;
            modified = true;
            removedOps++;
            redactedImageIds.add(hit.imageId);
          } else {
            usedImageXObjects.add(xObjName);
          }
        }
      }
    } else if (op === 'BT' || op === 'ET' || op === 'sh') {
      resetPathState();
    }

    operands = [];
  }

  emitOriginalUpTo(bytes.length);

  if (!modified) {
    return { bytes, modified: false, removedOps: 0, usedImageXObjects, redactedImageIds };
  }

  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }

  return { bytes: out, modified: true, removedOps, usedImageXObjects, redactedImageIds };
}

/**
 * Rimuove fisicamente dal Content Stream (e da eventuali Form XObject) gli operatori immagine
 * (/ImName Do e BI...ID...EI) delle immagini eliminate o spostate, preservando al 100%
 * il testo vettoriale, i bordi e i grafici sovrapposti o sottostanti.
 */
export function redactPdfPageImagesContentStream(
  pdfDoc: PDFDocument,
  page: PDFPage,
  zones: PdfImageRedactionZone[],
  compressStreams = true
): { redactedImageIds: Set<string>; removedImagesCount: number } {
  const redactedImageIds = new Set<string>();
  let removedImagesCount = 0;
  if (zones.length === 0) return { redactedImageIds, removedImagesCount };

  const ctx = pdfDoc.context;
  const pageDict = page.node;
  ensureOwnPageResources(pdfDoc, pageDict);
  const usedPageImages = new Set<string>();

  const pruneUnusedImageXObjects = (resDict: PDFDict | undefined, usedNames: Set<string>) => {
    const xObjDict = resDict?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xObjDict) return;
    const keysToDelete: PDFName[] = [];
    for (const [key, val] of xObjDict.entries()) {
      const obj = ctx.lookup(val);
      if (!(obj instanceof PDFRawStream)) continue;
      const subtype = obj.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype === 'Image' && !usedNames.has(key.decodeText())) {
        keysToDelete.push(key);
      }
    }
    for (const k of keysToDelete) {
      xObjDict.delete(k);
    }
  };

  const processFormXObject = (
    ownerDict: PDFDict,
    xObjName: string,
    currentCtm: Matrix6,
    visited: Set<string>,
    depth = 0
  ) => {
    if (depth > 6) return;
    try {
      const resources =
        getInheritedResources(ownerDict) ?? getInheritedResources(pageDict);
      const xObjDict = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      if (!xObjDict) return;
      const refOrObj = xObjDict.get(PDFName.of(xObjName));
      const xStream = ctx.lookup(refOrObj);
      if (!(xStream instanceof PDFRawStream)) return;
      const subtype = xStream.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype !== 'Form') return;

      let formMatrix: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;
      const mArr = xStream.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
      if (mArr && mArr.size() === 6) {
        formMatrix = [
          ctx.lookupMaybe(mArr.get(0), PDFNumber)?.asNumber() ?? 1,
          ctx.lookupMaybe(mArr.get(1), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(2), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(3), PDFNumber)?.asNumber() ?? 1,
          ctx.lookupMaybe(mArr.get(4), PDFNumber)?.asNumber() ?? 0,
          ctx.lookupMaybe(mArr.get(5), PDFNumber)?.asNumber() ?? 0,
        ];
      }

      const combinedCtm = multiplyMatrix(formMatrix, currentCtm);
      const decoded = decodePDFRawStream(xStream).decode();
      const nextVisited = new Set(visited);
      nextVisited.add(xObjName);

      const res = redactImagesInDecodedStream(
        decoded,
        zones,
        xStream.dict,
        ownerDict,
        pageDict,
        combinedCtm,
        nextVisited,
        (nestedName, nestedCtm) =>
          processFormXObject(xStream.dict, nestedName, nestedCtm, nextVisited, depth + 1)
      );

      if (!xStream.dict.has(PDFName.of('Resources'))) {
        res.usedImageXObjects.forEach((n) => usedPageImages.add(n));
      }

      if (res.modified) {
        removedImagesCount += res.removedOps;
        res.redactedImageIds.forEach((id) => redactedImageIds.add(id));

        const newDictEntries: Record<string, PDFObject> = {};
        for (const [k, v] of xStream.dict.entries()) {
          const keyName = k.decodeText();
          if (keyName === 'Length' || keyName === 'Filter' || keyName === 'DecodeParms') continue;
          newDictEntries[keyName] = v;
        }
        const replacementStream = compressStreams
          ? ctx.flateStream(res.bytes, newDictEntries)
          : ctx.stream(res.bytes, newDictEntries);
        const newRef = ctx.register(replacementStream);
        xObjDict.set(PDFName.of(xObjName), newRef);

        const formRes = xStream.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (formRes) {
          pruneUnusedImageXObjects(formRes, res.usedImageXObjects);
        }
      }
    } catch {
      // Non fatale su Form XObject non standard
    }
  };

  const rawContentsObj = pageDict.get(PDFName.of('Contents'));
  const resolvedContents = ctx.lookup(rawContentsObj);
  const decodedParts: Uint8Array[] = [];

  if (resolvedContents instanceof PDFRawStream) {
    try {
      decodedParts.push(decodePDFRawStream(resolvedContents).decode());
    } catch {
      // ignore
    }
  } else if (resolvedContents instanceof PDFArray) {
    for (let i = 0; i < resolvedContents.size(); i++) {
      const item = ctx.lookup(resolvedContents.get(i));
      if (item instanceof PDFRawStream) {
        try {
          decodedParts.push(decodePDFRawStream(item).decode());
          decodedParts.push(ASCII_ENCODER.encode('\n'));
        } catch {
          // ignore
        }
      }
    }
  }

  if (decodedParts.length > 0) {
    let totalBytes = 0;
    for (const p of decodedParts) totalBytes += p.length;
    const combinedStreamBytes = new Uint8Array(totalBytes);
    let off = 0;
    for (const p of decodedParts) {
      combinedStreamBytes.set(p, off);
      off += p.length;
    }

    try {
      const res = redactImagesInDecodedStream(
        combinedStreamBytes,
        zones,
        pageDict,
        null,
        null,
        IDENTITY_MATRIX,
        new Set<string>(),
        (xName, curCtm) => processFormXObject(pageDict, xName, curCtm, new Set<string>(), 1)
      );

      res.usedImageXObjects.forEach((n) => usedPageImages.add(n));

      if (res.modified) {
        removedImagesCount += res.removedOps;
        res.redactedImageIds.forEach((id) => redactedImageIds.add(id));
        const newStream = compressStreams ? ctx.flateStream(res.bytes) : ctx.stream(res.bytes);
        const newRef = ctx.register(newStream);
        pageDict.set(PDFName.of('Contents'), newRef);
      }
    } catch {
      // ignore
    }
  }

  if (removedImagesCount > 0) {
    try {
      pruneUnusedImageXObjects(getInheritedResources(pageDict), usedPageImages);
    } catch {
      // ignore
    }
  }

  return { redactedImageIds, removedImagesCount };
}

/**
 * Clona localmente `/Resources` (e i sotto-dizionari `/Font`, `/XObject`, ecc.) se ereditati da
 * `/Parent` o condivisi tra più pagine, evitando che modifiche o pruning su una pagina corrompano le altre.
 */
export function ensureOwnPageResources(
  pdfDoc: PDFDocument,
  pageDict: PDFDict
): PDFDict | undefined {
  const ctx = pdfDoc.context;
  const inheritedRes = getInheritedResources(pageDict);
  if (!inheritedRes) {
    const emptyRes = ctx.obj({});
    pageDict.set(PDFName.of('Resources'), emptyRes);
    return emptyRes;
  }

  const hasOwn = pageDict.has(PDFName.of('Resources'));
  const ownRaw = pageDict.get(PDFName.of('Resources'));
  let isShared = !hasOwn;
  if (!isShared && ownRaw instanceof PDFRef) {
    let refsCount = 0;
    for (const p of pdfDoc.getPages()) {
      if (p.node.get(PDFName.of('Resources')) === ownRaw) refsCount++;
    }
    if (refsCount > 1) isShared = true;
  }

  const targetRes = isShared ? inheritedRes.clone(ctx) : inheritedRes;
  const subDictKeys = [
    'Font',
    'XObject',
    'ExtGState',
    'ColorSpace',
    'Pattern',
    'Shading',
    'Properties',
  ];
  for (const subKey of subDictKeys) {
    const keyName = PDFName.of(subKey);
    const subObj = targetRes.lookupMaybe(keyName, PDFDict);
    if (subObj) {
      const subRaw = targetRes.get(keyName);
      if (isShared || subRaw instanceof PDFRef) {
        targetRes.set(keyName, subObj.clone(ctx));
      }
    }
  }

  if (isShared) {
    pageDict.set(PDFName.of('Resources'), ctx.register(targetRes));
  }
  return targetRes;
}

/**
 * Avvolge gli stream /Contents esistenti della pagina in un blocco `q ... Q` bilanciato
 * compensando eventuali `Q` extra o `q`/`BT` lasciati aperti dal PDF originale, così CTM,
 * `Tr`, clipping path `W n` o trasparenze residue non alterano gli elementi disegnati in seguito.
 */
export function isolatePageContentGraphicsState(
  pdfDoc: PDFDocument,
  page: PDFPage,
  compressStreams = true
): void {
  const ctx = pdfDoc.context;
  const pageDict = page.node;
  const rawContentsObj = pageDict.get(PDFName.of('Contents'));
  if (!rawContentsObj) return;
  const resolvedContents = ctx.lookup(rawContentsObj);

  const existingRefs: PDFRef[] = [];
  const decodedParts: Uint8Array[] = [];

  const appendStreamItem = (itemObj: PDFObject) => {
    if (itemObj instanceof PDFRef) {
      const resolved = ctx.lookup(itemObj);
      if (resolved instanceof PDFRawStream) {
        existingRefs.push(itemObj);
        try {
          decodedParts.push(decodePDFRawStream(resolved).decode());
          decodedParts.push(ASCII_ENCODER.encode('\n'));
        } catch {
          // Stream non decodificabile: verrà comunque isolato
        }
      }
    } else if (itemObj instanceof PDFRawStream) {
      const regRef = ctx.register(itemObj);
      existingRefs.push(regRef);
      try {
        decodedParts.push(decodePDFRawStream(itemObj).decode());
        decodedParts.push(ASCII_ENCODER.encode('\n'));
      } catch {
        // Stream non decodificabile
      }
    }
  };

  if (rawContentsObj instanceof PDFRef && resolvedContents instanceof PDFRawStream) {
    appendStreamItem(rawContentsObj);
  } else if (resolvedContents instanceof PDFRawStream) {
    appendStreamItem(resolvedContents);
  } else if (resolvedContents instanceof PDFArray) {
    for (let i = 0; i < resolvedContents.size(); i++) {
      appendStreamItem(resolvedContents.get(i));
    }
  }

  if (existingRefs.length === 0) return;

  let excessQs = 0;
  let unclosedQs = 0;
  let inText = false;

  if (decodedParts.length > 0) {
    let totalBytes = 0;
    for (const p of decodedParts) totalBytes += p.length;
    const combined = new Uint8Array(totalBytes);
    let off = 0;
    for (const p of decodedParts) {
      combined.set(p, off);
      off += p.length;
    }

    const tokens = tokenizeContentStream(combined);
    let depth = 0;
    let minDepth = 0;
    for (const tok of tokens) {
      if (tok.kind !== 'operator') continue;
      const op = tok.textValue ?? '';
      if (op === 'q') {
        depth++;
      } else if (op === 'Q') {
        depth--;
        if (depth < minDepth) minDepth = depth;
      } else if (op === 'BT') {
        inText = true;
      } else if (op === 'ET') {
        inText = false;
      }
    }
    excessQs = Math.max(0, -minDepth);
    unclosedQs = Math.max(0, depth + excessQs);
  }

  const prefixText = 'q\n'.repeat(1 + excessQs);
  const suffixText = `${inText ? '\nET' : ''}\n${'Q\n'.repeat(1 + unclosedQs)}`;
  const prefixBytes = ASCII_ENCODER.encode(prefixText);
  const suffixBytes = ASCII_ENCODER.encode(suffixText);

  const prefixStream = compressStreams ? ctx.flateStream(prefixBytes) : ctx.stream(prefixBytes);
  const suffixStream = compressStreams ? ctx.flateStream(suffixBytes) : ctx.stream(suffixBytes);
  const prefixRef = ctx.register(prefixStream);
  const suffixRef = ctx.register(suffixStream);

  pageDict.set(PDFName.of('Contents'), ctx.obj([prefixRef, ...existingRefs, suffixRef]));
}

/**
 * Genera in memoria una copia del PDF originale con le immagini specificate rimosse fisicamente
 * dal Content Stream (preservando testo vettoriale, bordi e grafici intatti al 100%).
 */
export async function buildImageRedactedPdfBytes(
  originalBytes: Uint8Array,
  imageRedactionsByPageIndex: Map<number, PdfImageRedactionZone[]>
): Promise<{
  bytes: Uint8Array;
  redactedImageIdsByPage: Map<number, Set<string>>;
}> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const redactedImageIdsByPage = new Map<number, Set<string>>();

  for (const [pageIdx, zones] of imageRedactionsByPageIndex.entries()) {
    const page = pages[pageIdx];
    if (!page || zones.length === 0) continue;
    const res = redactPdfPageImagesContentStream(pdfDoc, page, zones, true);
    if (res.redactedImageIds.size > 0) {
      redactedImageIdsByPage.set(pageIdx, res.redactedImageIds);
    }
  }

  pruneOrphanPdfObjects(pdfDoc);
  const bytes = new Uint8Array(await pdfDoc.save({ useObjectStreams: false }));
  return { bytes, redactedImageIdsByPage };
}

/**
 * Rende invisibile tutto il testo vettoriale nello stream (3 Tr o 7 Tr se clipping)
 * lasciando intatti al 100% immagini XObject, immagini inline, Form XObject, path vettoriali e shading.
 */
function rewriteStreamTextInvisible(bytes: Uint8Array): Uint8Array {
  const tokens = tokenizeContentStream(bytes);
  const chunks: Uint8Array[] = [ASCII_ENCODER.encode('3 Tr\n')];
  let cursor = 0;

  let trMode = 3;
  const trStack: number[] = [];
  let operands: StreamToken[] = [];

  const emitOriginalUpTo = (pos: number) => {
    if (pos > cursor) {
      chunks.push(bytes.subarray(cursor, pos));
      cursor = pos;
    }
  };

  for (const tok of tokens) {
    if (tok.kind !== 'operator') {
      operands.push(tok);
      continue;
    }

    const op = tok.textValue ?? '';
    if (op === 'q') {
      trStack.push(trMode);
    } else if (op === 'Q') {
      trMode = trStack.pop() ?? 3;
    } else if (op === 'Tr' && operands.length >= 1) {
      const nTok = operands[operands.length - 1];
      const modeVal = Math.round(nTok.numValue ?? 0);
      const safeInvisible = modeVal >= 4 && modeVal <= 7 ? 7 : 3;
      trMode = safeInvisible;
      if (modeVal !== safeInvisible) {
        emitOriginalUpTo(nTok.start);
        chunks.push(ASCII_ENCODER.encode(`${safeInvisible} Tr`));
        cursor = tok.end;
      }
    } else if (op === 'BT') {
      const safeMode = trMode >= 4 && trMode <= 7 ? 7 : 3;
      emitOriginalUpTo(tok.end);
      chunks.push(ASCII_ENCODER.encode(` ${safeMode} Tr`));
      cursor = tok.end;
    }

    operands = [];
  }

  emitOriginalUpTo(bytes.length);

  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Genera in memoria una copia del PDF originale priva di testo visibile (immagini, grafici e sfondi intatti 1:1),
 * usata per ripristinare fedelmente le immagini sottostanti quando l'utente cancella o modifica testo sovrapposto.
 */
export async function buildTextlessPdfBytes(
  originalBytes: Uint8Array,
  imageRedactionsByPageIndex?: Map<number, PdfImageRedactionZone[]>,
  targetPageIndices?: Set<number>
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const ctx = pdfDoc.context;
  const processedStreamRefs = new Set<string>();
  const allPages = pdfDoc.getPages();

  let anyImageRedacted = false;
  if (imageRedactionsByPageIndex && imageRedactionsByPageIndex.size > 0) {
    for (const [pageIdx, zones] of imageRedactionsByPageIndex.entries()) {
      const page = allPages[pageIdx];
      if (!page || zones.length === 0) continue;
      const res = redactPdfPageImagesContentStream(pdfDoc, page, zones, true);
      if (res.removedImagesCount > 0) anyImageRedacted = true;
    }
  }

  const rewriteFormXObjectsInResources = (resDict: PDFDict | undefined, depth: number) => {
    if (!resDict || depth > 8) return;
    const xObjDict = resDict.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xObjDict) return;

    for (const [key, val] of xObjDict.entries()) {
      const refStr = val instanceof PDFRef ? val.toString() : null;
      if (refStr && processedStreamRefs.has(refStr)) continue;

      const xObj = ctx.lookup(val);
      if (!(xObj instanceof PDFRawStream)) continue;
      const subtype = xObj.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype !== 'Form') continue;

      if (refStr) processedStreamRefs.add(refStr);

      try {
        const decoded = decodePDFRawStream(xObj).decode();
        const rewritten = rewriteStreamTextInvisible(decoded);

        const newDictEntries: Record<string, PDFObject> = {};
        for (const [dk, dv] of xObj.dict.entries()) {
          const name = dk.decodeText();
          if (name === 'Length' || name === 'Filter' || name === 'DecodeParms') continue;
          newDictEntries[name] = dv;
        }

        const replacement = ctx.flateStream(rewritten, newDictEntries);
        const newRef = ctx.register(replacement);
        xObjDict.set(key, newRef);

        const formRes = xObj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (formRes) {
          rewriteFormXObjectsInResources(formRes, depth + 1);
        }
      } catch {
        // Non fatale su Form XObject non standard
      }
    }
  };

  for (let pageIdx = 0; pageIdx < allPages.length; pageIdx++) {
    if (targetPageIndices && targetPageIndices.size > 0 && !targetPageIndices.has(pageIdx)) {
      continue;
    }
    const page = allPages[pageIdx];
    const pageDict = page.node;
    const pageRes = getInheritedResources(pageDict);
    rewriteFormXObjectsInResources(pageRes, 0);

    const rawContentsObj = pageDict.get(PDFName.of('Contents'));
    const resolvedContents = ctx.lookup(rawContentsObj);
    const decodedParts: Uint8Array[] = [];

    if (resolvedContents instanceof PDFRawStream) {
      try {
        decodedParts.push(decodePDFRawStream(resolvedContents).decode());
      } catch {
        // Ignora stream non decodificabile
      }
    } else if (resolvedContents instanceof PDFArray) {
      for (let i = 0; i < resolvedContents.size(); i++) {
        const item = ctx.lookup(resolvedContents.get(i));
        if (item instanceof PDFRawStream) {
          try {
            decodedParts.push(decodePDFRawStream(item).decode());
            decodedParts.push(ASCII_ENCODER.encode('\n'));
          } catch {
            // Ignora sotto-stream non decodificabile
          }
        }
      }
    }

    if (decodedParts.length > 0) {
      let totalBytes = 0;
      for (const p of decodedParts) totalBytes += p.length;
      const combined = new Uint8Array(totalBytes);
      let off = 0;
      for (const p of decodedParts) {
        combined.set(p, off);
        off += p.length;
      }

      try {
        const rewritten = rewriteStreamTextInvisible(combined);
        const newStream = ctx.flateStream(rewritten);
        const newRef = ctx.register(newStream);
        pageDict.set(PDFName.of('Contents'), newRef);
      } catch {
        // Non fatale
      }
    }
  }

  if (anyImageRedacted) {
    pruneOrphanPdfObjects(pdfDoc);
  }

  return new Uint8Array(await pdfDoc.save({ useObjectStreams: false }));
}

const PATH_PAINT_OPS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);

/**
 * Rimuove immagini raster, shading e riempimenti/bordi di path (convertendo gli operatori
 * di painting in `n` così i clipping path W/W* restano intatti) lasciando al 100% invariati
 * tutti gli operatori di testo vettoriale, font, kerning TJ/Tj e trasformazioni CTM/Tm.
 */
function rewriteStreamTextOnly(
  bytes: Uint8Array,
  primaryDict: PDFDict,
  fallbackDict: PDFDict | null
): Uint8Array {
  const ctx = primaryDict.context;
  const xObjSubtypeCache = new Map<string, 'Image' | 'Form' | 'Other'>();

  const resolveXObjSubtype = (xName: string): 'Image' | 'Form' | 'Other' => {
    const cached = xObjSubtypeCache.get(xName);
    if (cached) return cached;
    const dicts = [primaryDict, fallbackDict].filter(Boolean) as PDFDict[];
    for (const d of dicts) {
      const res = getInheritedResources(d);
      const xObjDict = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      if (!xObjDict) continue;
      const entry = xObjDict.get(PDFName.of(xName));
      if (!entry) continue;
      const streamObj = ctx.lookup(entry);
      if (streamObj instanceof PDFRawStream) {
        const sub = streamObj.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
        const kind: 'Image' | 'Form' | 'Other' =
          sub === 'Image' ? 'Image' : sub === 'Form' ? 'Form' : 'Other';
        xObjSubtypeCache.set(xName, kind);
        return kind;
      }
    }
    xObjSubtypeCache.set(xName, 'Other');
    return 'Other';
  };

  const tokens = tokenizeContentStream(bytes);
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  let operands: StreamToken[] = [];
  let modified = false;

  const emitOriginalUpTo = (pos: number) => {
    if (pos > cursor) {
      chunks.push(bytes.subarray(cursor, pos));
      cursor = pos;
    }
  };

  for (const tok of tokens) {
    if (tok.kind === 'inlineImage') {
      emitOriginalUpTo(tok.start);
      chunks.push(ASCII_ENCODER.encode(' '));
      cursor = tok.end;
      operands = [];
      modified = true;
      continue;
    }

    if (tok.kind !== 'operator') {
      operands.push(tok);
      continue;
    }

    const op = tok.textValue ?? '';
    if (PATH_PAINT_OPS.has(op)) {
      emitOriginalUpTo(tok.start);
      chunks.push(ASCII_ENCODER.encode('n'));
      cursor = tok.end;
      modified = true;
    } else if (op === 'sh' && operands.length >= 1) {
      const shTok = operands[operands.length - 1];
      emitOriginalUpTo(shTok.start);
      chunks.push(ASCII_ENCODER.encode(' '));
      cursor = tok.end;
      modified = true;
    } else if (op === 'Do' && operands.length >= 1) {
      const xTok = operands[operands.length - 1];
      const xName = xTok.textValue ?? '';
      if (xName && resolveXObjSubtype(xName) === 'Image') {
        emitOriginalUpTo(xTok.start);
        chunks.push(ASCII_ENCODER.encode(' '));
        cursor = tok.end;
        modified = true;
      }
    }

    operands = [];
  }

  if (!modified) return bytes;

  emitOriginalUpTo(bytes.length);
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Genera in memoria una copia del PDF originale contenente esclusivamente il livello
 * di testo vettoriale nativo (senza immagini raster né sfondi/forme piene), da usare
 * per preservare spaziatura, kerning e dimensioni originali identiche al 100% sopra le immagini modificate.
 */
export async function buildTextOnlyPdfBytes(originalBytes: Uint8Array): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const ctx = pdfDoc.context;
  const processedStreamRefs = new Set<string>();
  const allPages = pdfDoc.getPages();

  const rewriteFormXObjectsInResources = (
    resDict: PDFDict | undefined,
    fallbackOwnerDict: PDFDict,
    depth: number
  ) => {
    if (!resDict || depth > 8) return;
    const xObjDict = resDict.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xObjDict) return;

    for (const [key, val] of xObjDict.entries()) {
      const refStr = val instanceof PDFRef ? val.toString() : null;
      if (refStr && processedStreamRefs.has(refStr)) continue;

      const xObj = ctx.lookup(val);
      if (!(xObj instanceof PDFRawStream)) continue;
      const subtype = xObj.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype !== 'Form') continue;

      if (refStr) processedStreamRefs.add(refStr);

      try {
        const decoded = decodePDFRawStream(xObj).decode();
        const rewritten = rewriteStreamTextOnly(decoded, xObj.dict, fallbackOwnerDict);

        const newDictEntries: Record<string, PDFObject> = {};
        for (const [dk, dv] of xObj.dict.entries()) {
          const name = dk.decodeText();
          if (name === 'Length' || name === 'Filter' || name === 'DecodeParms') continue;
          newDictEntries[name] = dv;
        }

        const replacement = ctx.flateStream(rewritten, newDictEntries);
        const newRef = ctx.register(replacement);
        xObjDict.set(key, newRef);

        const formRes = xObj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (formRes) {
          rewriteFormXObjectsInResources(formRes, xObj.dict, depth + 1);
        }
      } catch {
        // Non fatale su Form XObject non standard
      }
    }
  };

  for (const page of allPages) {
    const pageDict = page.node;
    const pageRes = getInheritedResources(pageDict);
    rewriteFormXObjectsInResources(pageRes, pageDict, 0);

    const rawContentsObj = pageDict.get(PDFName.of('Contents'));
    const resolvedContents = ctx.lookup(rawContentsObj);
    const decodedParts: Uint8Array[] = [];

    if (resolvedContents instanceof PDFRawStream) {
      try {
        decodedParts.push(decodePDFRawStream(resolvedContents).decode());
      } catch {
        // Ignora stream non decodificabile
      }
    } else if (resolvedContents instanceof PDFArray) {
      for (let i = 0; i < resolvedContents.size(); i++) {
        const item = ctx.lookup(resolvedContents.get(i));
        if (item instanceof PDFRawStream) {
          try {
            decodedParts.push(decodePDFRawStream(item).decode());
            decodedParts.push(ASCII_ENCODER.encode('\n'));
          } catch {
            // Ignora sotto-stream non decodificabile
          }
        }
      }
    }

    if (decodedParts.length > 0) {
      let totalBytes = 0;
      for (const p of decodedParts) totalBytes += p.length;
      const combined = new Uint8Array(totalBytes);
      let off = 0;
      for (const p of decodedParts) {
        combined.set(p, off);
        off += p.length;
      }

      try {
        const rewritten = rewriteStreamTextOnly(combined, pageDict, null);
        const newStream = ctx.flateStream(rewritten);
        const newRef = ctx.register(newStream);
        pageDict.set(PDFName.of('Contents'), newRef);
      } catch {
        // Non fatale
      }
    }
  }

  return new Uint8Array(await pdfDoc.save({ useObjectStreams: false }));
}




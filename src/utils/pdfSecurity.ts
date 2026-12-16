import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFString,
  degrees,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { buildPdfJsDocumentParams } from './pdfjsConfig';

export interface PdfProtectionPermissions {
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
  allowAnnotations: boolean;
}

export interface LockPdfOptions {
  userPassword?: string;
  ownerPassword?: string;
  permissions: PdfProtectionPermissions;
}

export interface PdfSecurityInspection {
  isEncrypted: boolean;
  needsOpenPassword: boolean;
  hasWriteProtection: boolean;
  pageCount: number | null;
  permissionsSummary: string[];
}

// Standard 32-byte padding string from ISO 32000-1 §7.6.3.3 Algorithm 2
const PADDING_BYTES = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

// RFC 1321 MD5 implementation for Uint8Array
function md5(data: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = data.length;
  const bitLen = origLen * 8;
  const paddedLen = Math.ceil((origLen + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(data);
  msg[origLen] = 0x80;

  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const rot = ((F << s[i]) | (F >>> (32 - s[i]))) >>> 0;
      B = (B + rot) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;

  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
  }

  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
    const rnd = S[(S[i] + S[j]) & 0xff];
    out[k] = data[k] ^ rnd;
  }
  return out;
}

function padPassword(password: string): Uint8Array {
  const bytes = new Uint8Array(32);
  const encoded = new TextEncoder().encode(password);
  const copyLen = Math.min(32, encoded.length);
  bytes.set(encoded.subarray(0, copyLen), 0);
  if (copyLen < 32) {
    bytes.set(PADDING_BYTES.subarray(0, 32 - copyLen), copyLen);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return hex;
}

function computePermissionMask(perms: PdfProtectionPermissions): number {
  // Base required bits for Revision 3: bits 7,8,13..32 = 1; bits 1,2 = 0
  // Standard baseline with everything restricted = -3904 (0xFFFFF0C0)
  let p = -3904;
  if (perms.allowPrinting) {
    p |= 1 << 2; // bit 3: Print
    p |= 1 << 11; // bit 12: High-res print
  }
  if (perms.allowModifying) {
    p |= 1 << 3; // bit 4: Modify contents
    p |= 1 << 10; // bit 11: Assemble document
  }
  if (perms.allowCopying) {
    p |= 1 << 4; // bit 5: Copy / extract
    p |= 1 << 9; // bit 10: Accessibility extraction
  }
  if (perms.allowAnnotations) {
    p |= 1 << 5; // bit 6: Annotations / form fields
    p |= 1 << 8; // bit 9: Fill forms
  }
  return p | 0;
}

function computeOwnerEntryR3(ownerPassword: string, userPassword: string): Uint8Array {
  const paddedOwner = padPassword(ownerPassword);
  let digest = md5(paddedOwner);
  for (let i = 0; i < 50; i++) {
    digest = md5(digest);
  }
  const ownerKey = digest.subarray(0, 16);
  let encrypted = rc4(ownerKey, padPassword(userPassword));
  for (let i = 1; i <= 19; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = ownerKey[k] ^ i;
    encrypted = rc4(iterKey, encrypted);
  }
  return encrypted;
}

function computeEncryptionKeyR3(
  userPassword: string,
  ownerEntry: Uint8Array,
  permissionsMask: number,
  fileId: Uint8Array
): Uint8Array {
  const paddedUser = padPassword(userPassword);
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissionsMask, true);

  const buf = new Uint8Array(paddedUser.length + ownerEntry.length + 4 + fileId.length);
  let offset = 0;
  buf.set(paddedUser, offset);
  offset += paddedUser.length;
  buf.set(ownerEntry, offset);
  offset += ownerEntry.length;
  buf.set(pBytes, offset);
  offset += 4;
  buf.set(fileId, offset);

  let digest = md5(buf);
  for (let i = 0; i < 50; i++) {
    digest = md5(digest.subarray(0, 16));
  }
  return digest.subarray(0, 16);
}

function computeUserEntryR3(encKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  const seed = new Uint8Array(PADDING_BYTES.length + fileId.length);
  seed.set(PADDING_BYTES, 0);
  seed.set(fileId, PADDING_BYTES.length);

  let digest = rc4(encKey, md5(seed));
  for (let i = 1; i <= 19; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = encKey[k] ^ i;
    digest = rc4(iterKey, digest);
  }

  const out = new Uint8Array(32);
  out.set(digest, 0);
  // Bytes 16..31 arbitrary padding
  for (let i = 16; i < 32; i++) {
    out[i] = i;
  }
  return out;
}

function computeObjectKey(encKey: Uint8Array, objectNumber: number, generationNumber: number): Uint8Array {
  const input = new Uint8Array(encKey.length + 5);
  input.set(encKey, 0);
  input[encKey.length] = objectNumber & 0xff;
  input[encKey.length + 1] = (objectNumber >> 8) & 0xff;
  input[encKey.length + 2] = (objectNumber >> 16) & 0xff;
  input[encKey.length + 3] = generationNumber & 0xff;
  input[encKey.length + 4] = (generationNumber >> 8) & 0xff;
  return md5(input);
}

function encryptObjectStringsInPlace(
  obj: PDFObject,
  objKey: Uint8Array
): PDFObject {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    const raw = obj.asBytes();
    const cipher = rc4(objKey, raw);
    return PDFHexString.of(bytesToHex(cipher));
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const item = obj.get(i);
      const updated = encryptObjectStringsInPlace(item, objKey);
      if (updated !== item) {
        obj.set(i, updated);
      }
    }
    return obj;
  }
  if (obj instanceof PDFDict) {
    for (const key of obj.keys()) {
      const val = obj.get(key);
      if (val) {
        const updated = encryptObjectStringsInPlace(val, objKey);
        if (updated !== val) {
          obj.set(key, updated);
        }
      }
    }
    return obj;
  }
  if (obj instanceof PDFRawStream) {
    encryptObjectStringsInPlace(obj.dict, objKey);
    const encryptedStream = rc4(objKey, obj.getContents());
    const replacement = PDFRawStream.of(obj.dict, encryptedStream);
    replacement.dict.set(PDFName.of('Length'), PDFNumber.of(encryptedStream.length));
    return replacement;
  }
  return obj;
}

function generateRandomIdBytes(): Uint8Array {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

/**
 * Cifra un PDF secondo ISO 32000-1 Standard Security Handler Revision 3 (128-bit RC4),
 * applicando password di apertura, password proprietario e flag di protezione scrittura/copia/stampa.
 */
export async function lockPdfBytes(
  sourceBytes: Uint8Array,
  options: LockPdfOptions,
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  const userPwd = options.userPassword?.trim() ?? '';
  const ownerPwdInput = options.ownerPassword?.trim() ?? '';
  const effectiveOwnerPwd = ownerPwdInput || userPwd || `HiPDF_${Date.now().toString(36)}`;

  if (!userPwd && !ownerPwdInput && options.permissions.allowModifying && options.permissions.allowCopying && options.permissions.allowPrinting && options.permissions.allowAnnotations) {
    throw new Error('Imposta almeno una password o attiva una restrizione di scrittura.');
  }

  onProgress?.(1, 10);

  // Normalize all streams into raw indirect PDFRawStream objects before encryption
  const preDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const normalizedBytes = await preDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  });

  onProgress?.(2, 10);

  const pdfDoc = await PDFDocument.load(normalizedBytes);
  const context = pdfDoc.context;

  const fileId = generateRandomIdBytes();
  const fileIdHex = bytesToHex(fileId);
  const permissionsMask = computePermissionMask(options.permissions);
  const ownerEntry = computeOwnerEntryR3(effectiveOwnerPwd, userPwd);
  const encKey = computeEncryptionKeyR3(userPwd, ownerEntry, permissionsMask, fileId);
  const userEntry = computeUserEntryR3(encKey, fileId);

  const indirectObjects = context.enumerateIndirectObjects();
  const totalObjects = Math.max(1, indirectObjects.length);
  for (let i = 0; i < indirectObjects.length; i++) {
    const [ref, object] = indirectObjects[i];
    const objKey = computeObjectKey(encKey, ref.objectNumber, ref.generationNumber);
    const encryptedObj = encryptObjectStringsInPlace(object, objKey);
    if (encryptedObj !== object) {
      context.assign(ref, encryptedObj);
    }
    if (i % 60 === 0) {
      const pctStep = 2 + Math.round(((i + 1) / totalObjects) * 7);
      onProgress?.(pctStep, 10);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  onProgress?.(9, 10);

  const encryptDict = context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(permissionsMask),
    O: PDFHexString.of(bytesToHex(ownerEntry)),
    U: PDFHexString.of(bytesToHex(userEntry)),
  });
  const encryptRef: PDFRef = context.register(encryptDict);

  context.trailerInfo.Encrypt = encryptRef;
  context.trailerInfo.ID = context.obj([
    PDFHexString.of(fileIdHex),
    PDFHexString.of(fileIdHex),
  ]);

  const saved = await pdfDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  });
  onProgress?.(10, 10);
  return saved;
}

function summarizePermissions(perms: number[] | Set<number> | null): string[] {
  if (!perms) return [];
  const hasFlag = (flag: number): boolean =>
    Array.isArray(perms) ? perms.includes(flag) : perms instanceof Set ? perms.has(flag) : false;

  const summary: string[] = [];
  if (!hasFlag(pdfjsLib.PermissionFlag.MODIFY_CONTENTS)) {
    summary.push('Modifica / scrittura bloccata');
  }
  if (!hasFlag(pdfjsLib.PermissionFlag.COPY)) {
    summary.push('Copia testo bloccata');
  }
  if (!hasFlag(pdfjsLib.PermissionFlag.PRINT)) {
    summary.push('Stampa bloccata');
  }
  if (!hasFlag(pdfjsLib.PermissionFlag.MODIFY_ANNOTATIONS)) {
    summary.push('Annotazioni bloccate');
  }
  return summary;
}

/**
 * Analizza lo stato di protezione reale di un PDF (password di apertura o blocco scrittura).
 */
export async function inspectPdfSecurity(sourceBytes: Uint8Array): Promise<PdfSecurityInspection> {
  let libEncrypted = false;
  let libPages: number | null = null;
  try {
    const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    libEncrypted = doc.isEncrypted;
    libPages = doc.getPageCount();
  } catch {
    libEncrypted = true;
  }

  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({ data: sourceBytes.slice() })
  );
  try {
    const pdfJsDoc = await loadingTask.promise;
    try {
      const perms = (await pdfJsDoc.getPermissions()) as number[] | Set<number> | null;
      const summary = summarizePermissions(perms);
      return {
        isEncrypted: libEncrypted || perms !== null,
        needsOpenPassword: false,
        hasWriteProtection: libEncrypted || perms !== null,
        pageCount: pdfJsDoc.numPages,
        permissionsSummary: summary,
      };
    } finally {
      await loadingTask.destroy();
    }
  } catch (err: unknown) {
    await loadingTask.destroy().catch(() => undefined);
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (name === 'PasswordException' || msg.includes('password')) {
      return {
        isEncrypted: true,
        needsOpenPassword: true,
        hasWriteProtection: true,
        pageCount: libPages,
        permissionsSummary: ['Richiede password di apertura'],
      };
    }
    throw err;
  }
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Impossibile elaborare la pagina sbloccata.'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/png',
      1
    );
  });
}

/**
 * Rimuove password e protezioni da scrittura ricostruendo un PDF pulito e completamente libero.
 */
export async function unlockPdfBytes(
  sourceBytes: Uint8Array,
  password: string,
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  const loadingTask = pdfjsLib.getDocument(
    buildPdfJsDocumentParams({
      data: sourceBytes.slice(),
      password: password || undefined,
    })
  );

  let pdfJsDoc;
  try {
    pdfJsDoc = await loadingTask.promise;
  } catch (err: unknown) {
    await loadingTask.destroy().catch(() => undefined);
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (name === 'PasswordException' || msg.includes('password')) {
      throw new Error('Password errata o mancante: inserisci la password corretta del PDF.');
    }
    throw err;
  }

  try {
    const total = pdfJsDoc.numPages;
    const outPdf = await PDFDocument.create();

    for (let i = 1; i <= total; i++) {
      onProgress?.(i, total);
      const page = await pdfJsDoc.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(
        4.17,
        6000 / Math.max(1, baseViewport.width),
        6000 / Math.max(1, baseViewport.height)
      );
      const renderViewport = page.getViewport({ scale: Math.max(1, targetScale) });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(renderViewport.width));
      canvas.height = Math.max(1, Math.round(renderViewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Contesto grafico non disponibile.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;
      const pngBytes = await canvasToPngBytes(canvas);
      canvas.width = 0;
      canvas.height = 0;

      const embedded = await outPdf.embedPng(pngBytes);
      const unrotatedW = baseViewport.width;
      const unrotatedH = baseViewport.height;
      const newPage = outPdf.addPage([unrotatedW, unrotatedH]);
      newPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: unrotatedW,
        height: unrotatedH,
      });
      if (page.rotate && page.rotate % 360 !== 0) {
        // Rendered viewport already incorporates rotation upright, so keep upright page size
        void degrees;
      }
    }

    return outPdf.save({ useObjectStreams: true });
  } finally {
    await loadingTask.destroy();
  }
}

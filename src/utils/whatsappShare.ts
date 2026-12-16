export const PHONE_NUMBER_PATTERN = /^\+[1-9][0-9]{6,19}$/;
export const MIN_PHONE_NUMBER_LENGTH = 7;
export const MAX_PHONE_NUMBER_LENGTH = 24;

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  waDigits: string;
  formatted: string;
}

/**
 * Normalizza un numero di telefono (supportando sia numeri internazionali con +/00 sia numeri italiani locali)
 * nel formato E.164 compatibile con Firestore e WhatsApp (es. +393401234567).
 */
export function normalizeWhatsAppPhone(raw: string): NormalizedPhoneResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, e164: '', waDigits: '', formatted: '' };
  }

  let compact = trimmed.replace(/[\s\-().\/]+/g, '');
  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }

  let candidate = compact;
  if (!candidate.startsWith('+')) {
    const digitsOnly = candidate.replace(/\D/g, '');
    if (!digitsOnly) {
      return { valid: false, e164: '', waDigits: '', formatted: '' };
    }
    if (digitsOnly.startsWith('39') && digitsOnly.length >= 11 && digitsOnly.length <= 13) {
      candidate = `+${digitsOnly}`;
    } else if (digitsOnly.startsWith('3') && digitsOnly.length >= 9 && digitsOnly.length <= 10) {
      candidate = `+39${digitsOnly}`;
    } else if (digitsOnly.startsWith('0') && digitsOnly.length >= 6 && digitsOnly.length <= 11) {
      candidate = `+39${digitsOnly.replace(/^0+/, '')}`;
    } else {
      candidate = `+${digitsOnly}`;
    }
  } else {
    candidate = `+${candidate.slice(1).replace(/\D/g, '')}`;
  }

  const valid =
    candidate.length >= MIN_PHONE_NUMBER_LENGTH &&
    candidate.length <= MAX_PHONE_NUMBER_LENGTH &&
    PHONE_NUMBER_PATTERN.test(candidate);

  const waDigits = valid ? candidate.slice(1) : '';
  return {
    valid,
    e164: valid ? candidate : '',
    waDigits,
    formatted: valid ? candidate : trimmed,
  };
}

export function formatPhoneForDisplay(phone: string | null | undefined): string {
  if (!phone) return '';
  const norm = normalizeWhatsAppPhone(phone);
  const e164 = norm.valid ? norm.e164 : phone.trim();
  if (e164.startsWith('+39') && e164.length >= 12) {
    const rest = e164.slice(3);
    return `+39 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`.trim();
  }
  return e164;
}

export interface WhatsAppCloudStatus {
  configured: boolean;
  provider: 'meta-cloud' | null;
  hasTemplateFallback: boolean;
}

let cachedCloudStatusPromise: Promise<WhatsAppCloudStatus> | null = null;

export async function getWhatsAppCloudStatus(
  forceRefresh = false
): Promise<WhatsAppCloudStatus> {
  if (!forceRefresh && cachedCloudStatusPromise) {
    return cachedCloudStatusPromise;
  }

  const req = (async (): Promise<WhatsAppCloudStatus> => {
    try {
      const resp = await fetch('/api/whatsapp/status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        return { configured: false, provider: null, hasTemplateFallback: false };
      }
      const data = (await resp.json()) as Partial<WhatsAppCloudStatus>;
      return {
        configured: Boolean(data.configured),
        provider: data.provider === 'meta-cloud' ? 'meta-cloud' : null,
        hasTemplateFallback: Boolean(data.hasTemplateFallback),
      };
    } catch {
      return { configured: false, provider: null, hasTemplateFallback: false };
    }
  })();

  cachedCloudStatusPromise = req;
  return req;
}

export type WhatsAppSendOutcome =
  | { status: 'sent-api'; formattedPhone: string; messageId?: string }
  | { status: 'shared-native'; formattedPhone: string; apiNotConfigured?: boolean }
  | {
      status: 'downloaded-and-opened-wa';
      waUrl: string;
      formattedPhone: string;
      apiNotConfigured?: boolean;
    }
  | { status: 'cancelled' };

function triggerLocalSave(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function openExternalLinkSafely(href: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Impossibile leggere il contenuto del file da inviare.'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => {
      reject(new Error('Errore durante la codifica del file per WhatsApp.'));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Invia il PDF/documento esportato al proprio numero WhatsApp:
 * 1. Se il backend WhatsApp Cloud API è configurato, invia realmente il file sul telefono via /api/whatsapp/send-document.
 * 2. Se le credenziali WhatsApp Cloud API non sono ancora configurate sul server (503), ricorre in sicurezza
 *    alla condivisione nativa su mobile o al salvataggio locale + apertura chat WhatsApp su desktop.
 */
export async function sendFileToOwnWhatsApp(params: {
  phoneE164: string;
  blob: Blob;
  filename: string;
  caption?: string;
  skipDownloadFallback?: boolean;
}): Promise<WhatsAppSendOutcome> {
  const normalized = normalizeWhatsAppPhone(params.phoneE164);
  if (!normalized.valid) {
    throw new Error(
      'Numero WhatsApp non valido. Inserisci il numero con prefisso internazionale (es. +39 340 123 4567).'
    );
  }

  const formattedPhone = formatPhoneForDisplay(normalized.e164);
  const mime = params.blob.type || 'application/pdf';
  const file = new File([params.blob], params.filename, { type: mime });
  const messageText = [
    `Ecco il file "${params.filename}" elaborato con Hi.PDF.`,
    params.caption ? params.caption : null,
  ]
    .filter(Boolean)
    .join('\n');

  let apiNotConfigured = false;

  try {
    const fileBase64 = await blobToBase64(params.blob);
    const resp = await fetch('/api/whatsapp/send-document', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        to: normalized.e164,
        filename: params.filename,
        mimeType: mime,
        caption: messageText,
        fileBase64,
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      needsConfig?: boolean;
      messageId?: string;
      error?: string;
    };

    if (resp.ok && data.ok) {
      return {
        status: 'sent-api',
        formattedPhone,
        messageId: data.messageId,
      };
    }

    if (resp.status === 503 || data.needsConfig) {
      apiNotConfigured = true;
    } else if (resp.status >= 400 && resp.status !== 404) {
      throw new Error(
        data.error || `Errore durante l'invio reale su WhatsApp (HTTP ${resp.status}).`
      );
    } else {
      apiNotConfigured = true;
    }
  } catch (err) {
    if (
      err instanceof Error &&
      !(err instanceof TypeError) &&
      !/failed to fetch|networkerror|load failed/i.test(err.message)
    ) {
      throw err;
    }
    apiNotConfigured = true;
  }

  const canTryNativeFileShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      /android|iphone|ipad|ipod/i.test(navigator.userAgent));

  if (canTryNativeFileShare) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: params.filename,
          text: messageText,
          files: [file],
        });
        return { status: 'shared-native', formattedPhone, apiNotConfigured };
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return { status: 'cancelled' };
      }
      // Fallback al flusso download + wa.me
    }
  }

  if (!params.skipDownloadFallback) {
    triggerLocalSave(params.blob, params.filename);
  }

  const waUrl = `https://wa.me/${normalized.waDigits}?text=${encodeURIComponent(messageText)}`;
  openExternalLinkSafely(waUrl);

  return {
    status: 'downloaded-and-opened-wa',
    waUrl,
    formattedPhone,
    apiNotConfigured,
  };
}


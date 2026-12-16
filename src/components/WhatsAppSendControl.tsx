import { Check, Loader2, MessageCircle, Phone, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  type WhatsAppSendOutcome,
  formatPhoneForDisplay,
  getWhatsAppCloudStatus,
  normalizeWhatsAppPhone,
  sendFileToOwnWhatsApp,
} from '../utils/whatsappShare';

export interface WhatsAppPayload {
  blob: Blob;
  filename: string;
  caption?: string;
  skipDownloadFallback?: boolean;
}

export interface WhatsAppStatusFeedback {
  kind: 'success' | 'error';
  text: string;
}

interface WhatsAppSendControlProps {
  getFile: () => Promise<WhatsAppPayload>;
  label?: string;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  onStatusChange?: (feedback: WhatsAppStatusFeedback | null) => void;
  onBeforeSend?: () => boolean;
  onSentSuccess?: (info: {
    blob: Blob;
    filename: string;
    outcome: WhatsAppSendOutcome;
  }) => void | Promise<void>;
}

export function buildWhatsAppFeedbackText(
  outcome: WhatsAppSendOutcome,
  filename: string
): WhatsAppStatusFeedback | null {
  if (outcome.status === 'cancelled') {
    return null;
  }
  if (outcome.status === 'sent-api') {
    return {
      kind: 'success',
      text: `File "${filename}" inviato direttamente su WhatsApp al numero ${outcome.formattedPhone}.`,
    };
  }
  if (outcome.status === 'shared-native') {
    return {
      kind: 'success',
      text: outcome.apiNotConfigured
        ? `Condivisione di "${filename}" avviata verso WhatsApp (${outcome.formattedPhone}) in modalità locale.`
        : `Condivisione di "${filename}" avviata per il tuo WhatsApp (${outcome.formattedPhone}).`,
    };
  }
  return {
    kind: 'success',
    text: outcome.apiNotConfigured
      ? `Chat WhatsApp aperta verso ${outcome.formattedPhone}: invia o allega "${filename}" (invio diretto automatico non ancora configurato sul server).`
      : `Chat WhatsApp aperta verso ${outcome.formattedPhone}: invia o allega "${filename}" nella chat.`,
  };
}

export const WhatsAppSendControl: React.FC<WhatsAppSendControlProps> = ({
  getFile,
  label = 'INVIA A WHATSAPP',
  compact = false,
  disabled = false,
  className = '',
  onStatusChange,
  onBeforeSend,
  onSentSuccess,
}) => {
  const { user, quickAccess, registration, updateRegistrationPhone } = useFirebase();
  const [isSending, setIsSending] = useState(false);
  const [isPromptOpen, setIsPromptOpen] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [promptError, setPromptError] = useState<string | null>(null);
  const [cloudConfigured, setCloudConfigured] = useState<boolean>(false);

  const savedPhone = (registration?.phoneNumber || quickAccess?.phoneNumber || '').trim();
  const displaySavedPhone = savedPhone ? formatPhoneForDisplay(savedPhone) : '';

  useEffect(() => {
    let active = true;
    void getWhatsAppCloudStatus().then((status) => {
      if (active) {
        setCloudConfigured(status.configured);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isPromptOpen) return;
    const prefill = savedPhone || user?.phoneNumber || '+39 ';
    setPhoneInput(prefill);
    setPromptError(null);
  }, [isPromptOpen, savedPhone, user?.phoneNumber]);

  const executeSend = async (targetPhoneE164: string) => {
    setIsSending(true);
    onStatusChange?.(null);
    try {
      const payload = await getFile();
      const outcome = await sendFileToOwnWhatsApp({
        phoneE164: targetPhoneE164,
        blob: payload.blob,
        filename: payload.filename,
        caption: payload.caption,
        skipDownloadFallback: payload.skipDownloadFallback,
      });
      const msg = buildWhatsAppFeedbackText(outcome, payload.filename);
      if (msg) {
        onStatusChange?.(msg);
      }
      if (outcome.status !== 'cancelled') {
        await onSentSuccess?.({
          blob: payload.blob,
          filename: payload.filename,
          outcome,
        });
      }
    } catch (err) {
      onStatusChange?.({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Impossibile completare l’invio su WhatsApp.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleButtonClick = () => {
    if (disabled || isSending) return;
    if (onBeforeSend && !onBeforeSend()) return;
    if (savedPhone) {
      const normalized = normalizeWhatsAppPhone(savedPhone);
      if (normalized.valid) {
        void executeSend(normalized.e164);
        return;
      }
    }
    setIsPromptOpen(true);
  };

  const handleConfirmPhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeWhatsAppPhone(phoneInput);
    if (!normalized.valid) {
      setPromptError(
        'Inserisci un numero WhatsApp valido con prefisso internazionale (es. +39 340 123 4567).'
      );
      return;
    }

    setPromptError(null);
    setIsSending(true);
    try {
      let targetE164 = normalized.e164;
      if (user || quickAccess) {
        targetE164 = await updateRegistrationPhone(normalized.e164);
      }
      setIsPromptOpen(false);
      await executeSend(targetE164);
    } catch (err) {
      setIsSending(false);
      setPromptError(
        err instanceof Error ? err.message : 'Impossibile salvare il numero WhatsApp.'
      );
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled || isSending}
        onClick={handleButtonClick}
        title={
          displaySavedPhone
            ? cloudConfigured
              ? `Invia direttamente il file al tuo WhatsApp (${displaySavedPhone})`
              : `Invia o condividi il file su WhatsApp (${displaySavedPhone})`
            : 'Inserisci il tuo numero e invia su WhatsApp'
        }
        className={`inline-flex min-w-0 cursor-pointer items-center justify-center rounded-lg border border-emerald-600/80 bg-emerald-600 font-semibold uppercase tracking-wide text-white shadow-xs transition-all duration-150 hover:bg-emerald-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap dark:border-emerald-500/70 dark:bg-emerald-600 dark:hover:bg-emerald-500 ${
          compact ? 'h-8 gap-1.5 px-2.5 text-[11px]' : 'h-9 gap-1.5 px-3 text-[11px]'
        } ${className}`}
      >
        {isSending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
        ) : (
          <MessageCircle className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="truncate">{isSending ? 'INVIO...' : label}</span>
      </button>

      {isPromptOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px] dark:bg-slate-950/80"
          role="dialog"
          aria-modal="true"
          aria-label="Numero WhatsApp personale"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <Phone className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Il tuo numero WhatsApp
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {user || quickAccess
                      ? 'Verrà salvato nel tuo profilo per gli invii futuri.'
                      : 'Inserisci il numero su cui vuoi ricevere il file.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPromptOpen(false)}
                aria-label="Chiudi"
                className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmPhoneSubmit} className="mt-4 space-y-3" noValidate>
              <div>
                <label
                  htmlFor="wa-quick-phone"
                  className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
                >
                  Numero con prefisso
                </label>
                <input
                  id="wa-quick-phone"
                  type="tel"
                  autoComplete="tel"
                  autoFocus
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    setPromptError(null);
                  }}
                  placeholder="+39 340 123 4567"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              {promptError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
                >
                  {promptError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsPromptOpen(false)}
                  className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  ANNULLA
                </button>
                <button
                  type="submit"
                  disabled={isSending}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isSending ? 'SALVATAGGIO...' : 'SALVA E INVIA'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

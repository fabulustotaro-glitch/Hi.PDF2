import { Check, CreditCard, Download, History, LogIn, LogOut, Pencil, Phone, RotateCcw, ShieldCheck, Trash2, User as UserIcon, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEntitlements } from '../contexts/EntitlementContext';
import { type PdfActivityDoc, useFirebase } from '../contexts/FirebaseContext';
import { formatBytes } from '../utils/pdfExporter';
import { useAnchoredFloatingMenu } from '../utils/useViewportClamp';
import { formatPhoneForDisplay } from '../utils/whatsappShare';
import type { SuiteServiceId } from './ServiceHubLanding';

interface AccountMenuButtonProps {
  compactOnMobile?: boolean;
  className?: string;
}

const SERVICE_LABEL_MAP: Record<SuiteServiceId, string> = {
  edit: 'Edita',
  templates: 'Modelli',
  merge: 'Unisci',
  compress: 'Comprimi',
  convert: 'Converti',
  security: 'Sicurezza',
};

const SERVICE_BADGE_MAP: Record<SuiteServiceId, string> = {
  edit: 'bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
  templates: 'bg-violet-50 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
  merge: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
  compress: 'bg-red-50 text-red-700 dark:bg-red-950/70 dark:text-red-300',
  convert: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  security: 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
};

export const AccountMenuButton: React.FC<AccountMenuButtonProps> = ({
  compactOnMobile = false,
  className = '',
}) => {
  const {
    user,
    authReady,
    isSigningIn,
    authError,
    registration,
    quickAccess,
    activities,
    downloadableActivityIds,
    signInWithGoogle,
    signOutUser,
    clearAuthError,
    updateRegistrationPhone,
    downloadActivityFile,
    deleteActivity,
  } = useFirebase();
  const {
    isBypassActive,
    hasRuntimeOverride,
    entitlement,
    hasActivePlan,
    isOpeningPortal,
    limits,
    counters,
    setLimitsMode,
    resetCounters,
    openCustomerPortal,
    openLimitModal,
  } = useEntitlements();

  const [isOpen, setIsOpen] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [isSavingPhone, setIsSavingPhone] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { triggerRef: accountTriggerRef, menuRef: dropdownRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(isOpen, { align: 'right', fallbackWidth: 288 });
  const { triggerRef: signInTriggerRef, menuRef: authErrorRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(Boolean(authError && !user && !quickAccess), { align: 'right', fallbackWidth: 240 });

  useEffect(() => {
    if (!isOpen) {
      setDownloadNote(null);
      setIsEditingPhone(false);
      setPhoneError(null);
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        menuRef.current &&
        !menuRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, dropdownRef]);

  const handleDownloadActivity = async (act: PdfActivityDoc) => {
    setDownloadNote(null);
    setDownloadingId(act.id);
    try {
      const ok = await downloadActivityFile(act);
      if (!ok) {
        setDownloadNote('File non disponibile nella memoria locale di questo browser.');
      }
    } finally {
      setDownloadingId((cur) => (cur === act.id ? null : cur));
    }
  };

  if (!user && !quickAccess) {
    if (!authReady) {
      return null;
    }
    return (
      <div className="relative flex items-center">
        <button
          ref={signInTriggerRef}
          type="button"
          disabled={isSigningIn}
          onClick={() => void signInWithGoogle()}
          title="Accedi con Google per sincronizzare preferenze e cronologia PDF"
          aria-label="Accedi con Google"
          className={`inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 shadow-2xs transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 ${className}`}
        >
          <LogIn className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
          <span className={compactOnMobile ? 'hidden sm:inline' : ''}>
            {isSigningIn ? 'ACCESSO...' : 'ACCEDI'}
          </span>
        </button>

        {authError &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={authErrorRef}
              role="alert"
              onClick={clearAuthError}
              className="fixed z-[70] w-60 max-w-[calc(100vw-1rem)] cursor-pointer rounded-lg border border-red-200 bg-white p-2.5 text-left text-[11px] font-medium text-red-700 shadow-lg dark:border-red-900/70 dark:bg-slate-800 dark:text-red-300"
            >
              {authError}
            </div>,
            document.body
          )}
      </div>
    );
  }

  const fullRegisteredName = registration
    ? `${registration.firstName} ${registration.lastName}`.trim()
    : '';
  const displayName =
    fullRegisteredName ||
    quickAccess?.firstName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Account';
  const displayEmail = registration?.email || user?.email || '';
  const displayPhone = registration?.phoneNumber || quickAccess?.phoneNumber || '';
  const shortName =
    registration?.firstName || quickAccess?.firstName || displayName.split(' ')[0];

  return (
    <div ref={menuRef} className="relative flex items-center">
      <button
        ref={accountTriggerRef}
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        title={`Profilo attivo: ${displayName}`}
        className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/95 px-2 py-1 text-[11px] font-semibold text-slate-800 shadow-2xs transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-slate-600 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 ${className}`}
      >
        {user?.photoURL ? (
          <img
            src={user.photoURL}
            alt={displayName}
            referrerPolicy="no-referrer"
            className="h-5 w-5 rounded-md object-cover"
          />
        ) : (
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
            <UserIcon className="h-3.5 w-3.5" />
          </span>
        )}
        <span className={compactOnMobile ? 'hidden max-w-[84px] truncate sm:inline' : 'max-w-[96px] truncate'}>
          {shortName}
        </span>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            role="menu"
            className="fixed z-[70] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white text-left shadow-xl dark:border-slate-700 dark:bg-slate-800 sm:w-80"
          >
          <div className="flex items-center gap-2.5 border-b border-slate-100 px-3.5 py-3 dark:border-slate-700/80">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-8 w-8 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                <UserIcon className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {displayName}
              </p>
              {displayEmail && (
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {displayEmail}
                </p>
              )}
              {!isEditingPhone ? (
                <div className="mt-1 flex items-center gap-1.5">
                  <Phone className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {displayPhone ? formatPhoneForDisplay(displayPhone) : 'WhatsApp non impostato'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneDraft(displayPhone);
                      setPhoneError(null);
                      setIsEditingPhone(true);
                    }}
                    title="Modifica numero WhatsApp"
                    className="ml-auto inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/60"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                    <span>{displayPhone ? 'Modifica' : 'Aggiungi'}</span>
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPhoneError(null);
                    setIsSavingPhone(true);
                    try {
                      await updateRegistrationPhone(phoneDraft);
                      setIsEditingPhone(false);
                    } catch (err) {
                      setPhoneError(
                        err instanceof Error ? err.message : 'Numero WhatsApp non valido.'
                      );
                    } finally {
                      setIsSavingPhone(false);
                    }
                  }}
                  className="mt-1.5 space-y-1"
                >
                  <div className="flex items-center gap-1">
                    <input
                      type="tel"
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      placeholder="+39 340 123 4567"
                      disabled={isSavingPhone}
                      className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={isSavingPhone}
                      title="Salva numero WhatsApp"
                      className="cursor-pointer rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={isSavingPhone}
                      onClick={() => {
                        setIsEditingPhone(false);
                        setPhoneError(null);
                      }}
                      title="Annulla"
                      className="cursor-pointer rounded bg-slate-200 p-1 text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  {phoneError && (
                    <p className="text-[10px] font-medium text-red-600 dark:text-red-400">
                      {phoneError}
                    </p>
                  )}
                </form>
              )}
            </div>
          </div>

          <div className="border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-700/80">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <History className="h-3 w-3" />
                ATTIVITÀ RECENTI ({activities.length})
              </span>
            </div>

            {downloadNote && (
              <p className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
                {downloadNote}
              </p>
            )}

            {activities.length === 0 ? (
              <p className="py-2 text-[11px] text-slate-500 dark:text-slate-400">
                Nessuna operazione PDF registrata finora.
              </p>
            ) : (
              <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                {activities.map((act) => {
                  const isDownloadable = downloadableActivityIds.has(act.id);
                  const isDownloading = downloadingId === act.id;
                  const actDate = new Date(act.createdAtMs);
                  const now = new Date();
                  const isSameDay =
                    actDate.getFullYear() === now.getFullYear() &&
                    actDate.getMonth() === now.getMonth() &&
                    actDate.getDate() === now.getDate();
                  const timeLabel = isSameDay
                    ? actDate.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
                    : actDate.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
                  return (
                    <li
                      key={act.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700/70 dark:bg-slate-900/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${SERVICE_BADGE_MAP[act.serviceId]}`}
                          >
                            {SERVICE_LABEL_MAP[act.serviceId]}
                          </span>
                          {isDownloadable ? (
                            <button
                              type="button"
                              disabled={isDownloading}
                              onClick={() => void handleDownloadActivity(act)}
                              title={`Scarica ${act.fileName}`}
                              className="min-w-0 cursor-pointer truncate text-left text-[11px] font-semibold text-slate-800 transition-colors hover:text-blue-600 hover:underline dark:text-slate-100 dark:hover:text-blue-400"
                            >
                              {act.fileName}
                            </button>
                          ) : (
                            <span className="min-w-0 truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                              {act.fileName}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                          {act.actionLabel}
                          {act.pageCount > 0 ? ` · ${act.pageCount} pag` : ''}
                          {act.outputSizeBytes > 0 ? ` · ${formatBytes(act.outputSizeBytes)}` : ''}
                          {` · ${timeLabel}`}
                        </p>
                      </div>
                      <div className="mt-0.5 flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={!isDownloadable || isDownloading}
                          onClick={() => void handleDownloadActivity(act)}
                          title={
                            isDownloadable
                              ? `Scarica ${act.fileName}`
                              : 'File non disponibile in locale (elaborato altrove o prima dell’aggiornamento)'
                          }
                          aria-label={`Scarica ${act.fileName}`}
                          className={`rounded p-1 transition-colors ${
                            isDownloadable
                              ? 'cursor-pointer bg-blue-50 text-blue-600 hover:bg-blue-100 hover:text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 dark:hover:bg-blue-900/70 dark:hover:text-blue-300'
                              : 'cursor-not-allowed text-slate-300 dark:text-slate-600'
                          }`}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteActivity(act.id)}
                          title="Elimina voce dalla cronologia"
                          aria-label={`Elimina ${act.fileName}`}
                          className="cursor-pointer rounded p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-slate-500 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Gestione piano Stripe / modalità limiti / bypass proprietario */}
          <div className="border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-700/80">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                PIANO &amp; LIMITI
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                  hasActivePlan
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                    : isBypassActive
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                }`}
              >
                {hasActivePlan
                  ? entitlement?.planId === 'quick-pass'
                    ? 'Pass Rapido attivo'
                    : 'Pro attivo'
                  : isBypassActive
                    ? 'Bypass attivo'
                    : 'Nessun piano'}
              </span>
            </div>
            <p className="mb-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
              {hasActivePlan
                ? entitlement?.planId === 'quick-pass'
                  ? `Pass Rapido attivo${entitlement.expiresAtMs ? ` fino al ${new Date(entitlement.expiresAtMs).toLocaleDateString('it-IT')}` : ''}. Export illimitati senza rinnovo automatico.`
                  : `Abbonamento Pro (${entitlement?.billingInterval === 'yearly' ? 'Annuale' : 'Mensile'})${entitlement?.cancelAtPeriodEnd ? ' · disdetta programmata' : ''}${entitlement?.currentPeriodEndMs ? ` · rinnovo/scadenza ${new Date(entitlement.currentPeriodEndMs).toLocaleDateString('it-IT')}` : ''}.`
                : isBypassActive
                  ? 'Bypass admin/sviluppo attivo: prova ed esportazioni sbloccate senza limiti.'
                  : `Prova libera attiva · Scelta piano richiesta all’export (${counters.personalExportsUsed}/${limits.maxPersonalExports}).`}
            </p>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {entitlement?.customerId ? (
                <button
                  type="button"
                  disabled={isOpeningPortal}
                  onClick={() => {
                    setIsOpen(false);
                    void openCustomerPortal();
                  }}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-60 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80"
                >
                  <CreditCard className="h-3 w-3 shrink-0" />
                  <span>{isOpeningPortal ? 'Apertura...' : 'Gestisci abbonamento'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    openLimitModal('personal-export');
                  }}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80"
                >
                  <CreditCard className="h-3 w-3 shrink-0" />
                  <span>Vedi piani Stripe</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLimitsMode(isBypassActive ? 'enforced' : 'bypass')}
                className={`flex-1 cursor-pointer rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                  isBypassActive
                    ? 'border-amber-200 bg-amber-50/80 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80'
                    : 'border-emerald-200 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80'
                }`}
              >
                {isBypassActive ? 'Simula limiti' : 'Attiva bypass'}
              </button>
              <button
                type="button"
                onClick={resetCounters}
                title="Azzera i contatori dei documenti di prova ed esportazione personale"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Azzera</span>
              </button>
              {hasRuntimeOverride && (
                <button
                  type="button"
                  onClick={() => setLimitsMode('default')}
                  title="Ripristina la modalità predefinita da configurazione"
                  className="cursor-pointer rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-700"
                >
                  Default
                </button>
              )}
            </div>
          </div>

          <div className="p-2">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                void signOutUser();
              }}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-red-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>ESCI DALL'ACCOUNT</span>
            </button>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
};

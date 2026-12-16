import {
  AlertCircle,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Loader2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useEntitlements } from '../contexts/EntitlementContext';
import {
  formatEurPrice,
  getProYearlySavings,
  type LimitBlockReason,
  type PaidPlanId,
  PLAN_PRICING,
  type ProBillingInterval,
} from '../utils/planEntitlements';

const REASON_COPY: Record<
  LimitBlockReason,
  {
    kicker: string;
    title: string;
    description: string;
  }
> = {
  'trial-docs': {
    kicker: 'Esportazione documento',
    title: 'Il tuo documento è pronto per il download',
    description:
      'Hai lavorato liberamente su tutto il file. Scegli il piano che preferisci per sbloccare subito l’esportazione.',
  },
  'personal-export': {
    kicker: 'Documento pronto per l’export',
    title: 'Il tuo PDF modificato è pronto per essere scaricato',
    description:
      'Hai provato gratuitamente tutto l’editor senza limiti. Attiva Pass Rapido o Pro per scaricare il file finale.',
  },
  'image-editing': {
    kicker: 'Documento pronto per l’export',
    title: 'Scegli un piano per esportare il tuo lavoro',
    description:
      'Tutte le modifiche a testo e immagini sono già pronte e salvate nell’editor. Sblocca il download con Pass Rapido o Pro.',
  },
};

export const PlanLimitModal: React.FC = () => {
  const {
    activeLimitReason,
    activeLimitContext,
    closeLimitModal,
    entitlement,
    hasActivePlan,
    stripeConfig,
    isRedirectingToCheckout,
    isOpeningPortal,
    billingError,
    checkoutFallbackUrl,
    startCheckout,
    openCustomerPortal,
  } = useEntitlements();
  const [proInterval, setProInterval] = useState<ProBillingInterval>('yearly');
  const [pendingPlan, setPendingPlan] = useState<{
    id: PaidPlanId;
    interval?: ProBillingInterval;
  } | null>(null);

  useEffect(() => {
    if (!activeLimitReason) {
      setPendingPlan(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRedirectingToCheckout) {
        closeLimitModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLimitReason, closeLimitModal, isRedirectingToCheckout]);

  useEffect(() => {
    if (!isRedirectingToCheckout) {
      setPendingPlan(null);
    }
  }, [isRedirectingToCheckout]);

  if (!activeLimitReason) return null;

  const copy = REASON_COPY[activeLimitReason];
  const { quickPass, pro } = PLAN_PRICING;
  const activeProPrice =
    proInterval === 'monthly' ? pro.monthlyPriceEur : pro.yearlyPriceEur;
  const yearlySavings = getProYearlySavings();
  const isStripeConfigured = stripeConfig ? stripeConfig.configured : true;

  const handleCheckout = async (planId: PaidPlanId, interval?: ProBillingInterval) => {
    setPendingPlan({ id: planId, interval });
    await startCheckout({
      planId,
      interval,
      documentName: activeLimitContext?.documentName,
    });
  };

  const quickPassLoading = isRedirectingToCheckout && pendingPlan?.id === 'quick-pass';
  const proLoading = isRedirectingToCheckout && pendingPlan?.id === 'pro';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[2px] dark:bg-slate-950/75 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hipdf-plan-limit-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRedirectingToCheckout) {
          closeLimitModal();
        }
      }}
    >
      <div className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:max-h-[calc(100dvh-2rem)]">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 dark:border-slate-800 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/70">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {copy.kicker}
              </p>
              <h2
                id="hipdf-plan-limit-title"
                className="mt-0.5 font-display text-base font-bold leading-snug text-slate-900 dark:text-slate-100 sm:text-lg"
                style={{ textWrap: 'balance' }}
              >
                {copy.title}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {copy.description}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Modifiche testo e immagini già pronte
                </span>
                {activeLimitContext?.documentName && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                      ·
                    </span>
                    <span className="max-w-[260px] truncate font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      {activeLimitContext.documentName}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isRedirectingToCheckout}
            onClick={closeLimitModal}
            aria-label="Chiudi finestra piani"
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-wait disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Plans Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {!isStripeConfigured && stripeConfig?.missingKeys && stripeConfig.missingKeys.length > 0 && (
            <div
              role="note"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 leading-relaxed">
                <p className="font-semibold">Configurazione Stripe in attesa sul server</p>
                <p className="mt-0.5 text-[11px]">
                  Aggiungi le variabili d&apos;ambiente mancanti per attivare il pagamento reale con carta:{' '}
                  <span className="font-mono">{stripeConfig.missingKeys.join(', ')}</span>.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
            {/* Piano 1: Pass Rapido */}
            <section
              aria-label={quickPass.name}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 transition-colors dark:border-slate-700 dark:bg-slate-800/60 sm:p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">
                      {quickPass.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {quickPass.subtitle}
                    </p>
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
                    <Zap className="h-4 w-4 text-amber-500" />
                  </span>
                </div>

                <div className="mt-4 border-b border-slate-200/90 pb-3.5 dark:border-slate-700/80">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-[28px]">
                      {formatEurPrice(quickPass.priceEur)}
                    </span>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      per {quickPass.durationDays} giorni
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {quickPass.renewNote}
                  </p>
                </div>

                <ul className="mt-3.5 space-y-2 text-xs text-slate-700 dark:text-slate-200">
                  {quickPass.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="leading-snug">{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isRedirectingToCheckout}
                onClick={() => void handleCheckout('quick-pass')}
                className="mt-5 inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-900 transition-all hover:border-slate-400 hover:bg-slate-100/80 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-wait disabled:opacity-65 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {quickPassLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Apertura Stripe...</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="h-3.5 w-3.5 shrink-0" />
                    <span>Attiva {quickPass.name}</span>
                  </>
                )}
              </button>
            </section>

            {/* Piano 2: Pro */}
            <section
              aria-label={pro.name}
              className="flex flex-col justify-between rounded-xl border border-blue-300 bg-white p-4 shadow-sm transition-colors dark:border-blue-700/80 dark:bg-slate-800/95 sm:p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">
                        {pro.name}
                      </h3>
                      <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                        · Più conveniente
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {pro.subtitle}
                    </p>
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 ring-1 ring-blue-200/80 dark:bg-blue-950/70 dark:text-blue-300 dark:ring-blue-800/70">
                    <Sparkles className="h-4 w-4" />
                  </span>
                </div>

                {/* Billing Switch */}
                <div
                  role="tablist"
                  aria-label="Frequenza piano Pro"
                  className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900"
                >
                  <button
                    type="button"
                    role="tab"
                    disabled={isRedirectingToCheckout}
                    aria-selected={proInterval === 'monthly'}
                    onClick={() => setProInterval('monthly')}
                    className={`cursor-pointer rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      proInterval === 'monthly'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Mensile
                  </button>
                  <button
                    type="button"
                    role="tab"
                    disabled={isRedirectingToCheckout}
                    aria-selected={proInterval === 'yearly'}
                    onClick={() => setProInterval('yearly')}
                    className={`cursor-pointer rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      proInterval === 'yearly'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Annuale (-{yearlySavings.percent}%)
                  </button>
                </div>

                <div className="mt-3 border-b border-slate-200/90 pb-3.5 dark:border-slate-700/80">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-[28px]">
                      {formatEurPrice(activeProPrice)}
                    </span>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      / {proInterval === 'monthly' ? 'mese' : 'anno'}
                    </span>
                  </div>
                  {proInterval === 'yearly' ? (
                    <p className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Risparmi {formatEurPrice(yearlySavings.amountEur)} (-{yearlySavings.percent}%) · equivalente a {formatEurPrice(yearlySavings.monthlyEquivalentEur)}/mese
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                      Con il piano annuale a{' '}
                      <strong className="font-mono tabular-nums">
                        {formatEurPrice(pro.yearlyPriceEur)}/anno
                      </strong>{' '}
                      risparmi{' '}
                      <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatEurPrice(yearlySavings.amountEur)} (-{yearlySavings.percent}%)
                      </strong>
                    </p>
                  )}
                </div>

                <ul className="mt-3.5 space-y-2 text-xs text-slate-700 dark:text-slate-200">
                  {pro.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span className="leading-snug">{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isRedirectingToCheckout}
                onClick={() => void handleCheckout('pro', proInterval)}
                className="mt-5 inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-wait disabled:opacity-65 whitespace-nowrap"
              >
                {proLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Apertura Stripe...</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Passa a {pro.name} ({proInterval === 'monthly' ? 'Mensile' : 'Annuale'})
                    </span>
                  </>
                )}
              </button>
            </section>
          </div>

          {billingError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/90 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span className="leading-relaxed">{billingError}</span>
            </div>
          )}

          {checkoutFallbackUrl && (
            <div
              role="status"
              className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-800/80 dark:bg-blue-950/50 dark:text-blue-100"
            >
              <span>
                Se la pagina di pagamento Stripe non si apre automaticamente, continua qui:
              </span>
              <a
                href={checkoutFallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-white"
              >
                <span>Apri Checkout Stripe</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          {hasActivePlan && entitlement?.customerId && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-100">
              <span>
                Hai già un piano attivo ({entitlement.planId === 'quick-pass' ? quickPass.name : pro.name}).
              </span>
              <button
                type="button"
                disabled={isOpeningPortal}
                onClick={() => void openCustomerPortal()}
                className="inline-flex cursor-pointer items-center gap-1 font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950 disabled:opacity-60 dark:text-emerald-300"
              >
                {isOpeningPortal ? 'Apertura portale...' : 'Gestisci abbonamento / carta'}
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/80 sm:px-6">
          <p className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <CreditCard className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>Pagamento sicuro con carta tramite Stripe</span>
          </p>
          <button
            type="button"
            disabled={isRedirectingToCheckout}
            onClick={closeLimitModal}
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Torna all&apos;editor
          </button>
        </div>
      </div>
    </div>
  );
};

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BILLING_ENTITLEMENT_STORAGE_KEY,
  checkImageEditingAccess,
  checkPersonalExportAccess,
  consumePersonalExport,
  consumeTrialDocument,
  getLimitsStatusSnapshot,
  installLimitsDebugApi,
  isPaidEntitlementActive,
  LIMITS_CHANGED_EVENT,
  LIMITS_MODE_OVERRIDE_STORAGE_KEY,
  type LimitBlockReason,
  type LimitsMode,
  type LimitsStatusSnapshot,
  type PaidPlanId,
  PLAN_PRICING,
  type PlanLimitsConfig,
  type ProBillingInterval,
  readStoredBillingEntitlement,
  resetUsageCounters,
  setRuntimeLimitsModeOverride,
  type UsageCounters,
  USAGE_COUNTERS_STORAGE_KEY,
  writeStoredBillingEntitlement,
} from '../utils/planEntitlements';
import {
  createStripeCheckoutSession,
  createStripePortalSession,
  fetchServerEntitlementStatus,
  fetchStripeConfig,
  type PaidEntitlementSnapshot,
  type StripePublicConfig,
  verifyStripeCheckoutSession,
} from '../utils/stripeClient';
import { useFirebase } from './FirebaseContext';

export interface LimitModalContext {
  documentName?: string;
  actionLabel?: string;
}

export interface ExportAccessOptions extends LimitModalContext {
  isTrialDocument?: boolean;
}

export interface BillingNotice {
  tone: 'success' | 'info' | 'warning';
  message: string;
}

interface StartCheckoutParams {
  planId: PaidPlanId;
  interval?: ProBillingInterval;
  documentName?: string;
}

interface EntitlementContextValue {
  mode: LimitsMode;
  isBypassActive: boolean;
  envEnforceLimits: boolean;
  hasRuntimeOverride: boolean;
  limits: PlanLimitsConfig;
  counters: UsageCounters;
  canEditImages: boolean;
  canExport: boolean;
  entitlement: PaidEntitlementSnapshot | null;
  hasActivePlan: boolean;
  stripeConfig: StripePublicConfig | null;
  isCheckingPlan: boolean;
  isRedirectingToCheckout: boolean;
  isOpeningPortal: boolean;
  billingError: string | null;
  billingNotice: BillingNotice | null;
  checkoutFallbackUrl: string | null;
  activeLimitReason: LimitBlockReason | null;
  activeLimitContext: LimitModalContext | null;
  openLimitModal: (reason: LimitBlockReason, context?: LimitModalContext) => void;
  closeLimitModal: () => void;
  setLimitsMode: (mode: LimitsMode | 'default') => void;
  toggleBypassMode: () => void;
  resetCounters: () => void;
  tryConsumeTrialDocument: () => boolean;
  tryConsumePersonalExport: (options?: ExportAccessOptions) => boolean;
  ensureCanEditImages: () => boolean;
  startCheckout: (params: StartCheckoutParams) => Promise<void>;
  openCustomerPortal: () => Promise<void>;
  refreshEntitlement: () => Promise<void>;
  clearBillingFeedback: () => void;
}

const EntitlementContext = createContext<EntitlementContextValue | null>(null);

function formatEntitlementSuccessMessage(ent: PaidEntitlementSnapshot): string {
  if (ent.planId === 'quick-pass') {
    const expiryText = ent.expiresAtMs
      ? new Date(ent.expiresAtMs).toLocaleDateString('it-IT', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : `${PLAN_PRICING.quickPass.durationDays} giorni`;
    return `${PLAN_PRICING.quickPass.name} attivo fino al ${expiryText}. Ora puoi esportare subito il tuo PDF.`;
  }
  const intervalLabel = ent.billingInterval === 'yearly' ? 'annuale' : 'mensile';
  return `Abbonamento ${PLAN_PRICING.pro.name} (${intervalLabel}) confermato. Esportazioni illimitate sbloccate.`;
}

export const EntitlementProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, registration, quickAccess } = useFirebase();

  const [snapshot, setSnapshot] = useState<LimitsStatusSnapshot>(() => {
    installLimitsDebugApi();
    return getLimitsStatusSnapshot();
  });
  const [entitlement, setEntitlement] = useState<PaidEntitlementSnapshot | null>(() =>
    readStoredBillingEntitlement()
  );
  const [stripeConfig, setStripeConfig] = useState<StripePublicConfig | null>(null);
  const [isCheckingPlan, setIsCheckingPlan] = useState(false);
  const [isRedirectingToCheckout, setIsRedirectingToCheckout] = useState(false);
  const [isOpeningPortal, setIsOpeningPortal] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingNotice, setBillingNotice] = useState<BillingNotice | null>(null);
  const [checkoutFallbackUrl, setCheckoutFallbackUrl] = useState<string | null>(null);
  const [activeLimitReason, setActiveLimitReason] = useState<LimitBlockReason | null>(null);
  const [activeLimitContext, setActiveLimitContext] = useState<LimitModalContext | null>(null);

  const handledReturnSessionRef = useRef<string | null>(null);

  const activeUserId = user?.uid || quickAccess?.userId || null;
  const activeEmail = registration?.email || user?.email || null;
  const hasActivePlan = useMemo(() => isPaidEntitlementActive(entitlement), [entitlement]);

  const syncFromStorage = useCallback(() => {
    const next = getLimitsStatusSnapshot();
    const nextEnt = readStoredBillingEntitlement();
    setSnapshot(next);
    setEntitlement(nextEnt);
    if (next.isBypassActive || isPaidEntitlementActive(nextEnt)) {
      setActiveLimitReason(null);
      setActiveLimitContext(null);
    }
  }, []);

  useEffect(() => {
    const onLimitsChanged = () => syncFromStorage();
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === LIMITS_MODE_OVERRIDE_STORAGE_KEY ||
        e.key === USAGE_COUNTERS_STORAGE_KEY ||
        e.key === BILLING_ENTITLEMENT_STORAGE_KEY
      ) {
        syncFromStorage();
      }
    };
    window.addEventListener(LIMITS_CHANGED_EVENT, onLimitsChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LIMITS_CHANGED_EVENT, onLimitsChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [syncFromStorage]);

  const getFirebaseIdTokenSafe = useCallback(async (): Promise<string | null> => {
    if (!user) return null;
    try {
      return await user.getIdToken();
    } catch {
      return null;
    }
  }, [user]);

  // Carica stato pubblico Stripe (senza chiavi segrete) all'avvio
  useEffect(() => {
    let active = true;
    void fetchStripeConfig().then((cfg) => {
      if (active && cfg) {
        setStripeConfig(cfg);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshEntitlement = useCallback(async () => {
    const stored = readStoredBillingEntitlement();
    if (!activeUserId && !activeEmail && !stored?.customerId && !stored?.verifiedSessionId) {
      return;
    }
    setIsCheckingPlan(true);
    try {
      const idToken = await getFirebaseIdTokenSafe();
      const resp = await fetchServerEntitlementStatus({
        userId: activeUserId,
        email: activeEmail,
        customerId: stored?.customerId || null,
        sessionId: stored?.verifiedSessionId || null,
        idToken,
      });
      if (!resp.ok || !resp.configured) {
        return;
      }
      writeStoredBillingEntitlement(resp.entitlement);
      setEntitlement(resp.entitlement);
      if (isPaidEntitlementActive(resp.entitlement)) {
        setActiveLimitReason(null);
        setActiveLimitContext(null);
      }
    } finally {
      setIsCheckingPlan(false);
    }
  }, [activeEmail, activeUserId, getFirebaseIdTokenSafe]);

  // Gestisce il ritorno dal checkout Stripe verificando la sessione realmente sul server
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const checkoutParam = url.searchParams.get('stripe_checkout');
    const sessionId = url.searchParams.get('stripe_session_id');
    if (!checkoutParam && !sessionId) return;

    const dedupeKey = `${checkoutParam || ''}:${sessionId || ''}`;
    if (handledReturnSessionRef.current === dedupeKey) return;
    handledReturnSessionRef.current = dedupeKey;

    url.searchParams.delete('stripe_checkout');
    url.searchParams.delete('stripe_session_id');
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);

    if (checkoutParam === 'canceled') {
      setBillingNotice({
        tone: 'info',
        message: 'Pagamento annullato. Il tuo documento resta aperto e pronto quando vorrai esportarlo.',
      });
      return;
    }

    if (sessionId) {
      setIsCheckingPlan(true);
      setBillingError(null);
      void verifyStripeCheckoutSession(sessionId)
        .then((res) => {
          if (res.ok && res.paid && res.entitlement) {
            writeStoredBillingEntitlement(res.entitlement);
            setEntitlement(res.entitlement);
            setActiveLimitReason(null);
            setActiveLimitContext(null);
            setBillingNotice({
              tone: 'success',
              message: formatEntitlementSuccessMessage(res.entitlement),
            });
          } else if (res.ok && !res.paid) {
            if (res.entitlement) {
              writeStoredBillingEntitlement(res.entitlement);
              setEntitlement(res.entitlement);
            }
            setBillingNotice({
              tone: 'warning',
              message:
                'Il pagamento non risulta ancora confermato da Stripe. Riprova tra qualche istante o verifica la carta.',
            });
          } else {
            setBillingNotice({
              tone: 'warning',
              message:
                res.error ||
                'Impossibile verificare subito la sessione di pagamento. Controlla la configurazione Stripe.',
            });
          }
        })
        .finally(() => {
          setIsCheckingPlan(false);
        });
    }
  }, []);

  // Sincronizza automaticamente lo stato del piano quando l'utente accede o cambia account
  useEffect(() => {
    if (!stripeConfig?.hasSecretKey) return;
    void refreshEntitlement();
  }, [stripeConfig?.hasSecretKey, activeUserId, activeEmail, refreshEntitlement]);

  const openLimitModal = useCallback((reason: LimitBlockReason, context?: LimitModalContext) => {
    setBillingError(null);
    setCheckoutFallbackUrl(null);
    setActiveLimitContext(context ?? null);
    setActiveLimitReason(reason);
  }, []);

  const closeLimitModal = useCallback(() => {
    setActiveLimitReason(null);
    setActiveLimitContext(null);
    setBillingError(null);
    setCheckoutFallbackUrl(null);
  }, []);

  const clearBillingFeedback = useCallback(() => {
    setBillingError(null);
    setBillingNotice(null);
    setCheckoutFallbackUrl(null);
  }, []);

  const setLimitsMode = useCallback((nextMode: LimitsMode | 'default') => {
    setRuntimeLimitsModeOverride(nextMode);
    const next = getLimitsStatusSnapshot();
    setSnapshot(next);
    if (next.isBypassActive) {
      setActiveLimitReason(null);
      setActiveLimitContext(null);
    }
  }, []);

  const toggleBypassMode = useCallback(() => {
    const current = getLimitsStatusSnapshot();
    setLimitsMode(current.isBypassActive ? 'enforced' : 'bypass');
  }, [setLimitsMode]);

  const resetCounters = useCallback(() => {
    resetUsageCounters();
    setSnapshot(getLimitsStatusSnapshot());
    setActiveLimitReason(null);
    setActiveLimitContext(null);
  }, []);

  const tryConsumeTrialDocument = useCallback((): boolean => {
    const res = consumeTrialDocument();
    setSnapshot(getLimitsStatusSnapshot());
    if (!res.allowed && res.reason) {
      setActiveLimitContext(null);
      setActiveLimitReason(res.reason);
      return false;
    }
    return true;
  }, []);

  const tryConsumePersonalExport = useCallback(
    (options?: ExportAccessOptions): boolean => {
      const res = consumePersonalExport({
        ...options,
        entitlement,
      });
      setSnapshot(getLimitsStatusSnapshot());
      if (!res.allowed && res.reason) {
        setBillingError(null);
        setCheckoutFallbackUrl(null);
        setActiveLimitContext(
          options?.documentName || options?.actionLabel
            ? {
                documentName: options.documentName,
                actionLabel: options.actionLabel,
              }
            : null
        );
        setActiveLimitReason(res.reason);
        return false;
      }
      return true;
    },
    [entitlement]
  );

  const ensureCanEditImages = useCallback((): boolean => {
    const res = checkImageEditingAccess();
    if (!res.allowed && res.reason) {
      setActiveLimitContext(null);
      setActiveLimitReason(res.reason);
      return false;
    }
    return true;
  }, []);

  const startCheckout = useCallback(
    async ({ planId, interval, documentName }: StartCheckoutParams) => {
      setBillingError(null);
      setCheckoutFallbackUrl(null);
      setIsRedirectingToCheckout(true);
      try {
        const idToken = await getFirebaseIdTokenSafe();
        const resp = await createStripeCheckoutSession({
          planId,
          interval,
          userId: activeUserId,
          email: activeEmail,
          customerId: entitlement?.customerId || null,
          documentName: documentName || activeLimitContext?.documentName || null,
          returnUrl: window.location.origin + window.location.pathname,
          idToken,
        });

        if (!resp.ok || !resp.url) {
          setBillingError(
            resp.error ||
              'Impossibile avviare il pagamento con carta. Verifica la configurazione Stripe sul server.'
          );
          return;
        }

        setCheckoutFallbackUrl(resp.url);
        window.location.assign(resp.url);
      } catch {
        setBillingError('Si è verificato un errore durante l’avvio del checkout Stripe.');
      } finally {
        setIsRedirectingToCheckout(false);
      }
    },
    [
      activeEmail,
      activeLimitContext?.documentName,
      activeUserId,
      entitlement?.customerId,
      getFirebaseIdTokenSafe,
    ]
  );

  const openCustomerPortal = useCallback(async () => {
    setBillingError(null);
    setCheckoutFallbackUrl(null);
    setIsOpeningPortal(true);
    try {
      const idToken = await getFirebaseIdTokenSafe();
      const resp = await createStripePortalSession({
        customerId: entitlement?.customerId || null,
        email: activeEmail,
        sessionId: entitlement?.verifiedSessionId || null,
        returnUrl: window.location.origin + window.location.pathname,
        idToken,
      });

      if (!resp.ok || !resp.url) {
        setBillingNotice({
          tone: 'warning',
          message:
            resp.error ||
            'Impossibile aprire il portale clienti Stripe. Verifica di aver già completato un acquisto o la configurazione server.',
        });
        return;
      }

      setCheckoutFallbackUrl(resp.url);
      window.location.assign(resp.url);
    } finally {
      setIsOpeningPortal(false);
    }
  }, [activeEmail, entitlement?.customerId, entitlement?.verifiedSessionId, getFirebaseIdTokenSafe]);

  const value = useMemo<EntitlementContextValue>(
    () => ({
      mode: snapshot.mode,
      isBypassActive: snapshot.isBypassActive,
      envEnforceLimits: snapshot.envEnforceLimits,
      hasRuntimeOverride: snapshot.hasRuntimeOverride,
      limits: snapshot.limits,
      counters: snapshot.counters,
      canEditImages: checkImageEditingAccess().allowed,
      canExport: checkPersonalExportAccess({ entitlement }).allowed,
      entitlement,
      hasActivePlan,
      stripeConfig,
      isCheckingPlan,
      isRedirectingToCheckout,
      isOpeningPortal,
      billingError,
      billingNotice,
      checkoutFallbackUrl,
      activeLimitReason,
      activeLimitContext,
      openLimitModal,
      closeLimitModal,
      setLimitsMode,
      toggleBypassMode,
      resetCounters,
      tryConsumeTrialDocument,
      tryConsumePersonalExport,
      ensureCanEditImages,
      startCheckout,
      openCustomerPortal,
      refreshEntitlement,
      clearBillingFeedback,
    }),
    [
      snapshot,
      entitlement,
      hasActivePlan,
      stripeConfig,
      isCheckingPlan,
      isRedirectingToCheckout,
      isOpeningPortal,
      billingError,
      billingNotice,
      checkoutFallbackUrl,
      activeLimitReason,
      activeLimitContext,
      openLimitModal,
      closeLimitModal,
      setLimitsMode,
      toggleBypassMode,
      resetCounters,
      tryConsumeTrialDocument,
      tryConsumePersonalExport,
      ensureCanEditImages,
      startCheckout,
      openCustomerPortal,
      refreshEntitlement,
      clearBillingFeedback,
    ]
  );

  return <EntitlementContext.Provider value={value}>{children}</EntitlementContext.Provider>;
};

export function useEntitlements(): EntitlementContextValue {
  const ctx = useContext(EntitlementContext);
  if (!ctx) {
    throw new Error('useEntitlements deve essere usato dentro EntitlementProvider.');
  }
  return ctx;
}

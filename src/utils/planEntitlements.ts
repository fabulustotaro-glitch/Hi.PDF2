import type { PaidEntitlementSnapshot } from './stripeClient';

export type LimitsMode = 'bypass' | 'enforced';

export type LimitBlockReason = 'trial-docs' | 'personal-export' | 'image-editing';

export interface PlanLimitsConfig {
  maxTrialDocuments: number;
  maxPersonalExports: number;
  imageEditingPaidOnly: boolean;
  exportRequiresPlan: boolean;
}

export interface UsageCounters {
  trialDocumentsUsed: number;
  personalExportsUsed: number;
  updatedAtMs: number;
}

export interface EntitlementCheckResult {
  allowed: boolean;
  bypassed: boolean;
  reason?: LimitBlockReason;
  used?: number;
  limit?: number;
}

export interface LimitsStatusSnapshot {
  mode: LimitsMode;
  isBypassActive: boolean;
  envEnforceLimits: boolean;
  runtimeOverride: LimitsMode | null;
  hasRuntimeOverride: boolean;
  limits: PlanLimitsConfig;
  counters: UsageCounters;
}

export type PaidPlanId = 'quick-pass' | 'pro';
export type ProBillingInterval = 'monthly' | 'yearly';
export type StripeCheckoutMode = 'payment' | 'subscription';

export interface QuickPassPricingConfig {
  id: 'quick-pass';
  name: string;
  durationDays: number;
  priceEur: number;
  autoRenew: boolean;
  stripeMode: StripeCheckoutMode;
  stripePriceEnvKey: string;
  subtitle: string;
  renewNote: string;
  features: readonly string[];
}

export interface ProPricingConfig {
  id: 'pro';
  name: string;
  monthlyPriceEur: number;
  yearlyPriceEur: number;
  stripeMode: StripeCheckoutMode;
  stripeMonthlyPriceEnvKey: string;
  stripeYearlyPriceEnvKey: string;
  subtitle: string;
  features: readonly string[];
}

export interface PlanPricingConfig {
  currencySymbol: string;
  quickPass: QuickPassPricingConfig;
  pro: ProPricingConfig;
}

/**
 * Configurazione centrale dei prezzi per i piani a pagamento.
 * I Price ID reali e la chiave segreta Stripe vengono letti esclusivamente sul server
 * dalle variabili d'ambiente indicate (`STRIPE_PRICE_*`).
 */
export const PLAN_PRICING: Readonly<PlanPricingConfig> = {
  currencySymbol: '€',
  quickPass: {
    id: 'quick-pass',
    name: 'Pass Rapido',
    durationDays: 7,
    priceEur: 5.99,
    autoRenew: false,
    stripeMode: 'payment',
    stripePriceEnvKey: 'STRIPE_PRICE_QUICK_PASS',
    subtitle: 'Accesso completo per 7 giorni',
    renewNote: 'Pagamento unico · Senza rinnovo automatico',
    features: [
      'Esporta e scarica subito il documento pronto',
      'Include tutte le modifiche testo e immagini effettuate',
      'Export illimitati per 7 giorni senza abbonamento',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    monthlyPriceEur: 7.99,
    yearlyPriceEur: 59.0,
    stripeMode: 'subscription',
    stripeMonthlyPriceEnvKey: 'STRIPE_PRICE_PRO_MONTHLY',
    stripeYearlyPriceEnvKey: 'STRIPE_PRICE_PRO_YEARLY',
    subtitle: 'Per uso frequente e continuativo',
    features: [
      'Esportazioni e download illimitati su tutta la suite',
      'Editor completo, OCR e modifica immagini inclusi',
      'Accesso continuo a Unisci, Comprimi, Converti e Proteggi',
    ],
  },
};

export interface ProYearlySavings {
  yearlyFullPriceEur: number;
  amountEur: number;
  percent: number;
  monthlyEquivalentEur: number;
}

export function getProYearlySavings(): ProYearlySavings {
  const yearlyFullPriceEur = Number((PLAN_PRICING.pro.monthlyPriceEur * 12).toFixed(2));
  const amountEur = Math.max(
    0,
    Number((yearlyFullPriceEur - PLAN_PRICING.pro.yearlyPriceEur).toFixed(2))
  );
  const percent =
    yearlyFullPriceEur > 0 ? Math.round((amountEur / yearlyFullPriceEur) * 100) : 0;
  const monthlyEquivalentEur = Number((PLAN_PRICING.pro.yearlyPriceEur / 12).toFixed(2));
  return {
    yearlyFullPriceEur,
    amountEur,
    percent,
    monthlyEquivalentEur,
  };
}

export function formatEurPrice(amount: number): string {
  return `${amount.toFixed(2).replace('.', ',')} ${PLAN_PRICING.currencySymbol}`;
}

/**
 * Configurazione centrale dei limiti piano base:
 * - Prova completa ed editing liberi (inclusa modifica immagini e apertura documenti)
 * - Scelta del piano richiesta al primo tentativo di esportazione/download (`exportRequiresPlan: true`)
 */
export const PLAN_LIMITS: Readonly<PlanLimitsConfig> = {
  maxTrialDocuments: 2,
  maxPersonalExports: 0,
  imageEditingPaidOnly: false,
  exportRequiresPlan: true,
};

/**
 * Bypass proprietario / sviluppo attivo per impostazione predefinita.
 * Viene disattivato solo se `VITE_HIPDF_ENFORCE_LIMITS === 'true'`
 * oppure tramite override esplicito (menu account, query `?hipdf_limits=on`, o `window.__hiPdfLimits`).
 */
export const DEFAULT_OWNER_BYPASS = true;

export const LIMITS_MODE_OVERRIDE_STORAGE_KEY = 'hipdf_limits_mode_override_v1';
export const USAGE_COUNTERS_STORAGE_KEY = 'hipdf_usage_counters_v1';
export const BILLING_ENTITLEMENT_STORAGE_KEY = 'hipdf_billing_entitlement_v1';
export const LIMITS_CHANGED_EVENT = 'hipdf-limits-changed';

const INITIAL_COUNTERS: UsageCounters = {
  trialDocumentsUsed: 0,
  personalExportsUsed: 0,
  updatedAtMs: 0,
};

function notifyLimitsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(LIMITS_CHANGED_EVENT));
}

export function isEnvEnforceLimitsEnabled(): boolean {
  const raw = (import.meta as unknown as { env?: Record<string, unknown> }).env
    ?.VITE_HIPDF_ENFORCE_LIMITS;
  if (typeof raw !== 'string') {
    return !DEFAULT_OWNER_BYPASS;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'on' || normalized === 'enforce') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'bypass') {
    return false;
  }
  return !DEFAULT_OWNER_BYPASS;
}

export function getRuntimeLimitsModeOverride(): LimitsMode | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(LIMITS_MODE_OVERRIDE_STORAGE_KEY);
    if (val === 'bypass' || val === 'enforced') return val;
  } catch {
    // Ignore storage restriction
  }
  return null;
}

export function setRuntimeLimitsModeOverride(mode: LimitsMode | 'default' | null): LimitsMode {
  if (typeof window !== 'undefined') {
    try {
      if (mode === null || mode === 'default') {
        window.localStorage.removeItem(LIMITS_MODE_OVERRIDE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(LIMITS_MODE_OVERRIDE_STORAGE_KEY, mode);
      }
    } catch {
      // Ignore storage restriction
    }
    notifyLimitsChanged();
  }
  return resolveLimitsMode();
}

export function resolveLimitsMode(): LimitsMode {
  const override = getRuntimeLimitsModeOverride();
  if (override) return override;
  return isEnvEnforceLimitsEnabled() ? 'enforced' : 'bypass';
}

export function isOwnerBypassActive(): boolean {
  return resolveLimitsMode() === 'bypass';
}

export function readUsageCounters(): UsageCounters {
  if (typeof window === 'undefined') {
    return { ...INITIAL_COUNTERS };
  }
  try {
    const raw = window.localStorage.getItem(USAGE_COUNTERS_STORAGE_KEY);
    if (!raw) return { ...INITIAL_COUNTERS };
    const parsed = JSON.parse(raw) as Partial<UsageCounters>;
    return {
      trialDocumentsUsed:
        typeof parsed.trialDocumentsUsed === 'number' && parsed.trialDocumentsUsed >= 0
          ? Math.floor(parsed.trialDocumentsUsed)
          : 0,
      personalExportsUsed:
        typeof parsed.personalExportsUsed === 'number' && parsed.personalExportsUsed >= 0
          ? Math.floor(parsed.personalExportsUsed)
          : 0,
      updatedAtMs:
        typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
          ? parsed.updatedAtMs
          : 0,
    };
  } catch {
    return { ...INITIAL_COUNTERS };
  }
}

function writeUsageCounters(next: UsageCounters): UsageCounters {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(USAGE_COUNTERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage restriction
    }
    notifyLimitsChanged();
  }
  return next;
}

export function resetUsageCounters(): UsageCounters {
  return writeUsageCounters({
    trialDocumentsUsed: 0,
    personalExportsUsed: 0,
    updatedAtMs: Date.now(),
  });
}

export function checkTrialDocumentAccess(): EntitlementCheckResult {
  const bypassed = isOwnerBypassActive();
  const counters = readUsageCounters();
  return {
    allowed: true,
    bypassed,
    used: counters.trialDocumentsUsed,
    limit: PLAN_LIMITS.maxTrialDocuments,
  };
}

export function consumeTrialDocument(): EntitlementCheckResult {
  const bypassed = isOwnerBypassActive();
  const counters = readUsageCounters();
  if (bypassed) {
    return { allowed: true, bypassed: true };
  }
  const next = writeUsageCounters({
    ...counters,
    trialDocumentsUsed: counters.trialDocumentsUsed + 1,
    updatedAtMs: Date.now(),
  });
  return {
    allowed: true,
    bypassed: false,
    used: next.trialDocumentsUsed,
    limit: PLAN_LIMITS.maxTrialDocuments,
  };
}

export function isPaidEntitlementActive(
  entitlement: PaidEntitlementSnapshot | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!entitlement) return false;
  if (entitlement.planId === 'quick-pass') {
    return (
      entitlement.status === 'active' &&
      entitlement.expiresAtMs !== null &&
      entitlement.expiresAtMs > nowMs
    );
  }
  if (entitlement.status !== 'active' && entitlement.status !== 'trialing') {
    return false;
  }
  if (entitlement.currentPeriodEndMs !== null && entitlement.currentPeriodEndMs + 3600_000 < nowMs) {
    return false;
  }
  return true;
}

export function readStoredBillingEntitlement(): PaidEntitlementSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BILLING_ENTITLEMENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PaidEntitlementSnapshot>;
    if (
      (parsed.planId !== 'quick-pass' && parsed.planId !== 'pro') ||
      typeof parsed.status !== 'string' ||
      typeof parsed.verifiedAtMs !== 'number'
    ) {
      return null;
    }
    return {
      planId: parsed.planId,
      billingInterval:
        parsed.billingInterval === 'monthly' || parsed.billingInterval === 'yearly'
          ? parsed.billingInterval
          : null,
      status: parsed.status,
      customerId: typeof parsed.customerId === 'string' ? parsed.customerId : null,
      subscriptionId: typeof parsed.subscriptionId === 'string' ? parsed.subscriptionId : null,
      verifiedSessionId:
        typeof parsed.verifiedSessionId === 'string' ? parsed.verifiedSessionId : null,
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      email: typeof parsed.email === 'string' ? parsed.email : null,
      cancelAtPeriodEnd: Boolean(parsed.cancelAtPeriodEnd),
      currentPeriodEndMs:
        typeof parsed.currentPeriodEndMs === 'number' && Number.isFinite(parsed.currentPeriodEndMs)
          ? parsed.currentPeriodEndMs
          : null,
      expiresAtMs:
        typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
          ? parsed.expiresAtMs
          : null,
      verifiedAtMs: parsed.verifiedAtMs,
    };
  } catch {
    return null;
  }
}

export function writeStoredBillingEntitlement(
  entitlement: PaidEntitlementSnapshot | null
): PaidEntitlementSnapshot | null {
  if (typeof window !== 'undefined') {
    try {
      if (!entitlement) {
        window.localStorage.removeItem(BILLING_ENTITLEMENT_STORAGE_KEY);
      } else {
        window.localStorage.setItem(BILLING_ENTITLEMENT_STORAGE_KEY, JSON.stringify(entitlement));
      }
    } catch {
      // Ignore storage restriction
    }
    notifyLimitsChanged();
  }
  return entitlement;
}

export function clearStoredBillingEntitlement(): void {
  writeStoredBillingEntitlement(null);
}

export function checkPersonalExportAccess(options?: {
  isTrialDocument?: boolean;
  entitlement?: PaidEntitlementSnapshot | null;
}): EntitlementCheckResult {
  if (isOwnerBypassActive()) {
    return { allowed: true, bypassed: true };
  }
  const activeEntitlement =
    options?.entitlement !== undefined ? options.entitlement : readStoredBillingEntitlement();
  if (isPaidEntitlementActive(activeEntitlement)) {
    return { allowed: true, bypassed: false };
  }
  const counters = readUsageCounters();
  if (PLAN_LIMITS.exportRequiresPlan) {
    return {
      allowed: false,
      bypassed: false,
      reason: 'personal-export',
      used: counters.personalExportsUsed,
      limit: PLAN_LIMITS.maxPersonalExports,
    };
  }
  if (options?.isTrialDocument) {
    return { allowed: true, bypassed: false };
  }
  if (counters.personalExportsUsed >= PLAN_LIMITS.maxPersonalExports) {
    return {
      allowed: false,
      bypassed: false,
      reason: 'personal-export',
      used: counters.personalExportsUsed,
      limit: PLAN_LIMITS.maxPersonalExports,
    };
  }
  return {
    allowed: true,
    bypassed: false,
    used: counters.personalExportsUsed,
    limit: PLAN_LIMITS.maxPersonalExports,
  };
}

export function consumePersonalExport(options?: {
  isTrialDocument?: boolean;
  entitlement?: PaidEntitlementSnapshot | null;
}): EntitlementCheckResult {
  if (isOwnerBypassActive()) {
    return { allowed: true, bypassed: true };
  }
  const activeEntitlement =
    options?.entitlement !== undefined ? options.entitlement : readStoredBillingEntitlement();
  if (isPaidEntitlementActive(activeEntitlement)) {
    return { allowed: true, bypassed: false };
  }
  const counters = readUsageCounters();
  if (PLAN_LIMITS.exportRequiresPlan) {
    return {
      allowed: false,
      bypassed: false,
      reason: 'personal-export',
      used: counters.personalExportsUsed,
      limit: PLAN_LIMITS.maxPersonalExports,
    };
  }
  if (options?.isTrialDocument) {
    return { allowed: true, bypassed: false };
  }
  if (counters.personalExportsUsed >= PLAN_LIMITS.maxPersonalExports) {
    return {
      allowed: false,
      bypassed: false,
      reason: 'personal-export',
      used: counters.personalExportsUsed,
      limit: PLAN_LIMITS.maxPersonalExports,
    };
  }
  const next = writeUsageCounters({
    ...counters,
    personalExportsUsed: counters.personalExportsUsed + 1,
    updatedAtMs: Date.now(),
  });
  return {
    allowed: true,
    bypassed: false,
    used: next.personalExportsUsed,
    limit: PLAN_LIMITS.maxPersonalExports,
  };
}

export function checkImageEditingAccess(): EntitlementCheckResult {
  return {
    allowed: true,
    bypassed: isOwnerBypassActive() || !PLAN_LIMITS.imageEditingPaidOnly,
  };
}

export function getLimitsStatusSnapshot(): LimitsStatusSnapshot {
  const mode = resolveLimitsMode();
  const runtimeOverride = getRuntimeLimitsModeOverride();
  return {
    mode,
    isBypassActive: mode === 'bypass',
    envEnforceLimits: isEnvEnforceLimitsEnabled(),
    runtimeOverride,
    hasRuntimeOverride: runtimeOverride !== null,
    limits: { ...PLAN_LIMITS },
    counters: readUsageCounters(),
  };
}

/**
 * Applica eventuali parametri query all'avvio per test rapidi da URL:
 * - `?hipdf_limits=on|enforce`  -> forza modalità limiti attiva
 * - `?hipdf_limits=off|bypass`  -> attiva bypass proprietario/sviluppo
 * - `?hipdf_limits=default`     -> ripristina la configurazione env/predefinita
 * - `?hipdf_reset_limits=1`     -> azzera i contatori prova ed export
 */
export function applyLimitsUrlParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    const limitParam = params.get('hipdf_limits')?.trim().toLowerCase();
    const resetParam = params.get('hipdf_reset_limits')?.trim().toLowerCase();

    if (limitParam === 'on' || limitParam === 'enforce' || limitParam === 'true' || limitParam === '1') {
      setRuntimeLimitsModeOverride('enforced');
    } else if (
      limitParam === 'off' ||
      limitParam === 'bypass' ||
      limitParam === 'false' ||
      limitParam === '0'
    ) {
      setRuntimeLimitsModeOverride('bypass');
    } else if (limitParam === 'default' || limitParam === 'clear' || limitParam === 'auto') {
      setRuntimeLimitsModeOverride('default');
    }

    if (resetParam === '1' || resetParam === 'true' || resetParam === 'yes') {
      resetUsageCounters();
    }
  } catch {
    // Ignore malformed URL params
  }
}

export interface HiPdfLimitsDebugApi {
  getStatus: () => LimitsStatusSnapshot;
  enableLimits: () => LimitsStatusSnapshot;
  enableBypass: () => LimitsStatusSnapshot;
  clearOverride: () => LimitsStatusSnapshot;
  resetCounters: () => LimitsStatusSnapshot;
}

declare global {
  interface Window {
    __hiPdfLimits?: HiPdfLimitsDebugApi;
  }
}

export function installLimitsDebugApi(): void {
  if (typeof window === 'undefined') return;
  applyLimitsUrlParams();
  window.__hiPdfLimits = {
    getStatus: getLimitsStatusSnapshot,
    enableLimits: () => {
      setRuntimeLimitsModeOverride('enforced');
      return getLimitsStatusSnapshot();
    },
    enableBypass: () => {
      setRuntimeLimitsModeOverride('bypass');
      return getLimitsStatusSnapshot();
    },
    clearOverride: () => {
      setRuntimeLimitsModeOverride('default');
      return getLimitsStatusSnapshot();
    },
    resetCounters: () => {
      resetUsageCounters();
      return getLimitsStatusSnapshot();
    },
  };
}

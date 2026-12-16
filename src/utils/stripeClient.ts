import type { PaidPlanId, ProBillingInterval } from './planEntitlements';

export type PaidEntitlementStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'expired'
  | 'incomplete';

export interface PaidEntitlementSnapshot {
  planId: PaidPlanId;
  billingInterval: ProBillingInterval | null;
  status: PaidEntitlementStatus;
  customerId: string | null;
  subscriptionId: string | null;
  verifiedSessionId: string | null;
  userId: string | null;
  email: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEndMs: number | null;
  expiresAtMs: number | null;
  verifiedAtMs: number;
}

export interface StripePublicConfig {
  configured: boolean;
  hasSecretKey: boolean;
  webhookConfigured: boolean;
  missingKeys: string[];
  plans: {
    quickPass: {
      configured: boolean;
      durationDays: number;
    };
    pro: {
      monthlyConfigured: boolean;
      yearlyConfigured: boolean;
    };
  };
}

export interface CreateCheckoutResponse {
  ok: boolean;
  url?: string;
  sessionId?: string;
  needsConfig?: boolean;
  missing?: string[];
  error?: string;
}

export interface SessionStatusResponse {
  ok: boolean;
  paid: boolean;
  paymentStatus?: string;
  entitlement: PaidEntitlementSnapshot | null;
  needsConfig?: boolean;
  error?: string;
}

export interface ServerEntitlementResponse {
  ok: boolean;
  configured: boolean;
  entitlement: PaidEntitlementSnapshot | null;
  error?: string;
}

export interface PortalSessionResponse {
  ok: boolean;
  url?: string;
  needsConfig?: boolean;
  error?: string;
}

function buildHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  return headers;
}

export async function fetchStripeConfig(): Promise<StripePublicConfig | null> {
  try {
    const resp = await fetch('/api/stripe/config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as StripePublicConfig;
  } catch {
    return null;
  }
}

export async function createStripeCheckoutSession(params: {
  planId: PaidPlanId;
  interval?: ProBillingInterval;
  userId?: string | null;
  email?: string | null;
  customerId?: string | null;
  documentName?: string | null;
  returnUrl?: string;
  idToken?: string | null;
}): Promise<CreateCheckoutResponse> {
  try {
    const resp = await fetch('/api/stripe/create-checkout-session', {
      method: 'POST',
      headers: buildHeaders(params.idToken),
      body: JSON.stringify({
        planId: params.planId,
        interval: params.interval,
        userId: params.userId || undefined,
        email: params.email || undefined,
        customerId: params.customerId || undefined,
        documentName: params.documentName || undefined,
        returnUrl: params.returnUrl || window.location.origin + window.location.pathname,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as CreateCheckoutResponse;
    if (!resp.ok && !data.error) {
      return {
        ok: false,
        needsConfig: data.needsConfig,
        missing: data.missing,
        error: 'Impossibile avviare il checkout Stripe.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: 'Errore di rete durante la connessione al server pagamenti.',
    };
  }
}

export async function verifyStripeCheckoutSession(
  sessionId: string
): Promise<SessionStatusResponse> {
  try {
    const resp = await fetch(
      `/api/stripe/session-status?session_id=${encodeURIComponent(sessionId)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      }
    );
    const data = (await resp.json().catch(() => ({}))) as SessionStatusResponse;
    if (!resp.ok && !data.error) {
      return {
        ok: false,
        paid: false,
        entitlement: null,
        error: 'Verifica del pagamento Stripe non riuscita.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      paid: false,
      entitlement: null,
      error: 'Errore di rete durante la verifica del pagamento.',
    };
  }
}

export async function fetchServerEntitlementStatus(params: {
  userId?: string | null;
  email?: string | null;
  customerId?: string | null;
  sessionId?: string | null;
  idToken?: string | null;
}): Promise<ServerEntitlementResponse> {
  try {
    const resp = await fetch('/api/stripe/entitlement-status', {
      method: 'POST',
      headers: buildHeaders(params.idToken),
      body: JSON.stringify({
        userId: params.userId || undefined,
        email: params.email || undefined,
        customerId: params.customerId || undefined,
        sessionId: params.sessionId || undefined,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as ServerEntitlementResponse;
    if (!resp.ok) {
      return {
        ok: false,
        configured: false,
        entitlement: null,
        error: data.error || 'Impossibile controllare lo stato del piano.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      configured: false,
      entitlement: null,
      error: 'Errore di rete nel controllo dello stato abbonamento.',
    };
  }
}

export async function createStripePortalSession(params: {
  customerId?: string | null;
  email?: string | null;
  sessionId?: string | null;
  returnUrl?: string;
  idToken?: string | null;
}): Promise<PortalSessionResponse> {
  try {
    const resp = await fetch('/api/stripe/create-portal-session', {
      method: 'POST',
      headers: buildHeaders(params.idToken),
      body: JSON.stringify({
        customerId: params.customerId || undefined,
        email: params.email || undefined,
        sessionId: params.sessionId || undefined,
        returnUrl: params.returnUrl || window.location.origin + window.location.pathname,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as PortalSessionResponse;
    if (!resp.ok && !data.error) {
      return {
        ok: false,
        needsConfig: data.needsConfig,
        error: 'Impossibile aprire il portale di gestione abbonamento.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: 'Errore di rete durante l’apertura del portale clienti Stripe.',
    };
  }
}

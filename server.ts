import 'dotenv/config';
import express, { type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Stripe from 'stripe';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_GRAPH_VERSION = process.env.WHATSAPP_API_VERSION || 'v21.0';
const MAX_WHATSAPP_DOCUMENT_BYTES = 95 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTITLEMENT_CACHE_ENTRIES = 2000;

interface WhatsAppEnvConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string;
  templateLang: string;
}

type StripePlanId = 'quick-pass' | 'pro';
type StripeProInterval = 'monthly' | 'yearly';
type EntitlementStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'expired'
  | 'incomplete';

interface StripeEnvConfig {
  secretKey: string;
  webhookSecret: string;
  priceQuickPass: string;
  priceProMonthly: string;
  priceProYearly: string;
  quickPassDays: number;
}

interface StoredEntitlement {
  planId: StripePlanId;
  billingInterval: StripeProInterval | null;
  status: EntitlementStatus;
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

function getWhatsAppConfig(): WhatsAppEnvConfig | null {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!accessToken || !phoneNumberId) {
    return null;
  }
  return {
    accessToken,
    phoneNumberId,
    apiVersion: (process.env.WHATSAPP_API_VERSION || DEFAULT_GRAPH_VERSION).trim(),
    templateName: (process.env.WHATSAPP_TEMPLATE_NAME || '').trim(),
    templateLang: (process.env.WHATSAPP_TEMPLATE_LANG || 'it').trim(),
  };
}

function getStripeConfig(): StripeEnvConfig {
  const parsedDays = Number.parseInt((process.env.STRIPE_QUICK_PASS_DAYS || '7').trim(), 10);
  const quickPassDays = Number.isFinite(parsedDays) && parsedDays > 0 && parsedDays <= 365 ? parsedDays : 7;
  return {
    secretKey: (process.env.STRIPE_SECRET_KEY || '').trim(),
    webhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
    priceQuickPass: (process.env.STRIPE_PRICE_QUICK_PASS || '').trim(),
    priceProMonthly: (process.env.STRIPE_PRICE_PRO_MONTHLY || '').trim(),
    priceProYearly: (process.env.STRIPE_PRICE_PRO_YEARLY || '').trim(),
    quickPassDays,
  };
}

function getStripeMissingKeys(cfg: StripeEnvConfig): string[] {
  const missing: string[] = [];
  if (!cfg.secretKey) missing.push('STRIPE_SECRET_KEY');
  if (!cfg.priceQuickPass) missing.push('STRIPE_PRICE_QUICK_PASS');
  if (!cfg.priceProMonthly) missing.push('STRIPE_PRICE_PRO_MONTHLY');
  if (!cfg.priceProYearly) missing.push('STRIPE_PRICE_PRO_YEARLY');
  return missing;
}

let cachedStripeKey = '';
let cachedStripeClient: Stripe | null = null;

function getStripeClient(): { stripe: Stripe; cfg: StripeEnvConfig } | null {
  const cfg = getStripeConfig();
  if (!cfg.secretKey) return null;
  if (!cachedStripeClient || cachedStripeKey !== cfg.secretKey) {
    cachedStripeClient = new Stripe(cfg.secretKey);
    cachedStripeKey = cfg.secretKey;
  }
  return { stripe: cachedStripeClient, cfg };
}

function sanitizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeUserId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return trimmed.replace(/[^\w.:-]/g, '');
}

function sanitizeStripeId(raw: unknown, prefix: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(prefix) || trimmed.length > 200 || !/^[A-Za-z0-9_]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeReturnUrl(req: Request, rawUrl: unknown): string | null {
  const candidateHosts = new Set<string>();
  const appUrlRaw = (process.env.APP_URL || '').trim();
  if (appUrlRaw && appUrlRaw !== 'MY_APP_URL') {
    try {
      const parsedApp = new URL(appUrlRaw);
      if (parsedApp.protocol === 'http:' || parsedApp.protocol === 'https:') {
        candidateHosts.add(parsedApp.host.toLowerCase());
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const hostHeader = (req.headers.host || '').trim();
  if (forwardedHost) candidateHosts.add(forwardedHost.toLowerCase());
  if (hostHeader) candidateHosts.add(hostHeader.toLowerCase());

  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    try {
      const parsed = new URL(rawUrl.trim());
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        candidateHosts.has(parsed.host.toLowerCase())
      ) {
        parsed.searchParams.delete('stripe_checkout');
        parsed.searchParams.delete('stripe_session_id');
        parsed.hash = '';
        return parsed.toString();
      }
    } catch {
      // fallback below
    }
  }

  if (appUrlRaw && appUrlRaw !== 'MY_APP_URL') {
    try {
      const parsedApp = new URL(appUrlRaw);
      if (parsedApp.protocol === 'http:' || parsedApp.protocol === 'https:') {
        return parsedApp.origin + '/';
      }
    } catch {
      // fallback below
    }
  }

  if (hostHeader) {
    const protoRaw = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const proto = protoRaw === 'https' || protoRaw === 'http' ? protoRaw : req.protocol || 'https';
    return `${proto}://${hostHeader}/`;
  }

  return null;
}

function appendQueryParams(baseUrl: string, params: Record<string, string>): string {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

const entitlementsBySession = new Map<string, StoredEntitlement>();
const entitlementsByCustomer = new Map<string, StoredEntitlement>();
const entitlementsByUser = new Map<string, StoredEntitlement>();
const entitlementsByEmail = new Map<string, StoredEntitlement>();

function pruneMapIfNeeded<K, V>(map: Map<K, V>): void {
  if (map.size <= MAX_ENTITLEMENT_CACHE_ENTRIES) return;
  const excess = map.size - MAX_ENTITLEMENT_CACHE_ENTRIES;
  let removed = 0;
  for (const key of map.keys()) {
    map.delete(key);
    removed += 1;
    if (removed >= excess) break;
  }
}

function isEntitlementRecordActive(record: StoredEntitlement | null | undefined, nowMs = Date.now()): boolean {
  if (!record) return false;
  if (record.planId === 'quick-pass') {
    return (
      record.status === 'active' &&
      record.expiresAtMs !== null &&
      record.expiresAtMs > nowMs
    );
  }
  if (record.status !== 'active' && record.status !== 'trialing') {
    return false;
  }
  if (record.currentPeriodEndMs !== null && record.currentPeriodEndMs + 3600_000 < nowMs) {
    return false;
  }
  return true;
}

function storeEntitlement(record: StoredEntitlement): void {
  if (record.verifiedSessionId) {
    entitlementsBySession.set(record.verifiedSessionId, record);
    pruneMapIfNeeded(entitlementsBySession);
  }
  if (record.customerId) {
    entitlementsByCustomer.set(record.customerId, record);
    pruneMapIfNeeded(entitlementsByCustomer);
  }
  if (record.userId) {
    entitlementsByUser.set(record.userId, record);
    pruneMapIfNeeded(entitlementsByUser);
  }
  if (record.email) {
    entitlementsByEmail.set(record.email.toLowerCase(), record);
    pruneMapIfNeeded(entitlementsByEmail);
  }
}

function lookupCachedEntitlement(keys: {
  sessionId?: string | null;
  customerId?: string | null;
  userId?: string | null;
  email?: string | null;
}): StoredEntitlement | null {
  const candidates: StoredEntitlement[] = [];
  if (keys.sessionId) {
    const found = entitlementsBySession.get(keys.sessionId);
    if (found) candidates.push(found);
  }
  if (keys.customerId) {
    const found = entitlementsByCustomer.get(keys.customerId);
    if (found) candidates.push(found);
  }
  if (keys.userId) {
    const found = entitlementsByUser.get(keys.userId);
    if (found) candidates.push(found);
  }
  if (keys.email) {
    const found = entitlementsByEmail.get(keys.email.toLowerCase());
    if (found) candidates.push(found);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aActive = isEntitlementRecordActive(a) ? 1 : 0;
    const bActive = isEntitlementRecordActive(b) ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    return b.verifiedAtMs - a.verifiedAtMs;
  });
  return candidates[0];
}

function extractCustomerId(customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined): string | null {
  if (!customer) return null;
  if (typeof customer === 'string') return customer;
  return customer.id || null;
}

function extractCustomerEmail(customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined): string | null {
  if (!customer || typeof customer === 'string' || ('deleted' in customer && customer.deleted)) {
    return null;
  }
  return sanitizeEmail(customer.email);
}

function mapStripeSubscriptionStatus(status: Stripe.Subscription.Status): EntitlementStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'canceled':
    case 'unpaid':
      return 'canceled';
    case 'incomplete':
    case 'incomplete_expired':
    case 'paused':
    default:
      return 'incomplete';
  }
}

function buildEntitlementFromSubscription(
  sub: Stripe.Subscription,
  cfg: StripeEnvConfig,
  extras?: { sessionId?: string | null; userId?: string | null; email?: string | null }
): StoredEntitlement {
  const firstItem = sub.items?.data?.[0];
  const priceId = firstItem?.price?.id || '';
  const recurringInterval = firstItem?.price?.recurring?.interval;
  let billingInterval: StripeProInterval | null = null;
  if (priceId && priceId === cfg.priceProYearly) {
    billingInterval = 'yearly';
  } else if (priceId && priceId === cfg.priceProMonthly) {
    billingInterval = 'monthly';
  } else if (recurringInterval === 'year' || sub.metadata?.interval === 'yearly') {
    billingInterval = 'yearly';
  } else if (recurringInterval === 'month' || sub.metadata?.interval === 'monthly') {
    billingInterval = 'monthly';
  }

  const periodEndSec = firstItem?.current_period_end ?? null;
  const currentPeriodEndMs = typeof periodEndSec === 'number' && Number.isFinite(periodEndSec) ? periodEndSec * 1000 : null;
  const customerId = extractCustomerId(sub.customer);
  const userId = sanitizeUserId(extras?.userId || sub.metadata?.userId);
  const email = sanitizeEmail(extras?.email || extractCustomerEmail(sub.customer) || sub.metadata?.email);

  return {
    planId: 'pro',
    billingInterval,
    status: mapStripeSubscriptionStatus(sub.status),
    customerId,
    subscriptionId: sub.id,
    verifiedSessionId: extras?.sessionId || null,
    userId,
    email,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodEndMs,
    expiresAtMs: null,
    verifiedAtMs: Date.now(),
  };
}

function buildEntitlementFromCheckoutSession(
  session: Stripe.Checkout.Session,
  cfg: StripeEnvConfig
): StoredEntitlement | null {
  const metaPlan = session.metadata?.planId;
  const planId: StripePlanId =
    metaPlan === 'pro' || session.mode === 'subscription' ? 'pro' : 'quick-pass';
  const customerId = extractCustomerId(session.customer);
  const userId = sanitizeUserId(session.metadata?.userId || session.client_reference_id);
  const email = sanitizeEmail(
    session.customer_details?.email || session.customer_email || extractCustomerEmail(session.customer)
  );

  if (planId === 'pro' && session.subscription) {
    if (typeof session.subscription !== 'string') {
      return buildEntitlementFromSubscription(session.subscription, cfg, {
        sessionId: session.id,
        userId,
        email,
      });
    }
    const status: EntitlementStatus =
      session.payment_status === 'paid' || session.payment_status === 'no_payment_required'
        ? 'active'
        : 'incomplete';
    return {
      planId: 'pro',
      billingInterval: session.metadata?.interval === 'yearly' ? 'yearly' : 'monthly',
      status,
      customerId,
      subscriptionId: session.subscription,
      verifiedSessionId: session.id,
      userId,
      email,
      cancelAtPeriodEnd: false,
      currentPeriodEndMs: null,
      expiresAtMs: null,
      verifiedAtMs: Date.now(),
    };
  }

  // Pass Rapido (pagamento unico una tantum)
  const parsedDays = Number.parseInt(session.metadata?.durationDays || '', 10);
  const durationDays =
    Number.isFinite(parsedDays) && parsedDays > 0 && parsedDays <= 365
      ? parsedDays
      : cfg.quickPassDays;
  const createdMs = typeof session.created === 'number' ? session.created * 1000 : Date.now();
  const expiresAtMs = createdMs + durationDays * DAY_MS;
  const isPaid = session.payment_status === 'paid';
  const status: EntitlementStatus = !isPaid
    ? 'incomplete'
    : expiresAtMs > Date.now()
      ? 'active'
      : 'expired';

  return {
    planId: 'quick-pass',
    billingInterval: null,
    status,
    customerId,
    subscriptionId: null,
    verifiedSessionId: session.id,
    userId,
    email,
    cancelAtPeriodEnd: true,
    currentPeriodEndMs: expiresAtMs,
    expiresAtMs,
    verifiedAtMs: Date.now(),
  };
}

async function resolveBestEntitlementFromStripe(
  stripe: Stripe,
  cfg: StripeEnvConfig,
  params: {
    sessionId?: string | null;
    customerId?: string | null;
    userId?: string | null;
    email?: string | null;
  }
): Promise<StoredEntitlement | null> {
  let resolvedCustomerId = params.customerId || null;

  // 1. Verifica diretta della sessione di checkout (funziona anche per utenti ospite e dopo riavvii server)
  if (params.sessionId) {
    try {
      const session = await stripe.checkout.sessions.retrieve(params.sessionId, {
        expand: ['subscription', 'customer'],
      });
      const rec = buildEntitlementFromCheckoutSession(session, cfg);
      if (rec) {
        storeEntitlement(rec);
        if (rec.customerId && !resolvedCustomerId) {
          resolvedCustomerId = rec.customerId;
        }
        if (isEntitlementRecordActive(rec) && rec.planId === 'pro') {
          return rec;
        }
      }
    } catch {
      // session id non valido o ambiente test/live diverso: prosegui con gli altri lookup
    }
  }

  // 2. Controlla cache webhook server-side
  const cached = lookupCachedEntitlement({
    sessionId: params.sessionId,
    customerId: resolvedCustomerId,
    userId: params.userId,
    email: params.email,
  });
  if (cached && isEntitlementRecordActive(cached)) {
    return cached;
  }

  // 3. Lookup live su Stripe per customerId o email (trova abbonamenti Pro o Pass Rapido recenti)
  const customerIdsToCheck = new Set<string>();
  if (resolvedCustomerId) customerIdsToCheck.add(resolvedCustomerId);
  if (params.email) {
    try {
      const customers = await stripe.customers.list({ email: params.email, limit: 5 });
      for (const c of customers.data) {
        customerIdsToCheck.add(c.id);
      }
    } catch {
      // ignore customer list failure
    }
  }

  let bestQuickPass: StoredEntitlement | null = null;

  for (const cid of customerIdsToCheck) {
    try {
      const subs = await stripe.subscriptions.list({
        customer: cid,
        status: 'all',
        limit: 10,
      });
      const orderedSubs = [...subs.data].sort((a, b) => b.created - a.created);
      for (const sub of orderedSubs) {
        if (sub.status === 'active' || sub.status === 'trialing') {
          const rec = buildEntitlementFromSubscription(sub, cfg, {
            userId: params.userId,
            email: params.email,
          });
          storeEntitlement(rec);
          return rec;
        }
      }
    } catch {
      // ignore subscription lookup failure for single customer
    }

    try {
      const sessions = await stripe.checkout.sessions.list({
        customer: cid,
        limit: 10,
      });
      const orderedSessions = [...sessions.data].sort((a, b) => b.created - a.created);
      for (const session of orderedSessions) {
        if (session.mode === 'payment' && session.payment_status === 'paid') {
          const rec = buildEntitlementFromCheckoutSession(session, cfg);
          if (rec && isEntitlementRecordActive(rec)) {
            storeEntitlement(rec);
            if (!bestQuickPass || (rec.expiresAtMs || 0) > (bestQuickPass.expiresAtMs || 0)) {
              bestQuickPass = rec;
            }
          }
        }
      }
    } catch {
      // ignore session lookup failure for single customer
    }
  }

  if (bestQuickPass) return bestQuickPass;
  return cached;
}

function sanitizePhoneDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 18) return null;
  return digits;
}

function formatMetaApiError(
  errPayload: {
    error?: {
      code?: number;
      error_subcode?: number;
      message?: string;
      error_data?: { details?: string };
    };
  },
  fallbackMsg: string
): { status: number; message: string; code?: number } {
  const code = errPayload?.error?.code;
  const details = errPayload?.error?.error_data?.details || errPayload?.error?.message || fallbackMsg;

  if (code === 190) {
    return {
      status: 401,
      code,
      message:
        'Token WhatsApp Cloud API scaduto o non valido (codice 190). Aggiorna WHATSAPP_ACCESS_TOKEN nelle variabili segrete del server.',
    };
  }
  if (code === 131030) {
    return {
      status: 400,
      code,
      message:
        'Numero non ancora autorizzato nella sandbox Meta WhatsApp: aggiungi il numero destinatario nella lista consentiti della dashboard Meta Developers.',
    };
  }
  if (code === 131047) {
    return {
      status: 400,
      code,
      message:
        'Finestra chat di 24 ore chiusa: invia prima un messaggio dal tuo telefono al numero WhatsApp Business configurato oppure imposta WHATSAPP_TEMPLATE_NAME sul server.',
    };
  }
  if (code === 131026) {
    return {
      status: 400,
      code,
      message: 'Il numero inserito non risulta registrato su WhatsApp.',
    };
  }

  return {
    status: 502,
    code,
    message: `Errore WhatsApp Cloud API${code ? ` (${code})` : ''}: ${details}`,
  };
}

async function startServer() {
  const app = express();

  // Webhook Stripe: DEVE essere montato con raw body PRIMA di express.json() per validare la firma
  app.post(
    '/api/stripe/webhook',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req, res) => {
      const client = getStripeClient();
      if (!client || !client.cfg.webhookSecret) {
        res.status(503).json({
          received: false,
          error: 'Webhook Stripe non configurato sul server (mancano STRIPE_SECRET_KEY o STRIPE_WEBHOOK_SECRET).',
        });
        return;
      }

      const sigHeader = req.headers['stripe-signature'];
      if (!sigHeader || typeof sigHeader !== 'string') {
        res.status(400).json({ received: false, error: 'Header stripe-signature mancante.' });
        return;
      }

      const rawBody = req.body as Buffer;
      if (!Buffer.isBuffer(rawBody)) {
        res.status(400).json({ received: false, error: 'Body raw non valido.' });
        return;
      }

      let event: Stripe.Event;
      try {
        event = client.stripe.webhooks.constructEvent(
          rawBody,
          sigHeader,
          client.cfg.webhookSecret
        );
      } catch {
        res.status(400).json({ received: false, error: 'Firma webhook Stripe non valida.' });
        return;
      }

      try {
        switch (event.type) {
          case 'checkout.session.completed':
          case 'checkout.session.async_payment_succeeded': {
            const rawSession = event.data.object as Stripe.Checkout.Session;
            const session =
              rawSession.mode === 'subscription' && typeof rawSession.subscription === 'string'
                ? await client.stripe.checkout.sessions.retrieve(rawSession.id, {
                    expand: ['subscription', 'customer'],
                  })
                : rawSession;
            const rec = buildEntitlementFromCheckoutSession(session, client.cfg);
            if (rec) storeEntitlement(rec);
            break;
          }
          case 'customer.subscription.created':
          case 'customer.subscription.updated':
          case 'customer.subscription.deleted': {
            const sub = event.data.object as Stripe.Subscription;
            const rec = buildEntitlementFromSubscription(sub, client.cfg);
            storeEntitlement(rec);
            break;
          }
          case 'invoice.paid':
          case 'invoice.payment_failed': {
            const invoice = event.data.object as Stripe.Invoice;
            const subRef = invoice.parent?.subscription_details?.subscription;
            const subId = typeof subRef === 'string' ? subRef : subRef?.id;
            if (subId) {
              const sub = await client.stripe.subscriptions.retrieve(subId, {
                expand: ['customer'],
              });
              const rec = buildEntitlementFromSubscription(sub, client.cfg);
              storeEntitlement(rec);
            }
            break;
          }
          default:
            break;
        }
        res.json({ received: true });
      } catch (err) {
        console.error('Errore gestione webhook Stripe:', err instanceof Error ? err.message : err);
        res.status(500).json({ received: false, error: 'Errore interno gestione evento webhook.' });
      }
    }
  );

  app.use(express.json({ limit: '130mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/stripe/config', (_req, res) => {
    const cfg = getStripeConfig();
    const missingKeys = getStripeMissingKeys(cfg);
    res.json({
      configured: missingKeys.length === 0,
      hasSecretKey: Boolean(cfg.secretKey),
      webhookConfigured: Boolean(cfg.webhookSecret),
      missingKeys,
      plans: {
        quickPass: {
          configured: Boolean(cfg.secretKey && cfg.priceQuickPass),
          durationDays: cfg.quickPassDays,
        },
        pro: {
          monthlyConfigured: Boolean(cfg.secretKey && cfg.priceProMonthly),
          yearlyConfigured: Boolean(cfg.secretKey && cfg.priceProYearly),
        },
      },
    });
  });

  app.post('/api/stripe/create-checkout-session', async (req, res) => {
    const client = getStripeClient();
    const cfg = getStripeConfig();
    const body = (req.body || {}) as {
      planId?: string;
      interval?: string;
      userId?: string;
      email?: string;
      customerId?: string;
      documentName?: string;
      returnUrl?: string;
    };

    const planId: StripePlanId | null =
      body.planId === 'quick-pass' || body.planId === 'pro' ? body.planId : null;
    if (!planId) {
      res.status(400).json({ ok: false, error: 'Piano selezionato non valido.' });
      return;
    }

    const interval: StripeProInterval = body.interval === 'monthly' ? 'monthly' : 'yearly';

    // Risolve Price ID e modalità esclusivamente sul server
    const targetPriceKey =
      planId === 'quick-pass'
        ? 'STRIPE_PRICE_QUICK_PASS'
        : interval === 'monthly'
          ? 'STRIPE_PRICE_PRO_MONTHLY'
          : 'STRIPE_PRICE_PRO_YEARLY';
    const targetPriceId =
      planId === 'quick-pass'
        ? cfg.priceQuickPass
        : interval === 'monthly'
          ? cfg.priceProMonthly
          : cfg.priceProYearly;

    const missing: string[] = [];
    if (!cfg.secretKey) missing.push('STRIPE_SECRET_KEY');
    if (!targetPriceId) missing.push(targetPriceKey);

    if (!client || missing.length > 0) {
      res.status(503).json({
        ok: false,
        needsConfig: true,
        missing,
        error: `Pagamento Stripe non ancora configurato sul server. Imposta: ${missing.join(', ')}.`,
      });
      return;
    }

    const returnBase = sanitizeReturnUrl(req, body.returnUrl);
    if (!returnBase) {
      res.status(400).json({
        ok: false,
        error: 'URL di ritorno non valido per il checkout Stripe.',
      });
      return;
    }

    const userId = sanitizeUserId(body.userId);
    const email = sanitizeEmail(body.email);
    const existingCustomerId = sanitizeStripeId(body.customerId, 'cus_');
    const safeDocName =
      typeof body.documentName === 'string'
        ? body.documentName.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
        : '';

    const metadata: Record<string, string> = {
      source: 'hipdf',
      planId,
      ...(planId === 'pro' ? { interval } : { durationDays: String(cfg.quickPassDays) }),
      ...(userId ? { userId } : {}),
      ...(email ? { email } : {}),
      ...(safeDocName ? { documentName: safeDocName } : {}),
    };

    try {
      const successUrl = appendQueryParams(returnBase, {
        stripe_checkout: 'success',
      }).concat('&stripe_session_id={CHECKOUT_SESSION_ID}');
      const cancelUrl = appendQueryParams(returnBase, {
        stripe_checkout: 'canceled',
      });

      const sessionParams: Stripe.Checkout.SessionCreateParams = {
        mode: planId === 'quick-pass' ? 'payment' : 'subscription',
        line_items: [{ price: targetPriceId, quantity: 1 }],
        allow_promotion_codes: true,
        success_url: successUrl,
        cancel_url: cancelUrl,
        locale: 'it',
        metadata,
        ...(userId ? { client_reference_id: userId } : {}),
        ...(existingCustomerId
          ? { customer: existingCustomerId }
          : email
            ? { customer_email: email }
            : {}),
        ...(planId === 'quick-pass'
          ? {
              customer_creation: existingCustomerId ? undefined : 'always',
              payment_intent_data: { metadata },
            }
          : {
              subscription_data: { metadata },
            }),
      };

      const session = await client.stripe.checkout.sessions.create(sessionParams);
      if (!session.url) {
        res.status(502).json({
          ok: false,
          error: 'Stripe non ha restituito un URL di checkout valido.',
        });
        return;
      }

      res.json({
        ok: true,
        url: session.url,
        sessionId: session.id,
      });
    } catch (err) {
      console.error('Errore creazione sessione Stripe Checkout:', err instanceof Error ? err.message : err);
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? `Errore Stripe: ${err.message}`
            : 'Impossibile creare la sessione di pagamento Stripe.',
      });
    }
  });

  app.get('/api/stripe/session-status', async (req, res) => {
    const client = getStripeClient();
    if (!client) {
      res.status(503).json({
        ok: false,
        paid: false,
        needsConfig: true,
        entitlement: null,
        error: 'Stripe non configurato sul server.',
      });
      return;
    }

    const sessionId = sanitizeStripeId(req.query.session_id, 'cs_');
    if (!sessionId) {
      res.status(400).json({
        ok: false,
        paid: false,
        entitlement: null,
        error: 'Identificativo sessione Stripe non valido.',
      });
      return;
    }

    try {
      const session = await client.stripe.checkout.sessions.retrieve(sessionId, {
        expand: ['subscription', 'customer'],
      });
      const entitlement = buildEntitlementFromCheckoutSession(session, client.cfg);
      if (entitlement) storeEntitlement(entitlement);
      const paid = isEntitlementRecordActive(entitlement);
      res.json({
        ok: true,
        paid,
        paymentStatus: session.payment_status,
        entitlement,
      });
    } catch (err) {
      console.error('Errore verifica sessione Stripe:', err instanceof Error ? err.message : err);
      res.status(502).json({
        ok: false,
        paid: false,
        entitlement: null,
        error: 'Impossibile verificare lo stato del pagamento con Stripe.',
      });
    }
  });

  app.post('/api/stripe/entitlement-status', async (req, res) => {
    const client = getStripeClient();
    if (!client) {
      res.json({
        ok: true,
        configured: false,
        entitlement: null,
      });
      return;
    }

    const body = (req.body || {}) as {
      userId?: string;
      email?: string;
      customerId?: string;
      sessionId?: string;
    };

    const userId = sanitizeUserId(body.userId);
    const email = sanitizeEmail(body.email);
    const customerId = sanitizeStripeId(body.customerId, 'cus_');
    const sessionId = sanitizeStripeId(body.sessionId, 'cs_');

    if (!userId && !email && !customerId && !sessionId) {
      res.json({
        ok: true,
        configured: true,
        entitlement: null,
      });
      return;
    }

    try {
      const entitlement = await resolveBestEntitlementFromStripe(client.stripe, client.cfg, {
        userId,
        email,
        customerId,
        sessionId,
      });
      res.json({
        ok: true,
        configured: true,
        entitlement,
      });
    } catch (err) {
      console.error('Errore verifica entitlement Stripe:', err instanceof Error ? err.message : err);
      res.status(502).json({
        ok: false,
        configured: true,
        entitlement: null,
        error: 'Impossibile sincronizzare lo stato del piano con Stripe.',
      });
    }
  });

  app.post('/api/stripe/create-portal-session', async (req, res) => {
    const client = getStripeClient();
    if (!client) {
      res.status(503).json({
        ok: false,
        needsConfig: true,
        error: 'Stripe non configurato sul server.',
      });
      return;
    }

    const body = (req.body || {}) as {
      customerId?: string;
      email?: string;
      sessionId?: string;
      returnUrl?: string;
    };

    const returnBase = sanitizeReturnUrl(req, body.returnUrl);
    if (!returnBase) {
      res.status(400).json({
        ok: false,
        error: 'URL di ritorno non valido.',
      });
      return;
    }

    try {
      let customerId = sanitizeStripeId(body.customerId, 'cus_');
      const sessionId = sanitizeStripeId(body.sessionId, 'cs_');
      const email = sanitizeEmail(body.email);

      if (!customerId && sessionId) {
        const session = await client.stripe.checkout.sessions.retrieve(sessionId);
        customerId = extractCustomerId(session.customer);
      }

      if (!customerId && email) {
        const customers = await client.stripe.customers.list({ email, limit: 1 });
        customerId = customers.data[0]?.id || null;
      }

      if (!customerId) {
        res.status(404).json({
          ok: false,
          error: 'Nessun profilo cliente Stripe trovato per questo account.',
        });
        return;
      }

      const portal = await client.stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnBase,
      });

      res.json({
        ok: true,
        url: portal.url,
      });
    } catch (err) {
      console.error('Errore apertura Customer Portal Stripe:', err instanceof Error ? err.message : err);
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? `Errore portale Stripe: ${err.message}`
            : 'Impossibile aprire il portale clienti Stripe.',
      });
    }
  });

  app.get('/api/whatsapp/status', (_req, res) => {
    const cfg = getWhatsAppConfig();
    res.json({
      configured: Boolean(cfg),
      provider: cfg ? 'meta-cloud' : null,
      hasTemplateFallback: Boolean(cfg?.templateName),
    });
  });

  app.post('/api/whatsapp/send-document', async (req, res) => {
    const cfg = getWhatsAppConfig();
    if (!cfg) {
      res.status(503).json({
        ok: false,
        needsConfig: true,
        error:
          'Invio diretto WhatsApp Cloud API non configurato sul server (mancano WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID).',
      });
      return;
    }

    try {
      const body = req.body as {
        to?: string;
        filename?: string;
        mimeType?: string;
        caption?: string;
        fileBase64?: string;
      };

      const recipientDigits = sanitizePhoneDigits(body?.to || '');
      if (!recipientDigits) {
        res.status(400).json({
          ok: false,
          error: 'Numero destinatario non valido per WhatsApp.',
        });
        return;
      }

      if (!body?.fileBase64 || typeof body.fileBase64 !== 'string') {
        res.status(400).json({
          ok: false,
          error: 'Contenuto del file mancante.',
        });
        return;
      }

      const fileBuffer = Buffer.from(body.fileBase64, 'base64');
      if (fileBuffer.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Il file da inviare è vuoto.',
        });
        return;
      }
      if (fileBuffer.length > MAX_WHATSAPP_DOCUMENT_BYTES) {
        res.status(413).json({
          ok: false,
          error: 'Il file supera il limite di 95 MB consentito da WhatsApp Cloud API.',
        });
        return;
      }

      const safeFilename =
        (body.filename || 'documento.pdf').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'documento.pdf';
      const safeMime = (body.mimeType || 'application/pdf').trim();
      const safeCaption = typeof body.caption === 'string' ? body.caption.slice(0, 1024) : '';

      // 1. Upload file su Meta Graph Media API
      const mediaUrl = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/media`;
      const formData = new FormData();
      formData.append('messaging_product', 'whatsapp');
      formData.append('type', safeMime);
      formData.append(
        'file',
        new Blob([fileBuffer], { type: safeMime }),
        safeFilename
      );

      const mediaResp = await fetch(mediaUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
        },
        body: formData,
      });

      const mediaData = (await mediaResp.json().catch(() => ({}))) as {
        id?: string;
        error?: { code?: number; message?: string; error_data?: { details?: string } };
      };

      if (!mediaResp.ok || !mediaData.id) {
        const mapped = formatMetaApiError(mediaData, 'Caricamento media su WhatsApp non riuscito');
        res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
        return;
      }

      // 2. Invio messaggio documento su WhatsApp Cloud API
      const messagesUrl = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
      const sendMessagePayload = async (payload: Record<string, unknown>) => {
        const resp = await fetch(messagesUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          messages?: Array<{ id?: string }>;
          error?: { code?: number; message?: string; error_data?: { details?: string } };
        };
        return { ok: resp.ok, data };
      };

      let msgRes = await sendMessagePayload({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientDigits,
        type: 'document',
        document: {
          id: mediaData.id,
          filename: safeFilename,
          ...(safeCaption ? { caption: safeCaption } : {}),
        },
      });

      // Se la finestra delle 24 ore è chiusa (131047) ed è configurato un template con header documento, usa il template approvato
      if (!msgRes.ok && msgRes.data?.error?.code === 131047 && cfg.templateName) {
        msgRes = await sendMessagePayload({
          messaging_product: 'whatsapp',
          to: recipientDigits,
          type: 'template',
          template: {
            name: cfg.templateName,
            language: { code: cfg.templateLang },
            components: [
              {
                type: 'header',
                parameters: [
                  {
                    type: 'document',
                    document: {
                      id: mediaData.id,
                      filename: safeFilename,
                    },
                  },
                ],
              },
            ],
          },
        });
      }

      if (!msgRes.ok) {
        const mapped = formatMetaApiError(msgRes.data, 'Invio messaggio WhatsApp non riuscito');
        res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
        return;
      }

      res.json({
        ok: true,
        mediaId: mediaData.id,
        messageId: msgRes.data.messages?.[0]?.id || '',
        recipient: recipientDigits,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Errore imprevisto durante la consegna su WhatsApp.',
      });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isProd = process.env.NODE_ENV === 'production' || fs.existsSync(distIndex);

  if (isProd && process.env.SERVE_VITE_DEV !== 'true' && fs.existsSync(distIndex)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hi.PDF server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

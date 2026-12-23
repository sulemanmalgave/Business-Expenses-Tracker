import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import {
  openBillingDatabase,
  computeDeterministicEventId,
  type BillingCurrency,
  type BillingDatabaseHandle,
  type BillingInterval,
  type BillingPlanCode,
  type PersistentSubscriptionRecord,
  type SubscriptionStatus,
} from './server/billingDb';
import {
  AUTHORITATIVE_PRICING,
  inferPlanCodeFromPayPalPlan,
  inferPlanCodeFromRazorpayPlan,
  isTestSubscriptionId,
  mapPayPalStatus,
  mapRazorpayStatus,
  normalizeRegion,
  sanitizeUserId,
  signCheckoutToken,
  signEntitlementToken,
  timingSafeHexEqual,
  validateEnvironmentConfig,
  verifyPayPalPlanMatches,
  verifyRazorpayPlanMatches,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from './server/billingHelpers';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const FETCH_TIMEOUT_MS = 12000;

const envStatus = validateEnvironmentConfig(process.env);
const isProd = envStatus.isProd;
// Fail-closed dev simulator flag: requires explicit NODE_ENV=development AND ENABLE_DEV_BILLING_TOOLS=true
const isDevToolsEnabled =
  process.env.NODE_ENV === 'development' && process.env.ENABLE_DEV_BILLING_TOOLS === 'true';

const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getIntegritySecret(): string | null {
  const configured = (process.env.SERVER_INTEGRITY_SECRET || '').trim();
  if (configured.length >= 32) {
    return configured;
  }
  if (!isProd && configured.length >= 16) {
    return configured;
  }
  if (isProd) {
    return null;
  }
  return DEV_EPHEMERAL_SECRET;
}

function signEntitlement(
  subscriptionId: string,
  planCode: string,
  expiryDateYmd: string,
  status: string
): string {
  const secret = getIntegritySecret();
  if (!secret) {
    throw new Error('SERVER_INTEGRITY_SECRET is not configured.');
  }
  return signEntitlementToken(secret, subscriptionId, planCode, expiryDateYmd, status);
}

function isLoopbackRequest(req: Request): boolean {
  const ip = (req.ip || req.socket?.remoteAddress || '').toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function toYmd(date: Date): string {
  return date.toISOString().split('T')[0];
}

function computeFallbackExpiry(start: Date, interval: BillingInterval): string {
  const d = new Date(start);
  if (interval === 'year') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    d.setUTCDate(d.getUTCDate() + 30);
  }
  return toYmd(d);
}

function isPaidPeriodStillValid(expiryYmd: string): boolean {
  if (!expiryYmd) return false;
  const endOfDay = /^\d{4}-\d{2}-\d{2}$/.test(expiryYmd)
    ? Date.parse(`${expiryYmd}T23:59:59.999Z`)
    : Date.parse(expiryYmd);
  return !isNaN(endOfDay) && endOfDay > Date.now();
}

function toPublicSubscription(sub: PersistentSubscriptionRecord) {
  return {
    subscriptionId: sub.subscriptionId,
    planCode: sub.planCode,
    billingCountry: sub.billingCountry,
    currency: sub.currency,
    amount: sub.amount,
    interval: sub.interval,
    status: sub.status,
    startDate: sub.startDate,
    expiryDate: sub.expiryDate,
    provider: sub.provider,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    lastVerifiedAt: sub.lastVerifiedAt,
    signature: sub.signature,
  };
}

async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ==========================================
// RATE LIMITING (SLIDING WINDOW PER IP)
// ==========================================
const rateLimitBuckets = new Map<string, number[]>();

function createRateLimiter(windowMs: number, maxRequests: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.path}:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (rateLimitBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: 'Too many billing requests. Please wait a moment and try again.' });
      return;
    }
    recent.push(now);
    rateLimitBuckets.set(key, recent);
    if (rateLimitBuckets.size > 5000) {
      for (const [k, list] of rateLimitBuckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          rateLimitBuckets.delete(k);
        }
      }
    }
    next();
  };
}

// ==========================================
// PROVIDER HELPERS (STRICT LIVE/SANDBOX SEPARATION)
// ==========================================
interface PayPalSession {
  clientId: string;
  environment: 'live' | 'sandbox';
  baseUrl: string;
  token: string;
  expiresAt: number;
}

let cachedPayPalSession: PayPalSession | null = null;
let lastPayPalError: string | null = null;

function getPayPalModeStrict(): { mode: 'live' | 'sandbox'; error?: string } {
  const explicit = (process.env.PAYPAL_MODE || process.env.PAYPAL_ENVIRONMENT || '').trim().toLowerCase();
  if (isProd) {
    if (explicit === 'sandbox') {
      return { mode: 'live', error: 'PAYPAL_MODE=sandbox is not allowed in production.' };
    }
    return { mode: 'live' };
  }
  if (explicit === 'live' || explicit === 'production') {
    return { mode: 'live' };
  }
  return { mode: 'sandbox' };
}

function getPayPalBaseUrl(mode: 'live' | 'sandbox'): string {
  return mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function resolvePayPalSession(forceRefresh = false): Promise<PayPalSession | null> {
  const clientId = (process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.PAYPAL_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    lastPayPalError = 'PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET is not configured.';
    return null;
  }
  if (clientId === clientSecret) {
    lastPayPalError = 'PAYPAL_CLIENT_SECRET must be distinct from PAYPAL_CLIENT_ID.';
    return null;
  }

  const modeCheck = getPayPalModeStrict();
  if (modeCheck.error) {
    lastPayPalError = modeCheck.error;
    return null;
  }

  if (
    !forceRefresh &&
    cachedPayPalSession &&
    cachedPayPalSession.clientId === clientId &&
    cachedPayPalSession.environment === modeCheck.mode &&
    Date.now() < cachedPayPalSession.expiresAt - 60000
  ) {
    return cachedPayPalSession;
  }

  const baseUrl = getPayPalBaseUrl(modeCheck.mode);

  try {
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetchWithTimeout(`${baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!res.ok) {
      lastPayPalError = `PayPal OAuth failed in ${modeCheck.mode.toUpperCase()} mode (HTTP ${res.status}).`;
      return null;
    }
    const data = await res.json();
    if (!data.access_token) {
      lastPayPalError = 'PayPal OAuth response missing access token.';
      return null;
    }

    cachedPayPalSession = {
      clientId,
      environment: modeCheck.mode,
      baseUrl,
      token: data.access_token,
      expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000,
    };
    lastPayPalError = null;
    return cachedPayPalSession;
  } catch (err: any) {
    lastPayPalError = `Could not reach PayPal API in ${modeCheck.mode.toUpperCase()} mode.`;
    console.warn('[PayPal] OAuth error:', err?.message || err);
    return null;
  }
}

function getRazorpayAuthConfig(): { keyId: string; keySecret: string; authHeader: string; isTestKey: boolean } | null {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) return null;
  const isTestKey = keyId.startsWith('rzp_test_');
  if (isProd && isTestKey) return null;
  return {
    keyId,
    keySecret,
    authHeader: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
    isTestKey,
  };
}

// Preserved existing live PayPal plans (overridable via environment variables)
const DEFAULT_LIVE_PAYPAL_PLANS: Record<BillingPlanCode, string> = {
  pro_monthly: 'P-73M4264782419510TNLS4VEA',
  pro_yearly: 'P-7CF62019K50503139NLS4VEA',
};

const paypalProductIdCacheByEnv: Record<'live' | 'sandbox', string | null> = {
  live: null,
  sandbox: null,
};

function payPalLastPaymentMatchesPlan(ppData: any, spec: { amount: number; currency: BillingCurrency }): boolean {
  const lastPayment = ppData?.billing_info?.last_payment?.amount;
  if (!lastPayment) return false;
  return (
    String(lastPayment.currency_code || '').toUpperCase() === spec.currency &&
    Number(lastPayment.value).toFixed(2) === spec.amount.toFixed(2)
  );
}

export function createApp(customDbPath?: string) {
  const billingDb: BillingDatabaseHandle = openBillingDatabase(customDbPath);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  if (envStatus.issues.length > 0) {
    for (const issue of envStatus.issues) {
      console.warn(`[Config] ${issue}`);
    }
  }

  // Security headers
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProd && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' https://checkout.razorpay.com 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://*.razorpay.com https://*.paypal.com",
        "font-src 'self' data:",
        "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com https://*.paypal.com",
        "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://*.paypal.com",
        "base-uri 'self'",
        "form-action 'self' https://*.paypal.com https://*.razorpay.com",
        "frame-ancestors 'none'",
      ].join('; ')
    );
    next();
  });

  // Body parsing with raw body retention for webhook HMAC signature verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    })
  );

  // Plan Resolution Helpers backed by persistent provider_plans table
  async function getOrCreatePayPalPlan(planCode: BillingPlanCode, session: PayPalSession): Promise<string> {
    const spec = AUTHORITATIVE_PRICING.INTL[planCode];
    const envOverride =
      planCode === 'pro_monthly'
        ? (process.env.PAYPAL_PLAN_MONTHLY_ID || '').trim()
        : (process.env.PAYPAL_PLAN_YEARLY_ID || '').trim();
    if (envOverride) {
      const cached = billingDb.getPlanMapping('paypal', session.environment, planCode);
      if (cached === envOverride) return envOverride;
      const checkRes = await fetchWithTimeout(`${session.baseUrl}/v1/billing/plans/${encodeURIComponent(envOverride)}`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (!checkRes.ok) {
        throw new Error(`Configured PayPal ${planCode} plan ID could not be verified (HTTP ${checkRes.status}).`);
      }
      const planData = await checkRes.json();
      if (!verifyPayPalPlanMatches(planData, planCode)) {
        throw new Error(`Configured PayPal ${planCode} plan ID does not match expected USD price/interval.`);
      }
      billingDb.savePlanMapping('paypal', session.environment, planCode, envOverride, spec.amount, 'USD');
      return envOverride;
    }

    const dbPlan = billingDb.getPlanMapping('paypal', session.environment, planCode);
    if (dbPlan) return dbPlan;

    if (session.environment === 'live') {
      const knownId = DEFAULT_LIVE_PAYPAL_PLANS[planCode];
      billingDb.savePlanMapping('paypal', 'live', planCode, knownId, spec.amount, 'USD');
      return knownId;
    }

    const targetPrice = spec.amount.toFixed(2);
    const targetUnit = spec.interval === 'year' ? 'YEAR' : 'MONTH';

    let productId = paypalProductIdCacheByEnv[session.environment];
    if (!productId) {
      const prodListRes = await fetchWithTimeout(`${session.baseUrl}/v1/catalogs/products?page_size=20`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (prodListRes.ok) {
        const prodData = await prodListRes.json();
        const existingProd = (prodData.products || []).find((p: any) => p.name === 'Business Expense Tracker Pro');
        if (existingProd?.id) productId = existingProd.id;
      }

      if (!productId) {
        const createProdRes = await fetchWithTimeout(`${session.baseUrl}/v1/catalogs/products`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: 'Business Expense Tracker Pro',
            description: 'Business Expense Tracker Pro Subscription',
            type: 'SERVICE',
            category: 'SOFTWARE',
          }),
        });
        if (!createProdRes.ok) {
          throw new Error(`Failed to initialize PayPal product catalog (HTTP ${createProdRes.status}).`);
        }
        const newProd = await createProdRes.json();
        productId = newProd.id;
      }
      paypalProductIdCacheByEnv[session.environment] = productId;
    }

    const planListRes = await fetchWithTimeout(
      `${session.baseUrl}/v1/billing/plans?product_id=${encodeURIComponent(productId!)}&page_size=20`,
      { headers: { Authorization: `Bearer ${session.token}` } }
    );
    if (planListRes.ok) {
      const planData = await planListRes.json();
      const existingPlan = (planData.plans || []).find(
        (p: any) => p.status === 'ACTIVE' && verifyPayPalPlanMatches(p, planCode)
      );
      if (existingPlan?.id) {
        billingDb.savePlanMapping('paypal', session.environment, planCode, existingPlan.id, spec.amount, 'USD');
        return existingPlan.id;
      }
    }

    const createPlanRes = await fetchWithTimeout(`${session.baseUrl}/v1/billing/plans`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product_id: productId,
        name: planCode === 'pro_monthly' ? 'International Pro Monthly' : 'International Pro Yearly',
        description:
          planCode === 'pro_monthly'
            ? `Pro Monthly Subscription ($${targetPrice}/mo)`
            : `Pro Yearly Subscription ($${targetPrice}/yr)`,
        billing_cycles: [
          {
            frequency: { interval_unit: targetUnit, interval_count: 1 },
            tenure_type: 'REGULAR',
            sequence: 1,
            total_cycles: 0,
            pricing_scheme: { fixed_price: { value: targetPrice, currency_code: 'USD' } },
          },
        ],
        payment_preferences: {
          auto_bill_outstanding: true,
          setup_fee_failure_action: 'CONTINUE',
          payment_failure_threshold: 3,
        },
      }),
    });
    if (!createPlanRes.ok) {
      throw new Error(`Failed to initialize PayPal billing plan (HTTP ${createPlanRes.status}).`);
    }
    const newPlan = await createPlanRes.json();
    billingDb.savePlanMapping('paypal', session.environment, planCode, newPlan.id, spec.amount, 'USD');
    return newPlan.id;
  }

  async function getOrCreateRazorpayPlan(planCode: BillingPlanCode): Promise<string> {
    const rzpAuth = getRazorpayAuthConfig();
    if (!rzpAuth) {
      throw new Error('Razorpay credentials are not configured for this environment.');
    }

    const spec = AUTHORITATIVE_PRICING.IN[planCode];
    const rzpEnv: 'live' | 'sandbox' = rzpAuth.isTestKey ? 'sandbox' : 'live';
    const envOverride =
      planCode === 'pro_monthly'
        ? (process.env.RAZORPAY_PLAN_MONTHLY_ID || '').trim()
        : (process.env.RAZORPAY_PLAN_YEARLY_ID || '').trim();
    if (envOverride) {
      const cached = billingDb.getPlanMapping('razorpay', rzpEnv, planCode);
      if (cached === envOverride) return envOverride;
      const checkRes = await fetchWithTimeout(`https://api.razorpay.com/v1/plans/${encodeURIComponent(envOverride)}`, {
        headers: { Authorization: rzpAuth.authHeader },
      });
      if (!checkRes.ok) {
        throw new Error(`Configured Razorpay ${planCode} plan ID could not be verified (HTTP ${checkRes.status}).`);
      }
      const planData = await checkRes.json();
      if (!verifyRazorpayPlanMatches(planData, planCode)) {
        throw new Error(`Configured Razorpay ${planCode} plan ID does not match expected INR price/interval.`);
      }
      billingDb.savePlanMapping('razorpay', rzpEnv, planCode, envOverride, spec.amount, 'INR');
      return envOverride;
    }

    const dbPlan = billingDb.getPlanMapping('razorpay', rzpEnv, planCode);
    if (dbPlan) return dbPlan;

    const targetPeriod = spec.interval === 'year' ? 'yearly' : 'monthly';

    const listRes = await fetchWithTimeout('https://api.razorpay.com/v1/plans?count=100', {
      headers: { Authorization: rzpAuth.authHeader },
    });
    if (!listRes.ok) {
      throw new Error(`Could not query Razorpay plans (HTTP ${listRes.status}).`);
    }
    const listData = await listRes.json();
    const existing = (listData.items || []).find((p: any) => verifyRazorpayPlanMatches(p, planCode));
    if (existing?.id) {
      billingDb.savePlanMapping('razorpay', rzpEnv, planCode, existing.id, spec.amount, 'INR');
      return existing.id;
    }

    const createRes = await fetchWithTimeout('https://api.razorpay.com/v1/plans', {
      method: 'POST',
      headers: {
        Authorization: rzpAuth.authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        period: targetPeriod,
        interval: 1,
        item: {
          name: planCode === 'pro_monthly' ? 'India Pro Monthly' : 'India Pro Yearly',
          amount: spec.amountMinor,
          currency: 'INR',
          description:
            planCode === 'pro_monthly'
              ? 'Business Expense Tracker Pro Monthly (₹199/mo)'
              : 'Business Expense Tracker Pro Yearly (₹1,999/yr)',
        },
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Could not create Razorpay plan (HTTP ${createRes.status}).`);
    }
    const created = await createRes.json();
    if (!created?.id) {
      throw new Error('Razorpay plan creation returned no plan ID.');
    }
    billingDb.savePlanMapping('razorpay', rzpEnv, planCode, created.id, spec.amount, 'INR');
    return created.id;
  }

  async function resolvePayPalPlanCode(planId: string | undefined, session: PayPalSession): Promise<BillingPlanCode | null> {
    if (!planId) return null;
    if (session.environment === 'live') {
      if (planId === DEFAULT_LIVE_PAYPAL_PLANS.pro_yearly) return 'pro_yearly';
      if (planId === DEFAULT_LIVE_PAYPAL_PLANS.pro_monthly) return 'pro_monthly';
    }
    if (billingDb.getPlanMapping('paypal', session.environment, 'pro_yearly') === planId) return 'pro_yearly';
    if (billingDb.getPlanMapping('paypal', session.environment, 'pro_monthly') === planId) return 'pro_monthly';

    const res = await fetchWithTimeout(`${session.baseUrl}/v1/billing/plans/${encodeURIComponent(planId)}`, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    if (!res.ok) return null;
    const planData = await res.json();
    const inferred = inferPlanCodeFromPayPalPlan(planData);
    if (inferred) {
      billingDb.savePlanMapping(
        'paypal',
        session.environment,
        inferred,
        planId,
        AUTHORITATIVE_PRICING.INTL[inferred].amount,
        'USD'
      );
    }
    return inferred;
  }

  async function resolveRazorpayPlanCode(planId: string | undefined): Promise<BillingPlanCode | null> {
    const rzpAuth = getRazorpayAuthConfig();
    if (!planId || !rzpAuth) return null;
    const rzpEnv: 'live' | 'sandbox' = rzpAuth.isTestKey ? 'sandbox' : 'live';
    if (billingDb.getPlanMapping('razorpay', rzpEnv, 'pro_yearly') === planId) return 'pro_yearly';
    if (billingDb.getPlanMapping('razorpay', rzpEnv, 'pro_monthly') === planId) return 'pro_monthly';

    const res = await fetchWithTimeout(`https://api.razorpay.com/v1/plans/${encodeURIComponent(planId)}`, {
      headers: { Authorization: rzpAuth.authHeader },
    });
    if (!res.ok) return null;
    const planData = await res.json();
    const inferred = inferPlanCodeFromRazorpayPlan(planData);
    if (inferred) {
      billingDb.savePlanMapping(
        'razorpay',
        rzpEnv,
        inferred,
        planId,
        AUTHORITATIVE_PRICING.IN[inferred].amount,
        'INR'
      );
    }
    return inferred;
  }

  type LiveLookupOutcome =
    | { outcome: 'found'; subscription: PersistentSubscriptionRecord; providerStatus: string }
    | { outcome: 'not_found' }
    | { outcome: 'uncertain'; reason: string };

  async function fetchLiveSubscriptionFromProvider(
    subscriptionId: string,
    hintProvider?: 'razorpay' | 'paypal',
    userIdForRecord?: string
  ): Promise<LiveLookupOutcome> {
    const trimmedId = subscriptionId.trim();
    if (!trimmedId || isTestSubscriptionId(trimmedId)) {
      return { outcome: 'not_found' };
    }

    const existing = billingDb.getSubscriptionById(trimmedId);
    const tryPayPal = hintProvider === 'paypal' || (!hintProvider && trimmedId.startsWith('I-'));
    const tryRazorpay = hintProvider === 'razorpay' || (!hintProvider && trimmedId.startsWith('sub_'));

    if (tryPayPal) {
      const session = await resolvePayPalSession();
      if (!session) {
        return { outcome: 'uncertain', reason: 'PayPal verification is temporarily unavailable.' };
      }
      try {
        const ppRes = await fetchWithTimeout(`${session.baseUrl}/v1/billing/subscriptions/${encodeURIComponent(trimmedId)}`, {
          headers: { Authorization: `Bearer ${session.token}` },
        });
        if (ppRes.status === 404) return { outcome: 'not_found' };
        if (!ppRes.ok) {
          return { outcome: 'uncertain', reason: `PayPal returned HTTP ${ppRes.status}.` };
        }
        const ppData = await ppRes.json();
        const inferredPlan = (await resolvePayPalPlanCode(ppData.plan_id, session)) || existing?.planCode || null;
        if (!inferredPlan) {
          return { outcome: 'uncertain', reason: 'Could not verify PayPal subscription plan pricing.' };
        }
        const spec = AUTHORITATIVE_PRICING.INTL[inferredPlan];
        const rawPpStatus = String(ppData.status || '').toUpperCase();
        let status: SubscriptionStatus = mapPayPalStatus(rawPpStatus);
        if (rawPpStatus === 'APPROVED' && payPalLastPaymentMatchesPlan(ppData, spec)) {
          status = 'active';
        }
        const startDate = ppData.start_time ? toYmd(new Date(ppData.start_time)) : existing?.startDate || toYmd(new Date());
        // Never fabricate a future expiry date for unpaid/cancelled/expired records absent from our DB
        let expiryDate: string;
        if (ppData.billing_info?.next_billing_time) {
          expiryDate = toYmd(new Date(ppData.billing_info.next_billing_time));
        } else if (existing?.expiryDate && existing.expiryDate !== '1970-01-01') {
          expiryDate = existing.expiryDate;
        } else if (ppData.billing_info?.last_payment?.time && payPalLastPaymentMatchesPlan(ppData, spec)) {
          expiryDate = computeFallbackExpiry(new Date(ppData.billing_info.last_payment.time), spec.interval);
        } else if (status === 'active' && ppData.start_time) {
          expiryDate = computeFallbackExpiry(new Date(ppData.start_time), spec.interval);
        } else {
          expiryDate = '1970-01-01';
        }
        const cancelAtPeriodEnd = rawPpStatus === 'CANCELLED';
        const signature = signEntitlement(trimmedId, inferredPlan, expiryDate, status);

        const saved = billingDb.upsertSubscription(
          {
            subscriptionId: trimmedId,
            userId: existing?.userId || sanitizeUserId(userIdForRecord),
            planCode: inferredPlan,
            billingCountry: 'INTL',
            currency: 'USD',
            amount: spec.amount,
            interval: spec.interval,
            status,
            provider: 'paypal',
            providerPlanId: ppData.plan_id || existing?.providerPlanId || null,
            providerPayerId: ppData.subscriber?.payer_id || existing?.providerPayerId || null,
            customerEmail: ppData.subscriber?.email_address || existing?.customerEmail || null,
            startDate,
            expiryDate,
            cancelAtPeriodEnd,
            lastVerifiedAt: new Date().toISOString(),
            lastPaymentId: existing?.lastPaymentId || null,
            signature,
          },
          'provider_status_sync',
          { providerStatus: ppData.status }
        );
        return { outcome: 'found', subscription: saved, providerStatus: ppData.status };
      } catch (err: any) {
        console.warn('[PayPal] Live lookup error:', err?.message || err);
        return { outcome: 'uncertain', reason: 'Temporary network error contacting PayPal.' };
      }
    }

    if (tryRazorpay) {
      const rzpAuth = getRazorpayAuthConfig();
      if (!rzpAuth) {
        return { outcome: 'uncertain', reason: 'Razorpay verification is temporarily unavailable.' };
      }
      try {
        const rzpRes = await fetchWithTimeout(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(trimmedId)}`, {
          headers: { Authorization: rzpAuth.authHeader },
        });
        if (rzpRes.status === 404) return { outcome: 'not_found' };
        if (!rzpRes.ok) {
          return { outcome: 'uncertain', reason: `Razorpay returned HTTP ${rzpRes.status}.` };
        }
        const rzpData = await rzpRes.json();
        const inferredPlan = (await resolveRazorpayPlanCode(rzpData.plan_id)) || existing?.planCode || null;
        if (!inferredPlan) {
          return { outcome: 'uncertain', reason: 'Could not verify Razorpay subscription plan pricing.' };
        }
        const spec = AUTHORITATIVE_PRICING.IN[inferredPlan];
        const rawRzpStatus = String(rzpData.status || '').toLowerCase();
        let status: SubscriptionStatus = mapRazorpayStatus(rawRzpStatus);
        if (rawRzpStatus === 'authenticated' && Number(rzpData.paid_count || 0) >= 1) {
          status = 'active';
        }
        const startDate = rzpData.start_at ? toYmd(new Date(rzpData.start_at * 1000)) : existing?.startDate || toYmd(new Date());
        // Never fabricate a future expiry date for unpaid/cancelled/expired records absent from our DB
        let expiryDate: string;
        if (rzpData.current_end) {
          expiryDate = toYmd(new Date(rzpData.current_end * 1000));
        } else if (existing?.expiryDate && existing.expiryDate !== '1970-01-01') {
          expiryDate = existing.expiryDate;
        } else if (status === 'active' && (rzpData.current_start || rzpData.start_at)) {
          expiryDate = computeFallbackExpiry(new Date((rzpData.current_start || rzpData.start_at) * 1000), spec.interval);
        } else {
          expiryDate = '1970-01-01';
        }
        const cancelAtPeriodEnd =
          rawRzpStatus === 'cancelled' ||
          Boolean(rzpData.ended_at) ||
          Boolean(rzpData.has_scheduled_changes) ||
          Boolean(rzpData.change_scheduled_at) ||
          (Boolean(existing?.cancelAtPeriodEnd) && rawRzpStatus === 'active' && !rzpData.charge_at);
        const signature = signEntitlement(trimmedId, inferredPlan, expiryDate, status);

        const saved = billingDb.upsertSubscription(
          {
            subscriptionId: trimmedId,
            userId: existing?.userId || sanitizeUserId(userIdForRecord),
            planCode: inferredPlan,
            billingCountry: 'IN',
            currency: 'INR',
            amount: spec.amount,
            interval: spec.interval,
            status,
            provider: 'razorpay',
            providerPlanId: rzpData.plan_id || existing?.providerPlanId || null,
            providerPayerId: rzpData.customer_id || existing?.providerPayerId || null,
            customerEmail: rzpData.notes?.customerEmail || existing?.customerEmail || null,
            startDate,
            expiryDate,
            cancelAtPeriodEnd,
            lastVerifiedAt: new Date().toISOString(),
            lastPaymentId: existing?.lastPaymentId || null,
            signature,
          },
          'provider_status_sync',
          { providerStatus: rzpData.status }
        );
        return { outcome: 'found', subscription: saved, providerStatus: rzpData.status };
      } catch (err: any) {
        console.warn('[Razorpay] Live lookup error:', err?.message || err);
        return { outcome: 'uncertain', reason: 'Temporary network error contacting Razorpay.' };
      }
    }

    return { outcome: 'not_found' };
  }

  // ==========================================
  // HEALTH & CONFIGURATION ENDPOINTS
  // ==========================================
  app.get('/api/health', (_req: Request, res: Response) => {
    try {
      const schemaVersion = billingDb.getSchemaVersion();
      const cfg = validateEnvironmentConfig(process.env);
      res.json({
        status: 'ok',
        environment: isProd ? 'production' : 'development',
        database: { engine: 'sqlite', status: 'connected', schemaVersion },
        billingConfig: {
          integritySecretConfigured: cfg.hasIntegritySecret,
          razorpayConfigured: cfg.razorpayConfigured,
          razorpayWebhookConfigured: cfg.razorpayWebhookConfigured,
          paypalConfigured: cfg.paypalConfigured,
          paypalMode: cfg.paypalMode,
          paypalWebhookConfigured: cfg.paypalWebhookConfigured,
          devToolsEnabled: isDevToolsEnabled,
        },
      });
    } catch {
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  const billingLimiter = createRateLimiter(60_000, 60);

  app.get('/api/billing/config', billingLimiter, async (_req: Request, res: Response) => {
    const rzpAuth = getRazorpayAuthConfig();
    const paypalSession = await resolvePayPalSession();
    const modeCheck = getPayPalModeStrict();
    const hasPayPalEnv = Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
    const hasIntegrity = Boolean(getIntegritySecret());

    res.json({
      status: 'ok',
      environment: isProd ? 'production' : 'development',
      integrityReady: hasIntegrity,
      providers: {
        razorpay: {
          enabled: Boolean(rzpAuth && hasIntegrity),
          isSandbox: rzpAuth ? rzpAuth.isTestKey : !isProd,
          keyId: rzpAuth ? rzpAuth.keyId : undefined,
          webhooksConfigured: Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()),
        },
        paypal: {
          enabled: Boolean(paypalSession && hasIntegrity),
          mode: paypalSession?.environment || modeCheck.mode,
          isSandbox: (paypalSession?.environment || modeCheck.mode) === 'sandbox',
          clientId: paypalSession?.clientId || undefined,
          authStatus: !hasPayPalEnv
            ? 'not_configured'
            : paypalSession
            ? 'connected'
            : 'auth_failed',
          webhooksConfigured: Boolean((process.env.PAYPAL_WEBHOOK_ID || '').trim()),
          errorMessage:
            hasPayPalEnv && !paypalSession
              ? isProd
                ? 'PayPal billing is temporarily unavailable.'
                : lastPayPalError || 'PayPal authentication failed.'
              : undefined,
        },
      },
      pricingSchedule: {
        india: {
          monthly: { amount: 199, currency: 'INR', interval: 'month' },
          yearly: { amount: 1999, currency: 'INR', interval: 'year' },
        },
        international: {
          monthly: { amount: 2.99, currency: 'USD', interval: 'month' },
          yearly: { amount: 29.99, currency: 'USD', interval: 'year' },
        },
      },
    });
  });

  // ==========================================
  // CHECKOUT SESSION CREATION
  // ==========================================
  app.post('/api/billing/create-checkout-session', billingLimiter, async (req: Request, res: Response) => {
    try {
      const secret = getIntegritySecret();
      if (!secret) {
        res.status(503).json({
          error: 'Billing server security secret is not configured. Contact the administrator.',
          code: 'SERVER_CONFIG_ERROR',
        });
        return;
      }

      const { planCode, billingCountry, customerEmail, customerName, userId: rawUserId } = req.body || {};
      if (planCode !== 'pro_monthly' && planCode !== 'pro_yearly') {
        res.status(400).json({ error: 'Invalid plan selected. Only pro_monthly and pro_yearly are supported.' });
        return;
      }

      const region = normalizeRegion(billingCountry);
      const isIndia = region === 'IN';
      const spec = AUTHORITATIVE_PRICING[region][planCode];
      const userId = sanitizeUserId(rawUserId);

      const sanitizedEmail =
        typeof customerEmail === 'string' &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim()) &&
        !customerEmail.trim().toLowerCase().endsWith('.local')
          ? customerEmail.trim().slice(0, 120)
          : undefined;
      const sanitizedName =
        typeof customerName === 'string' && customerName.trim().length > 0
          ? customerName.trim().slice(0, 100)
          : undefined;

      const sessionId = `sess_${spec.provider}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
      const token = signCheckoutToken(secret, sessionId, planCode, region, spec.amount, spec.currency, userId);

      if (isIndia) {
        const rzpAuth = getRazorpayAuthConfig();
        if (!rzpAuth) {
          res.status(503).json({
            error: isProd
              ? 'Razorpay checkout is currently unavailable. Please try again later.'
              : 'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.',
            code: 'RAZORPAY_NOT_CONFIGURED',
          });
          return;
        }

        let planId: string;
        try {
          planId = await getOrCreateRazorpayPlan(planCode);
        } catch (err: any) {
          console.error('[Razorpay] Plan resolution failed:', err?.message || err);
          res.status(502).json({ error: 'Could not initialize Razorpay billing plan.', code: 'RAZORPAY_PLAN_ERROR' });
          return;
        }

        const rzpNotes: Record<string, string> = {
          app: 'Business Expense Tracker',
          sessionId,
          userId,
          planCode,
        };
        if (sanitizedEmail) rzpNotes.customerEmail = sanitizedEmail;

        const rzpRes = await fetchWithTimeout('https://api.razorpay.com/v1/subscriptions', {
          method: 'POST',
          headers: {
            Authorization: rzpAuth.authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            plan_id: planId,
            total_count: spec.interval === 'month' ? 12 : 5,
            quantity: 1,
            customer_notify: 1,
            notes: rzpNotes,
          }),
        });
        if (!rzpRes.ok) {
          console.error('[Razorpay] Subscription creation failed:', rzpRes.status);
          res.status(502).json({ error: 'Could not initialize Razorpay subscription checkout.', code: 'RAZORPAY_API_ERROR' });
          return;
        }

        const rzpData = await rzpRes.json();
        billingDb.upsertCheckoutSession({
          sessionId,
          userId,
          planCode,
          billingCountry: 'IN',
          provider: 'razorpay',
          providerPlanId: planId,
          providerSubscriptionId: rzpData.id,
          currency: 'INR',
          amount: spec.amount,
          interval: spec.interval,
          status: 'created',
          hmacToken: token,
        });

        res.json({
          success: true,
          sessionId,
          provider: 'razorpay',
          isSandbox: rzpAuth.isTestKey,
          amount: spec.amount,
          currency: spec.currency,
          planCode,
          billingCountry: 'IN',
          interval: spec.interval,
          subscriptionId: rzpData.id,
          keyId: rzpAuth.keyId,
          token,
        });
        return;
      }

      // PayPal (Outside India)
      const ppSession = await resolvePayPalSession();
      if (!ppSession) {
        if (isDevToolsEnabled && isLoopbackRequest(req)) {
          const fakeSubId = `sub_dev_ppl_${Date.now()}`;
          billingDb.upsertCheckoutSession({
            sessionId,
            userId,
            planCode,
            billingCountry: 'INTL',
            provider: 'sandbox',
            providerPlanId: null,
            providerSubscriptionId: fakeSubId,
            currency: 'USD',
            amount: spec.amount,
            interval: spec.interval,
            status: 'created',
            hmacToken: token,
          });
          res.json({
            success: true,
            sessionId,
            provider: 'paypal',
            mode: 'sandbox',
            isSandbox: true,
            isDevTestMode: true,
            amount: spec.amount,
            currency: 'USD',
            planCode,
            billingCountry: 'INTL',
            interval: spec.interval,
            subscriptionId: fakeSubId,
            token,
            diagnostic: lastPayPalError || 'PayPal credentials not configured (explicit dev tools enabled).',
          });
          return;
        }
        res.status(503).json({
          error: isProd
            ? 'PayPal checkout is currently unavailable. Please try again later.'
            : lastPayPalError || 'PayPal credentials are not configured on the server.',
          code: 'PAYPAL_NOT_CONFIGURED',
        });
        return;
      }

      let planId: string;
      try {
        planId = await getOrCreatePayPalPlan(planCode, ppSession);
      } catch (err: any) {
        console.error('[PayPal] Plan initialization failed:', err?.message || err);
        res.status(502).json({ error: 'Could not initialize PayPal subscription plan.', code: 'PAYPAL_PLAN_ERROR' });
        return;
      }

      const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
      const subscriberPayload: Record<string, any> = {};
      if (sanitizedName) subscriberPayload.name = { given_name: sanitizedName };
      if (sanitizedEmail) subscriberPayload.email_address = sanitizedEmail;

      const paypalRes = await fetchWithTimeout(`${ppSession.baseUrl}/v1/billing/subscriptions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ppSession.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan_id: planId,
          custom_id: `${userId}:${sessionId}`.slice(0, 127),
          ...(Object.keys(subscriberPayload).length > 0 ? { subscriber: subscriberPayload } : {}),
          application_context: {
            brand_name: 'Business Expense Tracker Pro',
            locale: 'en-US',
            shipping_preference: 'NO_SHIPPING',
            user_action: 'SUBSCRIBE_NOW',
            payment_method: {
              payer_selected: 'PAYPAL',
              payee_preferred: 'IMMEDIATE_PAYMENT_REQUIRED',
            },
            return_url: `${appUrl}/?session_id=${encodeURIComponent(sessionId)}&plan=${encodeURIComponent(planCode)}&billing=success`,
            cancel_url: `${appUrl}/?session_id=${encodeURIComponent(sessionId)}&billing=cancelled`,
          },
        }),
      });

      if (!paypalRes.ok) {
        console.error('[PayPal] Subscription creation failed:', paypalRes.status);
        res.status(502).json({ error: 'PayPal could not create the subscription session.', code: 'PAYPAL_SUBSCRIPTION_CREATE_ERROR' });
        return;
      }

      const ppData = await paypalRes.json();
      const approveLink = ppData.links?.find((l: any) => l.rel === 'approve')?.href;

      billingDb.upsertCheckoutSession({
        sessionId,
        userId,
        planCode,
        billingCountry: 'INTL',
        provider: 'paypal',
        providerPlanId: planId,
        providerSubscriptionId: ppData.id,
        currency: 'USD',
        amount: spec.amount,
        interval: spec.interval,
        status: 'created',
        hmacToken: token,
      });

      res.json({
        success: true,
        sessionId,
        provider: 'paypal',
        mode: ppSession.environment,
        isSandbox: ppSession.environment === 'sandbox',
        isDevTestMode: false,
        amount: spec.amount,
        currency: 'USD',
        planCode,
        billingCountry: 'INTL',
        interval: spec.interval,
        subscriptionId: ppData.id,
        planId,
        clientId: ppSession.clientId,
        checkoutUrl: approveLink,
        token,
      });
    } catch (err: any) {
      console.error('Error creating checkout session:', err?.message || err);
      res.status(500).json({ error: 'Internal server error creating checkout session.' });
    }
  });

  // ==========================================
  // PAYMENT VERIFICATION (STRICT PLAN, AMOUNT, CURRENCY & SIGNATURE CHECK)
  // ==========================================
  app.post('/api/billing/verify-payment', billingLimiter, async (req: Request, res: Response) => {
    try {
      const secret = getIntegritySecret();
      if (!secret) {
        res.status(503).json({ error: 'Billing server security secret is not configured.', code: 'SERVER_CONFIG_ERROR' });
        return;
      }

      const {
        sessionId,
        planCode,
        billingCountry,
        provider,
        token,
        userId: rawUserId,
        razorpay_payment_id,
        razorpay_subscription_id,
        razorpay_signature,
        paypal_subscription_id,
      } = req.body || {};

      if (!sessionId || typeof sessionId !== 'string' || (planCode !== 'pro_monthly' && planCode !== 'pro_yearly')) {
        res.status(400).json({ error: 'Missing or invalid session or plan verification parameters.' });
        return;
      }

      const region = normalizeRegion(billingCountry);
      const spec = AUTHORITATIVE_PRICING[region][planCode];
      const userId = sanitizeUserId(rawUserId);
      const storedSession = billingDb.getCheckoutSession(sessionId);

      // Verify session consistency if session record exists
      if (storedSession) {
        if (storedSession.planCode !== planCode) {
          res.status(400).json({ error: 'Plan does not match the checkout session.' });
          return;
        }
        if (storedSession.billingCountry !== region) {
          res.status(400).json({ error: 'Billing region does not match the checkout session.' });
          return;
        }
        if (
          storedSession.userId !== 'anon_workspace' &&
          userId !== 'anon_workspace' &&
          storedSession.userId !== userId
        ) {
          res.status(403).json({ error: 'Checkout session belongs to a different workspace account.' });
          return;
        }
        if (token && !timingSafeHexEqual(String(token), storedSession.hmacToken)) {
          res.status(400).json({ error: 'Invalid checkout session token.' });
          return;
        }
        if (storedSession.provider !== provider && !(storedSession.provider === 'sandbox' && provider === 'paypal')) {
          res.status(400).json({ error: 'Payment provider does not match the checkout session.' });
          return;
        }
      }

      const startDate = new Date();
      let startDateYmd = toYmd(startDate);
      let expiryDateYmd = '1970-01-01';
      let verifiedSubId = '';
      let verifiedPaymentKey = '';
      let verifiedProviderPlanId: string | null = null;
      let verifiedPayerId: string | null = null;
      let verifiedEmail: string | null = null;
      let verifiedStatus: SubscriptionStatus = 'active';
      let verifiedProvider: 'razorpay' | 'paypal' | 'sandbox' = spec.provider;

      if (provider === 'razorpay') {
        if (region !== 'IN') {
          res.status(400).json({ error: 'Razorpay is supported for India (INR) subscriptions only.' });
          return;
        }
        const rzpAuth = getRazorpayAuthConfig();
        if (!rzpAuth) {
          res.status(503).json({ error: 'Razorpay verification is not configured on this server.' });
          return;
        }
        if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature) {
          res.status(400).json({ error: 'Missing required Razorpay payment signature parameters.' });
          return;
        }
        if (isTestSubscriptionId(razorpay_subscription_id)) {
          res.status(403).json({ error: 'Synthetic test subscription IDs are not accepted.' });
          return;
        }
        if (!verifyRazorpaySignature(razorpay_payment_id, razorpay_subscription_id, razorpay_signature, rzpAuth.keySecret)) {
          res.status(400).json({ error: 'Invalid Razorpay payment signature. Payment cannot be verified.' });
          return;
        }
        if (storedSession?.providerSubscriptionId && storedSession.providerSubscriptionId !== razorpay_subscription_id) {
          res.status(400).json({ error: 'Razorpay subscription ID does not match this checkout session.' });
          return;
        }

        // Fail-closed live subscription lookup
        const rzpSubRes = await fetchWithTimeout(
          `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(razorpay_subscription_id)}`,
          { headers: { Authorization: rzpAuth.authHeader } }
        );
        if (!rzpSubRes.ok) {
          res.status(502).json({ error: 'Could not confirm Razorpay subscription status with Razorpay API.' });
          return;
        }
        const rzpSub = await rzpSubRes.json();
        const rawRzpStatus = String(rzpSub.status || '').toLowerCase();
        const mappedStatus = mapRazorpayStatus(rawRzpStatus);
        // Razorpay may briefly report 'authenticated' immediately after the first payment is captured.
        if (mappedStatus !== 'active' && rawRzpStatus !== 'authenticated') {
          res.status(400).json({
            error: `Razorpay subscription is not active (status: ${rzpSub.status}).`,
            status: mappedStatus,
          });
          return;
        }

        const rzpUserNote = typeof rzpSub.notes?.userId === 'string' ? rzpSub.notes.userId.trim() : '';
        if (
          rzpUserNote.startsWith('ws_') &&
          userId.startsWith('ws_') &&
          rzpUserNote !== userId
        ) {
          res.status(403).json({ error: 'Razorpay subscription belongs to a different workspace account.' });
          return;
        }

        // Verify plan matches expected price, currency, and interval
        const actualPlanCode = await resolveRazorpayPlanCode(rzpSub.plan_id);
        if (actualPlanCode !== planCode) {
          res.status(400).json({ error: 'Razorpay subscription plan does not match the selected tier.' });
          return;
        }

        // Verify actual payment amount, currency, subscription link, and captured/authorized status
        const rzpPayRes = await fetchWithTimeout(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`,
          { headers: { Authorization: rzpAuth.authHeader } }
        );
        if (!rzpPayRes.ok) {
          res.status(502).json({ error: 'Could not verify payment amount and currency with Razorpay API.' });
          return;
        }
        const rzpPay = await rzpPayRes.json();
        if (
          (rzpPay.subscription_id && rzpPay.subscription_id !== razorpay_subscription_id) ||
          Number(rzpPay.amount) !== spec.amountMinor ||
          String(rzpPay.currency || '').toUpperCase() !== 'INR' ||
          !['captured', 'authorized'].includes(String(rzpPay.status || '').toLowerCase())
        ) {
          res.status(400).json({ error: 'Razorpay payment amount, currency, subscription link, or capture status failed verification.' });
          return;
        }

        verifiedSubId = String(razorpay_subscription_id);
        verifiedPaymentKey = `rzp:${razorpay_payment_id}`;
        verifiedProviderPlanId = rzpSub.plan_id || null;
        verifiedPayerId = rzpSub.customer_id || null;
        verifiedEmail = rzpPay.email || rzpSub.notes?.customerEmail || null;
        verifiedStatus = 'active';
        verifiedProvider = 'razorpay';
        if (rzpSub.start_at) startDateYmd = toYmd(new Date(rzpSub.start_at * 1000));
        if (rzpSub.current_end) {
          expiryDateYmd = toYmd(new Date(rzpSub.current_end * 1000));
        } else if (rzpSub.current_start || rzpSub.start_at) {
          expiryDateYmd = computeFallbackExpiry(new Date((rzpSub.current_start || rzpSub.start_at) * 1000), spec.interval);
        } else if (rzpPay.created_at) {
          expiryDateYmd = computeFallbackExpiry(new Date(rzpPay.created_at * 1000), spec.interval);
        } else {
          res.status(502).json({ error: 'Could not determine verified subscription billing period from Razorpay.' });
          return;
        }
      } else if (provider === 'paypal') {
        if (region === 'IN') {
          res.status(400).json({ error: 'PayPal is supported for International (USD) subscriptions only.' });
          return;
        }
        if (!paypal_subscription_id || typeof paypal_subscription_id !== 'string') {
          res.status(400).json({ error: 'Missing PayPal subscription ID for server-side verification.' });
          return;
        }

        if (isTestSubscriptionId(paypal_subscription_id)) {
          if (!isDevToolsEnabled || !isLoopbackRequest(req)) {
            res.status(403).json({ error: 'Test subscriptions are disabled in this environment.' });
            return;
          }
          const expectedToken = signCheckoutToken(secret, sessionId, planCode, 'INTL', spec.amount, 'USD', userId);
          if (!token || !timingSafeHexEqual(String(token), expectedToken)) {
            res.status(400).json({ error: 'Invalid development session token.' });
            return;
          }
          verifiedSubId = paypal_subscription_id;
          verifiedPaymentKey = `dev:${paypal_subscription_id}`;
          verifiedStatus = 'active';
          verifiedProvider = 'sandbox';
          expiryDateYmd = computeFallbackExpiry(startDate, spec.interval);
        } else {
          if (storedSession?.providerSubscriptionId && storedSession.providerSubscriptionId !== paypal_subscription_id) {
            res.status(400).json({ error: 'PayPal subscription ID does not match this checkout session.' });
            return;
          }

          const ppSession = await resolvePayPalSession();
          if (!ppSession) {
            res.status(503).json({ error: 'Unable to connect to PayPal to verify subscription status.', code: 'PAYPAL_AUTH_FAILED' });
            return;
          }

          const ppRes = await fetchWithTimeout(
            `${ppSession.baseUrl}/v1/billing/subscriptions/${encodeURIComponent(paypal_subscription_id)}`,
            { headers: { Authorization: `Bearer ${ppSession.token}` } }
          );
          if (!ppRes.ok) {
            res.status(400).json({
              error: 'PayPal could not verify this subscription. Please confirm approval and try again.',
              code: 'PAYPAL_VERIFICATION_REJECTED',
            });
            return;
          }
          const ppSub = await ppRes.json();
          const rawPpStatus = String(ppSub.status || '').toUpperCase();
          const mappedStatus = mapPayPalStatus(rawPpStatus);
          const approvedWithVerifiedPayment =
            rawPpStatus === 'APPROVED' && payPalLastPaymentMatchesPlan(ppSub, spec);

          if (mappedStatus === 'pending' && !approvedWithVerifiedPayment) {
            res.status(400).json({
              error: 'This PayPal subscription is pending approval or initial payment capture. Please wait a moment after approving on PayPal.',
              status: 'APPROVAL_PENDING',
            });
            return;
          }
          if (mappedStatus !== 'active' && !approvedWithVerifiedPayment) {
            res.status(400).json({
              error: `Subscription cannot be activated because its PayPal status is ${ppSub.status}.`,
              status: ppSub.status,
            });
            return;
          }

          if (typeof ppSub.custom_id === 'string' && ppSub.custom_id.includes(':')) {
            const customUser = ppSub.custom_id.split(':')[0].trim();
            if (customUser.startsWith('ws_') && userId.startsWith('ws_') && customUser !== userId) {
              res.status(403).json({ error: 'PayPal subscription belongs to a different workspace account.' });
              return;
            }
          }

          const actualPlanCode = await resolvePayPalPlanCode(ppSub.plan_id, ppSession);
          if (actualPlanCode !== planCode) {
            res.status(400).json({ error: 'PayPal subscription plan does not match the selected tier.' });
            return;
          }

          const lastPayment = ppSub.billing_info?.last_payment?.amount;
          if (lastPayment) {
            if (!payPalLastPaymentMatchesPlan(ppSub, spec)) {
              res.status(400).json({ error: 'PayPal payment amount or currency failed verification.' });
              return;
            }
          }

          verifiedSubId = paypal_subscription_id;
          verifiedPaymentKey = `ppl:${paypal_subscription_id}`;
          verifiedProviderPlanId = ppSub.plan_id || null;
          verifiedPayerId = ppSub.subscriber?.payer_id || null;
          verifiedEmail = ppSub.subscriber?.email_address || null;
          verifiedStatus = 'active';
          verifiedProvider = 'paypal';
          if (ppSub.start_time) startDateYmd = toYmd(new Date(ppSub.start_time));
          if (ppSub.billing_info?.next_billing_time) {
            expiryDateYmd = toYmd(new Date(ppSub.billing_info.next_billing_time));
          } else if (ppSub.billing_info?.last_payment?.time && payPalLastPaymentMatchesPlan(ppSub, spec)) {
            expiryDateYmd = computeFallbackExpiry(new Date(ppSub.billing_info.last_payment.time), spec.interval);
          } else if (ppSub.start_time) {
            expiryDateYmd = computeFallbackExpiry(new Date(ppSub.start_time), spec.interval);
          } else {
            res.status(502).json({ error: 'Could not determine verified subscription billing period from PayPal.' });
            return;
          }
        }
      } else {
        res.status(400).json({ error: 'Unsupported payment provider for verification.' });
        return;
      }

      const entitlementSignature = signEntitlement(verifiedSubId, planCode, expiryDateYmd, verifiedStatus);
      const claim = billingDb.claimPaymentAndSaveSubscription({
        paymentKey: verifiedPaymentKey,
        paymentAmount: spec.amount,
        paymentCurrency: spec.currency,
        paymentStatus: 'verified',
        subscription: {
          subscriptionId: verifiedSubId,
          userId: storedSession?.userId || userId,
          planCode,
          billingCountry: region,
          currency: spec.currency,
          amount: spec.amount,
          interval: spec.interval,
          status: verifiedStatus,
          provider: verifiedProvider,
          providerPlanId: verifiedProviderPlanId,
          providerPayerId: verifiedPayerId,
          customerEmail: verifiedEmail,
          startDate: startDateYmd,
          expiryDate: expiryDateYmd,
          cancelAtPeriodEnd: false,
          lastVerifiedAt: new Date().toISOString(),
          lastPaymentId: verifiedPaymentKey,
          signature: entitlementSignature,
        },
        auditEventType: 'payment_verified',
        auditDetails: { sessionId, provider: verifiedProvider },
      });

      if (!claim.claimed && claim.conflict) {
        res.status(409).json({ error: 'This payment transaction has already been claimed by another subscription.' });
        return;
      }

      res.json({
        success: true,
        idempotentRetry: !claim.claimed,
        subscription: toPublicSubscription(claim.subscription),
      });
    } catch (err: any) {
      console.error('Error verifying payment:', err?.message || err);
      res.status(500).json({ error: 'Server error while verifying payment.' });
    }
  });

  // ==========================================
  // STATUS CHECK (DOES NOT DOWNGRADE ON TEMPORARY OUTAGES)
  // ==========================================
  app.post('/api/billing/check-subscription-status', billingLimiter, async (req: Request, res: Response) => {
    const { subscriptionId, provider } = req.body || {};
    if (!subscriptionId || typeof subscriptionId !== 'string' || !subscriptionId.trim()) {
      res.status(400).json({ error: 'Missing subscriptionId.' });
      return;
    }

    const trimmedId = subscriptionId.trim();
    if (isTestSubscriptionId(trimmedId) && !isDevToolsEnabled) {
      res.status(403).json({ error: 'Test subscriptions are not valid in production.', status: 'expired' });
      return;
    }

    const existing = billingDb.getSubscriptionById(trimmedId);
    const hintProvider =
      provider === 'paypal' || provider === 'razorpay'
        ? provider
        : existing?.provider === 'paypal' || existing?.provider === 'razorpay'
        ? existing.provider
        : undefined;

    const live = await fetchLiveSubscriptionFromProvider(trimmedId, hintProvider, existing?.userId);
    if (live.outcome === 'found') {
      res.json({
        success: true,
        uncertain: false,
        subscription: toPublicSubscription(live.subscription),
        providerStatus: live.providerStatus,
      });
      return;
    }

    if (live.outcome === 'uncertain') {
      res.status(503).json({
        success: false,
        uncertain: true,
        error: live.reason,
        cachedSubscription: existing ? toPublicSubscription(existing) : undefined,
      });
      return;
    }

    if (existing) {
      if (existing.provider !== 'sandbox') {
        res.status(503).json({
          success: false,
          uncertain: true,
          error: 'Subscription could not be found with the payment provider right now (check live/sandbox mode). Existing cached subscription preserved.',
          cachedSubscription: toPublicSubscription(existing),
        });
        return;
      }
      res.json({
        success: true,
        uncertain: false,
        subscription: toPublicSubscription(existing),
      });
      return;
    }

    res.status(404).json({ error: 'Subscription not found.', status: 'expired' });
  });

  // ==========================================
  // CANCEL SUBSCRIPTION (OWNERSHIP CHECK + HONEST PROVIDER RESPONSE)
  // ==========================================
  app.post('/api/billing/cancel-subscription', billingLimiter, async (req: Request, res: Response) => {
    const { subscriptionId, provider, signature } = req.body || {};
    if (!subscriptionId || typeof subscriptionId !== 'string' || !subscriptionId.trim()) {
      res.status(400).json({ error: 'Missing subscriptionId.' });
      return;
    }

    const trimmedId = subscriptionId.trim();
    const existing = billingDb.getSubscriptionById(trimmedId);

    // Require proof of ownership via server-issued entitlement signature
    if (existing) {
      if (!signature || !timingSafeHexEqual(String(signature), existing.signature)) {
        res.status(403).json({
          error: 'Could not authorize cancellation request. Please sync your subscription or cancel directly in Razorpay/PayPal.',
        });
        return;
      }
    } else if (!isDevToolsEnabled) {
      res.status(403).json({
        error: 'Subscription record not found. Restore your license first or cancel directly in your Razorpay/PayPal account.',
      });
      return;
    }

    const resolvedProvider =
      existing?.provider ||
      (provider === 'paypal' || provider === 'razorpay' ? provider : undefined) ||
      (trimmedId.startsWith('I-') ? 'paypal' : trimmedId.startsWith('sub_') && !isTestSubscriptionId(trimmedId) ? 'razorpay' : 'sandbox');

    let providerConfirmed = false;

    if (resolvedProvider === 'sandbox') {
      if (!isDevToolsEnabled || !isLoopbackRequest(req)) {
        res.status(403).json({ error: 'Sandbox cancellations are disabled in this environment.' });
        return;
      }
      providerConfirmed = true;
    } else if (resolvedProvider === 'paypal') {
      const ppSession = await resolvePayPalSession();
      if (!ppSession) {
        res.status(503).json({ error: 'PayPal is currently unavailable. Please cancel directly in your PayPal account.' });
        return;
      }
      try {
        const ppRes = await fetchWithTimeout(
          `${ppSession.baseUrl}/v1/billing/subscriptions/${encodeURIComponent(trimmedId)}/cancel`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ppSession.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ reason: 'Customer requested cancellation at period end.' }),
          }
        );
        providerConfirmed = ppRes.ok || ppRes.status === 204;
      } catch (err: any) {
        console.warn('[PayPal] Cancellation error:', err?.message || err);
      }
    } else if (resolvedProvider === 'razorpay') {
      const rzpAuth = getRazorpayAuthConfig();
      if (!rzpAuth) {
        res.status(503).json({ error: 'Razorpay is currently unavailable. Please cancel directly in your Razorpay account.' });
        return;
      }
      try {
        const rzpRes = await fetchWithTimeout(
          `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(trimmedId)}/cancel`,
          {
            method: 'POST',
            headers: {
              Authorization: rzpAuth.authHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ cancel_at_cycle_end: 1 }),
          }
        );
        providerConfirmed = rzpRes.ok;
      } catch (err: any) {
        console.warn('[Razorpay] Cancellation error:', err?.message || err);
      }
    }

    if (!providerConfirmed) {
      res.status(502).json({
        error: 'The payment provider did not confirm cancellation. Your subscription renewal status was NOT changed. Please retry or cancel directly in your Razorpay/PayPal account.',
      });
      return;
    }

    if (existing) {
      const nextStatus: SubscriptionStatus = isPaidPeriodStillValid(existing.expiryDate) ? 'cancelled' : 'expired';
      const updatedSig = signEntitlement(existing.subscriptionId, existing.planCode, existing.expiryDate, nextStatus);
      const updated = billingDb.upsertSubscription(
        {
          ...existing,
          status: nextStatus,
          cancelAtPeriodEnd: true,
          lastVerifiedAt: new Date().toISOString(),
          signature: updatedSig,
        },
        'subscription_cancelled_by_user',
        { providerConfirmed: true }
      );

      res.json({
        success: true,
        cancelAtPeriodEnd: true,
        expiryDate: updated.expiryDate,
        providerCancelled: true,
        subscription: toPublicSubscription(updated),
        message: 'Subscription renewal has been cancelled. Pro features remain active until the end of your current paid period.',
      });
      return;
    }

    res.json({
      success: true,
      cancelAtPeriodEnd: true,
      providerCancelled: true,
      message: 'Subscription renewal has been cancelled with your payment provider.',
    });
  });

  // ==========================================
  // RECOVER SUBSCRIPTION BY VERIFIED ID
  // ==========================================
  app.post('/api/billing/recover-subscription', billingLimiter, async (req: Request, res: Response) => {
    const { identifier, userId: rawUserId } = req.body || {};
    if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
      res.status(400).json({ error: 'Please enter a valid Subscription ID (Razorpay sub_... or PayPal I-...).' });
      return;
    }

    const trimmed = identifier.trim();
    if (isTestSubscriptionId(trimmed) && !isDevToolsEnabled) {
      res.status(403).json({ error: 'Test subscription IDs cannot be restored in production.' });
      return;
    }

    if (trimmed.startsWith('I-') || (trimmed.startsWith('sub_') && !isTestSubscriptionId(trimmed))) {
      const live = await fetchLiveSubscriptionFromProvider(trimmed, undefined, sanitizeUserId(rawUserId));
      if (live.outcome === 'found') {
        const sub = live.subscription;
        const entitled =
          (sub.status === 'active' || sub.status === 'cancelled') && isPaidPeriodStillValid(sub.expiryDate);
        if (entitled) {
          res.json({ success: true, subscription: toPublicSubscription(sub) });
          return;
        }
        res.status(404).json({
          error: `Subscription found, but it is not currently active (status: ${sub.status}).`,
        });
        return;
      }
      if (live.outcome === 'uncertain') {
        res.status(503).json({ error: live.reason });
        return;
      }
    }

    const dbSub = billingDb.getSubscriptionById(trimmed);
    if (dbSub && (!isTestSubscriptionId(dbSub.subscriptionId) || isDevToolsEnabled)) {
      const entitled =
        (dbSub.status === 'active' || dbSub.status === 'cancelled') && isPaidPeriodStillValid(dbSub.expiryDate);
      if (entitled) {
        res.json({ success: true, subscription: toPublicSubscription(dbSub) });
        return;
      }
    }

    if (isDevToolsEnabled && isLoopbackRequest(req) && trimmed.includes('@')) {
      const devMatch = billingDb.findActiveSubscriptionByEmailDevOnly(trimmed);
      if (devMatch) {
        res.json({ success: true, subscription: toPublicSubscription(devMatch) });
        return;
      }
    }

    res.status(404).json({
      error: 'No active subscription was found for this Subscription ID. Verify the ID from your Razorpay or PayPal receipt.',
    });
  });

  // ==========================================
  // WEBHOOKS (SIGNATURE-VERIFIED & IDEMPOTENT)
  // ==========================================
  app.post('/api/webhooks/razorpay', async (req: Request, res: Response) => {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET is not configured.' });
      return;
    }

    const signatureHeader = String(req.headers['x-razorpay-signature'] || '');
    const rawBody: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    if (!verifyRazorpayWebhookSignature(rawBody, signatureHeader, webhookSecret)) {
      res.status(400).json({ error: 'Invalid Razorpay webhook signature.' });
      return;
    }

    const eventType = String(req.body?.event || 'unknown');
    const eventId =
      String(req.headers['x-razorpay-event-id'] || '').trim() ||
      computeDeterministicEventId('razorpay', rawBody);
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

    const isNew = billingDb.recordWebhookEventIfNew(eventId, 'razorpay', eventType, payloadHash);
    if (!isNew) {
      res.json({ status: 'duplicate_ignored', eventId });
      return;
    }

    try {
      const subEntity = req.body?.payload?.subscription?.entity;
      const payEntity = req.body?.payload?.payment?.entity;
      const refundEntity = req.body?.payload?.refund?.entity;
      const subId: string | undefined = subEntity?.id || payEntity?.subscription_id;

      if (subId) {
        const existing = billingDb.getSubscriptionById(subId);
        let newStatus: SubscriptionStatus | null = null;
        let cancelAtPeriodEnd = existing?.cancelAtPeriodEnd || false;
        let expiryDate = existing?.expiryDate || '';

        if (eventType === 'subscription.activated' || eventType === 'subscription.charged' || eventType === 'subscription.resumed') {
          const chargePaymentKey =
            eventType === 'subscription.charged' && payEntity?.id ? `rzp:${payEntity.id}` : null;
          let amountCurrencyOk = true;
          if (eventType === 'subscription.charged' && existing && payEntity) {
            if (payEntity.currency != null && String(payEntity.currency).toUpperCase() !== 'INR') {
              amountCurrencyOk = false;
            }
            if (payEntity.amount != null && Number(payEntity.amount) !== Math.round(existing.amount * 100)) {
              amountCurrencyOk = false;
            }
          }

          if (amountCurrencyOk) {
            if (!existing || !subEntity?.current_end) {
              const live = await fetchLiveSubscriptionFromProvider(subId, 'razorpay');
              if (live.outcome === 'found') {
                if (chargePaymentKey) {
                  billingDb.upsertSubscription(
                    {
                      ...live.subscription,
                      lastPaymentId: chargePaymentKey,
                    },
                    `webhook_${eventType}`,
                    { eventId },
                    chargePaymentKey
                  );
                }
                newStatus = null;
              } else if (existing) {
                newStatus = 'active';
                cancelAtPeriodEnd = Boolean(
                  subEntity?.has_scheduled_changes || subEntity?.change_scheduled_at
                );
              }
            } else {
              newStatus = 'active';
              cancelAtPeriodEnd = Boolean(
                subEntity?.has_scheduled_changes || subEntity?.change_scheduled_at
              );
              expiryDate = toYmd(new Date(subEntity.current_end * 1000));
            }
          }
        } else if (eventType === 'subscription.pending') {
          newStatus = 'pending';
        } else if (eventType === 'subscription.halted') {
          newStatus = 'payment_failed';
        } else if (eventType === 'payment.failed') {
          if (String(subEntity?.status || '').toLowerCase() === 'halted') {
            newStatus = 'payment_failed';
          } else {
            const live = await fetchLiveSubscriptionFromProvider(subId, 'razorpay');
            if (live.outcome === 'found') {
              newStatus = null;
            }
          }
        } else if (eventType === 'subscription.paused') {
          newStatus = 'suspended';
        } else if (eventType === 'subscription.cancelled') {
          newStatus = 'cancelled';
          cancelAtPeriodEnd = true;
          if (subEntity?.current_end) expiryDate = toYmd(new Date(subEntity.current_end * 1000));
        } else if (eventType === 'subscription.completed' || eventType === 'subscription.expired') {
          newStatus = 'expired';
          if (subEntity?.current_end) expiryDate = toYmd(new Date(subEntity.current_end * 1000));
        } else if (eventType === 'refund.processed' || eventType === 'refund.created') {
          const isPartialRefund =
            existing &&
            refundEntity?.amount != null &&
            Number(refundEntity.amount) < Math.round(existing.amount * 100);
          const isDifferentPayment =
            existing &&
            existing.lastPaymentId &&
            existing.lastPaymentId.startsWith('rzp:') &&
            refundEntity?.payment_id &&
            existing.lastPaymentId !== `rzp:${refundEntity.payment_id}`;
          if (!isPartialRefund && !isDifferentPayment) {
            newStatus = 'refunded';
          }
        }

        if (existing && newStatus) {
          const finalExpiry = expiryDate || existing.expiryDate;
          const sig = signEntitlement(existing.subscriptionId, existing.planCode, finalExpiry, newStatus);
          billingDb.upsertSubscription(
            {
              ...existing,
              status: newStatus,
              expiryDate: finalExpiry,
              cancelAtPeriodEnd,
              lastVerifiedAt: new Date().toISOString(),
              lastPaymentId: payEntity?.id ? `rzp:${payEntity.id}` : existing.lastPaymentId,
              signature: sig,
            },
            `webhook_${eventType}`,
            { eventId, refundId: refundEntity?.id },
            payEntity?.id ? `rzp:${payEntity.id}` : null
          );
        }
      }

      billingDb.markWebhookEventProcessed(eventId, 'processed');
      res.json({ status: 'processed', eventId });
    } catch (err: any) {
      billingDb.markWebhookEventProcessed(eventId, 'failed', err?.message || 'Webhook processing error');
      res.status(500).json({ error: 'Failed to process Razorpay webhook.' });
    }
  });

  app.post('/api/webhooks/paypal', async (req: Request, res: Response) => {
    const webhookId = (process.env.PAYPAL_WEBHOOK_ID || '').trim();
    if (!webhookId) {
      res.status(503).json({ error: 'PAYPAL_WEBHOOK_ID is not configured.' });
      return;
    }

    const ppSession = await resolvePayPalSession();
    if (!ppSession) {
      res.status(503).json({ error: 'PayPal authentication is temporarily unavailable.' });
      return;
    }

    const verificationPayload = {
      auth_algo: req.headers['paypal-auth-algo'],
      cert_url: req.headers['paypal-cert-url'],
      transmission_id: req.headers['paypal-transmission-id'],
      transmission_sig: req.headers['paypal-transmission-sig'],
      transmission_time: req.headers['paypal-transmission-time'],
      webhook_id: webhookId,
      webhook_event: req.body,
    };

    if (
      !verificationPayload.auth_algo ||
      !verificationPayload.cert_url ||
      !verificationPayload.transmission_id ||
      !verificationPayload.transmission_sig ||
      !verificationPayload.transmission_time
    ) {
      res.status(400).json({ error: 'Missing required PayPal webhook verification headers.' });
      return;
    }

    try {
      const verifyRes = await fetchWithTimeout(`${ppSession.baseUrl}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ppSession.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(verificationPayload),
      });
      if (!verifyRes.ok) {
        res.status(400).json({ error: 'PayPal rejected webhook signature verification.' });
        return;
      }
      const verifyJson = await verifyRes.json();
      if (verifyJson.verification_status !== 'SUCCESS') {
        res.status(400).json({ error: 'Invalid PayPal webhook signature.' });
        return;
      }
    } catch {
      res.status(503).json({ error: 'Could not verify PayPal webhook signature right now.' });
      return;
    }

    const rawBody: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const eventType = String(req.body?.event_type || 'unknown');
    const eventId = String(req.body?.id || '').trim() || computeDeterministicEventId('paypal', rawBody);
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

    const isNew = billingDb.recordWebhookEventIfNew(eventId, 'paypal', eventType, payloadHash);
    if (!isNew) {
      res.json({ status: 'duplicate_ignored', eventId });
      return;
    }

    try {
      const resource = req.body?.resource || {};
      const subId: string | undefined =
        resource.billing_agreement_id ||
        (typeof resource.id === 'string' && resource.id.startsWith('I-') ? resource.id : undefined);

      if (subId && subId.startsWith('I-')) {
        const existing = billingDb.getSubscriptionById(subId);
        let newStatus: SubscriptionStatus | null = null;
        let cancelAtPeriodEnd = existing?.cancelAtPeriodEnd || false;
        let expiryDate = existing?.expiryDate || '';

        if (
          eventType === 'BILLING.SUBSCRIPTION.ACTIVATED' ||
          eventType === 'BILLING.SUBSCRIPTION.RENEWED' ||
          eventType === 'BILLING.SUBSCRIPTION.RE-ACTIVATED' ||
          eventType === 'PAYMENT.SALE.COMPLETED'
        ) {
          let saleOk = true;
          const saleKey =
            eventType === 'PAYMENT.SALE.COMPLETED' &&
            typeof resource.id === 'string' &&
            resource.id.trim() &&
            !resource.id.startsWith('I-')
              ? `ppl_sale:${resource.id.trim()}`
              : null;

          if (eventType === 'PAYMENT.SALE.COMPLETED' && resource.amount) {
            const saleCurrency = String(
              resource.amount.currency_code || resource.amount.currency || ''
            ).toUpperCase();
            const saleValRaw = resource.amount.value ?? resource.amount.total;
            if (saleCurrency && saleCurrency !== 'USD') {
              saleOk = false;
            }
            if (existing && saleValRaw != null && Number(saleValRaw).toFixed(2) !== existing.amount.toFixed(2)) {
              saleOk = false;
            }
          }

          if (saleOk) {
            // Query PayPal subscription endpoint so renewals advance expiryDate to next_billing_time
            // and subscriptions approved before tab-close are persisted accurately.
            const live = await fetchLiveSubscriptionFromProvider(subId, 'paypal');
            if (live.outcome === 'found') {
              if (saleKey) {
                billingDb.upsertSubscription(
                  {
                    ...live.subscription,
                    lastPaymentId: saleKey,
                  },
                  `webhook_${eventType}`,
                  { eventId },
                  saleKey
                );
              }
              newStatus = null;
            } else if (existing) {
              newStatus = 'active';
              cancelAtPeriodEnd = false;
              if (resource.billing_info?.next_billing_time) {
                expiryDate = toYmd(new Date(resource.billing_info.next_billing_time));
              }
            }
          }
        } else if (eventType === 'BILLING.SUBSCRIPTION.CANCELLED') {
          newStatus = 'cancelled';
          cancelAtPeriodEnd = true;
          if (resource.billing_info?.next_billing_time) {
            expiryDate = toYmd(new Date(resource.billing_info.next_billing_time));
          }
        } else if (eventType === 'BILLING.SUBSCRIPTION.SUSPENDED') {
          newStatus = 'suspended';
        } else if (eventType === 'BILLING.SUBSCRIPTION.EXPIRED') {
          newStatus = 'expired';
        } else if (eventType === 'BILLING.SUBSCRIPTION.PAYMENT.FAILED') {
          newStatus = 'payment_failed';
        } else if (eventType === 'PAYMENT.SALE.DENIED') {
          const live = await fetchLiveSubscriptionFromProvider(subId, 'paypal');
          if (live.outcome === 'found') {
            newStatus = null;
          }
        } else if (eventType === 'PAYMENT.SALE.REFUNDED' || eventType === 'PAYMENT.SALE.REVERSED') {
          const refundValRaw = resource.amount?.value ?? resource.amount?.total;
          const isPartialRefund =
            existing &&
            refundValRaw != null &&
            Number(refundValRaw) < existing.amount - 0.005;
          if (!isPartialRefund) {
            newStatus = 'refunded';
          }
        }

        if (existing && newStatus) {
          const finalExpiry = expiryDate || existing.expiryDate;
          const sig = signEntitlement(existing.subscriptionId, existing.planCode, finalExpiry, newStatus);
          billingDb.upsertSubscription(
            {
              ...existing,
              status: newStatus,
              expiryDate: finalExpiry,
              cancelAtPeriodEnd,
              lastVerifiedAt: new Date().toISOString(),
              signature: sig,
            },
            `webhook_${eventType}`,
            { eventId }
          );
        }
      }

      billingDb.markWebhookEventProcessed(eventId, 'processed');
      res.json({ status: 'processed', eventId });
    } catch (err: any) {
      billingDb.markWebhookEventProcessed(eventId, 'failed', err?.message || 'Webhook processing error');
      res.status(500).json({ error: 'Failed to process PayPal webhook.' });
    }
  });

  // ==========================================
  // DEV-ONLY SIMULATOR (FAIL-CLOSED: REQUIRES NODE_ENV=development + ENABLE_DEV_BILLING_TOOLS=true + LOOPBACK)
  // ==========================================
  app.post('/api/billing/dev-set-plan', (req: Request, res: Response) => {
    if (!isDevToolsEnabled || !isLoopbackRequest(req)) {
      res.status(403).json({ error: 'Development test endpoints are disabled.' });
      return;
    }

    const { plan, country, userId: rawUserId } = req.body || {};
    const region = normalizeRegion(country);
    const targetPlan = String(plan || 'FREE').toUpperCase();

    if (targetPlan === 'FREE') {
      res.json({
        success: true,
        plan: 'free',
        status: 'expired',
        subscriptionId: null,
        expiryDate: null,
        message: 'Switched to Free Plan (Development Test Mode)',
      });
      return;
    }

    const planCode: BillingPlanCode = targetPlan === 'PRO_YEARLY' ? 'pro_yearly' : 'pro_monthly';
    const spec = AUTHORITATIVE_PRICING[region][planCode];
    const subId = `sub_test_${planCode}_${Date.now()}`;
    const startDateYmd = toYmd(new Date());
    const expiryDateYmd = computeFallbackExpiry(new Date(), spec.interval);
    const signature = signEntitlement(subId, planCode, expiryDateYmd, 'active');

    const saved = billingDb.upsertSubscription(
      {
        subscriptionId: subId,
        userId: sanitizeUserId(rawUserId),
        planCode,
        billingCountry: region,
        currency: spec.currency,
        amount: spec.amount,
        interval: spec.interval,
        status: 'active',
        provider: 'sandbox',
        providerPlanId: null,
        providerPayerId: null,
        customerEmail: null,
        startDate: startDateYmd,
        expiryDate: expiryDateYmd,
        cancelAtPeriodEnd: false,
        lastVerifiedAt: new Date().toISOString(),
        lastPaymentId: `dev:${subId}`,
        signature,
      },
      'dev_set_plan'
    );

    res.json({
      success: true,
      plan: planCode,
      status: 'active',
      subscription: toPublicSubscription(saved),
      message: `Activated ${planCode === 'pro_yearly' ? 'Pro Yearly' : 'Pro Monthly'} (Development Test Mode)`,
    });
  });

  // Return clean JSON 404 for unknown API routes (never serve index.html)
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Standalone Public Privacy Policy (always accessible without login)
  app.get(['/privacy-policy', '/privacy-policy/', '/privacy-policy.html', '/privacy', '/privacy/'], (_req: Request, res: Response) => {
    const staticPath = isProd
      ? path.resolve(__dirname, 'dist', 'privacy-policy.html')
      : path.resolve(__dirname, 'public', 'privacy-policy.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(staticPath);
  });

  return { app, billingDb };
}

async function startServer() {
  const { app, billingDb } = createApp();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist'), { dotfiles: 'ignore' }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Business Expense Tracker] Server listening on http://0.0.0.0:${PORT} (${isProd ? 'Production' : 'Development'}, DB: ${billingDb.dbPath}, DevTools: ${isDevToolsEnabled ? 'ENABLED' : 'disabled'})`
    );
  });

  const shutdown = () => {
    server.close(() => {
      try {
        billingDb.close();
      } catch {
        // Ignore close error
      }
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectEntry) {
  startServer().catch((err) => {
    console.error('Fatal error starting server:', err);
    process.exit(1);
  });
}

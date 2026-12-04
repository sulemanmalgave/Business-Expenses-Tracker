import express, { Request, Response } from 'express';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';

// Internal Server Integrity Secret (used for signing session tokens and preventing tampering)
const SERVER_INTEGRITY_SECRET = (() => {
  if (process.env.SERVER_INTEGRITY_SECRET && process.env.SERVER_INTEGRITY_SECRET.trim().length >= 16) {
    return process.env.SERVER_INTEGRITY_SECRET.trim();
  }
  if (isProd) {
    console.warn('[Security] SERVER_INTEGRITY_SECRET is not set in production. Generating ephemeral secret for this process.');
  }
  return crypto.randomBytes(32).toString('hex');
})();

function signEntitlement(
  subscriptionId: string,
  planCode: string,
  expiryDateYmd: string,
  status: string
): string {
  return crypto
    .createHmac('sha256', SERVER_INTEGRITY_SECRET)
    .update(`${subscriptionId}|${planCode}|${expiryDateYmd}|${status}`)
    .digest('hex');
}

function isTestSubscriptionId(subId?: string | null): boolean {
  if (!subId) return false;
  return (
    subId.startsWith('sub_dev_') ||
    subId.startsWith('sub_test_') ||
    subId.startsWith('sub_offline_test_')
  );
}

// In-memory processed payment IDs for replay-attack prevention
const processedPaymentIds = new Set<string>();

// In-memory active subscriptions cache for recovery and server status checking
const activeSubscriptionsStore = new Map<string, {
  subscriptionId: string;
  planCode: 'pro_monthly' | 'pro_yearly';
  billingCountry: string;
  currency: 'INR' | 'USD';
  amount: number;
  interval: 'month' | 'year';
  status: 'active' | 'cancelled' | 'expired';
  startDate: string;
  expiryDate: string;
  provider: 'razorpay' | 'paypal' | 'sandbox';
  customerEmail?: string;
  signature: string;
  cancelAtPeriodEnd?: boolean;
}>();

app.use(express.json());

// ==========================================
// 1. PAYPAL CLIENT & AUTO-PLAN RESOLUTION
// ==========================================

interface VerifiedPayPalSetup {
  clientId: string;
  clientSecret: string;
  environment: 'live' | 'sandbox';
  baseUrl: string;
  webUrl: string;
  token: string;
  expiresAt: number;
}

let cachedPayPalSetup: VerifiedPayPalSetup | null = null;
let payPalSetupError: string | null = null;

async function resolvePayPalSetup(forceRefresh = false): Promise<VerifiedPayPalSetup | null> {
  if (!forceRefresh && cachedPayPalSetup && Date.now() < cachedPayPalSetup.expiresAt - 60000) {
    return cachedPayPalSetup;
  }

  const rawA = (process.env.PAYPAL_CLIENT_ID || '').trim();
  const rawB = (process.env.PAYPAL_CLIENT_SECRET || '').trim();

  if (!rawA || !rawB) {
    payPalSetupError = 'PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET is missing in environment variables.';
    return null;
  }

  if (rawA === rawB) {
    payPalSetupError = 'PAYPAL_CLIENT_SECRET appears identical to PAYPAL_CLIENT_ID. PayPal Client Secret must be your secret key from developer.paypal.com, not the client ID.';
    return null;
  }

  // Candidate credential pairs:
  // Pair 1: Normal (A is Client ID, B is Secret)
  // Pair 2: Swapped (B is Client ID, A is Secret) - accommodates when user pasted Client ID into Secret and vice-versa
  const candidatePairs = [
    { clientId: rawA, clientSecret: rawB, swapped: false },
    { clientId: rawB, clientSecret: rawA, swapped: true },
  ];

  // Preferred environment if explicitly configured; defaults to testing live first then sandbox
  const explicitEnv = (process.env.PAYPAL_MODE || process.env.PAYPAL_ENVIRONMENT || '').toLowerCase();
  const envsToTest: ('live' | 'sandbox')[] =
    explicitEnv === 'sandbox'
      ? ['sandbox', 'live']
      : explicitEnv === 'live' || explicitEnv === 'production'
      ? ['live', 'sandbox']
      : ['live', 'sandbox'];

  for (const env of envsToTest) {
    const baseUrl = env === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
    const webUrl = env === 'live' ? 'https://www.paypal.com' : 'https://www.sandbox.paypal.com';

    for (const pair of candidatePairs) {
      try {
        const auth = Buffer.from(`${pair.clientId}:${pair.clientSecret}`).toString('base64');
        const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
          method: 'POST',
          headers: {
            'Authorization': `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: 'grant_type=client_credentials',
        });

        if (res.ok) {
          const data = await res.json();
          if (data.access_token) {
            cachedPayPalSetup = {
              clientId: pair.clientId,
              clientSecret: pair.clientSecret,
              environment: env,
              baseUrl,
              webUrl,
              token: data.access_token,
              expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
            };
            payPalSetupError = null;
            if (pair.swapped) {
              console.log(`[PayPal] Successfully auto-detected and aligned swapped credentials in ${env.toUpperCase()} environment.`);
            } else {
              console.log(`[PayPal] Successfully authenticated with PayPal in ${env.toUpperCase()} environment.`);
            }
            return cachedPayPalSetup;
          }
        }
      } catch (_err: any) {
        // Continue testing other combinations
      }
    }
  }

  payPalSetupError = 'PayPal OAuth rejected credentials. Verify your Client ID and Secret in developer.paypal.com.';
  return null;
}

function getPayPalEnvironment(): 'sandbox' | 'live' {
  if (cachedPayPalSetup) {
    return cachedPayPalSetup.environment;
  }
  const mode = (process.env.PAYPAL_MODE || process.env.PAYPAL_ENVIRONMENT || '').toLowerCase();
  return (mode === 'live' || mode === 'production') ? 'live' : 'sandbox';
}

function getPayPalBaseUrl(): string {
  if (cachedPayPalSetup) {
    return cachedPayPalSetup.baseUrl;
  }
  return getPayPalEnvironment() === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

interface PayPalAuthResult {
  token: string | null;
  error?: string;
  statusCode?: number;
  environment?: 'live' | 'sandbox';
  clientId?: string;
}

async function getPayPalAuthDetails(): Promise<PayPalAuthResult> {
  const setup = await resolvePayPalSetup();
  if (setup && setup.token) {
    return { token: setup.token, environment: setup.environment, clientId: setup.clientId };
  }
  return { token: null, error: payPalSetupError || 'PayPal authentication failed. Check credentials in developer.paypal.com.' };
}

async function getPayPalAccessToken(): Promise<string | null> {
  const setup = await resolvePayPalSetup();
  return setup ? setup.token : null;
}

// In-memory cache for dynamically discovered/created PayPal plan IDs
let paypalProductIdCache: string | null = null;
const paypalPlanCache = new Map<'pro_monthly' | 'pro_yearly', string>();

async function getOrCreatePayPalPlan(planCode: 'pro_monthly' | 'pro_yearly'): Promise<string> {
  if (paypalPlanCache.has(planCode)) {
    return paypalPlanCache.get(planCode)!;
  }

  const setup = await resolvePayPalSetup();
  if (!setup || !setup.token) {
    throw new Error('Cannot resolve PayPal subscription plan without valid PayPal access token.');
  }

  const accessToken = setup.token;
  const baseUrl = setup.baseUrl;
  const isMonthly = planCode === 'pro_monthly';
  const targetPrice = isMonthly ? '2.99' : '29.99';
  const targetUnit = isMonthly ? 'MONTH' : 'YEAR';

  // Seed known pre-created plans on live environment for instant response
  if (setup.environment === 'live') {
    if (isMonthly) {
      paypalPlanCache.set('pro_monthly', 'P-73M4264782419510TNLS4VEA');
      return 'P-73M4264782419510TNLS4VEA';
    } else {
      paypalPlanCache.set('pro_yearly', 'P-7CF62019K50503139NLS4VEA');
      return 'P-7CF62019K50503139NLS4VEA';
    }
  }

  // 1. Ensure Catalog Product exists
  if (!paypalProductIdCache) {
    const prodListRes = await fetch(`${baseUrl}/v1/catalogs/products?page_size=20`, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    if (prodListRes.ok) {
      const prodData = await prodListRes.json();
      const existingProd = (prodData.products || []).find(
        (p: any) => p.name === 'Business Expense Tracker Pro'
      );
      if (existingProd) {
        paypalProductIdCache = existingProd.id;
      }
    }

    if (!paypalProductIdCache) {
      const createProdRes = await fetch(`${baseUrl}/v1/catalogs/products`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Business Expense Tracker Pro',
          description: 'Business Expense Tracker Pro Accounting SaaS',
          type: 'SERVICE',
          category: 'SOFTWARE',
        }),
      });
      if (createProdRes.ok) {
        const newProd = await createProdRes.json();
        paypalProductIdCache = newProd.id;
      } else {
        const err = await createProdRes.text();
        console.error('[PayPal] Failed to create product:', err);
        throw new Error('Failed to initialize PayPal product catalog.');
      }
    }
  }

  // 2. Ensure Billing Plan exists under Product
  if (paypalProductIdCache) {
    const planListRes = await fetch(`${baseUrl}/v1/billing/plans?product_id=${paypalProductIdCache}&page_size=20`, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    if (planListRes.ok) {
      const planData = await planListRes.json();
      const existingPlan = (planData.plans || []).find((p: any) => {
        if (p.status !== 'ACTIVE') return false;
        const cycle = p.billing_cycles?.[0];
        return (
          cycle?.frequency?.interval_unit === targetUnit &&
          cycle?.frequency?.interval_count === 1 &&
          cycle?.pricing_scheme?.fixed_price?.value === targetPrice
        );
      });
      if (existingPlan) {
        paypalPlanCache.set(planCode, existingPlan.id);
        return existingPlan.id;
      }
    }

    // 3. Create plan via PayPal API
    const createPlanRes = await fetch(`${baseUrl}/v1/billing/plans`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product_id: paypalProductIdCache,
        name: isMonthly ? 'International Pro Monthly' : 'International Pro Yearly',
        description: isMonthly ? 'Pro Monthly Subscription ($2.99/mo)' : 'Pro Yearly Subscription ($29.99/yr)',
        billing_cycles: [
          {
            frequency: {
              interval_unit: targetUnit,
              interval_count: 1,
            },
            tenure_type: 'REGULAR',
            sequence: 1,
            total_cycles: 0,
            pricing_scheme: {
              fixed_price: {
                value: targetPrice,
                currency_code: 'USD',
              },
            },
          },
        ],
        payment_preferences: {
          auto_bill_outstanding: true,
          setup_fee_failure_action: 'CONTINUE',
          payment_failure_threshold: 3,
        },
      }),
    });

    if (createPlanRes.ok) {
      const newPlan = await createPlanRes.json();
      paypalPlanCache.set(planCode, newPlan.id);
      return newPlan.id;
    } else {
      const err = await createPlanRes.text();
      console.error('[PayPal] Failed to create billing plan:', err);
      throw new Error('Failed to initialize PayPal billing plan.');
    }
  }

  throw new Error('Unable to create or retrieve PayPal subscription plan.');
}

// ==========================================
// 2. RAZORPAY CLIENT & AUTO-PLAN RESOLUTION
// ==========================================

const razorpayPlanCache = new Map<'pro_monthly' | 'pro_yearly', string>();

async function getOrCreateRazorpayPlan(planCode: 'pro_monthly' | 'pro_yearly'): Promise<string> {
  if (razorpayPlanCache.has(planCode)) {
    return razorpayPlanCache.get(planCode)!;
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return `plan_rzp_${planCode}`;
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const targetPeriod = planCode === 'pro_monthly' ? 'monthly' : 'yearly';
  const targetAmount = planCode === 'pro_monthly' ? 19900 : 199900; // in paise (₹199 = 19900, ₹1999 = 199900)

  try {
    // 1. Fetch existing plans from Razorpay
    const listRes = await fetch('https://api.razorpay.com/v1/plans?count=100', {
      headers: { 'Authorization': `Basic ${auth}` },
    });

    if (listRes.ok) {
      const listData = await listRes.json();
      const existing = (listData.items || []).find((p: any) =>
        p.period === targetPeriod &&
        p.interval === 1 &&
        p.item?.amount === targetAmount &&
        p.item?.currency === 'INR'
      );
      if (existing) {
        razorpayPlanCache.set(planCode, existing.id);
        return existing.id;
      }
    }

    // 2. Plan not found, create it on Razorpay via API
    const createRes = await fetch('https://api.razorpay.com/v1/plans', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        period: targetPeriod,
        interval: 1,
        item: {
          name: planCode === 'pro_monthly' ? 'India Pro Monthly' : 'India Pro Yearly',
          amount: targetAmount,
          currency: 'INR',
          description: planCode === 'pro_monthly'
            ? 'Business Expense Tracker Pro Monthly (₹199/mo)'
            : 'Business Expense Tracker Pro Yearly (₹1,999/yr)',
        },
      }),
    });

    if (createRes.ok) {
      const created = await createRes.json();
      razorpayPlanCache.set(planCode, created.id);
      return created.id;
    }
  } catch (err) {
    console.warn('[Razorpay] Plan auto-resolution error:', err);
  }

  return `plan_rzp_${planCode}`;
}

/**
 * Direct gateway lookup helper for PayPal or Razorpay subscriptions
 * so entitlement verification and recovery remain reliable across server restarts.
 */
async function fetchLiveSubscriptionFromProvider(
  subscriptionId: string,
  hintProvider?: 'razorpay' | 'paypal'
): Promise<{
  subscription: {
    subscriptionId: string;
    planCode: 'pro_monthly' | 'pro_yearly';
    billingCountry: string;
    currency: 'INR' | 'USD';
    amount: number;
    interval: 'month' | 'year';
    status: 'active' | 'cancelled' | 'expired';
    startDate: string;
    expiryDate: string;
    provider: 'razorpay' | 'paypal';
    signature: string;
    cancelAtPeriodEnd?: boolean;
  };
  providerStatus: string;
} | null> {
  const trimmedId = subscriptionId.trim();
  if (!trimmedId || isTestSubscriptionId(trimmedId)) return null;

  const tryPayPal =
    hintProvider === 'paypal' ||
    (!hintProvider && trimmedId.startsWith('I-'));
  const tryRazorpay =
    hintProvider === 'razorpay' ||
    (!hintProvider && trimmedId.startsWith('sub_'));

  if (tryPayPal && process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) {
    try {
      const accessToken = await getPayPalAccessToken();
      if (accessToken) {
        const ppRes = await fetch(`${getPayPalBaseUrl()}/v1/billing/subscriptions/${encodeURIComponent(trimmedId)}`, {
          headers: { 'Authorization': `Bearer ${accessToken}` },
        });
        if (ppRes.ok) {
          const ppData = await ppRes.json();
          const isActive = ppData.status === 'ACTIVE' || ppData.status === 'APPROVED';
          const isYearly =
            ppData.plan_id === 'P-7CF62019K50503139NLS4VEA' ||
            ppData.plan_id === paypalPlanCache.get('pro_yearly');
          const planCode: 'pro_monthly' | 'pro_yearly' = isYearly ? 'pro_yearly' : 'pro_monthly';
          const fallbackExpiry = new Date();
          fallbackExpiry.setDate(fallbackExpiry.getDate() + (isYearly ? 365 : 30));
          const expiryDate = ppData.billing_info?.next_billing_time
            ? new Date(ppData.billing_info.next_billing_time).toISOString().split('T')[0]
            : fallbackExpiry.toISOString().split('T')[0];
          const startDate = ppData.start_time
            ? new Date(ppData.start_time).toISOString().split('T')[0]
            : new Date().toISOString().split('T')[0];
          const status: 'active' | 'cancelled' | 'expired' = isActive
            ? 'active'
            : ppData.status === 'CANCELLED'
            ? 'cancelled'
            : 'expired';

          const record = {
            subscriptionId: trimmedId,
            planCode,
            billingCountry: 'INTL',
            currency: 'USD' as const,
            amount: isYearly ? 29.99 : 2.99,
            interval: (isYearly ? 'year' : 'month') as 'month' | 'year',
            status,
            startDate,
            expiryDate,
            provider: 'paypal' as const,
            cancelAtPeriodEnd: ppData.status === 'CANCELLED',
            signature: signEntitlement(trimmedId, planCode, expiryDate, status),
          };
          activeSubscriptionsStore.set(trimmedId, record);
          return { subscription: record, providerStatus: ppData.status };
        }
      }
    } catch (err) {
      console.warn('[PayPal] Live lookup error:', err);
    }
  }

  if (tryRazorpay && process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    try {
      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const rzpRes = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(trimmedId)}`, {
        headers: { 'Authorization': `Basic ${auth}` },
      });
      if (rzpRes.ok) {
        const rzpData = await rzpRes.json();
        const isActive = rzpData.status === 'active' || rzpData.status === 'authenticated';
        const isYearly =
          rzpData.plan_id === razorpayPlanCache.get('pro_yearly') ||
          rzpData.total_count === 5;
        const planCode: 'pro_monthly' | 'pro_yearly' = isYearly ? 'pro_yearly' : 'pro_monthly';
        const fallbackExpiry = new Date();
        fallbackExpiry.setDate(fallbackExpiry.getDate() + (isYearly ? 365 : 30));
        const expiryDate = rzpData.current_end
          ? new Date(rzpData.current_end * 1000).toISOString().split('T')[0]
          : fallbackExpiry.toISOString().split('T')[0];
        const startDate = rzpData.start_at
          ? new Date(rzpData.start_at * 1000).toISOString().split('T')[0]
          : new Date().toISOString().split('T')[0];
        const status: 'active' | 'cancelled' | 'expired' = isActive
          ? 'active'
          : rzpData.status === 'cancelled'
          ? 'cancelled'
          : 'expired';

        const record = {
          subscriptionId: trimmedId,
          planCode,
          billingCountry: 'IN',
          currency: 'INR' as const,
          amount: isYearly ? 1999 : 199,
          interval: (isYearly ? 'year' : 'month') as 'month' | 'year',
          status,
          startDate,
          expiryDate,
          provider: 'razorpay' as const,
          cancelAtPeriodEnd: rzpData.status === 'cancelled' || Boolean(rzpData.ended_at),
          signature: signEntitlement(trimmedId, planCode, expiryDate, status),
        };
        activeSubscriptionsStore.set(trimmedId, record);
        return { subscription: record, providerStatus: rzpData.status };
      }
    } catch (err) {
      console.warn('[Razorpay] Live lookup error:', err);
    }
  }

  return null;
}

// ==========================================
// 3. BILLING API ENDPOINTS (NO WEBHOOKS)
// ==========================================

/**
 * GET /api/billing/config
 * Exposes payment gateway availability and public keys only (never secrets).
 */
app.get('/api/billing/config', async (_req: Request, res: Response) => {
  const hasRazorpay = !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
  const hasPayPal = !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
  
  const auth = await getPayPalAuthDetails();
  const payPalEnv = auth.environment || getPayPalEnvironment();
  const isLive = payPalEnv === 'live';

  let payPalAuthStatus: 'connected' | 'auth_failed' | 'not_configured' = 'not_configured';
  let payPalErrorMessage: string | undefined = undefined;

  if (hasPayPal) {
    if (auth.token) {
      payPalAuthStatus = 'connected';
    } else {
      payPalAuthStatus = 'auth_failed';
      payPalErrorMessage = isProd
        ? 'PayPal billing is temporarily unavailable.'
        : (auth.error || 'PayPal authentication failed. Verify credentials in developer.paypal.com.');
    }
  }

  res.json({
    status: 'ok',
    environment: isProd ? 'production' : 'development',
    providers: {
      razorpay: {
        enabled: hasRazorpay,
        isSandbox: !hasRazorpay,
        keyId: process.env.RAZORPAY_KEY_ID || undefined,
      },
      paypal: {
        enabled: hasPayPal && payPalAuthStatus === 'connected',
        mode: payPalEnv,
        isSandbox: !isLive,
        clientId: auth.clientId || process.env.PAYPAL_CLIENT_ID || undefined,
        authStatus: payPalAuthStatus,
        errorMessage: payPalErrorMessage,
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

/**
 * POST /api/billing/create-checkout-session
 * Server-side validated checkout session creation.
 * Strict pricing mapping:
 * - India: Razorpay (₹199 / ₹1,999)
 * - Outside India: PayPal ($2.99 / $29.99)
 */
app.post('/api/billing/create-checkout-session', async (req: Request, res: Response) => {
  try {
    const { planCode, billingCountry, customerEmail, customerName } = req.body;

    if (!planCode || (planCode !== 'pro_monthly' && planCode !== 'pro_yearly')) {
      res.status(400).json({ error: 'Invalid plan selected. Only pro_monthly and pro_yearly are supported.' });
      return;
    }

    const sanitizedEmail =
      typeof customerEmail === 'string' &&
      customerEmail.trim().includes('@') &&
      !customerEmail.trim().endsWith('.local')
        ? customerEmail.trim().slice(0, 120)
        : undefined;
    const sanitizedName =
      typeof customerName === 'string' && customerName.trim().length > 0
        ? customerName.trim().slice(0, 100)
        : undefined;

    const isIndia = String(billingCountry).toUpperCase() === 'IN' || String(billingCountry).toUpperCase() === 'INDIA';

    let amount: number;
    let currency: 'INR' | 'USD';
    let interval: 'month' | 'year';
    let provider: 'razorpay' | 'paypal';

    if (isIndia) {
      provider = 'razorpay';
      currency = 'INR';
      if (planCode === 'pro_monthly') {
        amount = 199;
        interval = 'month';
      } else {
        amount = 1999;
        interval = 'year';
      }
    } else {
      provider = 'paypal';
      currency = 'USD';
      if (planCode === 'pro_monthly') {
        amount = 2.99;
        interval = 'month';
      } else {
        amount = 29.99;
        interval = 'year';
      }
    }

    const sessionId = `sess_${provider}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    // Cryptographic token to verify session data integrity on completion
    const token = crypto
      .createHmac('sha256', SERVER_INTEGRITY_SECRET)
      .update(`${sessionId}|${planCode}|${isIndia ? 'IN' : 'INTL'}|${amount}|${currency}`)
      .digest('hex');

    // ===================================
    // RAZORPAY (India Customers Only)
    // ===================================
    if (isIndia) {
      const hasRazorpayKeys = !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
      if (!hasRazorpayKeys) {
        res.status(503).json({
          error: isProd
            ? 'Razorpay checkout is currently unavailable. Please try again later.'
            : 'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.',
          code: 'RAZORPAY_NOT_CONFIGURED',
        });
        return;
      }

      const planId = await getOrCreateRazorpayPlan(planCode);
      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const rzpNotes: Record<string, string> = {
        app: 'Business Expense Tracker',
      };
      if (sanitizedEmail) {
        rzpNotes.customerEmail = sanitizedEmail;
      }

      const rzpRes = await fetch('https://api.razorpay.com/v1/subscriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan_id: planId,
          total_count: interval === 'month' ? 12 : 5,
          quantity: 1,
          customer_notify: 1,
          notes: rzpNotes,
        }),
      });

      if (!rzpRes.ok) {
        const errText = await rzpRes.text();
        console.error('[Razorpay] Subscription creation failed:', rzpRes.status, errText);
        res.status(502).json({
          error: 'Could not initialize Razorpay subscription checkout. Please try again.',
          code: 'RAZORPAY_API_ERROR',
        });
        return;
      }

      const rzpData = await rzpRes.json();
      res.json({
        success: true,
        sessionId,
        provider: 'razorpay',
        isSandbox: false,
        amount,
        currency,
        planCode,
        billingCountry: 'IN',
        interval,
        subscriptionId: rzpData.id,
        keyId: process.env.RAZORPAY_KEY_ID,
        token,
      });
      return;
    }

    // ===================================
    // PAYPAL (International Customers)
    // ===================================
    const hasPayPalKeys = !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
    const authDetails = await getPayPalAuthDetails();

    // Never allow dev test mode fallback in production builds
    if (!hasPayPalKeys || !authDetails.token) {
      if (isProd) {
        res.status(503).json({
          error: 'PayPal checkout is currently unavailable. Please try again later.',
          code: 'PAYPAL_NOT_CONFIGURED',
        });
        return;
      }

      res.json({
        success: true,
        sessionId,
        provider: 'paypal',
        mode: 'sandbox',
        isSandbox: true,
        isDevTestMode: true,
        amount,
        currency: 'USD',
        planCode,
        billingCountry: 'INTL',
        interval,
        subscriptionId: `sub_dev_ppl_${Date.now()}`,
        token,
        diagnostic: authDetails.error || 'PayPal credentials not yet configured.',
      });
      return;
    }

    const accessToken = authDetails.token;
    const isLive = authDetails.environment === 'live';
    const payPalMode = authDetails.environment || getPayPalEnvironment();

    let planId: string;
    try {
      planId = await getOrCreatePayPalPlan(planCode);
    } catch (planErr: any) {
      console.error('[PayPal] Plan initialization failed:', planErr.message);
      res.status(502).json({
        error: 'Could not initialize PayPal subscription plan. Please try again.',
        code: 'PAYPAL_PLAN_ERROR',
      });
      return;
    }

    // Determine public app origin for return and cancel redirects
    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}` || 'http://localhost:3000';

    const subscriberPayload: Record<string, any> = {};
    if (sanitizedName) {
      subscriberPayload.name = { given_name: sanitizedName };
    }
    if (sanitizedEmail) {
      subscriberPayload.email_address = sanitizedEmail;
    }

    const paypalRes = await fetch(`${getPayPalBaseUrl()}/v1/billing/subscriptions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        plan_id: planId,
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
          return_url: `${appUrl}/?session_id=${sessionId}&plan=${planCode}&billing=success`,
          cancel_url: `${appUrl}/?session_id=${sessionId}&billing=cancelled`,
        },
      }),
    });

    if (!paypalRes.ok) {
      const errText = await paypalRes.text();
      console.error('[PayPal] Subscription creation failed:', paypalRes.status, errText);
      res.status(502).json({
        error: 'PayPal could not create the subscription session. Please try again.',
        code: 'PAYPAL_SUBSCRIPTION_CREATE_ERROR',
      });
      return;
    }

    const ppData = await paypalRes.json();
    const approveLink = ppData.links?.find((l: any) => l.rel === 'approve')?.href;

    res.json({
      success: true,
      sessionId,
      provider: 'paypal',
      mode: payPalMode,
      isSandbox: !isLive,
      isDevTestMode: false,
      amount,
      currency,
      planCode,
      billingCountry: 'INTL',
      interval,
      subscriptionId: ppData.id,
      planId,
      clientId: authDetails.clientId || process.env.PAYPAL_CLIENT_ID,
      checkoutUrl: approveLink,
      token,
    });
  } catch (error: any) {
    console.error('Error creating checkout session:', error);
    res.status(500).json({ error: 'Internal server error creating checkout session.' });
  }
});

/**
 * POST /api/billing/verify-payment
 * Cryptographically verifies subscription payment before granting Pro entitlement.
 * Enforces replay protection, signature verification, and provider API status checking.
 */
app.post('/api/billing/verify-payment', async (req: Request, res: Response) => {
  try {
    const {
      sessionId,
      planCode,
      billingCountry,
      provider,
      token,
      razorpay_payment_id,
      razorpay_subscription_id,
      razorpay_signature,
      paypal_subscription_id,
      paypal_order_id,
    } = req.body;

    if (!sessionId || !planCode || (planCode !== 'pro_monthly' && planCode !== 'pro_yearly')) {
      res.status(400).json({ error: 'Missing or invalid session or plan verification parameters.' });
      return;
    }

    const isIndia = String(billingCountry).toUpperCase() === 'IN' || String(billingCountry).toUpperCase() === 'INDIA';
    const expectedCurrency: 'INR' | 'USD' = isIndia ? 'INR' : 'USD';
    const expectedAmount = isIndia ? (planCode === 'pro_monthly' ? 199 : 1999) : (planCode === 'pro_monthly' ? 2.99 : 29.99);
    const expectedInterval: 'month' | 'year' = planCode === 'pro_monthly' ? 'month' : 'year';

    // 1. Replay attack protection
    const uniquePaymentKey = razorpay_payment_id || paypal_subscription_id || paypal_order_id || sessionId;
    if (processedPaymentIds.has(uniquePaymentKey)) {
      res.status(400).json({ error: 'This payment transaction has already been processed and verified.' });
      return;
    }

    let calculatedExpiryDate: Date | null = null;

    // 2. Razorpay Signature Verification & Direct Server Status Query (Live Mode)
    if (provider === 'razorpay') {
      if (!process.env.RAZORPAY_KEY_SECRET || !razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature) {
        res.status(400).json({ error: 'Missing required Razorpay payment signature parameters.' });
        return;
      }

      const generatedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(`${razorpay_payment_id}|${razorpay_subscription_id}`)
        .digest('hex');

      const sigA = Buffer.from(generatedSignature, 'utf8');
      const sigB = Buffer.from(String(razorpay_signature), 'utf8');
      if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
        res.status(400).json({ error: 'Invalid Razorpay payment signature. Payment cannot be verified.' });
        return;
      }

      // Check status directly with Razorpay API (no webhooks needed)
      if (process.env.RAZORPAY_KEY_ID) {
        const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
        const rzpStatusRes = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(razorpay_subscription_id)}`, {
          headers: { 'Authorization': `Basic ${auth}` },
        });

        if (rzpStatusRes.ok) {
          const rzpSub = await rzpStatusRes.json();
          if (['cancelled', 'halted', 'expired', 'completed'].includes(String(rzpSub.status || '').toLowerCase())) {
            res.status(400).json({ error: `Razorpay subscription is not active (status: ${rzpSub.status}).` });
            return;
          }
          if (rzpSub.current_end) {
            calculatedExpiryDate = new Date(rzpSub.current_end * 1000);
          }
        }
      }
    }
    // 3. Genuine PayPal Subscription Status Verification via PayPal REST API
    else if (provider === 'paypal') {
      if (!paypal_subscription_id) {
        res.status(400).json({ error: 'Missing PayPal subscription ID for server-side verification.' });
        return;
      }

      // Development test mode is strictly forbidden in production
      if (isTestSubscriptionId(paypal_subscription_id)) {
        if (isProd) {
          res.status(403).json({ error: 'Test subscriptions are disabled in production.' });
          return;
        }
        if (!token) {
          res.status(400).json({ error: 'Missing security token for development verification.' });
          return;
        }
        const expectedToken = crypto
          .createHmac('sha256', SERVER_INTEGRITY_SECRET)
          .update(`${sessionId}|${planCode}|INTL|${expectedAmount}|${expectedCurrency}`)
          .digest('hex');
        if (token !== expectedToken) {
          res.status(400).json({ error: 'Security token mismatch. Tampered parameters detected.' });
          return;
        }
      } else {
        // Genuine PayPal REST API Verification
        const accessToken = await getPayPalAccessToken();
        if (!accessToken) {
          res.status(503).json({
            error: 'Unable to connect to PayPal to verify subscription status. Please try again.',
            code: 'PAYPAL_AUTH_FAILED',
          });
          return;
        }

        const paypalRes = await fetch(`${getPayPalBaseUrl()}/v1/billing/subscriptions/${encodeURIComponent(paypal_subscription_id)}`, {
          headers: { 'Authorization': `Bearer ${accessToken}` },
        });

        if (!paypalRes.ok) {
          const errText = await paypalRes.text();
          console.error('[PayPal] Verification rejected:', paypalRes.status, errText);
          res.status(400).json({
            error: 'PayPal could not verify this subscription. Please confirm approval and try again.',
            code: 'PAYPAL_VERIFICATION_REJECTED',
          });
          return;
        }

        const ppSub = await paypalRes.json();

        if (ppSub.status === 'APPROVAL_PENDING') {
          res.status(400).json({
            error: 'This PayPal subscription is currently pending approval. Please approve the subscription on the PayPal authorization page.',
            status: 'APPROVAL_PENDING',
          });
          return;
        }

        if (['SUSPENDED', 'CANCELLED', 'EXPIRED'].includes(ppSub.status)) {
          res.status(400).json({
            error: `Subscription cannot be activated because its PayPal status is ${ppSub.status}.`,
            status: ppSub.status,
          });
          return;
        }

        const validStatuses = ['ACTIVE', 'APPROVED'];
        if (!validStatuses.includes(ppSub.status)) {
          res.status(400).json({
            error: `PayPal subscription status is not active (Status: ${ppSub.status}).`,
            status: ppSub.status,
          });
          return;
        }

        if (ppSub.billing_info?.next_billing_time) {
          calculatedExpiryDate = new Date(ppSub.billing_info.next_billing_time);
        }
      }
    } else {
      res.status(400).json({ error: 'Unsupported payment provider for verification.' });
      return;
    }

    // Mark as processed to prevent replay
    processedPaymentIds.add(uniquePaymentKey);

    // Calculate fallback expiry dates if provider did not return next_billing_time
    const startDate = new Date();
    if (!calculatedExpiryDate || isNaN(calculatedExpiryDate.getTime())) {
      calculatedExpiryDate = new Date(startDate);
      if (expectedInterval === 'month') {
        calculatedExpiryDate.setDate(calculatedExpiryDate.getDate() + 30);
      } else {
        calculatedExpiryDate.setDate(calculatedExpiryDate.getDate() + 365);
      }
    }

    const subId = razorpay_subscription_id || paypal_subscription_id || `sub_${provider}_${Date.now()}`;
    const startDateYmd = startDate.toISOString().split('T')[0];
    const expiryDateYmd = calculatedExpiryDate.toISOString().split('T')[0];

    // Canonical cryptographic proof of entitlement from the server
    const entitlementSignature = signEntitlement(subId, planCode, expiryDateYmd, 'active');

    const subscription = {
      subscriptionId: subId,
      planCode: planCode as 'pro_monthly' | 'pro_yearly',
      billingCountry: isIndia ? 'IN' : 'INTL',
      currency: expectedCurrency,
      amount: expectedAmount,
      interval: expectedInterval,
      status: 'active' as const,
      startDate: startDateYmd,
      expiryDate: expiryDateYmd,
      provider: (provider || 'sandbox') as 'razorpay' | 'paypal' | 'sandbox',
      signature: entitlementSignature,
    };

    activeSubscriptionsStore.set(subId, subscription);

    res.json({
      success: true,
      subscription,
    });
  } catch (error: any) {
    console.error('Error verifying payment:', error);
    res.status(500).json({ error: 'Server error while verifying payment.' });
  }
});

/**
 * POST /api/billing/check-subscription-status
 * Webhook-free status verification on demand:
 * Directly contacts Razorpay or PayPal REST API to check current subscription standing,
 * even if the server restarted and in-memory cache was cleared.
 */
app.post('/api/billing/check-subscription-status', async (req: Request, res: Response) => {
  const { subscriptionId, provider } = req.body;
  if (!subscriptionId || typeof subscriptionId !== 'string') {
    res.status(400).json({ error: 'Missing subscriptionId' });
    return;
  }

  const trimmedId = subscriptionId.trim();

  if (isProd && isTestSubscriptionId(trimmedId)) {
    res.status(403).json({ error: 'Test subscriptions are not valid in production.', status: 'expired' });
    return;
  }

  const existing = activeSubscriptionsStore.get(trimmedId);
  const hintProvider =
    provider === 'paypal' || provider === 'razorpay'
      ? provider
      : existing?.provider === 'paypal' || existing?.provider === 'razorpay'
      ? existing.provider
      : undefined;

  // Query live payment provider directly first when applicable
  const liveLookup = await fetchLiveSubscriptionFromProvider(trimmedId, hintProvider);
  if (liveLookup) {
    res.json({
      success: true,
      subscription: liveLookup.subscription,
      providerStatus: liveLookup.providerStatus,
    });
    return;
  }

  // Return cached state (for development sandbox/test records or if provider API temporarily unreachable)
  if (existing) {
    res.json({ success: true, subscription: existing });
    return;
  }

  res.status(404).json({ error: 'Subscription not found in active records.', status: 'expired' });
});

/**
 * POST /api/billing/dev-set-plan
 * Development-only test mechanism allowing verification of both Free and Pro states.
 * Strictly blocked in production environments.
 */
app.post('/api/billing/dev-set-plan', (req: Request, res: Response) => {
  if (isProd) {
    res.status(403).json({ error: 'Development test endpoints are disabled in production.' });
    return;
  }

  const { plan, country } = req.body;
  const isIndia = country === 'IN' || country === 'India';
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

  const isYearly = targetPlan === 'PRO_YEARLY';
  const planCode: 'pro_monthly' | 'pro_yearly' = isYearly ? 'pro_yearly' : 'pro_monthly';
  const subId = `sub_test_${planCode}_${Date.now()}`;
  const amount = isIndia ? (isYearly ? 1999 : 199) : (isYearly ? 29.99 : 2.99);
  const currency: 'INR' | 'USD' = isIndia ? 'INR' : 'USD';
  const interval: 'month' | 'year' = isYearly ? 'year' : 'month';

  const startDate = new Date();
  const expiryDate = new Date();
  expiryDate.setDate(expiryDate.getDate() + (isYearly ? 365 : 30));
  const startDateYmd = startDate.toISOString().split('T')[0];
  const expiryDateYmd = expiryDate.toISOString().split('T')[0];

  const signature = signEntitlement(subId, planCode, expiryDateYmd, 'active');

  const subscription = {
    subscriptionId: subId,
    planCode,
    billingCountry: isIndia ? 'IN' : 'INTL',
    currency,
    amount,
    interval,
    status: 'active' as const,
    startDate: startDateYmd,
    expiryDate: expiryDateYmd,
    provider: 'sandbox' as const,
    signature,
  };

  activeSubscriptionsStore.set(subId, subscription);

  res.json({
    success: true,
    plan: planCode,
    status: 'active',
    subscription,
    message: `Activated ${isYearly ? 'Pro Yearly' : 'Pro Monthly'} (Development Test Mode)`,
  });
});

/**
 * POST /api/billing/cancel-subscription
 * Cancels recurring billing at the end of the paid period via Razorpay or PayPal.
 */
app.post('/api/billing/cancel-subscription', async (req: Request, res: Response) => {
  const { subscriptionId, provider } = req.body;
  if (!subscriptionId || typeof subscriptionId !== 'string') {
    res.status(400).json({ error: 'Missing subscriptionId' });
    return;
  }

  const trimmedId = subscriptionId.trim();
  const existing = activeSubscriptionsStore.get(trimmedId);
  const resolvedProvider =
    existing?.provider ||
    (provider === 'paypal' || provider === 'razorpay' ? provider : undefined) ||
    (trimmedId.startsWith('I-') ? 'paypal' : trimmedId.startsWith('sub_') && !isTestSubscriptionId(trimmedId) ? 'razorpay' : 'sandbox');

  let providerCancelled = false;

  if (resolvedProvider === 'paypal' && process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) {
    try {
      const accessToken = await getPayPalAccessToken();
      if (accessToken) {
        const ppRes = await fetch(`${getPayPalBaseUrl()}/v1/billing/subscriptions/${encodeURIComponent(trimmedId)}/cancel`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ reason: 'Customer requested cancellation at period end.' }),
        });
        providerCancelled = ppRes.ok || ppRes.status === 204;
      }
    } catch (err) {
      console.warn('[PayPal] Failed to notify PayPal of cancellation:', err);
    }
  } else if (resolvedProvider === 'razorpay' && process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    try {
      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const rzpRes = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(trimmedId)}/cancel`, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cancel_at_cycle_end: 1 }),
      });
      providerCancelled = rzpRes.ok;
    } catch (err) {
      console.warn('[Razorpay] Failed to notify Razorpay of cancellation:', err);
    }
  }

  if (existing) {
    existing.cancelAtPeriodEnd = true;
    activeSubscriptionsStore.set(trimmedId, existing);
    res.json({
      success: true,
      cancelAtPeriodEnd: true,
      expiryDate: existing.expiryDate,
      providerCancelled,
      message: 'Subscription renewal has been cancelled. Pro features remain active until the end of your current billing cycle.',
    });
    return;
  }

  if (providerCancelled) {
    res.json({
      success: true,
      cancelAtPeriodEnd: true,
      providerCancelled: true,
      message: 'Subscription renewal has been cancelled with your payment provider.',
    });
    return;
  }

  res.status(404).json({
    error: 'Could not locate or cancel this subscription with the payment provider. You can also manage or cancel your subscription directly in your Razorpay or PayPal account.',
  });
});

/**
 * POST /api/billing/recover-subscription
 * Allows users to restore their verified entitlement using their Subscription ID.
 * Queries Razorpay or PayPal directly if not found in server memory.
 */
app.post('/api/billing/recover-subscription', async (req: Request, res: Response) => {
  const { identifier } = req.body;
  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    res.status(400).json({ error: 'Please enter a valid Subscription ID (e.g., Razorpay sub_... or PayPal I-...).' });
    return;
  }

  const trimmed = identifier.trim();

  if (isProd && isTestSubscriptionId(trimmed)) {
    res.status(403).json({ error: 'Test subscription IDs cannot be restored in production.' });
    return;
  }

  // 1. Check direct live provider lookup for Razorpay / PayPal Subscription IDs
  if (trimmed.startsWith('I-') || (trimmed.startsWith('sub_') && !isTestSubscriptionId(trimmed))) {
    const liveLookup = await fetchLiveSubscriptionFromProvider(trimmed);
    if (liveLookup && liveLookup.subscription.status === 'active') {
      res.json({ success: true, subscription: liveLookup.subscription });
      return;
    }
  }

  // 2. Check active in-memory cache by exact Subscription ID
  const sub = activeSubscriptionsStore.get(trimmed);
  if (sub && sub.status === 'active') {
    res.json({ success: true, subscription: sub });
    return;
  }

  // In development only, allow email lookup in local test cache
  if (!isProd && trimmed.includes('@')) {
    for (const item of activeSubscriptionsStore.values()) {
      if (item.customerEmail && item.customerEmail.toLowerCase() === trimmed.toLowerCase() && item.status === 'active') {
        res.json({ success: true, subscription: item });
        return;
      }
    }
  }

  res.status(404).json({ error: 'No active subscription was found for this Subscription ID. Please verify the ID from your Razorpay or PayPal receipt.' });
});

// ==========================================
// 4. STANDALONE PUBLIC LEGAL PAGES & SPA SERVING
// ==========================================

app.get(['/privacy-policy', '/privacy-policy/', '/privacy-policy.html', '/privacy', '/privacy/'], (_req: Request, res: Response) => {
  const staticPath = isProd
    ? path.resolve(__dirname, 'dist', 'privacy-policy.html')
    : path.resolve(__dirname, 'public', 'privacy-policy.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.sendFile(staticPath);
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Business Expense Tracker] Server listening on http://0.0.0.0:${PORT} (${isProd ? 'Production' : 'Development'})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});

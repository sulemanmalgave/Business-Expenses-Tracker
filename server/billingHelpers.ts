import crypto from 'crypto';
import type {
  BillingCurrency,
  BillingInterval,
  BillingPlanCode,
  SubscriptionStatus,
} from './billingDb';

export const AUTHORITATIVE_PRICING: Record<
  'IN' | 'INTL',
  Record<BillingPlanCode, { amount: number; amountMinor: number; currency: BillingCurrency; interval: BillingInterval; provider: 'razorpay' | 'paypal' }>
> = {
  IN: {
    pro_monthly: { amount: 199, amountMinor: 19900, currency: 'INR', interval: 'month', provider: 'razorpay' },
    pro_yearly: { amount: 1999, amountMinor: 199900, currency: 'INR', interval: 'year', provider: 'razorpay' },
  },
  INTL: {
    pro_monthly: { amount: 2.99, amountMinor: 299, currency: 'USD', interval: 'month', provider: 'paypal' },
    pro_yearly: { amount: 29.99, amountMinor: 2999, currency: 'USD', interval: 'year', provider: 'paypal' },
  },
};

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyRazorpaySignature(
  paymentId: string,
  subscriptionId: string,
  signature: string,
  secret: string
): boolean {
  if (!paymentId || !subscriptionId || !signature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
  return timingSafeHexEqual(expected, signature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string,
  webhookSecret: string
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return timingSafeHexEqual(expected, signatureHeader.trim());
}

export function signEntitlementToken(
  secret: string,
  subscriptionId: string,
  planCode: string,
  expiryDateYmd: string,
  status: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${subscriptionId}|${planCode}|${expiryDateYmd}|${status}`)
    .digest('hex');
}

export function signCheckoutToken(
  secret: string,
  sessionId: string,
  planCode: BillingPlanCode,
  region: 'IN' | 'INTL',
  amount: number,
  currency: BillingCurrency,
  userId: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${sessionId}|${planCode}|${region}|${amount}|${currency}|${userId}`)
    .digest('hex');
}

export function isTestSubscriptionId(subId?: string | null): boolean {
  if (!subId) return false;
  return (
    subId.startsWith('sub_dev_') ||
    subId.startsWith('sub_test_') ||
    subId.startsWith('sub_offline_test_')
  );
}

export function normalizeRegion(billingCountry?: string): 'IN' | 'INTL' {
  const val = String(billingCountry || '').trim().toUpperCase();
  return val === 'IN' || val === 'INDIA' ? 'IN' : 'INTL';
}

export function sanitizeUserId(raw?: unknown): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().slice(0, 80);
    if (/^[a-zA-Z0-9_-]{8,80}$/.test(cleaned)) {
      return cleaned;
    }
  }
  return 'anon_workspace';
}

export function mapRazorpayStatus(status: string): SubscriptionStatus {
  switch (String(status || '').toLowerCase()) {
    case 'active':
      return 'active';
    case 'authenticated':
    case 'created':
    case 'pending':
      return 'pending';
    case 'halted':
      return 'payment_failed';
    case 'paused':
      return 'suspended';
    case 'cancelled':
      return 'cancelled';
    case 'completed':
    case 'expired':
      return 'expired';
    default:
      return 'pending';
  }
}

export function mapPayPalStatus(status: string): SubscriptionStatus {
  switch (String(status || '').toUpperCase()) {
    case 'ACTIVE':
      return 'active';
    case 'APPROVED':
    case 'APPROVAL_PENDING':
      return 'pending';
    case 'SUSPENDED':
      return 'suspended';
    case 'CANCELLED':
      return 'cancelled';
    case 'EXPIRED':
      return 'expired';
    default:
      return 'pending';
  }
}

export function verifyRazorpayPlanMatches(
  planData: any,
  expectedPlanCode: BillingPlanCode
): boolean {
  if (!planData || !planData.item) return false;
  const spec = AUTHORITATIVE_PRICING.IN[expectedPlanCode];
  const expectedPeriod = spec.interval === 'year' ? 'yearly' : 'monthly';
  return (
    String(planData.period || '').toLowerCase() === expectedPeriod &&
    Number(planData.interval) === 1 &&
    Number(planData.item.amount) === spec.amountMinor &&
    String(planData.item.currency || '').toUpperCase() === 'INR'
  );
}

export function verifyPayPalPlanMatches(
  planData: any,
  expectedPlanCode: BillingPlanCode
): boolean {
  if (!planData || !Array.isArray(planData.billing_cycles)) return false;
  const spec = AUTHORITATIVE_PRICING.INTL[expectedPlanCode];
  const expectedUnit = spec.interval === 'year' ? 'YEAR' : 'MONTH';
  const expectedValue = spec.amount.toFixed(2);
  const regularCycle =
    planData.billing_cycles.find((c: any) => c.tenure_type === 'REGULAR') ||
    planData.billing_cycles[0];
  if (!regularCycle) return false;
  const price = regularCycle.pricing_scheme?.fixed_price;
  return (
    String(regularCycle.frequency?.interval_unit || '').toUpperCase() === expectedUnit &&
    Number(regularCycle.frequency?.interval_count) === 1 &&
    price &&
    Number(price.value).toFixed(2) === expectedValue &&
    String(price.currency_code || '').toUpperCase() === 'USD'
  );
}

export function inferPlanCodeFromRazorpayPlan(planData: any): BillingPlanCode | null {
  if (verifyRazorpayPlanMatches(planData, 'pro_yearly')) return 'pro_yearly';
  if (verifyRazorpayPlanMatches(planData, 'pro_monthly')) return 'pro_monthly';
  return null;
}

export function inferPlanCodeFromPayPalPlan(planData: any): BillingPlanCode | null {
  if (verifyPayPalPlanMatches(planData, 'pro_yearly')) return 'pro_yearly';
  if (verifyPayPalPlanMatches(planData, 'pro_monthly')) return 'pro_monthly';
  return null;
}

export function validateEnvironmentConfig(env: NodeJS.ProcessEnv = process.env): {
  isProd: boolean;
  hasIntegritySecret: boolean;
  razorpayConfigured: boolean;
  razorpayIsTestKey: boolean;
  razorpayWebhookConfigured: boolean;
  paypalConfigured: boolean;
  paypalMode: 'live' | 'sandbox';
  paypalWebhookConfigured: boolean;
  issues: string[];
} {
  const isProd = env.NODE_ENV === 'production';
  const issues: string[] = [];

  const integritySecret = (env.SERVER_INTEGRITY_SECRET || '').trim();
  const hasIntegritySecret = integritySecret.length >= 32;
  if (isProd && !hasIntegritySecret) {
    issues.push('SERVER_INTEGRITY_SECRET must be set to at least 32 characters in production.');
  }

  const rzpKey = (env.RAZORPAY_KEY_ID || '').trim();
  const rzpSecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const rzpWebhook = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const razorpayConfigured = Boolean(rzpKey && rzpSecret);
  const razorpayIsTestKey = rzpKey.startsWith('rzp_test_');
  if (razorpayConfigured && isProd && razorpayIsTestKey) {
    issues.push('RAZORPAY_KEY_ID uses a test key (rzp_test_*) in production; live key (rzp_live_*) is required.');
  }
  if (razorpayConfigured && isProd && !rzpWebhook) {
    issues.push('RAZORPAY_WEBHOOK_SECRET is missing; Razorpay webhooks will return 503 until configured.');
  }

  const ppId = (env.PAYPAL_CLIENT_ID || '').trim();
  const ppSecret = (env.PAYPAL_CLIENT_SECRET || '').trim();
  const ppWebhookId = (env.PAYPAL_WEBHOOK_ID || '').trim();
  const explicitMode = (env.PAYPAL_MODE || env.PAYPAL_ENVIRONMENT || '').trim().toLowerCase();
  const paypalMode: 'live' | 'sandbox' =
    explicitMode === 'live' || explicitMode === 'production'
      ? 'live'
      : explicitMode === 'sandbox'
      ? 'sandbox'
      : isProd
      ? 'live'
      : 'sandbox';
  const paypalConfigured = Boolean(ppId && ppSecret && ppId !== ppSecret);
  if (ppId && ppSecret && ppId === ppSecret) {
    issues.push('PAYPAL_CLIENT_SECRET must not match PAYPAL_CLIENT_ID.');
  }
  if (isProd && explicitMode === 'sandbox') {
    issues.push('PAYPAL_MODE cannot be sandbox in production.');
  }
  if (paypalConfigured && isProd && !ppWebhookId) {
    issues.push('PAYPAL_WEBHOOK_ID is missing; PayPal webhooks will return 503 until configured.');
  }

  return {
    isProd,
    hasIntegritySecret,
    razorpayConfigured: razorpayConfigured && !(isProd && razorpayIsTestKey),
    razorpayIsTestKey,
    razorpayWebhookConfigured: Boolean(rzpWebhook),
    paypalConfigured: paypalConfigured && !(isProd && explicitMode === 'sandbox'),
    paypalMode,
    paypalWebhookConfigured: Boolean(ppWebhookId),
    issues,
  };
}

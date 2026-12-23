/**
 * Production Readiness, Billing DB, Webhook, Auth & Security Regression Tests
 * Run via: npm test (or npx tsx tests/productionAuditTests.ts)
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { openBillingDatabase } from '../server/billingDb';
import {
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
  verifyRazorpayPlanMatches,
  verifyPayPalPlanMatches,
  mapRazorpayStatus,
  mapPayPalStatus,
  validateEnvironmentConfig,
  signCheckoutToken,
  signEntitlementToken,
} from '../server/billingHelpers';
import { createApp } from '../server';
import {
  isFeatureAllowed,
  isSubscriptionActive,
  parseExpiryTimestampMs,
  sanitizeRestoredProfile,
} from '../src/utils/subscriptionService';
import { roundMoney, isValidCalendarDate, validateTransaction, calculateFinancials } from '../src/utils/financeCalculations';
import { getClientFinancialSummary } from '../src/utils/clientUtils';
import { advanceDueDate } from '../src/utils/recurringService';
import { neutralizeCsvFormula, parseCSVData, DEFAULT_PROFILE } from '../src/utils/financeUtils';
import { escapeHtml } from '../src/utils/statementGenerator';
import type { Client, Transaction, UserProfile } from '../src/types';

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function assert(condition: boolean, testName: string, details?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ PASS: ${testName}`);
  } else {
    failedTests++;
    console.error(`  ✗ FAIL: ${testName}${details ? ` -> ${details}` : ''}`);
  }
}

// Install minimal in-memory localStorage & sessionStorage mocks for authService tests
function installStorageMocks() {
  const mkStore = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
    };
  };
  const g = globalThis as any;
  g.localStorage = mkStore();
  g.sessionStorage = mkStore();
  if (typeof g.window === 'undefined') {
    g.window = { localStorage: g.localStorage, sessionStorage: g.sessionStorage };
  } else {
    g.window.localStorage = g.localStorage;
    g.window.sessionStorage = g.sessionStorage;
  }
}

async function run() {
  console.log('\n========================================');
  console.log('RUNNING PRODUCTION AUDIT & SECURITY TESTS');
  console.log('========================================\n');

  // -------------------------------------------------------
  // Suite A: Persistent SQLite Billing Database
  // -------------------------------------------------------
  console.log('[Suite A: Persistent SQLite Billing DB]');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bet-billing-test-'));
  const tmpDbPath = path.join(tmpDir, 'billing.sqlite');
  const tmpBackupPath = path.join(tmpDir, 'backup.sqlite');

  const billingDb = openBillingDatabase(tmpDbPath);
  try {
    assert(billingDb.getSchemaVersion() >= 1, 'Applies initial SQLite schema migration');

    billingDb.upsertCheckoutSession({
      sessionId: 'sess_1',
      userId: 'ws_user_alpha_001',
      planCode: 'pro_monthly',
      billingCountry: 'IN',
      provider: 'razorpay',
      providerPlanId: 'plan_rzp_m',
      providerSubscriptionId: 'sub_real_001',
      currency: 'INR',
      amount: 199,
      interval: 'month',
      status: 'created',
      hmacToken: 'tok_abc',
    });
    const loadedSess = billingDb.getCheckoutSession('sess_1');
    assert(loadedSess?.planCode === 'pro_monthly' && loadedSess.amount === 199, 'Persists and retrieves checkout session');

    const baseSub = {
      subscriptionId: 'sub_real_001',
      userId: 'ws_user_alpha_001',
      planCode: 'pro_monthly' as const,
      billingCountry: 'IN',
      currency: 'INR' as const,
      amount: 199,
      interval: 'month' as const,
      status: 'active' as const,
      provider: 'razorpay' as const,
      providerPlanId: 'plan_rzp_m',
      providerPayerId: 'cust_001',
      customerEmail: 'alice@example.com',
      startDate: '2026-12-01',
      expiryDate: '2027-01-01',
      cancelAtPeriodEnd: false,
      lastVerifiedAt: new Date().toISOString(),
      lastPaymentId: 'rzp:pay_001',
      signature: 'sig_001',
    };

    const firstClaim = billingDb.claimPaymentAndSaveSubscription({
      paymentKey: 'rzp:pay_001',
      paymentAmount: 199,
      paymentCurrency: 'INR',
      paymentStatus: 'captured',
      subscription: baseSub,
      auditEventType: 'payment_verified',
    });
    assert(firstClaim.claimed === true && !firstClaim.conflict, 'First payment claim inserts subscription atomically');

    const retryClaim = billingDb.claimPaymentAndSaveSubscription({
      paymentKey: 'rzp:pay_001',
      paymentAmount: 199,
      paymentCurrency: 'INR',
      paymentStatus: 'captured',
      subscription: baseSub,
      auditEventType: 'payment_verified_retry',
    });
    assert(retryClaim.claimed === false && !retryClaim.conflict, 'Same payment + same subscription is idempotent retry');

    const hijackClaim = billingDb.claimPaymentAndSaveSubscription({
      paymentKey: 'rzp:pay_001',
      paymentAmount: 199,
      paymentCurrency: 'INR',
      paymentStatus: 'captured',
      subscription: {
        ...baseSub,
        subscriptionId: 'sub_attacker_999',
        userId: 'ws_attacker_002',
      },
      auditEventType: 'payment_replay_attempt',
    });
    assert(hijackClaim.conflict === true, 'Replaying payment ID on different subscription reports conflict');
    assert(billingDb.getSubscriptionById('sub_attacker_999') === null, 'Conflict replay does NOT create attacker subscription');
    assert(billingDb.getSubscriptionById('sub_real_001')?.userId === 'ws_user_alpha_001', 'Original subscriber remains intact after replay conflict');

    assert(billingDb.recordWebhookEventIfNew('evt_1', 'razorpay', 'subscription.charged', 'hash1') === true, 'Records new webhook event');
    assert(billingDb.recordWebhookEventIfNew('evt_1', 'razorpay', 'subscription.charged', 'hash1') === false, 'Deduplicates repeated webhook event ID');
    billingDb.markWebhookEventProcessed('evt_1', 'processed');

    const auditEntries = billingDb.getAuditLogForSubscription('sub_real_001');
    assert(auditEntries.length >= 1, 'Writes subscription audit log entries');

    const backupFile = billingDb.backupTo(tmpBackupPath);
    assert(fs.existsSync(backupFile) && fs.statSync(backupFile).size > 0, 'VACUUM INTO creates readable backup file');

    const reopenedBackup = openBillingDatabase(tmpBackupPath);
    try {
      const backupSub = reopenedBackup.getSubscriptionById('sub_real_001');
      assert(backupSub?.planCode === 'pro_monthly' && backupSub.amount === 199, 'Backup DB preserves exact subscription records');
    } finally {
      reopenedBackup.close();
    }
  } finally {
    billingDb.close();
  }

  // Reopen file DB to confirm durability across restarts
  const reopenedDb = openBillingDatabase(tmpDbPath);
  try {
    assert(reopenedDb.getSubscriptionById('sub_real_001')?.status === 'active', 'Subscription persists after SQLite close & reopen');
  } finally {
    reopenedDb.close();
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // -------------------------------------------------------
  // Suite B: Billing Helpers & Environment Validation
  // -------------------------------------------------------
  console.log('\n[Suite B: Billing Helpers & Env Validation]');
  const rzpSecret = 'test_rzp_secret_key_for_unit_tests';
  const validSig = crypto.createHmac('sha256', rzpSecret).update('pay_123|sub_456').digest('hex');
  assert(verifyRazorpaySignature('pay_123', 'sub_456', validSig, rzpSecret) === true, 'Accepts valid Razorpay payment HMAC');
  assert(verifyRazorpaySignature('pay_123', 'sub_456', 'deadbeef', rzpSecret) === false, 'Rejects invalid Razorpay payment HMAC');
  assert(verifyRazorpaySignature('pay_123', 'sub_789', validSig, rzpSecret) === false, 'Rejects HMAC mismatched subscription ID');

  const rawWebhookBody = Buffer.from(JSON.stringify({ event: 'subscription.charged', id: 'evt_test' }));
  const whSecret = 'test_wh_secret';
  const validWhSig = crypto.createHmac('sha256', whSecret).update(rawWebhookBody).digest('hex');
  assert(verifyRazorpayWebhookSignature(rawWebhookBody, validWhSig, whSecret) === true, 'Accepts valid Razorpay webhook HMAC');
  assert(verifyRazorpayWebhookSignature(Buffer.from('tampered'), validWhSig, whSecret) === false, 'Rejects tampered Razorpay webhook body');

  assert(
    verifyRazorpayPlanMatches({ period: 'monthly', interval: 1, item: { amount: 19900, currency: 'INR' } }, 'pro_monthly') === true,
    'Matches Razorpay Pro Monthly ₹199 INR plan'
  );
  assert(
    verifyRazorpayPlanMatches({ period: 'yearly', interval: 1, item: { amount: 199900, currency: 'INR' } }, 'pro_yearly') === true,
    'Matches Razorpay Pro Yearly ₹1,999 INR plan'
  );
  assert(
    verifyRazorpayPlanMatches({ period: 'monthly', interval: 1, item: { amount: 100, currency: 'INR' } }, 'pro_monthly') === false,
    'Rejects Razorpay plan with wrong INR amount'
  );
  assert(
    verifyRazorpayPlanMatches({ period: 'monthly', interval: 1, item: { amount: 19900, currency: 'USD' } }, 'pro_monthly') === false,
    'Rejects Razorpay plan with wrong currency'
  );

  assert(
    verifyPayPalPlanMatches(
      { billing_cycles: [{ tenure_type: 'REGULAR', frequency: { interval_unit: 'MONTH', interval_count: 1 }, pricing_scheme: { fixed_price: { value: '2.99', currency_code: 'USD' } } }] },
      'pro_monthly'
    ) === true,
    'Matches PayPal Pro Monthly $2.99 USD plan'
  );
  assert(
    verifyPayPalPlanMatches(
      { billing_cycles: [{ tenure_type: 'REGULAR', frequency: { interval_unit: 'YEAR', interval_count: 1 }, pricing_scheme: { fixed_price: { value: '29.99', currency_code: 'USD' } } }] },
      'pro_yearly'
    ) === true,
    'Matches PayPal Pro Yearly $29.99 USD plan'
  );
  assert(
    verifyPayPalPlanMatches(
      { billing_cycles: [{ tenure_type: 'REGULAR', frequency: { interval_unit: 'MONTH', interval_count: 1 }, pricing_scheme: { fixed_price: { value: '0.99', currency_code: 'USD' } } }] },
      'pro_monthly'
    ) === false,
    'Rejects PayPal plan with wrong USD amount'
  );

  assert(mapRazorpayStatus('halted') === 'payment_failed', 'Maps Razorpay halted -> payment_failed');
  assert(mapRazorpayStatus('paused') === 'suspended', 'Maps Razorpay paused -> suspended');
  assert(mapRazorpayStatus('cancelled') === 'cancelled', 'Maps Razorpay cancelled -> cancelled');
  assert(mapRazorpayStatus('completed') === 'expired', 'Maps Razorpay completed -> expired');
  assert(mapRazorpayStatus('created') === 'pending', 'Maps Razorpay created -> pending');
  assert(mapPayPalStatus('ACTIVE') === 'active', 'Maps PayPal ACTIVE -> active');
  assert(mapPayPalStatus('SUSPENDED') === 'suspended', 'Maps PayPal SUSPENDED -> suspended');
  assert(mapPayPalStatus('CANCELLED') === 'cancelled', 'Maps PayPal CANCELLED -> cancelled');
  assert(mapPayPalStatus('EXPIRED') === 'expired', 'Maps PayPal EXPIRED -> expired');
  assert(mapPayPalStatus('APPROVAL_PENDING') === 'pending', 'Maps PayPal APPROVAL_PENDING -> pending');

  const badProdEnv = validateEnvironmentConfig({
    NODE_ENV: 'production',
    SERVER_INTEGRITY_SECRET: 'too_short',
    RAZORPAY_KEY_ID: 'rzp_test_123',
    RAZORPAY_KEY_SECRET: 'abc',
    PAYPAL_CLIENT_ID: 'pp_id',
    PAYPAL_CLIENT_SECRET: 'pp_secret',
    PAYPAL_MODE: 'sandbox',
  } as NodeJS.ProcessEnv);
  assert(badProdEnv.issues.length >= 4, 'Flags short secret, rzp_test_*, PAYPAL_MODE=sandbox, and missing webhooks in production');

  // -------------------------------------------------------
  // Suite C: HTTP Integration Tests (createApp(':memory:')) with Mocked Provider Fetch
  // -------------------------------------------------------
  console.log('\n[Suite C: HTTP Server Integration Tests (Mocked Providers)]');
  const prevEnv = {
    SERVER_INTEGRITY_SECRET: process.env.SERVER_INTEGRITY_SECRET,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
  };
  const testIntegritySecret = 'unit_test_integrity_secret_at_least_32_characters_long';
  process.env.SERVER_INTEGRITY_SECRET = testIntegritySecret;
  process.env.RAZORPAY_KEY_ID = 'rzp_live_mockid';
  process.env.RAZORPAY_KEY_SECRET = rzpSecret;
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  delete process.env.PAYPAL_WEBHOOK_ID;
  delete process.env.PAYPAL_CLIENT_ID;
  delete process.env.PAYPAL_CLIENT_SECRET;

  const originalFetch = globalThis.fetch;
  const { app, billingDb: memDb } = createApp(':memory:');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  let mockedPlanAmountMinor = 19900;
  let mockedPaymentAmountMinor = 19900;
  let mockNetworkFailure = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    // Pass local test server calls through to real fetch
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    if (mockNetworkFailure) {
      throw new Error('Simulated provider network outage');
    }
    if (url.includes('api.razorpay.com/v1/subscriptions/sub_live_ok')) {
      return new Response(JSON.stringify({
        id: 'sub_live_ok',
        status: 'active',
        plan_id: 'plan_rzp_monthly_ok',
        customer_id: 'cust_live_1',
        start_at: Math.floor(Date.now() / 1000),
        current_end: Math.floor((Date.now() + 30 * 86400 * 1000) / 1000),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('api.razorpay.com/v1/plans/plan_rzp_monthly_ok')) {
      return new Response(JSON.stringify({
        id: 'plan_rzp_monthly_ok',
        period: 'monthly',
        interval: 1,
        item: { amount: mockedPlanAmountMinor, currency: 'INR' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('api.razorpay.com/v1/payments/pay_live_ok')) {
      return new Response(JSON.stringify({
        id: 'pay_live_ok',
        amount: mockedPaymentAmountMinor,
        currency: 'INR',
        status: 'captured',
        email: 'buyer@example.com',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'unexpected mocked URL ' + url }), { status: 404 });
  }) as typeof fetch;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    assert(
      healthRes.status === 200 && healthJson.database?.engine === 'sqlite' && healthJson.database?.schemaVersion >= 1,
      'GET /api/health returns 200 with DB schema version'
    );

    const configRes = await fetch(`${baseUrl}/api/billing/config`);
    const configText = await configRes.text();
    assert(
      configRes.status === 200 &&
      !configText.includes(rzpSecret) &&
      !configText.includes(testIntegritySecret) &&
      !configText.toLowerCase().includes('stripe'),
      'GET /api/billing/config exposes no secrets or Stripe references'
    );

    const unknownApiRes = await fetch(`${baseUrl}/api/does-not-exist`);
    const unknownContentType = unknownApiRes.headers.get('content-type') || '';
    assert(unknownApiRes.status === 404 && unknownContentType.includes('application/json'), 'Unknown /api/* returns JSON 404');

    const devRes = await fetch(`${baseUrl}/api/billing/dev-set-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'PRO_YEARLY', country: 'IN' }),
    });
    assert(devRes.status === 403, 'POST /api/billing/dev-set-plan fails closed with 403');

    // Privacy policy served standalone without login
    const ppRes = await fetch(`${baseUrl}/privacy-policy`);
    const ppText = await ppRes.text();
    assert(
      ppRes.status === 200 && ppText.includes('Version 2.1') && ppText.includes('SQLite'),
      'GET /privacy-policy returns 200 HTML with updated v2.1 SQLite disclosure'
    );

    // Webhooks fail closed with 503 when secrets unset
    const rzpWhUnset = await fetch(`${baseUrl}/api/webhooks/razorpay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(rzpWhUnset.status === 503, 'Razorpay webhook returns 503 when RAZORPAY_WEBHOOK_SECRET unset');
    const ppWhUnset = await fetch(`${baseUrl}/api/webhooks/paypal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(ppWhUnset.status === 503, 'PayPal webhook returns 503 when PAYPAL_WEBHOOK_ID unset');

    // Reject fake synthetic test subscription ID
    const fakeSubRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_fake',
        planCode: 'pro_monthly',
        billingCountry: 'IN',
        provider: 'razorpay',
        razorpay_payment_id: 'pay_1',
        razorpay_subscription_id: 'sub_test_fake',
        razorpay_signature: 'sig',
      }),
    });
    assert(fakeSubRes.status === 403, 'verify-payment rejects sub_test_* synthetic IDs');

    // Reject bad Razorpay signature
    const badSigRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_bad_sig',
        planCode: 'pro_monthly',
        billingCountry: 'IN',
        provider: 'razorpay',
        razorpay_payment_id: 'pay_live_ok',
        razorpay_subscription_id: 'sub_live_ok',
        razorpay_signature: '0000',
      }),
    });
    assert(badSigRes.status === 400, 'verify-payment rejects invalid Razorpay HMAC signature');

    // Create valid checkout session & test plan amount mismatch rejection
    const liveSig = crypto.createHmac('sha256', rzpSecret).update('pay_live_ok|sub_live_ok').digest('hex');
    const tok = signCheckoutToken(testIntegritySecret, 'sess_ok', 'pro_monthly', 'IN', 199, 'INR', 'ws_user_123456');
    memDb.upsertCheckoutSession({
      sessionId: 'sess_ok',
      userId: 'ws_user_123456',
      planCode: 'pro_monthly',
      billingCountry: 'IN',
      provider: 'razorpay',
      providerPlanId: 'plan_rzp_monthly_ok',
      providerSubscriptionId: 'sub_live_ok',
      currency: 'INR',
      amount: 199,
      interval: 'month',
      status: 'created',
      hmacToken: tok,
    });

    mockedPaymentAmountMinor = 100; // tamper payment amount
    const mismatchRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_ok',
        planCode: 'pro_monthly',
        billingCountry: 'IN',
        provider: 'razorpay',
        userId: 'ws_user_123456',
        token: tok,
        razorpay_payment_id: 'pay_live_ok',
        razorpay_subscription_id: 'sub_live_ok',
        razorpay_signature: liveSig,
      }),
    });
    assert(mismatchRes.status === 400, 'verify-payment rejects mismatched payment amount from Razorpay API');

    // Now return exact ₹199 (19900 paise)
    mockedPaymentAmountMinor = 19900;
    const okVerifyRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_ok',
        planCode: 'pro_monthly',
        billingCountry: 'IN',
        provider: 'razorpay',
        userId: 'ws_user_123456',
        token: tok,
        razorpay_payment_id: 'pay_live_ok',
        razorpay_subscription_id: 'sub_live_ok',
        razorpay_signature: liveSig,
      }),
    });
    const okVerifyJson = await okVerifyRes.json();
    assert(
      okVerifyRes.status === 200 && okVerifyJson.success === true && okVerifyJson.subscription?.status === 'active',
      'verify-payment activates subscription after strict signature + API + amount verification'
    );

    // Replay same payment ID on another subscription -> 409
    const replaySig = crypto.createHmac('sha256', rzpSecret).update('pay_live_ok|sub_live_other').digest('hex');
    const savedFetchForReplay = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('sub_live_other')) {
        return new Response(JSON.stringify({
          id: 'sub_live_other',
          status: 'active',
          plan_id: 'plan_rzp_monthly_ok',
          start_at: Math.floor(Date.now() / 1000),
          current_end: Math.floor((Date.now() + 30 * 86400 * 1000) / 1000),
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return savedFetchForReplay(input, init);
    }) as typeof fetch;
    const replayRes = await fetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_other',
        planCode: 'pro_monthly',
        billingCountry: 'IN',
        provider: 'razorpay',
        userId: 'ws_attacker_99999',
        razorpay_payment_id: 'pay_live_ok',
        razorpay_subscription_id: 'sub_live_other',
        razorpay_signature: replaySig,
      }),
    });
    globalThis.fetch = savedFetchForReplay;
    assert(replayRes.status === 409, 'verify-payment rejects replayed payment ID on another subscription with HTTP 409');

    // Ownership check on cancel-subscription
    const badCancelRes = await fetch(`${baseUrl}/api/billing/cancel-subscription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: 'sub_live_ok', provider: 'razorpay', signature: 'forged_sig' }),
    });
    assert(badCancelRes.status === 403, 'cancel-subscription rejects unauthorized cancellation without valid signature');

    // Uncertain provider response on status check (never falsely downgrades!)
    mockNetworkFailure = true;
    const uncertainRes = await fetch(`${baseUrl}/api/billing/check-subscription-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: 'sub_live_ok', provider: 'razorpay' }),
    });
    const uncertainJson = await uncertainRes.json();
    assert(
      uncertainRes.status === 503 && uncertainJson.uncertain === true,
      'check-subscription-status returns HTTP 503 with uncertain:true on provider outage'
    );
    mockNetworkFailure = false;

    // Signed Razorpay webhook + deduplication
    process.env.RAZORPAY_WEBHOOK_SECRET = whSecret;
    const whPayload = JSON.stringify({
      event: 'subscription.halted',
      payload: { subscription: { entity: { id: 'sub_live_ok' } } },
    });
    const whSig = crypto.createHmac('sha256', whSecret).update(whPayload).digest('hex');

    const badWhRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'wrong', 'x-razorpay-event-id': 'evt_rzp_bad' },
      body: whPayload,
    });
    assert(badWhRes.status === 400, 'Razorpay webhook rejects invalid signature');

    const whOkRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': 'evt_rzp_1' },
      body: whPayload,
    });
    assert(whOkRes.status === 200, 'Razorpay webhook accepts valid signature');
    assert(memDb.getSubscriptionById('sub_live_ok')?.status === 'payment_failed', 'Razorpay subscription.halted updates DB status to payment_failed');

    const whDupRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': 'evt_rzp_1' },
      body: whPayload,
    });
    const whDupJson = await whDupRes.json();
    assert(whDupJson.status === 'duplicate_ignored', 'Razorpay webhook ignores duplicate event ID idempotently');

    // Verify helper signature matches server entitlement token
    const subRecord = memDb.getSubscriptionById('sub_live_ok')!;
    const expectedEntSig = signEntitlementToken(testIntegritySecret, subRecord.subscriptionId, subRecord.planCode, subRecord.expiryDate, subRecord.status);
    assert(subRecord.signature === expectedEntSig, 'Webhook status update re-signs entitlement token accurately');
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    memDb.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // -------------------------------------------------------
  // Suite D: App Lock Entitlement & Subscription Edge Cases
  // -------------------------------------------------------
  console.log('\n[Suite D: App Lock Entitlements & Status Edge Cases]');
  const freeProf: UserProfile = { ...DEFAULT_PROFILE, subscriptionPlan: 'free', subscriptionStatus: 'expired' };
  const activeProProf: UserProfile = {
    ...DEFAULT_PROFILE,
    subscriptionPlan: 'pro_monthly',
    subscriptionStatus: 'active',
    subscriptionExpiry: '2099-12-31',
    subscriptionProvider: 'razorpay',
    subscriptionId: 'sub_real_abc',
    workspaceUserId: 'ws_owner_123456',
    appLockEnabled: true,
  };
  assert(isFeatureAllowed(freeProf, 'app_lock').allowed === false, 'app_lock requires active Pro plan');
  assert(isFeatureAllowed(activeProProf, 'app_lock').allowed === true, 'Active Pro allows app_lock');
  assert(isFeatureAllowed(freeProf, 'multiple_businesses').allowed === false, 'multiple_businesses denied for Free without explicit count');

  for (const status of ['payment_failed', 'past_due', 'suspended', 'refunded', 'pending', 'expired'] as const) {
    const p: UserProfile = { ...activeProProf, subscriptionStatus: status };
    assert(isSubscriptionActive(p, true) === false, `Status '${status}' is NOT active Pro`);
    assert(isFeatureAllowed(p, 'app_lock').allowed === false, `Status '${status}' disables Pro App Lock (never locks out data)`);
    assert(isFeatureAllowed(p, 'csv_export').allowed === true, `Status '${status}' keeps CSV export free`);
    assert(isFeatureAllowed(p, 'backup_restore').allowed === true, `Status '${status}' keeps backup/restore free`);
  }

  const endOfDayMs = parseExpiryTimestampMs('2026-12-31');
  assert(endOfDayMs === Date.parse('2026-12-31T23:59:59.999Z'), 'YYYY-MM-DD expiry resolves to end-of-day UTC');

  const sanitizedKeepSec = sanitizeRestoredProfile({ ...freeProf, workspaceUserId: 'ws_spoofed', appLockEnabled: false }, activeProProf);
  assert(sanitizedKeepSec.workspaceUserId === 'ws_owner_123456', 'Backup restore preserves workspaceUserId');
  assert(sanitizedKeepSec.appLockEnabled === true, 'Backup restore preserves appLockEnabled preference');

  // -------------------------------------------------------
  // Suite E: Auth PBKDF2, Legacy Migration & Lockout
  // -------------------------------------------------------
  console.log('\n[Suite E: Auth PBKDF2, Legacy Upgrade & Lockout]');
  installStorageMocks();
  const { setupCredentials, verifyPinDetailed, saveAuthRecord, getAuthRecord, computeHash } = await import('../src/utils/authService');

  const setupOk = await setupCredentials('Owner', '482913', 'City?', 'Pune');
  assert(setupOk.success === true, 'setupCredentials initializes PBKDF2 PIN');
  const savedAuth = getAuthRecord();
  assert(Boolean(savedAuth && savedAuth.hashVersion === 'pbkdf2-v1' && savedAuth.pinHash.length >= 64), 'Stores salted PBKDF2-SHA256 PIN hash');

  const overwriteBlocked = await setupCredentials('Attacker', '000000', 'Q?', 'A');
  assert(overwriteBlocked.success === false, 'Refuses to overwrite existing configured PIN without allowOverwrite');

  const unlockOk = await verifyPinDetailed('482913');
  assert(unlockOk.valid === true, 'Verifies correct PBKDF2 PIN');

  // Trigger lockout after 5 wrong attempts
  for (let i = 0; i < 5; i++) {
    await verifyPinDetailed('111111');
  }
  const lockedOut = await verifyPinDetailed('482913');
  assert(
    lockedOut.valid === false && Boolean(lockedOut.lockedOut && lockedOut.retryAfterSeconds && lockedOut.retryAfterSeconds > 0),
    'Enforces exponential lockout backoff after 5 wrong PINs'
  );

  // Test legacy SHA-256 backward compatibility & auto-upgrade
  localStorage.clear();
  const legacySalt = 'legacysalt123456';
  const legacyPinHash = await computeHash('654321', legacySalt);
  saveAuthRecord({
    userName: 'Legacy User',
    salt: legacySalt,
    pinHash: legacyPinHash,
    securityQuestion: 'Pet?',
    securityAnswerHash: await computeHash('bruno', legacySalt),
    isConfigured: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const legacyVerify = await verifyPinDetailed('654321');
  assert(legacyVerify.valid === true, 'Accepts legacy SHA-256 PIN record');
  assert(getAuthRecord()?.hashVersion === 'pbkdf2-v1', 'Transparently upgrades legacy SHA-256 PIN hash to PBKDF2');

  const utf8Hash = await computeHash('₹199 Café', 'salt');
  assert(/^[0-9a-f]{64}$/.test(utf8Hash), 'computeHash handles non-ASCII UTF-8 characters safely');

  // -------------------------------------------------------
  // Suite F: XSS, CSV Injection, Math, Date & Transfer Regressions
  // -------------------------------------------------------
  console.log('\n[Suite F: XSS, CSV Formula Neutralization, Math & Dates]');
  assert(
    escapeHtml('<script>alert("x&y")</script>') === '&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;',
    'escapeHtml neutralizes HTML/script injection payloads'
  );
  assert(neutralizeCsvFormula('=SUM(A1:A2)') === "'=SUM(A1:A2)", 'Neutralizes Excel = formula injection');
  assert(neutralizeCsvFormula('+1+2') === "'+1+2", 'Neutralizes Excel + formula injection');
  assert(neutralizeCsvFormula('-1+2') === "'-1+2", 'Neutralizes Excel - formula injection');
  assert(neutralizeCsvFormula('@cmd') === "'@cmd", 'Neutralizes Excel @ formula injection');
  assert(neutralizeCsvFormula('\tcmd') === "'\tcmd", 'Neutralizes leading tab formula injection');
  assert(neutralizeCsvFormula('\rcmd') === "'\rcmd", 'Neutralizes leading CR formula injection');

  const roundTripCsv = `Date,Description,Category,Type,Amount,Currency,ExchangeRate\n2026-05-01,"Acme, ""Inc.""\nMilestone 1",Client Services,Income,250.50,USD,83.5`;
  const parsedRoundTrip = parseCSVData(roundTripCsv);
  assert(parsedRoundTrip.length === 1, 'RFC 4180 CSV parses embedded newline inside quotes as single row');
  assert(parsedRoundTrip[0].description === 'Acme, "Inc."\nMilestone 1', 'RFC 4180 CSV preserves escaped quotes & newline');
  assert(parsedRoundTrip[0].currency === 'USD' && parsedRoundTrip[0].exchangeRate === 83.5, 'CSV import preserves Currency and ExchangeRate columns');

  assert(Object.is(roundMoney(-0), 0), 'roundMoney converts -0 to +0');
  assert(roundMoney(-14.505) === -14.51, 'roundMoney performs sign-aware half-up rounding (-14.505 -> -14.51)');
  assert(roundMoney(1000.005) === 1000.01, 'roundMoney avoids floating drift on 1000.005 -> 1000.01');

  assert(isValidCalendarDate('2026-02-31') === false, 'Rejects impossible calendar date 2026-02-31');
  assert(isValidCalendarDate('2026-02-29') === false, 'Rejects non-leap year 2026-02-29');
  assert(isValidCalendarDate('2024-02-29') === true, 'Accepts leap year 2024-02-29');

  assert(
    validateTransaction({ type: 'expense', amount: 10, date: '2026-02-31', category: 'Test', description: 'Bad Date' }).isValid === false,
    'validateTransaction rejects impossible calendar day'
  );
  assert(
    validateTransaction({ type: 'expense', amount: 10, date: '2026-05-01', category: 'Test', description: 'Bad FX', exchangeRate: Infinity }).isValid === false,
    'validateTransaction rejects Infinity exchangeRate'
  );

  assert(advanceDueDate('2026-01-31', 'monthly') === '2026-02-28', 'advanceDueDate clamps Jan 31 -> Feb 28 (non-leap)');
  assert(advanceDueDate('2024-01-31', 'monthly') === '2024-02-29', 'advanceDueDate clamps Jan 31 -> Feb 29 (leap year)');
  assert(advanceDueDate('2024-02-29', 'yearly') === '2025-02-28', 'advanceDueDate clamps Feb 29 -> Feb 28 next year');

  const client: Client = { id: 'c_iso', name: 'Iso Client', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const txsWithTransfer: Transaction[] = [
    { id: 't_i', type: 'income', amount: 1000, currency: 'INR', exchangeRate: 1, category: 'Client Services', date: '2026-06-01', description: 'Fee', clientId: 'c_iso', isRecurring: false, recurrencePeriod: 'none' },
    { id: 't_tr', type: 'expense', amount: 5000, currency: 'INR', exchangeRate: 1, category: 'Account Transfer', transferToAccount: 'Savings', isTransfer: true, date: '2026-06-02', description: 'Move', clientId: 'c_iso', isRecurring: false, recurrencePeriod: 'none' },
  ];
  const finRes = calculateFinancials(txsWithTransfer, 0);
  const clientRes = getClientFinancialSummary(client, txsWithTransfer);
  assert(finRes.totalExpenses === 0 && clientRes.totalExpenses === 0, 'Both financeCalculations and clientUtils exclude internal transfers consistently');

  // -------------------------------------------------------
  // Suite G: Subscription Audit Regression Tests (Razorpay + PayPal + DB + Webhooks)
  // -------------------------------------------------------
  console.log('\n[Suite G: Subscription Audit Regressions]');

  // 1. Status mapping safety (pre-payment states must NOT grant active Pro blindly)
  assert(mapRazorpayStatus('authenticated') === 'pending', "mapRazorpayStatus('authenticated') maps to 'pending' until payment verified");
  assert(mapPayPalStatus('APPROVED') === 'pending', "mapPayPalStatus('APPROVED') maps to 'pending' until payment verified");

  // 2. Malformed non-empty expiry string must NOT grant active Pro
  const malformedExpiryProf: UserProfile = {
    ...activeProProf,
    subscriptionExpiry: 'not-a-date',
  };
  assert(isSubscriptionActive(malformedExpiryProf, true) === false, 'isSubscriptionActive rejects malformed non-empty expiry string');

  // 3. Cross-user legacy payment replay & webhook retry semantics
  const gPrevEnv: Record<string, string | undefined> = {
    NODE_ENV: process.env.NODE_ENV,
    BILLING_INTEGRITY_SECRET: process.env.BILLING_INTEGRITY_SECRET,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    RAZORPAY_PLAN_MONTHLY_ID: process.env.RAZORPAY_PLAN_MONTHLY_ID,
    PAYPAL_MODE: process.env.PAYPAL_MODE,
    PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
    PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    PAYPAL_PLAN_MONTHLY_ID: process.env.PAYPAL_PLAN_MONTHLY_ID,
    PAYPAL_PLAN_YEARLY_ID: process.env.PAYPAL_PLAN_YEARLY_ID,
  };

  const gSecret = 'suite_g_integrity_secret_0123456789abcdef0123456789abcdef';
  const gRzpSecret = 'suite_g_rzp_secret_xyz';
  const gRzpWhSecret = 'suite_g_rzp_wh_secret';
  process.env.NODE_ENV = 'test';
  process.env.BILLING_INTEGRITY_SECRET = gSecret;
  process.env.RAZORPAY_KEY_ID = 'rzp_live_suiteg';
  process.env.RAZORPAY_KEY_SECRET = gRzpSecret;
  process.env.RAZORPAY_WEBHOOK_SECRET = gRzpWhSecret;
  process.env.PAYPAL_MODE = 'live';
  process.env.PAYPAL_CLIENT_ID = 'pp_client_suite_g_unique';
  process.env.PAYPAL_CLIENT_SECRET = 'pp_secret_suite_g';
  process.env.PAYPAL_WEBHOOK_ID = 'WH_SUITE_G_123';
  delete process.env.RAZORPAY_PLAN_MONTHLY_ID;
  delete process.env.PAYPAL_PLAN_MONTHLY_ID;
  delete process.env.PAYPAL_PLAN_YEARLY_ID;

  const { app: gApp, billingDb: gDb } = createApp(':memory:');
  const gServer = http.createServer(gApp);
  await new Promise<void>((resolve) => gServer.listen(0, '127.0.0.1', () => resolve()));
  const gAddr = gServer.address() as { port: number };
  const gBase = `http://127.0.0.1:${gAddr.port}`;
  const gOriginalFetch = globalThis.fetch;

  const gFutureDate = new Date(Date.now() + 45 * 86400 * 1000);
  const gFutureYmd = gFutureDate.toISOString().slice(0, 10);
  const gRenewedDate = new Date(Date.now() + 75 * 86400 * 1000);
  const gRenewedYmd = gRenewedDate.toISOString().slice(0, 10);
  const gPastYmd = '2020-01-15';

  // Legacy payment claim test (session_id = NULL)
  const legClaim = gDb.claimPaymentAndSaveSubscription({
    paymentKey: 'rzp:pay_legacy_1',
    paymentAmount: 199,
    paymentCurrency: 'INR',
    paymentStatus: 'verified',
    subscription: {
      subscriptionId: 'sub_legacy_owner',
      userId: 'ws_owner_alpha',
      planCode: 'pro_monthly',
      billingCountry: 'IN',
      currency: 'INR',
      amount: 199,
      interval: 'month',
      status: 'active',
      provider: 'razorpay',
      providerPlanId: 'plan_rzp_g_mo',
      providerPayerId: 'cust_alpha',
      customerEmail: 'alpha@example.com',
      startDate: '2026-01-01',
      expiryDate: gFutureYmd,
      cancelAtPeriodEnd: false,
      lastVerifiedAt: new Date().toISOString(),
      lastPaymentId: 'rzp:pay_legacy_1',
      signature: signEntitlementToken(gSecret, 'sub_legacy_owner', 'pro_monthly', gFutureYmd, 'active'),
    },
    auditEventType: 'payment_verified',
  });
  assert(legClaim.claimed === true, 'Legacy payment initially claimed by ws_owner_alpha');
  const crossUserLegacyRetry = gDb.claimPaymentAndSaveSubscription({
    paymentKey: 'rzp:pay_legacy_1',
    paymentAmount: 199,
    paymentCurrency: 'INR',
    paymentStatus: 'verified',
    subscription: {
      subscriptionId: 'sub_legacy_owner',
      userId: 'ws_attacker_beta',
      planCode: 'pro_monthly',
      billingCountry: 'IN',
      currency: 'INR',
      amount: 199,
      interval: 'month',
      status: 'active',
      provider: 'razorpay',
      providerPlanId: 'plan_rzp_g_mo',
      providerPayerId: 'cust_alpha',
      customerEmail: 'alpha@example.com',
      startDate: '2026-01-01',
      expiryDate: gFutureYmd,
      cancelAtPeriodEnd: false,
      lastVerifiedAt: new Date().toISOString(),
      lastPaymentId: 'rzp:pay_legacy_1',
      signature: 'fake',
    },
    auditEventType: 'payment_verified',
  });
  assert(
    crossUserLegacyRetry.claimed === false && crossUserLegacyRetry.conflict === true,
    'claimPaymentAndSaveSubscription rejects cross-user retry on legacy null-session row'
  );

  // Webhook event retry semantics
  assert(gDb.recordWebhookEventIfNew('evt_retry_1', 'paypal', 'PAYMENT.SALE.COMPLETED', 'hash_abc') === true, 'First webhook event accepted');
  gDb.markWebhookEventProcessed('evt_retry_1', 'failed', 'timeout');
  assert(gDb.recordWebhookEventIfNew('evt_retry_1', 'paypal', 'PAYMENT.SALE.COMPLETED', 'hash_diff') === false, 'Failed webhook retry with mismatched payload hash rejected');
  assert(gDb.recordWebhookEventIfNew('evt_retry_1', 'paypal', 'PAYMENT.SALE.COMPLETED', 'hash_abc') === true, 'Failed webhook retry with identical payload hash re-claimed');
  gDb.markWebhookEventProcessed('evt_retry_1', 'processed');
  assert(gDb.recordWebhookEventIfNew('evt_retry_1', 'paypal', 'PAYMENT.SALE.COMPLETED', 'hash_abc') === false, 'Processed webhook event ignored on duplicate retry');

  // Seed stale 'active' DB sub with past expiry to verify recover-subscription rejects it
  gDb.upsertSubscription({
    subscriptionId: 'sub_stale_active_past',
    userId: 'ws_stale_user',
    planCode: 'pro_monthly',
    billingCountry: 'IN',
    currency: 'INR',
    amount: 199,
    interval: 'month',
    status: 'active',
    provider: 'razorpay',
    providerPlanId: 'plan_rzp_g_mo',
    providerPayerId: null,
    customerEmail: null,
    startDate: '2019-12-15',
    expiryDate: gPastYmd,
    cancelAtPeriodEnd: false,
    lastVerifiedAt: new Date().toISOString(),
    lastPaymentId: null,
    signature: signEntitlementToken(gSecret, 'sub_stale_active_past', 'pro_monthly', gPastYmd, 'active'),
  }, 'seed_stale');

  // Seed pending PayPal sub with placeholder expiry '1970-01-01'
  gDb.upsertSubscription({
    subscriptionId: 'I-PLACEHOLDER1',
    userId: 'ws_pp_user_1',
    planCode: 'pro_monthly',
    billingCountry: 'INTL',
    currency: 'USD',
    amount: 2.99,
    interval: 'month',
    status: 'pending',
    provider: 'paypal',
    providerPlanId: 'P-73M4264782419510TNLS4VEA',
    providerPayerId: null,
    customerEmail: null,
    startDate: '2026-12-01',
    expiryDate: '1970-01-01',
    cancelAtPeriodEnd: false,
    lastVerifiedAt: new Date().toISOString(),
    lastPaymentId: null,
    signature: signEntitlementToken(gSecret, 'I-PLACEHOLDER1', 'pro_monthly', '1970-01-01', 'pending'),
  }, 'seed_placeholder');

  // Seed cancelled PayPal sub with valid period end (for reactivation & cancel tests)
  gDb.upsertSubscription({
    subscriptionId: 'I-RENEWABLE01',
    userId: 'ws_pp_user_1',
    planCode: 'pro_monthly',
    billingCountry: 'INTL',
    currency: 'USD',
    amount: 2.99,
    interval: 'month',
    status: 'cancelled',
    provider: 'paypal',
    providerPlanId: 'P-73M4264782419510TNLS4VEA',
    providerPayerId: 'PAYER1',
    customerEmail: 'pp@example.com',
    startDate: '2026-12-01',
    expiryDate: gFutureYmd,
    cancelAtPeriodEnd: true,
    lastVerifiedAt: new Date().toISOString(),
    lastPaymentId: 'ppl:I-RENEWABLE01',
    signature: signEntitlementToken(gSecret, 'I-RENEWABLE01', 'pro_monthly', gFutureYmd, 'cancelled'),
  }, 'seed_renewable');

  let gPpRenewableNextBilling = gRenewedDate.toISOString();
  let gPpRenewableStatus = 'ACTIVE';
  let gRzpSub1Status = 'authenticated';
  let gRzpSub1EndSec = Math.floor(gFutureDate.getTime() / 1000);
  let gRzpPaySubId = 'sub_rzp_auth_ok';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith(gBase)) {
      return gOriginalFetch(input, init);
    }
    // PayPal OAuth & Webhook verify
    if (url.includes('/v1/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'pp_tok_g', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('/v1/notifications/verify-webhook-signature')) {
      return new Response(JSON.stringify({ verification_status: 'SUCCESS' }), { status: 200 });
    }
    // PayPal plans (monthly & swapped yearly)
    if (url.includes('/v1/billing/plans/P-73M4264782419510TNLS4VEA')) {
      return new Response(JSON.stringify({
        id: 'P-73M4264782419510TNLS4VEA',
        status: 'ACTIVE',
        billing_cycles: [{
          tenure_type: 'REGULAR',
          frequency: { interval_unit: 'MONTH', interval_count: 1 },
          pricing_scheme: { fixed_price: { value: '2.99', currency_code: 'USD' } },
        }],
      }), { status: 200 });
    }
    if (url.includes('/v1/billing/plans/P-SWAPPED-YEARLY')) {
      return new Response(JSON.stringify({
        id: 'P-SWAPPED-YEARLY',
        status: 'ACTIVE',
        billing_cycles: [{
          tenure_type: 'REGULAR',
          frequency: { interval_unit: 'YEAR', interval_count: 1 },
          pricing_scheme: { fixed_price: { value: '29.99', currency_code: 'USD' } },
        }],
      }), { status: 200 });
    }
    // PayPal subscriptions
    if (url.includes('/v1/billing/subscriptions/I-APPROVED-NOPAY')) {
      return new Response(JSON.stringify({
        id: 'I-APPROVED-NOPAY',
        status: 'APPROVED',
        plan_id: 'P-73M4264782419510TNLS4VEA',
        start_time: new Date().toISOString(),
        billing_info: {},
      }), { status: 200 });
    }
    if (url.includes('/v1/billing/subscriptions/I-APPROVED-PAID')) {
      return new Response(JSON.stringify({
        id: 'I-APPROVED-PAID',
        status: 'APPROVED',
        plan_id: 'P-73M4264782419510TNLS4VEA',
        custom_id: 'ws_pp_buyer:sess_pp_paid',
        start_time: new Date().toISOString(),
        billing_info: {
          last_payment: { amount: { value: '2.99', currency_code: 'USD' }, time: new Date().toISOString() },
          next_billing_time: gFutureDate.toISOString(),
        },
      }), { status: 200 });
    }
    if (url.includes('/v1/billing/subscriptions/I-CANCELLED-NODB')) {
      return new Response(JSON.stringify({
        id: 'I-CANCELLED-NODB',
        status: 'CANCELLED',
        plan_id: 'P-73M4264782419510TNLS4VEA',
        start_time: new Date().toISOString(),
        billing_info: {},
      }), { status: 200 });
    }
    if (url.includes('/v1/billing/subscriptions/I-PLACEHOLDER1')) {
      return new Response(JSON.stringify({
        id: 'I-PLACEHOLDER1',
        status: 'ACTIVE',
        plan_id: 'P-73M4264782419510TNLS4VEA',
        start_time: new Date().toISOString(),
        billing_info: {
          last_payment: { amount: { value: '2.99', currency_code: 'USD' }, time: new Date().toISOString() },
        },
      }), { status: 200 });
    }
    if (url.includes('/v1/billing/subscriptions/I-RENEWABLE01')) {
      return new Response(JSON.stringify({
        id: 'I-RENEWABLE01',
        status: gPpRenewableStatus,
        plan_id: 'P-73M4264782419510TNLS4VEA',
        start_time: '2026-12-01T00:00:00.000Z',
        billing_info: {
          last_payment: { amount: { value: '2.99', currency_code: 'USD' }, time: new Date().toISOString() },
          next_billing_time: gPpRenewableNextBilling,
        },
      }), { status: 200 });
    }
    // Razorpay API mocks
    if (url.includes('api.razorpay.com/v1/plans/plan_rzp_g_mo')) {
      return new Response(JSON.stringify({
        id: 'plan_rzp_g_mo',
        period: 'monthly',
        interval: 1,
        item: { amount: 19900, currency: 'INR' },
      }), { status: 200 });
    }
    if (url.includes('api.razorpay.com/v1/plans/plan_rzp_swapped_yr')) {
      return new Response(JSON.stringify({
        id: 'plan_rzp_swapped_yr',
        period: 'yearly',
        interval: 1,
        item: { amount: 199900, currency: 'INR' },
      }), { status: 200 });
    }
    if (url.includes('api.razorpay.com/v1/subscriptions/sub_rzp_auth_ok')) {
      return new Response(JSON.stringify({
        id: 'sub_rzp_auth_ok',
        status: gRzpSub1Status,
        plan_id: 'plan_rzp_g_mo',
        paid_count: 1,
        notes: { userId: 'ws_rzp_buyer' },
        start_at: Math.floor(Date.now() / 1000),
        current_end: gRzpSub1EndSec,
      }), { status: 200 });
    }
    if (url.includes('api.razorpay.com/v1/subscriptions/sub_legacy_owner')) {
      return new Response(JSON.stringify({ error: { description: 'not found' } }), { status: 404 });
    }
    if (url.includes('api.razorpay.com/v1/subscriptions/sub_stale_active_past')) {
      return new Response(JSON.stringify({ error: { description: 'not found' } }), { status: 404 });
    }
    if (url.includes('api.razorpay.com/v1/payments/pay_rzp_auth_ok')) {
      return new Response(JSON.stringify({
        id: 'pay_rzp_auth_ok',
        subscription_id: gRzpPaySubId,
        amount: 19900,
        currency: 'INR',
        status: 'captured',
        email: 'rzp@example.com',
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'unexpected url ' + url }), { status: 404 });
  }) as typeof fetch;

  try {
    // Session binding checks for verify-payment
    const rzpSessTok = signCheckoutToken(gSecret, 'sess_rzp_g', 'pro_monthly', 'IN', 199, 'INR', 'ws_rzp_buyer');
    gDb.upsertCheckoutSession({
      sessionId: 'sess_rzp_g',
      userId: 'ws_rzp_buyer',
      planCode: 'pro_monthly',
      billingCountry: 'IN',
      provider: 'razorpay',
      providerPlanId: 'plan_rzp_g_mo',
      providerSubscriptionId: 'sub_rzp_auth_ok',
      currency: 'INR',
      amount: 199,
      interval: 'month',
      status: 'created',
      hmacToken: rzpSessTok,
    });
    const rzpAuthSig = crypto.createHmac('sha256', gRzpSecret).update('pay_rzp_auth_ok|sub_rzp_auth_ok').digest('hex');

    const badUserRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_rzp_g', planCode: 'pro_monthly', billingCountry: 'IN', provider: 'razorpay',
        userId: 'ws_intruder_99', token: rzpSessTok,
        razorpay_payment_id: 'pay_rzp_auth_ok', razorpay_subscription_id: 'sub_rzp_auth_ok', razorpay_signature: rzpAuthSig,
      }),
    });
    assert(badUserRes.status === 403, 'verify-payment rejects mismatched storedSession.userId (403)');

    const badTokRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_rzp_g', planCode: 'pro_monthly', billingCountry: 'IN', provider: 'razorpay',
        userId: 'ws_rzp_buyer', token: 'deadbeef',
        razorpay_payment_id: 'pay_rzp_auth_ok', razorpay_subscription_id: 'sub_rzp_auth_ok', razorpay_signature: rzpAuthSig,
      }),
    });
    assert(badTokRes.status === 400, 'verify-payment rejects tampered session token (400)');

    const badRegionRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_rzp_g', planCode: 'pro_monthly', billingCountry: 'INTL', provider: 'razorpay',
        userId: 'ws_rzp_buyer', token: rzpSessTok,
        razorpay_payment_id: 'pay_rzp_auth_ok', razorpay_subscription_id: 'sub_rzp_auth_ok', razorpay_signature: rzpAuthSig,
      }),
    });
    assert(badRegionRes.status === 400, 'verify-payment rejects mismatched billingCountry (400)');

    gRzpPaySubId = 'sub_different_sub';
    const badLinkRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_rzp_g', planCode: 'pro_monthly', billingCountry: 'IN', provider: 'razorpay',
        userId: 'ws_rzp_buyer', token: rzpSessTok,
        razorpay_payment_id: 'pay_rzp_auth_ok', razorpay_subscription_id: 'sub_rzp_auth_ok', razorpay_signature: rzpAuthSig,
      }),
    });
    assert(badLinkRes.status === 400, 'verify-payment rejects Razorpay payment linked to a different subscription_id (400)');

    gRzpPaySubId = 'sub_rzp_auth_ok';
    const authOkRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_rzp_g', planCode: 'pro_monthly', billingCountry: 'IN', provider: 'razorpay',
        userId: 'ws_rzp_buyer', token: rzpSessTok,
        razorpay_payment_id: 'pay_rzp_auth_ok', razorpay_subscription_id: 'sub_rzp_auth_ok', razorpay_signature: rzpAuthSig,
      }),
    });
    const authOkJson = await authOkRes.json();
    assert(
      authOkRes.status === 200 && authOkJson.subscription?.status === 'active',
      'verify-payment accepts Razorpay authenticated status WITH exact captured ₹199 payment'
    );

    // PayPal APPROVED without/with matching last_payment & custom_id binding
    const ppNoPayRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_pp_nopay', planCode: 'pro_monthly', billingCountry: 'INTL', provider: 'paypal',
        userId: 'ws_pp_buyer', paypal_subscription_id: 'I-APPROVED-NOPAY',
      }),
    });
    const ppNoPayJson = await ppNoPayRes.json();
    assert(
      ppNoPayRes.status === 400 && ppNoPayJson.status === 'APPROVAL_PENDING',
      'verify-payment rejects PayPal APPROVED without captured last_payment (APPROVAL_PENDING)'
    );

    const ppWrongUserRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_pp_paid', planCode: 'pro_monthly', billingCountry: 'INTL', provider: 'paypal',
        userId: 'ws_other_user', paypal_subscription_id: 'I-APPROVED-PAID',
      }),
    });
    assert(ppWrongUserRes.status === 403, 'verify-payment rejects PayPal subscription with mismatched custom_id userId (403)');

    const ppPaidRes = await fetch(`${gBase}/api/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_pp_paid', planCode: 'pro_monthly', billingCountry: 'INTL', provider: 'paypal',
        userId: 'ws_pp_buyer', paypal_subscription_id: 'I-APPROVED-PAID',
      }),
    });
    const ppPaidJson = await ppPaidRes.json();
    assert(
      ppPaidRes.status === 200 && ppPaidJson.subscription?.status === 'active',
      'verify-payment accepts PayPal APPROVED WITH matching $2.99 USD last_payment'
    );

    // check-subscription-status 404 on existing live DB sub -> 503 uncertain
    const status404Res = await fetch(`${gBase}/api/billing/check-subscription-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: 'sub_legacy_owner', provider: 'razorpay' }),
    });
    const status404Json = await status404Res.json();
    assert(
      status404Res.status === 503 && status404Json.uncertain === true && status404Json.cachedSubscription?.subscriptionId === 'sub_legacy_owner',
      'check-subscription-status returns 503 uncertain:true on provider 404 for existing live DB sub'
    );

    // recover-subscription: cancelled sub without next_billing_time absent from DB must NOT fabricate future expiry
    const recCancelledRes = await fetch(`${gBase}/api/billing/recover-subscription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'I-CANCELLED-NODB', userId: 'ws_rec_1' }),
    });
    const savedCancelledNoDb = gDb.getSubscriptionById('I-CANCELLED-NODB');
    assert(
      recCancelledRes.status === 404 && savedCancelledNoDb?.expiryDate === '1970-01-01',
      'Cancelled PayPal sub absent from DB without next_billing_time does NOT get fabricated future expiry'
    );

    // recover-subscription: stale 'active' DB sub with past expiry must NOT restore
    const recStaleRes = await fetch(`${gBase}/api/billing/recover-subscription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'sub_stale_active_past', userId: 'ws_stale_user' }),
    });
    assert(recStaleRes.status === 404, 'recover-subscription refuses to restore active DB sub with past expiryDate');

    // Placeholder '1970-01-01' expiry gets replaced with real period when PayPal transitions to ACTIVE
    const syncPlaceholderRes = await fetch(`${gBase}/api/billing/check-subscription-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: 'I-PLACEHOLDER1', provider: 'paypal' }),
    });
    const syncPlaceholderJson = await syncPlaceholderRes.json();
    assert(
      syncPlaceholderRes.status === 200 &&
      syncPlaceholderJson.subscription?.status === 'active' &&
      syncPlaceholderJson.subscription?.expiryDate > '2026-12-01',
      'Live sync replaces 1970-01-01 placeholder expiry once PayPal activates subscription'
    );

    // Reactivated PayPal ACTIVE clears sticky cancelAtPeriodEnd
    const reactivateSyncRes = await fetch(`${gBase}/api/billing/check-subscription-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: 'I-RENEWABLE01', provider: 'paypal' }),
    });
    const reactivateSyncJson = await reactivateSyncRes.json();
    assert(
      reactivateSyncRes.status === 200 &&
      reactivateSyncJson.subscription?.status === 'active' &&
      reactivateSyncJson.subscription?.cancelAtPeriodEnd === false,
      'Live sync clears sticky cancelAtPeriodEnd when PayPal subscription is ACTIVE'
    );

    // Swapped envOverride plan IDs rejected
    process.env.PAYPAL_PLAN_MONTHLY_ID = 'P-SWAPPED-YEARLY';
    const ppSwapRes = await fetch(`${gBase}/api/billing/create-checkout-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_monthly', billingCountry: 'INTL', userId: 'ws_swap_test' }),
    });
    const ppSwapJson = await ppSwapRes.json();
    assert(
      ppSwapRes.status === 502 && ppSwapJson.code === 'PAYPAL_PLAN_ERROR',
      'create-checkout-session rejects swapped PAYPAL_PLAN_MONTHLY_ID pointing to yearly plan'
    );
    delete process.env.PAYPAL_PLAN_MONTHLY_ID;

    process.env.RAZORPAY_PLAN_MONTHLY_ID = 'plan_rzp_swapped_yr';
    const rzpSwapRes = await fetch(`${gBase}/api/billing/create-checkout-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_monthly', billingCountry: 'IN', userId: 'ws_swap_test' }),
    });
    const rzpSwapJson = await rzpSwapRes.json();
    assert(
      rzpSwapRes.status === 502 && rzpSwapJson.code === 'RAZORPAY_PLAN_ERROR',
      'create-checkout-session rejects swapped RAZORPAY_PLAN_MONTHLY_ID pointing to yearly plan'
    );
    delete process.env.RAZORPAY_PLAN_MONTHLY_ID;

    // Razorpay webhook: payment.failed without halted must NOT clobber active sub when live API says active
    gRzpSub1Status = 'active';
    const sendRzpWh = async (eventId: string, bodyObj: Record<string, unknown>) => {
      const payload = JSON.stringify(bodyObj);
      const sig = crypto.createHmac('sha256', gRzpWhSecret).update(payload).digest('hex');
      return fetch(`${gBase}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': eventId },
        body: payload,
      });
    };

    await sendRzpWh('evt_g_pf_1', {
      event: 'payment.failed',
      payload: { subscription: { entity: { id: 'sub_rzp_auth_ok', status: 'active' } } },
    });
    assert(gDb.getSubscriptionById('sub_rzp_auth_ok')?.status === 'active', 'Razorpay payment.failed without halted does not clobber active sub');

    await sendRzpWh('evt_g_pref_1', {
      event: 'refund.processed',
      payload: { subscription: { entity: { id: 'sub_rzp_auth_ok' } }, refund: { entity: { id: 'rfnd_partial', payment_id: 'pay_rzp_auth_ok', amount: 5000 } } },
    });
    assert(gDb.getSubscriptionById('sub_rzp_auth_ok')?.status === 'active', 'Razorpay partial refund (< plan amount) does not revoke active Pro');

    await sendRzpWh('evt_g_oldref_1', {
      event: 'refund.processed',
      payload: { subscription: { entity: { id: 'sub_rzp_auth_ok' } }, refund: { entity: { id: 'rfnd_old', payment_id: 'pay_previous_cycle', amount: 19900 } } },
    });
    assert(gDb.getSubscriptionById('sub_rzp_auth_ok')?.status === 'active', 'Razorpay refund for earlier payment_id does not revoke current paid period');

    gRzpSub1EndSec = Math.floor(gRenewedDate.getTime() / 1000);
    await sendRzpWh('evt_g_charged_1', {
      event: 'subscription.charged',
      payload: {
        subscription: { entity: { id: 'sub_rzp_auth_ok' } }, // omit current_end to verify live fetch advances expiry
        payment: { entity: { id: 'pay_rzp_renew_2', amount: 19900, currency: 'INR' } },
      },
    });
    const afterRzpCharge = gDb.getSubscriptionById('sub_rzp_auth_ok')!;
    assert(
      afterRzpCharge.status === 'active' &&
      afterRzpCharge.expiryDate === gRenewedYmd &&
      afterRzpCharge.lastPaymentId === 'rzp:pay_rzp_renew_2',
      'Razorpay subscription.charged advances expiryDate via live lookup and records payment ID'
    );

    // PayPal webhooks
    const sendPpWh = async (eventId: string, eventType: string, resource: Record<string, unknown>) => {
      return fetch(`${gBase}/api/webhooks/paypal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'paypal-auth-algo': 'SHA256withRSA',
          'paypal-cert-url': 'https://api.paypal.com/cert',
          'paypal-transmission-id': 'tx-' + eventId,
          'paypal-transmission-sig': 'sig',
          'paypal-transmission-time': new Date().toISOString(),
        },
        body: JSON.stringify({ id: eventId, event_type: eventType, resource }),
      });
    };

    const gPpNext2 = new Date(Date.now() + 105 * 86400 * 1000);
    const gPpNext2Ymd = gPpNext2.toISOString().slice(0, 10);
    gPpRenewableNextBilling = gPpNext2.toISOString();
    gPpRenewableStatus = 'ACTIVE';

    await sendPpWh('evt_pp_sale_1', 'PAYMENT.SALE.COMPLETED', {
      id: 'SALE_G_999',
      billing_agreement_id: 'I-RENEWABLE01',
      amount: { total: '2.99', currency: 'USD' },
    });
    const afterPpSale = gDb.getSubscriptionById('I-RENEWABLE01')!;
    assert(
      afterPpSale.status === 'active' &&
      afterPpSale.expiryDate === gPpNext2Ymd &&
      afterPpSale.lastPaymentId === 'ppl_sale:SALE_G_999',
      'PayPal PAYMENT.SALE.COMPLETED advances expiryDate to next_billing_time via live lookup'
    );

    await sendPpWh('evt_pp_denied_1', 'PAYMENT.SALE.DENIED', {
      id: 'SALE_DENIED_1',
      billing_agreement_id: 'I-RENEWABLE01',
    });
    assert(gDb.getSubscriptionById('I-RENEWABLE01')?.status === 'active', 'PayPal PAYMENT.SALE.DENIED does not clobber active sub when live API remains ACTIVE');

    await sendPpWh('evt_pp_pref_1', 'PAYMENT.SALE.REFUNDED', {
      id: 'REF_PARTIAL_1',
      billing_agreement_id: 'I-RENEWABLE01',
      amount: { value: '1.00', currency_code: 'USD' },
    });
    assert(gDb.getSubscriptionById('I-RENEWABLE01')?.status === 'active', 'PayPal partial refund (< plan amount) does not revoke active Pro');

    await sendPpWh('evt_pp_cancel_1', 'BILLING.SUBSCRIPTION.CANCELLED', {
      id: 'I-RENEWABLE01',
    });
    const afterPpCancel = gDb.getSubscriptionById('I-RENEWABLE01')!;
    assert(
      afterPpCancel.status === 'cancelled' &&
      afterPpCancel.cancelAtPeriodEnd === true &&
      afterPpCancel.expiryDate === gPpNext2Ymd,
      'PayPal BILLING.SUBSCRIPTION.CANCELLED sets cancelled+cancelAtPeriodEnd while preserving expiryDate'
    );
  } finally {
    globalThis.fetch = gOriginalFetch;
    await new Promise<void>((resolve) => gServer.close(() => resolve()));
    gDb.close();
    for (const [k, v] of Object.entries(gPrevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  console.log('\n========================================');
  console.log(`PRODUCTION AUDIT RESULTS: ${passedTests} PASSED, ${failedTests} FAILED (TOTAL: ${totalTests})`);
  console.log('========================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Fatal error in productionAuditTests:', err);
  process.exit(1);
});

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';

export type SubscriptionStatus =
  | 'free'
  | 'pending'
  | 'active'
  | 'payment_failed'
  | 'past_due'
  | 'cancelled'
  | 'expired'
  | 'suspended'
  | 'refunded';

export type SubscriptionProvider = 'razorpay' | 'paypal' | 'sandbox';
export type BillingPlanCode = 'pro_monthly' | 'pro_yearly';
export type BillingInterval = 'month' | 'year';
export type BillingCurrency = 'INR' | 'USD';

export interface PersistentSubscriptionRecord {
  subscriptionId: string;
  userId: string;
  planCode: BillingPlanCode;
  billingCountry: string;
  currency: BillingCurrency;
  amount: number;
  interval: BillingInterval;
  status: SubscriptionStatus;
  provider: SubscriptionProvider;
  providerPlanId: string | null;
  providerPayerId: string | null;
  customerEmail: string | null;
  startDate: string;
  expiryDate: string;
  cancelAtPeriodEnd: boolean;
  lastVerifiedAt: string;
  lastPaymentId: string | null;
  signature: string;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutSessionRecord {
  sessionId: string;
  userId: string;
  planCode: BillingPlanCode;
  billingCountry: string;
  provider: SubscriptionProvider;
  providerPlanId: string | null;
  providerSubscriptionId: string | null;
  currency: BillingCurrency;
  amount: number;
  interval: BillingInterval;
  status: 'created' | 'verified' | 'failed' | 'cancelled';
  hmacToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProcessedPaymentRecord {
  paymentKey: string;
  provider: SubscriptionProvider;
  subscriptionId: string;
  sessionId: string | null;
  amount: number;
  currency: BillingCurrency;
  status: string;
  processedAt: string;
}

export interface BillingAuditEntry {
  subscriptionId: string | null;
  userId: string | null;
  provider: string;
  eventType: string;
  previousStatus: string | null;
  newStatus: string | null;
  paymentId: string | null;
  amount: number | null;
  currency: string | null;
  details: string | null;
}

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'billing.sqlite');

export interface BillingDatabaseHandle {
  dbPath: string;
  db: DatabaseSync;
  close: () => void;
  backupTo: (destPath?: string) => string;
  getSchemaVersion: () => number;
  upsertCheckoutSession: (session: Omit<CheckoutSessionRecord, 'createdAt' | 'updatedAt'>) => void;
  getCheckoutSession: (sessionId: string) => CheckoutSessionRecord | null;
  markCheckoutSessionStatus: (
    sessionId: string,
    status: CheckoutSessionRecord['status'],
    providerSubscriptionId?: string | null
  ) => void;
  getProcessedPayment: (paymentKey: string) => ProcessedPaymentRecord | null;
  claimPaymentAndSaveSubscription: (params: {
    paymentKey: string;
    paymentAmount: number;
    paymentCurrency: BillingCurrency;
    paymentStatus: string;
    subscription: Omit<PersistentSubscriptionRecord, 'createdAt' | 'updatedAt'>;
    auditEventType: string;
    auditDetails?: Record<string, unknown>;
  }) => { claimed: boolean; conflict?: boolean; subscription: PersistentSubscriptionRecord };
  upsertSubscription: (
    sub: Omit<PersistentSubscriptionRecord, 'createdAt' | 'updatedAt'>,
    auditEventType: string,
    auditDetails?: Record<string, unknown>,
    paymentId?: string | null
  ) => PersistentSubscriptionRecord;
  getSubscriptionById: (subscriptionId: string) => PersistentSubscriptionRecord | null;
  getSubscriptionsByUserId: (userId: string) => PersistentSubscriptionRecord[];
  findActiveSubscriptionByEmailDevOnly: (email: string) => PersistentSubscriptionRecord | null;
  getPlanMapping: (provider: 'razorpay' | 'paypal', environment: 'live' | 'sandbox', planCode: BillingPlanCode) => string | null;
  savePlanMapping: (provider: 'razorpay' | 'paypal', environment: 'live' | 'sandbox', planCode: BillingPlanCode, providerPlanId: string, amount: number, currency: BillingCurrency) => void;
  recordWebhookEventIfNew: (eventId: string, provider: 'razorpay' | 'paypal', eventType: string, payloadHash: string) => boolean;
  markWebhookEventProcessed: (eventId: string, status: 'processed' | 'ignored' | 'failed', errorMessage?: string) => void;
  appendAuditLog: (entry: BillingAuditEntry) => void;
  getAuditLogForSubscription: (subscriptionId: string) => Array<Record<string, unknown>>;
  runInTransaction: <T>(fn: () => T) => T;
}

function nowIso(): string {
  return new Date().toISOString();
}

function rowToSubscription(row: Record<string, unknown> | undefined): PersistentSubscriptionRecord | null {
  if (!row) return null;
  return {
    subscriptionId: String(row.subscription_id),
    userId: String(row.user_id),
    planCode: row.plan_code as BillingPlanCode,
    billingCountry: String(row.billing_country),
    currency: row.currency as BillingCurrency,
    amount: Number(row.amount),
    interval: row.interval as BillingInterval,
    status: row.status as SubscriptionStatus,
    provider: row.provider as SubscriptionProvider,
    providerPlanId: row.provider_plan_id ? String(row.provider_plan_id) : null,
    providerPayerId: row.provider_payer_id ? String(row.provider_payer_id) : null,
    customerEmail: row.customer_email ? String(row.customer_email) : null,
    startDate: String(row.start_date),
    expiryDate: String(row.expiry_date),
    cancelAtPeriodEnd: Number(row.cancel_at_period_end) === 1,
    lastVerifiedAt: String(row.last_verified_at),
    lastPaymentId: row.last_payment_id ? String(row.last_payment_id) : null,
    signature: String(row.signature),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToCheckoutSession(row: Record<string, unknown> | undefined): CheckoutSessionRecord | null {
  if (!row) return null;
  return {
    sessionId: String(row.session_id),
    userId: String(row.user_id),
    planCode: row.plan_code as BillingPlanCode,
    billingCountry: String(row.billing_country),
    provider: row.provider as SubscriptionProvider,
    providerPlanId: row.provider_plan_id ? String(row.provider_plan_id) : null,
    providerSubscriptionId: row.provider_subscription_id ? String(row.provider_subscription_id) : null,
    currency: row.currency as BillingCurrency,
    amount: Number(row.amount),
    interval: row.interval as BillingInterval,
    status: row.status as CheckoutSessionRecord['status'],
    hmacToken: String(row.hmac_token),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToProcessedPayment(row: Record<string, unknown> | undefined): ProcessedPaymentRecord | null {
  if (!row) return null;
  return {
    paymentKey: String(row.payment_key),
    provider: row.provider as SubscriptionProvider,
    subscriptionId: String(row.subscription_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    amount: Number(row.amount),
    currency: row.currency as BillingCurrency,
    status: String(row.status),
    processedAt: String(row.processed_at),
  };
}

/**
 * Forward-only, backward-compatible SQLite schema migrations.
 * Stops cleanly inside a transaction on failure so existing records are never partially overwritten.
 */
const MIGRATIONS: Array<{ version: number; name: string; up: (db: DatabaseSync) => void }> = [
  {
    version: 1,
    name: 'initial_billing_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS checkout_sessions (
          session_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          plan_code TEXT NOT NULL CHECK(plan_code IN ('pro_monthly', 'pro_yearly')),
          billing_country TEXT NOT NULL,
          provider TEXT NOT NULL CHECK(provider IN ('razorpay', 'paypal', 'sandbox')),
          provider_plan_id TEXT,
          provider_subscription_id TEXT,
          currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
          amount REAL NOT NULL CHECK(amount > 0),
          interval TEXT NOT NULL CHECK(interval IN ('month', 'year')),
          status TEXT NOT NULL CHECK(status IN ('created', 'verified', 'failed', 'cancelled')),
          hmac_token TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_checkout_sessions_user ON checkout_sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_checkout_sessions_sub ON checkout_sessions(provider_subscription_id);

        CREATE TABLE IF NOT EXISTS subscriptions (
          subscription_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          plan_code TEXT NOT NULL CHECK(plan_code IN ('pro_monthly', 'pro_yearly')),
          billing_country TEXT NOT NULL,
          currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
          amount REAL NOT NULL CHECK(amount > 0),
          interval TEXT NOT NULL CHECK(interval IN ('month', 'year')),
          status TEXT NOT NULL CHECK(status IN (
            'free', 'pending', 'active', 'payment_failed', 'past_due',
            'cancelled', 'expired', 'suspended', 'refunded'
          )),
          provider TEXT NOT NULL CHECK(provider IN ('razorpay', 'paypal', 'sandbox')),
          provider_plan_id TEXT,
          provider_payer_id TEXT,
          customer_email TEXT,
          start_date TEXT NOT NULL,
          expiry_date TEXT NOT NULL,
          cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
          last_verified_at TEXT NOT NULL,
          last_payment_id TEXT,
          signature TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_email ON subscriptions(customer_email);

        CREATE TABLE IF NOT EXISTS processed_payments (
          payment_key TEXT PRIMARY KEY,
          provider TEXT NOT NULL CHECK(provider IN ('razorpay', 'paypal', 'sandbox')),
          subscription_id TEXT NOT NULL,
          session_id TEXT,
          amount REAL NOT NULL CHECK(amount >= 0),
          currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
          status TEXT NOT NULL,
          processed_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_processed_payments_sub ON processed_payments(subscription_id);

        CREATE TABLE IF NOT EXISTS webhook_events (
          event_id TEXT PRIMARY KEY,
          provider TEXT NOT NULL CHECK(provider IN ('razorpay', 'paypal')),
          event_type TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          processing_status TEXT NOT NULL CHECK(processing_status IN ('received', 'processed', 'ignored', 'failed')),
          error_message TEXT,
          received_at TEXT NOT NULL,
          processed_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_webhook_events_provider ON webhook_events(provider, received_at);

        CREATE TABLE IF NOT EXISTS provider_plans (
          provider TEXT NOT NULL CHECK(provider IN ('razorpay', 'paypal')),
          environment TEXT NOT NULL CHECK(environment IN ('live', 'sandbox')),
          plan_code TEXT NOT NULL CHECK(plan_code IN ('pro_monthly', 'pro_yearly')),
          provider_plan_id TEXT NOT NULL,
          amount REAL NOT NULL CHECK(amount > 0),
          currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
          updated_at TEXT NOT NULL,
          PRIMARY KEY (provider, environment, plan_code)
        );

        CREATE TABLE IF NOT EXISTS subscription_audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          subscription_id TEXT,
          user_id TEXT,
          provider TEXT NOT NULL,
          event_type TEXT NOT NULL,
          previous_status TEXT,
          new_status TEXT,
          payment_id TEXT,
          amount REAL,
          currency TEXT,
          details TEXT,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_audit_sub ON subscription_audit_log(subscription_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_audit_user ON subscription_audit_log(user_id, created_at);
      `);
    },
  },
];

function createBackupFile(db: DatabaseSync, dbPath: string, destPath?: string): string {
  const backupDir = destPath ? path.dirname(destPath) : path.join(path.dirname(dbPath), 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const targetPath = destPath || path.join(backupDir, `billing-backup-${timestamp}.sqlite`);
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return targetPath;
}

export function openBillingDatabase(customDbPath?: string): BillingDatabaseHandle {
  const resolvedPath =
    customDbPath ||
    (process.env.BILLING_DB_PATH && process.env.BILLING_DB_PATH.trim()) ||
    DEFAULT_DB_PATH;

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(resolvedPath);

  // Durability & relational integrity settings
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = FULL;');
  }

  // Ensure schema_migrations table exists before reading current version
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const runInTransaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if SQLite already rolled back
      }
      throw err;
    }
  };

  const getSchemaVersion = (): number => {
    const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as { version: number } | undefined;
    return row ? Number(row.version) : 0;
  };

  // Run pending migrations safely; create a pre-migration backup when upgrading an existing file DB
  const currentVersion = getSchemaVersion();
  const pendingMigrations = MIGRATIONS.filter((m) => m.version > currentVersion);
  if (pendingMigrations.length > 0 && resolvedPath !== ':memory:' && currentVersion > 0) {
    createBackupFile(db, resolvedPath);
  }

  for (const migration of pendingMigrations) {
    runInTransaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        nowIso()
      );
    });
  }

  const appendAuditLog = (entry: BillingAuditEntry) => {
    db.prepare(`
      INSERT INTO subscription_audit_log
      (subscription_id, user_id, provider, event_type, previous_status, new_status, payment_id, amount, currency, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.subscriptionId,
      entry.userId,
      entry.provider,
      entry.eventType,
      entry.previousStatus,
      entry.newStatus,
      entry.paymentId,
      entry.amount,
      entry.currency,
      entry.details,
      nowIso()
    );
  };

  const getSubscriptionById = (subscriptionId: string): PersistentSubscriptionRecord | null => {
    const row = db.prepare('SELECT * FROM subscriptions WHERE subscription_id = ?').get(subscriptionId) as
      | Record<string, unknown>
      | undefined;
    return rowToSubscription(row);
  };

  const upsertSubscriptionInternal = (
    sub: Omit<PersistentSubscriptionRecord, 'createdAt' | 'updatedAt'>,
    auditEventType: string,
    auditDetails?: Record<string, unknown>,
    paymentId?: string | null
  ): PersistentSubscriptionRecord => {
    const ts = nowIso();
    const existing = getSubscriptionById(sub.subscriptionId);
    const previousStatus = existing?.status || null;

    if (existing) {
      db.prepare(`
        UPDATE subscriptions
        SET user_id = ?,
            plan_code = ?,
            billing_country = ?,
            currency = ?,
            amount = ?,
            interval = ?,
            status = ?,
            provider = ?,
            provider_plan_id = COALESCE(?, provider_plan_id),
            provider_payer_id = COALESCE(?, provider_payer_id),
            customer_email = COALESCE(?, customer_email),
            start_date = ?,
            expiry_date = ?,
            cancel_at_period_end = ?,
            last_verified_at = ?,
            last_payment_id = COALESCE(?, last_payment_id),
            signature = ?,
            updated_at = ?
        WHERE subscription_id = ?
      `).run(
        sub.userId,
        sub.planCode,
        sub.billingCountry,
        sub.currency,
        sub.amount,
        sub.interval,
        sub.status,
        sub.provider,
        sub.providerPlanId,
        sub.providerPayerId,
        sub.customerEmail,
        sub.startDate,
        sub.expiryDate,
        sub.cancelAtPeriodEnd ? 1 : 0,
        sub.lastVerifiedAt,
        sub.lastPaymentId,
        sub.signature,
        ts,
        sub.subscriptionId
      );
    } else {
      db.prepare(`
        INSERT INTO subscriptions (
          subscription_id, user_id, plan_code, billing_country, currency, amount, interval,
          status, provider, provider_plan_id, provider_payer_id, customer_email,
          start_date, expiry_date, cancel_at_period_end, last_verified_at,
          last_payment_id, signature, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sub.subscriptionId,
        sub.userId,
        sub.planCode,
        sub.billingCountry,
        sub.currency,
        sub.amount,
        sub.interval,
        sub.status,
        sub.provider,
        sub.providerPlanId,
        sub.providerPayerId,
        sub.customerEmail,
        sub.startDate,
        sub.expiryDate,
        sub.cancelAtPeriodEnd ? 1 : 0,
        sub.lastVerifiedAt,
        sub.lastPaymentId,
        sub.signature,
        ts,
        ts
      );
    }

    appendAuditLog({
      subscriptionId: sub.subscriptionId,
      userId: sub.userId,
      provider: sub.provider,
      eventType: auditEventType,
      previousStatus,
      newStatus: sub.status,
      paymentId: paymentId ?? sub.lastPaymentId,
      amount: sub.amount,
      currency: sub.currency,
      details: auditDetails ? JSON.stringify(auditDetails) : null,
    });

    return getSubscriptionById(sub.subscriptionId)!;
  };

  return {
    dbPath: resolvedPath,
    db,
    close: () => {
      db.close();
    },
    backupTo: (destPath?: string) => {
      if (resolvedPath === ':memory:') {
        throw new Error('Cannot create file backup from an in-memory database.');
      }
      return createBackupFile(db, resolvedPath, destPath);
    },
    getSchemaVersion,
    upsertCheckoutSession: (session) => {
      const ts = nowIso();
      db.prepare(`
        INSERT INTO checkout_sessions (
          session_id, user_id, plan_code, billing_country, provider,
          provider_plan_id, provider_subscription_id, currency, amount, interval,
          status, hmac_token, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          provider_plan_id = COALESCE(excluded.provider_plan_id, checkout_sessions.provider_plan_id),
          provider_subscription_id = COALESCE(excluded.provider_subscription_id, checkout_sessions.provider_subscription_id),
          status = excluded.status,
          updated_at = excluded.updated_at
      `).run(
        session.sessionId,
        session.userId,
        session.planCode,
        session.billingCountry,
        session.provider,
        session.providerPlanId,
        session.providerSubscriptionId,
        session.currency,
        session.amount,
        session.interval,
        session.status,
        session.hmacToken,
        ts,
        ts
      );
    },
    getCheckoutSession: (sessionId) => {
      const row = db.prepare('SELECT * FROM checkout_sessions WHERE session_id = ?').get(sessionId) as
        | Record<string, unknown>
        | undefined;
      return rowToCheckoutSession(row);
    },
    markCheckoutSessionStatus: (sessionId, status, providerSubscriptionId) => {
      db.prepare(`
        UPDATE checkout_sessions
        SET status = ?,
            provider_subscription_id = COALESCE(?, provider_subscription_id),
            updated_at = ?
        WHERE session_id = ?
      `).run(status, providerSubscriptionId ?? null, nowIso(), sessionId);
    },
    getProcessedPayment: (paymentKey) => {
      const row = db.prepare('SELECT * FROM processed_payments WHERE payment_key = ?').get(paymentKey) as
        | Record<string, unknown>
        | undefined;
      return rowToProcessedPayment(row);
    },
    claimPaymentAndSaveSubscription: (params) => {
      return runInTransaction(() => {
        const existingPayment = db.prepare('SELECT * FROM processed_payments WHERE payment_key = ?').get(params.paymentKey) as
          | Record<string, unknown>
          | undefined;

        if (existingPayment) {
          const parsed = rowToProcessedPayment(existingPayment)!;
          const sameSubscription = parsed.subscriptionId === params.subscription.subscriptionId;
          const existingSub = getSubscriptionById(parsed.subscriptionId);
          // Idempotent retry only for the exact same subscription, same owner, and same session (if recorded)
          if (sameSubscription && existingSub) {
            const sameUser =
              existingSub.userId === params.subscription.userId ||
              existingSub.userId === 'anon_workspace' ||
              params.subscription.userId === 'anon_workspace';
            const sameSession =
              !parsed.sessionId ||
              parsed.sessionId === params.auditDetails?.sessionId;
            if (sameUser && sameSession) {
              return { claimed: false, conflict: false, subscription: existingSub };
            }
          }
          return {
            claimed: false,
            conflict: true,
            subscription: existingSub || {
              ...params.subscription,
              createdAt: nowIso(),
              updatedAt: nowIso(),
            },
          };
        }

        const ts = nowIso();
        db.prepare(`
          INSERT INTO processed_payments (
            payment_key, provider, subscription_id, session_id, amount, currency, status, processed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          params.paymentKey,
          params.subscription.provider,
          params.subscription.subscriptionId,
          params.auditDetails?.sessionId ? String(params.auditDetails.sessionId) : null,
          params.paymentAmount,
          params.paymentCurrency,
          params.paymentStatus,
          ts
        );

        const saved = upsertSubscriptionInternal(
          params.subscription,
          params.auditEventType,
          params.auditDetails,
          params.paymentKey
        );

        if (params.auditDetails?.sessionId) {
          db.prepare(`
            UPDATE checkout_sessions
            SET status = 'verified',
                provider_subscription_id = ?,
                updated_at = ?
            WHERE session_id = ?
          `).run(params.subscription.subscriptionId, ts, String(params.auditDetails.sessionId));
        }

        return { claimed: true, conflict: false, subscription: saved };
      });
    },
    upsertSubscription: (sub, auditEventType, auditDetails, paymentId) => {
      return runInTransaction(() => upsertSubscriptionInternal(sub, auditEventType, auditDetails, paymentId));
    },
    getSubscriptionById,
    getSubscriptionsByUserId: (userId) => {
      const rows = db.prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY updated_at DESC').all(userId) as Array<
        Record<string, unknown>
      >;
      return rows.map((r) => rowToSubscription(r)!).filter(Boolean);
    },
    findActiveSubscriptionByEmailDevOnly: (email) => {
      const row = db
        .prepare("SELECT * FROM subscriptions WHERE LOWER(customer_email) = LOWER(?) AND status = 'active' ORDER BY updated_at DESC LIMIT 1")
        .get(email) as Record<string, unknown> | undefined;
      return rowToSubscription(row);
    },
    getPlanMapping: (provider, environment, planCode) => {
      const row = db
        .prepare('SELECT provider_plan_id FROM provider_plans WHERE provider = ? AND environment = ? AND plan_code = ?')
        .get(provider, environment, planCode) as { provider_plan_id: string } | undefined;
      return row ? row.provider_plan_id : null;
    },
    savePlanMapping: (provider, environment, planCode, providerPlanId, amount, currency) => {
      db.prepare(`
        INSERT INTO provider_plans (provider, environment, plan_code, provider_plan_id, amount, currency, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider, environment, plan_code) DO UPDATE SET
          provider_plan_id = excluded.provider_plan_id,
          amount = excluded.amount,
          currency = excluded.currency,
          updated_at = excluded.updated_at
      `).run(provider, environment, planCode, providerPlanId, amount, currency, nowIso());
    },
    recordWebhookEventIfNew: (eventId, provider, eventType, payloadHash) => {
      const res = db
        .prepare(`
          INSERT OR IGNORE INTO webhook_events (event_id, provider, event_type, payload_hash, processing_status, received_at)
          VALUES (?, ?, ?, ?, 'received', ?)
        `)
        .run(eventId, provider, eventType, payloadHash, nowIso());
      if (Number(res.changes) === 1) return true;
      const retryRes = db
        .prepare(`
          UPDATE webhook_events
          SET processing_status = 'received', error_message = NULL, received_at = ?
          WHERE event_id = ? AND processing_status = 'failed' AND payload_hash = ?
        `)
        .run(nowIso(), eventId, payloadHash);
      return Number(retryRes.changes) === 1;
    },
    markWebhookEventProcessed: (eventId, status, errorMessage) => {
      db.prepare(`
        UPDATE webhook_events
        SET processing_status = ?,
            error_message = ?,
            processed_at = ?
        WHERE event_id = ?
      `).run(status, errorMessage ?? null, nowIso(), eventId);
    },
    appendAuditLog,
    getAuditLogForSubscription: (subscriptionId) => {
      return db
        .prepare('SELECT * FROM subscription_audit_log WHERE subscription_id = ? ORDER BY id ASC')
        .all(subscriptionId) as Array<Record<string, unknown>>;
    },
    runInTransaction,
  };
}

/**
 * Generates a stable, opaque webhook deduplication ID when provider omits an event ID header.
 */
export function computeDeterministicEventId(provider: string, rawBody: Buffer | string): string {
  const hash = crypto.createHash('sha256').update(provider).update('|').update(rawBody).digest('hex');
  return `${provider}_sha256_${hash.slice(0, 32)}`;
}

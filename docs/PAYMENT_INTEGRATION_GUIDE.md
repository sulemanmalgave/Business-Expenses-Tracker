# Production Payment Gateway & Webhook Integration Guide
## Business Expense Tracker – Small Business

This guide documents the actual production billing architecture across **Razorpay** (India) and **PayPal** (Outside India). Stripe is **not** used.

---

### 1. Hosting Requirement (Important)

The Express backend (`server.ts`, compiled to `server.js`) uses Node.js 22's built-in `node:sqlite` database (`server/billingDb.ts`) to persist checkout sessions, verified subscriptions, processed payment IDs, webhook event deduplication keys, and subscription audit logs.

- **Required runtime**: Persistent Node.js 22+ server with a persistent writable disk volume mounted at `BILLING_DB_PATH` (default `./data/billing.sqlite`).
- **Static hosts** (such as `vercel.json` static deployment of `dist/`) do **not** run `server.js` or persist SQLite. Either deploy the full Node server (`npm run build && npm start`) to a Node host with persistent storage (e.g., Render, Railway, Fly.io, VPS, Azure App Service) or route `/api/*` to that Node host.

---

### 2. Required Environment Variables

```bash
NODE_ENV="production"
PORT="3000"
APP_URL="https://your-production-domain.example"
BILLING_DB_PATH="/var/data/billing.sqlite"
SERVER_INTEGRITY_SECRET="your-secure-random-secret-min-32-chars"

# --- 1. Razorpay (India: INR ₹) ---
RAZORPAY_KEY_ID="rzp_live_..."
RAZORPAY_KEY_SECRET="your_razorpay_secret"
RAZORPAY_WEBHOOK_SECRET="your_razorpay_webhook_secret"
# Optional explicit plan IDs (recommended):
# RAZORPAY_PLAN_MONTHLY_ID="plan_..."
# RAZORPAY_PLAN_YEARLY_ID="plan_..."

# --- 2. PayPal (Outside India: USD $) ---
PAYPAL_MODE="live"
PAYPAL_CLIENT_ID="your_paypal_client_id"
PAYPAL_CLIENT_SECRET="your_paypal_client_secret"
PAYPAL_WEBHOOK_ID="your_paypal_webhook_id"
# Optional explicit plan IDs (defaults to existing live plan IDs in server.ts):
# PAYPAL_PLAN_MONTHLY_ID="P-..."
# PAYPAL_PLAN_YEARLY_ID="P-..."
```

Production mode (`NODE_ENV=production`) **rejects** `rzp_test_` keys and `PAYPAL_MODE=sandbox`. Never commit secrets or place them in `VITE_*` variables.

---

### 3. Supported Regional Pricing & Gateways

| Customer Region | Payment Gateway | Currency | Pro Monthly | Pro Yearly |
| :--- | :--- | :--- | :--- | :--- |
| **India** | **Razorpay Subscriptions** | **INR (₹)** | **₹199** / month | **₹1,999** / year |
| **Outside India** | **PayPal Subscriptions** | **USD ($)** | **$2.99** / month | **$29.99** / year |

---

### 4. Verification, Replay Protection & Webhooks

1. **Checkout & Payment Verification (`POST /api/billing/verify-payment`)**:
   - **Razorpay**: Validates session token, timing-safe HMAC-SHA256 signature (`razorpay_payment_id|razorpay_subscription_id`), live `GET /v1/subscriptions/{id}` status, plan/amount/currency mapping, and atomic SQLite claim (`processed_payments`) rejecting duplicate claims with HTTP 409 (while handling idempotent retries safely).
   - **PayPal**: Calls `GET /v1/billing/subscriptions/{id}` with OAuth2 token, verifies live status, plan ID, currency, and amount, and persists atomically in SQLite.
2. **Status Sync (`POST /api/billing/check-subscription-status`)**:
   - Queries provider APIs directly and returns HTTP `503` with `uncertain: true` if the provider API is temporarily unreachable so valid subscribers are never falsely downgraded.
3. **Cancellation (`POST /api/billing/cancel-subscription`)**:
   - Verifies stored ownership signature, requests cancellation via the provider API, and marks cancelled locally only after provider confirmation.
4. **Webhook Endpoints (Required for Reliable Recurring Billing)**:
   - **Razorpay Webhook**: `POST /api/webhooks/razorpay`
     - Verify `X-Razorpay-Signature` against raw request body using `RAZORPAY_WEBHOOK_SECRET` (returns HTTP 503 if unset).
     - Register in Razorpay Dashboard for: `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed`, `payment.failed`, `refund.processed`.
   - **PayPal Webhook**: `POST /api/webhooks/paypal`
     - Verified via PayPal's official `POST /v1/notifications/verify-webhook-signature` API using `PAYPAL_WEBHOOK_ID` (returns HTTP 503 if unset).
     - Register in PayPal Developer Dashboard for: `BILLING.SUBSCRIPTION.ACTIVATED`, `BILLING.SUBSCRIPTION.RENEWED`, `BILLING.SUBSCRIPTION.CANCELLED`, `BILLING.SUBSCRIPTION.EXPIRED`, `BILLING.SUBSCRIPTION.SUSPENDED`, `BILLING.SUBSCRIPTION.PAYMENT.FAILED`, `PAYMENT.SALE.COMPLETED`, `PAYMENT.SALE.DENIED`, `PAYMENT.SALE.REFUNDED`, `PAYMENT.SALE.REVERSED`.
   - All webhook events are deduplicated in the `webhook_events` SQLite table.

---

### 5. Automated SQLite Backups & Recovery

- On startup before applying any new schema migration to an existing database file, `server/billingDb.ts` creates a timestamped `VACUUM INTO` snapshot alongside the DB file.
- Schedule regular off-host backups of `BILLING_DB_PATH` (using `sqlite3` `.backup` or `VACUUM INTO`) and verify restoration periodically.
- Never delete or reset `subscriptions` or `processed_payments` in production.

---

### 6. Obtaining Credentials

#### A. Razorpay (India)
1. Sign in to [Razorpay Dashboard](https://dashboard.razorpay.com/).
2. Generate Live API Keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`) under **Settings -> API Keys**.
3. Create a Webhook pointing to `https://<your-domain>/api/webhooks/razorpay` and copy the secret into `RAZORPAY_WEBHOOK_SECRET`.

#### B. PayPal (International)
1. Sign in to [PayPal Developer Dashboard](https://developer.paypal.com/dashboard/).
2. Switch to **Live**, open **Apps & Credentials**, and copy `Client ID` and `Secret`.
3. Add a Webhook pointing to `https://<your-domain>/api/webhooks/paypal`, subscribe to the billing/sale events listed above, and copy its Webhook ID into `PAYPAL_WEBHOOK_ID`.


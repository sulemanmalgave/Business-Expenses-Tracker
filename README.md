# Business Expense Tracker – Small Business

Local-first bookkeeping application for freelancers and small businesses, with React 19, Vite 6, Tailwind CSS v4, IndexedDB (`BusinessExpenseTrackerDB` v3), Express, and persistent Node.js SQLite (`node:sqlite`) billing verification for **Razorpay** (India) and **PayPal** (Outside India).

## Prerequisites

- Node.js **22+** (required for built-in `node:sqlite`)
- `npm`

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment configuration and fill in sandbox credentials (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Run development server:
   ```bash
   npm run dev
   ```

## Production Build & Start

```bash
npm run lint    # TypeScript typecheck
npm test        # Automated unit & integration tests
npm run build   # Builds frontend (dist/) and compiles backend (server.js)
npm start       # Runs NODE_ENV-aware production server (node server.js)
```

## Billing & Hosting Notes

- Bookkeeping records remain local on each user's device in IndexedDB (`localStorage` mirror excludes large receipt binaries). Users should export regular JSON/CSV backups.
- Optional Pro subscription metadata, processed payment IDs, webhook event deduplication keys, and audit logs persist in SQLite (`BILLING_DB_PATH`).
- **Important**: Static-only hosting (e.g., `vercel.json`) cannot run `server.js`, webhooks, or `node:sqlite`. Deploy to a persistent Node.js 22+ host with persistent disk storage. See [docs/PAYMENT_INTEGRATION_GUIDE.md](docs/PAYMENT_INTEGRATION_GUIDE.md) and [microsoft-store/SUBMISSION_GUIDE.md](microsoft-store/SUBMISSION_GUIDE.md).


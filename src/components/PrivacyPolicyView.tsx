import React from 'react';
import {
  Shield,
  Database,
  CreditCard,
  Share2,
  Lock,
  Clock,
  Sliders,
  Globe,
  FileText,
  Mail,
  ArrowLeft,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Users,
  RefreshCw,
} from 'lucide-react';

interface PrivacyPolicyViewProps {
  onBack?: () => void;
  backLabel?: string;
  isPublicStandalone?: boolean;
}

const POLICY_SECTIONS = [
  { id: 'scope', label: '1. Introduction & Scope' },
  { id: 'information-stored', label: '2. Information Collected or Stored' },
  { id: 'local-storage', label: '3. Local Storage & Offline Use' },
  { id: 'payment-processing', label: '4. Payment Processing (Razorpay & PayPal)' },
  { id: 'how-used', label: '5. How Information Is Used' },
  { id: 'data-sharing', label: '6. Data Sharing & Third Parties' },
  { id: 'security', label: '7. Security Practices' },
  { id: 'retention', label: '8. Data Retention' },
  { id: 'user-controls', label: '9. User Rights, Export & Deletion' },
  { id: 'children', label: '10. Children’s Privacy' },
  { id: 'international', label: '11. International Processing' },
  { id: 'changes', label: '12. Changes to This Policy' },
  { id: 'contact', label: '13. Contact & Support' },
];

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  onBack,
  backLabel = 'Back',
  isPublicStandalone = false,
}) => {
  const scrollToSection = (id: string) => {
    const el = document.getElementById(`privacy-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      className={`${
        isPublicStandalone
          ? 'min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4 py-8 sm:px-6 lg:px-8'
          : ''
      }`}
    >
      <div className="max-w-4xl mx-auto space-y-6 py-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors pointer-events-auto cursor-pointer"
            id="privacy-back-btn"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>
        )}

        {/* Policy Header */}
        <header className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 bg-blue-600/10 dark:bg-blue-500/15 border border-blue-500/20 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Business Expense Tracker – Small Business
                </p>
                <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight">
                  Privacy Policy
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                Effective: December 23, 2026
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                Version 2.1
              </span>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            This Privacy Policy explains how <strong>Business Expense Tracker – Small Business</strong> handles your
            business records, device storage, and optional Pro subscription payments. We wrote this policy in plain
            language so you know clearly what stays on your device and what is shared when you purchase or manage a
            subscription.
          </p>

          {/* Quick Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <Database className="w-4 h-4 text-blue-500 shrink-0" />
                <span>Local Financial Records</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Income, expenses, clients, invoices, and receipts are stored locally on your device in IndexedDB and browser storage.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <CreditCard className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Regional Payment Gateways</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Optional Pro subscriptions are processed through <strong>Razorpay</strong> (India) and <strong>PayPal</strong> (outside India), backed by our persistent billing database.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <CheckCircle2 className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>No Ad Trackers</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                We do not sell your financial data or include third-party advertising or analytics SDKs.
              </p>
            </div>
          </div>
        </header>

        {/* Table of Contents */}
        <nav
          aria-label="Privacy Policy Contents"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-sm"
        >
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">
            Contents
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            {POLICY_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => scrollToSection(sec.id)}
                className="text-left text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 px-2.5 py-1.5 rounded-lg transition-colors pointer-events-auto cursor-pointer"
              >
                {sec.label}
              </button>
            ))}
          </div>
        </nav>

        {/* Policy Body */}
        <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm divide-y divide-slate-100 dark:divide-slate-800 space-y-8">
          {/* Section 1 */}
          <section id="privacy-scope" className="scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-500 shrink-0" />
              <span>1. Introduction and Application Scope</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              This Privacy Policy applies to the <strong>Business Expense Tracker – Small Business</strong> web
              application, installed Progressive Web App (PWA), and Windows/Microsoft Store packaged application
              (collectively, the &ldquo;Application&rdquo;).
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              The Application is designed for freelancers, consultants, and small business owners to record income and
              expenses, manage client details, generate invoices and financial statements, and optionally subscribe to
              Pro features. By using the Application, you acknowledge the data handling practices described below.
            </p>
          </section>

          {/* Section 2 */}
          <section id="privacy-information-stored" className="pt-7 scroll-mt-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-5 h-5 text-blue-500 shrink-0" />
              <span>2. Information Collected or Stored</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              We distinguish clearly between information stored only on your local device and limited billing
              information sent to and stored by our billing server and payment providers when you use optional Pro
              subscription features.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  A. Stored Locally on Your Device
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Entered by you and stored in your browser/app storage (not sent to our servers):
                </p>
                <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
                  <li><strong>Business &amp; workspace profile:</strong> business name, owner/manager name, optional contact email, business type, base currency, tax reserve percentage, financial year start, display format preferences, and a locally generated workspace ID used only to associate optional Pro subscriptions.</li>
                  <li><strong>Income &amp; expense records:</strong> amounts, dates, descriptions, types, currencies, exchange rates, payment methods, accounts, transfer tags, projects, and notes.</li>
                  <li><strong>Client records:</strong> client names, company names, emails, phone numbers, billing addresses, tax/GST identifiers, notes, and archive status.</li>
                  <li><strong>Invoices, estimates &amp; recurring bills:</strong> line items, tax rates, invoice totals, recurring bill schedules, and due dates.</li>
                  <li><strong>Receipt attachments:</strong> receipt files (JPEG, PNG, WebP, or PDF attachments) that you attach to transactions.</li>
                  <li><strong>Categories &amp; statements:</strong> default and custom categories, plus locally generated financial reports and statements.</li>
                  <li><strong>Local App Lock protection (Pro):</strong> your chosen workspace display name, salted PBKDF2-SHA256 hash (100,000 iterations) of your 6-digit PIN, optional recovery question, and salted hash of your recovery answer. (Legacy SHA-256 credentials are automatically upgraded on sign-in.)</li>
                  <li><strong>App preferences:</strong> light/dark theme choice, recent in-app search terms, last backup timestamp, PIN lockout counters, and pre-restore safety snapshots.</li>
                </ul>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  B. Stored &amp; Transmitted for Optional Pro Subscriptions
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Only used if you subscribe to, verify, restore, or cancel a Pro plan:
                </p>
                <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
                  <li><strong>Checkout request details:</strong> local workspace ID, selected plan (Pro Monthly or Pro Yearly), selected billing region (India or International), and your profile owner name and email (when provided and valid).</li>
                  <li><strong>Subscription status &amp; identifiers:</strong> payment provider name (Razorpay or PayPal), subscription ID, payment ID, checkout session token, verification signature, plan interval, billing currency/amount, subscription status, cancellation preference, renewal/expiry date, and webhook/audit event logs.</li>
                  <li><strong>Payment credentials:</strong> entered directly with Razorpay or PayPal during checkout. The Application does <strong>not</strong> collect or store complete card numbers, CVV codes, UPI PINs, bank passwords, or PayPal account passwords.</li>
                </ul>
              </div>
            </div>
          </section>

          {/* Section 3 */}
          <section id="privacy-local-storage" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <RefreshCw className="w-5 h-5 text-blue-500 shrink-0" />
              <span>3. Local Storage and Offline Functionality</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              The Application stores your financial records locally on your device using standard web storage
              technologies:
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong>IndexedDB (<code>BusinessExpenseTrackerDB</code> v3):</strong> primary local database storing your transactions, categories, recurring bills, business profile, client directory, invoices, attached receipt files, pre-restore safety snapshots, and metadata.</li>
              <li><strong>localStorage:</strong> stores secondary mirrors of workspace data (excluding large receipts), theme preferences, multi-business workspace lists, workspace identifier, recent search queries, last backup timestamp, failed PIN lockout state, and hashed local App Lock credentials.</li>
              <li><strong>sessionStorage:</strong> stores a temporary session flag indicating whether the PIN lock is unlocked in the current browser tab or app window.</li>
            </ul>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Your day-to-day bookkeeping records (transactions, clients, categories, receipts, invoices, and statements)
              remain on your device and are <strong>not</strong> uploaded to any remote server. An internet connection
              is required only for initial app loading, updates, and optional Pro subscription checkout, status
              verification, restoration, or cancellation.
            </p>
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1 leading-relaxed">
                <p className="font-bold">Important Notice About Browser &amp; Device Storage</p>
                <p>
                  Local browser and PWA storage is <strong>not permanent or guaranteed storage</strong>. Clearing your
                  browser or site data, resetting the application, uninstalling the app, switching devices, or
                  experiencing operating system or hardware failure will remove locally stored financial records. We
                  strongly recommend exporting regular JSON backups or CSV files from <strong>Backup &amp; Restore</strong> and
                  keeping them in a safe location you control.
                </p>
              </div>
            </div>
          </section>

          {/* Section 4 */}
          <section id="privacy-payment-processing" className="pt-7 scroll-mt-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-blue-500 shrink-0" />
              <span>4. Payment Processing and Third-Party Providers</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Core bookkeeping features are available on the Free Plan without payment. If you choose to purchase or
              renew an optional Pro subscription (Pro Monthly or Pro Yearly), payment processing is handled by one of
              two independent payment providers based on your selected billing region:
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* India - Razorpay */}
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    India (INR ₹)
                  </span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">Razorpay</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Customers in India use <strong>Razorpay</strong> to purchase or renew Pro subscriptions. When you
                  start checkout, our backend server sends your selected plan, billing interval, and (if provided in
                  your profile) your contact email to Razorpay to create a subscription. Razorpay’s hosted checkout
                  script (<code>checkout.razorpay.com</code>) is loaded in your browser and may be prefilled with your
                  profile name and email.
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Razorpay also sends signed webhook notifications to our billing backend for renewals, cancellations,
                  payment failures, suspensions, and refunds. Razorpay independently processes payment methods under
                  Razorpay’s own privacy policy.
                </p>
                <a
                  href="https://razorpay.com/privacy-policy/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline pointer-events-auto"
                >
                  <span>Read Razorpay Privacy Policy</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {/* Outside India - PayPal */}
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Outside India (USD $)
                  </span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">PayPal</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Customers outside India use <strong>PayPal</strong> to purchase or renew Pro subscriptions. When you
                  start checkout, our backend server sends your selected plan and (when provided in your profile) your
                  name and email address to PayPal’s Subscriptions API to create a checkout approval link. You complete
                  approval directly on PayPal’s website.
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  PayPal also sends verified webhook notifications to our billing backend for activations, renewals,
                  cancellations, suspensions, failed payments, and refunds. PayPal independently processes your PayPal
                  account and billing information under PayPal’s own privacy policy.
                </p>
                <a
                  href="https://www.paypal.com/in/legalhub/paypal/privacy-full"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline pointer-events-auto"
                >
                  <span>Read PayPal Privacy Statement</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <p>
                <strong>What our Application receives and retains from payment processing:</strong> When verifying,
                checking, restoring, cancelling, or receiving webhooks for a subscription, our backend receives limited
                billing metadata from Razorpay or PayPal—specifically your workspace ID, subscription identifier,
                payment identifier, cryptographic verification signature, subscription status, billing interval,
                currency/amount, next renewal or expiry date, and deduplicated webhook event IDs. This metadata is
                stored both in your local profile and in our persistent server-side SQLite billing database (including
                an audit trail of status transitions) to prevent replay abuse and confirm verified entitlements.
              </p>
              <p>
                The Application does <strong>not</strong> receive, access, or store your full credit/debit card number,
                CVV security code, bank login credentials, or PayPal account password. Both Razorpay and PayPal maintain
                their own independent privacy policies, security standards, and legal data-retention practices.
              </p>
            </div>
          </section>

          {/* Section 5 */}
          <section id="privacy-how-used" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-blue-500 shrink-0" />
              <span>5. How Information Is Used</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Information stored or processed by the Application is used strictly to deliver the features you request:
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li>To display and calculate your income, expenses, cash flow, category summaries, client profitability, tax reserve estimates, invoices, and statements locally on your device.</li>
              <li>To protect local workspace access for Pro users using your 6-digit PIN and optional recovery question.</li>
              <li>To export your data to CSV/Excel spreadsheets or JSON backup files and restore backups when requested by you.</li>
              <li>To create checkout sessions, verify payment authenticity, process provider webhooks idempotently, prevent duplicate payment claims, maintain a subscription audit trail, check active renewal standing, restore licenses by Subscription ID, and process cancellation requests for Pro subscriptions.</li>
            </ul>
          </section>

          {/* Section 6 */}
          <section id="privacy-data-sharing" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Share2 className="w-5 h-5 text-blue-500 shrink-0" />
              <span>6. Data Sharing and Disclosure</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              We do not sell, rent, or trade your personal or business financial information. Data flows are limited to
              the following:
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong>Local device processing:</strong> All accounting entries, clients, invoices, receipt images, and reports stay on your device unless you manually export and share a file yourself.</li>
              <li><strong>Application billing backend:</strong> Used only when you initiate Pro checkout, verify a payment, sync subscription status, recover a license by Subscription ID, cancel renewal, or receive provider webhooks. Your bookkeeping ledger is never sent to this backend.</li>
              <li><strong>Razorpay (India):</strong> Receives subscription creation, verification, status, and cancellation requests and sends webhooks for Indian Pro subscriptions.</li>
              <li><strong>PayPal (Outside India):</strong> Receives subscription creation, verification, status, and cancellation requests and sends webhooks for International Pro subscriptions.</li>
              <li><strong>Hosting infrastructure:</strong> Standard web requests to load the Application or call billing endpoints pass through the web hosting provider serving the Application, which may maintain standard technical server logs (such as IP address and request timestamps).</li>
              <li><strong>Analytics, advertising, and crash reporting:</strong> The Application does <strong>not</strong> include any third-party analytics services, advertising networks, tracking pixels, or automated crash-reporting SDKs.</li>
            </ul>
          </section>

          {/* Section 7 */}
          <section id="privacy-security" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Lock className="w-5 h-5 text-blue-500 shrink-0" />
              <span>7. Security Practices</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              We apply practical technical safeguards aligned with the Application’s architecture:
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong>Local PIN hashing &amp; lockout:</strong> For Pro App Lock users, your 6-digit access PIN and optional security recovery answer are hashed locally using salted PBKDF2-SHA256 (100,000 iterations) with persistent exponential backoff after repeated failed attempts. Expired or Free users are never locked out of their financial records.</li>
              <li><strong>Server-side secret isolation:</strong> Razorpay and PayPal API secrets, webhook secrets, and integrity signing keys are stored exclusively on the backend server in environment variables and are never included in frontend code or browser storage.</li>
              <li><strong>Payment verification, webhooks &amp; replay protection:</strong> Razorpay payments and webhooks are verified server-side using timing-safe HMAC-SHA256 signature verification and Razorpay API checks. PayPal subscriptions and webhooks are verified directly against PayPal’s REST APIs. Processed payment IDs and webhook event IDs are persisted in SQLite with atomic constraints to prevent replay abuse.</li>
              <li><strong>Backup restore protection:</strong> Restoring a JSON backup file restores your financial records and workspace preferences without trusting or overwriting verified subscription entitlements.</li>
              <li><strong>Honest disclosure on local data encryption:</strong> Financial records stored in IndexedDB and <code>localStorage</code> are isolated to the app’s browser origin, but they are <strong>not encrypted at rest by the Application</strong>. Anyone with unlocked access to your operating system profile or browser storage could inspect local records. Please protect your device with a strong OS password or Windows Hello, lock your screen when unattended, and keep exported backup files in secure storage.</li>
            </ul>
          </section>

          {/* Section 8 */}
          <section id="privacy-retention" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-500 shrink-0" />
              <span>8. Data Retention</span>
            </h2>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong>Local financial data:</strong> Retained on your device until you edit it, delete it, reset the application, clear site/browser data, or uninstall the app.</li>
              <li><strong>Persistent billing database:</strong> Checkout sessions, subscription status records, processed payment IDs, deduplicated webhook event IDs, and audit logs are retained in our server-side SQLite billing database to verify active entitlements, prevent replay abuse, reconcile renewals/refunds, and support auditing.</li>
              <li><strong>Payment provider records:</strong> Transaction, billing, invoice, and compliance records created during checkout are retained independently by Razorpay or PayPal in accordance with their respective privacy policies and applicable financial, tax, and anti-fraud laws.</li>
            </ul>
          </section>

          {/* Section 9 */}
          <section id="privacy-user-controls" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-blue-500 shrink-0" />
              <span>9. User Rights and Controls (Export, Backup &amp; Deletion)</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              You have direct control over the data stored in the Application:
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <li><strong>Export your data:</strong> Export transactions, reports, and statements as Excel-compatible CSV files or printable PDFs at any time—including on the Free Plan or after subscription expiry.</li>
              <li><strong>Backup and restore:</strong> Download a complete JSON backup (including transactions, categories, clients, recurring bills, invoices, receipt files, and profile) from <strong>Backup &amp; Restore</strong>, and restore or merge backups on any device.</li>
              <li><strong>Delete individual records:</strong> Delete individual transactions, custom categories, recurring bills, or archive clients directly inside the Application.</li>
              <li><strong>Delete Local App Data (Reset Application):</strong> Available in <strong>Backup &amp; Restore</strong>, the <strong>Reset Application</strong> option clears locally stored transactions, custom categories, recurring bills, clients, invoices, attached receipt images in IndexedDB, recent searches, pre-restore snapshots, and secondary workspace records, returning the local app to a clean state.</li>
              <li><strong>What local deletion cannot delete:</strong> Resetting the Application or clearing browser data deletes data only on your device. It <strong>cannot</strong> delete billing/audit records required for entitlement verification or payment, subscription, billing, or tax records held independently by <strong>Razorpay</strong> or <strong>PayPal</strong>, nor does deleting local app data automatically cancel an active recurring subscription. To cancel a subscription, use <strong>Cancel Renewal</strong> under <strong>My Subscription</strong> or cancel directly inside your Razorpay or PayPal account.</li>
            </ul>
          </section>

          {/* Section 10 */}
          <section id="privacy-children" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-500 shrink-0" />
              <span>10. Children’s Privacy</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Business Expense Tracker – Small Business is a business bookkeeping tool intended for adults and business
              operators. It is not directed to children under the age of 13 (or the minimum age required in your
              jurisdiction), and we do not knowingly collect personal information from children.
            </p>
          </section>

          {/* Section 11 */}
          <section id="privacy-international" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Globe className="w-5 h-5 text-blue-500 shrink-0" />
              <span>11. International Data Processing</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Your accounting records stay locally on your device in the country where you use the Application. However,
              if you purchase a Pro subscription, your payment and subscription requests may be processed across
              international borders by our hosting infrastructure, Razorpay (for Indian customers), or PayPal (for
              customers outside India) in accordance with each provider’s privacy policy and applicable data protection
              laws.
            </p>
          </section>

          {/* Section 12 */}
          <section id="privacy-changes" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-500 shrink-0" />
              <span>12. Changes to This Policy</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              We may update this Privacy Policy from time to time if application features, storage mechanisms, payment
              providers, or legal requirements change. When we make updates, we will update the Effective Date and
              Policy Version at the top of this page. Continued use of the Application after an update means you
              acknowledge the revised policy.
            </p>
          </section>

          {/* Section 13 */}
          <section id="privacy-contact" className="pt-7 scroll-mt-6 space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Mail className="w-5 h-5 text-blue-500 shrink-0" />
              <span>13. Contact and Support Information</span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              If you have questions about this Privacy Policy, local data controls, or subscription billing inquiries,
              please contact the application publisher using the official support contact details listed on the
              Microsoft Store product page for <strong>Business Expense Tracker – Small Business</strong>.
            </p>
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/70 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <p><strong>Application:</strong> Business Expense Tracker – Small Business</p>
              <p><strong>Publisher &amp; Support Contact:</strong> Provided by the publisher on the official store listing and publisher website before public release.</p>
              <p>
                <strong>Payment Provider Privacy Policies:</strong>{' '}
                <a
                  href="https://razorpay.com/privacy-policy/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                >
                  Razorpay (India)
                </a>{' '}
                •{' '}
                <a
                  href="https://www.paypal.com/in/legalhub/paypal/privacy-full"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                >
                  PayPal (International)
                </a>
              </p>
            </div>
          </section>
        </article>
      </div>
    </div>
  );
};

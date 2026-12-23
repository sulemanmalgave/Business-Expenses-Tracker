# Microsoft Store Listing: Business Expense Tracker – Small Business

## 1. Product Identity
- **App Title**: Business Expense Tracker – Small Business
- **Short Title / Tile Name**: ExpenseTrack (12 characters)
- **Primary Category**: Business & Finance > Accounting & Taxes
- **Secondary Category**: Productivity
- **Age Rating**: Everyone / 3+ (No unmoderated user content, no gambling, no violence)
- **Supported Operating Systems**: Windows 10 (version 1903 or higher), Windows 11, Web
- **Supported Architectures**: x64, x86, ARM64 (Platform-independent PWA / MSIX)
- **Pricing & Monetization**: 
  - Free Starter Tier: Up to 50 transactions, 5 clients, 3 invoices, 1 recurring bill, always-free CSV export, and full JSON backup/restore.
  - Optional Pro Subscriptions: Pro Monthly (₹199/mo in India via Razorpay; $2.99/mo outside India via PayPal) and Pro Yearly (₹1,999/yr in India via Razorpay; $29.99/yr outside India via PayPal) unlock unlimited records, 6-digit PIN App Lock, advanced analytics, PDF statements, receipt attachments, and multiple businesses. Expiry never locks users out of existing data or exports.

---

## 2. Short Description (up to 100 characters)
Track income, expenses, cash flow, and client invoices with a local-first small business ledger.

---

## 3. Full Description
**Business Expense Tracker – Small Business** is a local-first financial management and bookkeeping application built for freelancers, consultants, contractors, and small business owners.

Your core bookkeeping records (transactions, clients, invoices, categories, recurring bills, and receipts) are stored locally on your device using IndexedDB so you can track finances without mandatory cloud accounting accounts. Optional Pro subscriptions are available for unlimited records and advanced reporting.

### Key Capabilities:
- **Financial Dashboard**: Monitor Total Income, Total Expenses, Net Cash Flow, and operating margins with decimal-safe financial calculations.
- **Dynamic Period Filters**: View finances by This Month, Last Month, Financial Year (April–March or January–December), All Time, or custom date ranges.
- **Client Invoices & Estimates**: Generate professional invoices with customizable tax/GST rates, itemized line items, print/PDF previews, and one-click income ledger recording.
- **Account Transfer Isolation**: Transfers between checking, savings, and cash accounts are recorded accurately without distorting income or expense metrics.
- **Flexible Categorization**: Categorize overhead costs and income streams with custom color-coded categories, client tags, and project tags.
- **Project & Client Profitability**: Track net revenue contributions per client or project without double-counting.
- **Scheduled Obligations & Cash Flow Forecasting**: Set recurring reminders for subscriptions, rent, and retainers. Preview projected 30-day and 60-day cash outflows.
- **Receipt & Attachment Ingest (Pro)**: Attach digital receipts (PDF, PNG, JPG, WebP) directly to transactions stored in local IndexedDB.
- **App Lock Workspace Protection (Pro)**: Optional 6-digit PIN protection (PBKDF2-SHA256 hashed with lockout backoff). Never locks out expired subscribers from their records.
- **Free, Unrestricted Data Export**: Export standard bookkeeping CSV or Excel-compatible spreadsheets without paywalls.
- **Local Data Ownership & Backups**: Uses IndexedDB storage on your device with full JSON backup (including invoices and receipts) and duplicate-aware restore. Regular backups are recommended since browser/app storage is not permanent.
- **Indian & Global Localization**: Supports Indian Rupee (₹) with Lakhs/Crores numbering (`1,50,000.00`), USD ($), GBP (£), EUR (€), and customizable fiscal year start.

---

## 4. Key Search Keywords (Search Terms)
1. expense tracker
2. small business accounting
3. business expense manager
4. income and expense ledger
5. invoice generator
6. cash flow tracker
7. local bookkeeping
8. profit and loss reports

---

## 5. Privacy Policy & Disclosures
- **Privacy Policy URL**: `https://business-expenses-tracker.vercel.app/privacy-policy` (standalone public HTML page accessible without login; `/privacy-policy.html` also resolves to the exact same page)
- **Local Bookkeeping Data**: Income, expenses, clients, invoices, categories, recurring bills, and receipt attachments are stored locally on the user's device (IndexedDB and localStorage) and are not uploaded to remote accounting servers.
- **Optional Subscription Payments**: Customers in India purchasing Pro subscriptions pay via **Razorpay** (`https://razorpay.com/privacy-policy/`). Customers outside India pay via **PayPal** (`https://www.paypal.com/in/legalhub/paypal/privacy-full`). The application's billing backend persists limited subscription status, plan metadata, deduplicated webhook events, audit logs, and transaction identifiers in SQLite to verify and manage Pro entitlements.
- **Third-Party Analytics / Ads**: None. Zero analytics SDKs, advertising frameworks, or crash-reporting trackers are present.
- **Internet Permission**: Required for PWA asset updates and optional Pro subscription checkout, verification, cancellation, and restoration.

---

## 6. Recommended Screenshots Checklist
1. **Dashboard Overview**: Financial KPIs (Total Income, Total Expenses, Net Cash Flow), Period Filter bar, Visual Trend chart, and Expense Breakdown.
2. **Income & Expense Ledger**: Detailed transaction table showing dates, descriptions, categories, project tags, and payment methods.
3. **Client Invoice & Estimate Builder**: Clean line-item editor with GST/tax calculation and print preview.
4. **Profit & Loss Statement & Reports**: Financial reporting view showing project profitability breakdown and Excel/CSV export options.
5. **Scheduled Obligations & Cash Flow Forecast**: 30-day and 60-day projected outflows with overdue indicators.
6. **Data Ownership & Backup Center**: IndexedDB local storage status, JSON backup export, duplicate-safe restore, and Reset Application dialog.

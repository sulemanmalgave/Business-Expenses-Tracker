# Microsoft Partner Center Submission Guide

This guide details the exact steps to submit **Business Expense Tracker – Small Business** to the Microsoft Store.

---

## Method 1: PWABuilder (Recommended by Microsoft)

Microsoft's official tool for publishing PWAs to the Microsoft Store is **PWABuilder**:

1. **Deploy Production Web App & Backend**:
   Ensure the production build and Express billing server are hosted on your public HTTPS domain (`[PUBLISHER_TO_PROVIDE_PUBLIC_HTTPS_ORIGIN]`) with `NODE_ENV=production` and live environment variables configured (`SERVER_INTEGRITY_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PLAN_MONTHLY`, `RAZORPAY_PLAN_YEARLY`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV=live`, `APP_URL`).
   The app includes:
   - Valid `manifest.webmanifest` with genuine PNG icons (`icon-192.png`, `icon-512.png`, `icon-512-maskable.png`).
   - Active Service Worker (`/sw.js`) for offline shell caching.
   - Standalone public Privacy Policy accessible without login at `/privacy-policy` (and `/privacy-policy.html`).

2. **Generate the Windows Package (MSIX)**:
   - Navigate to [PWABuilder](https://www.pwabuilder.com/).
   - Enter your public HTTPS app URL (`https://business-expenses-tracker.vercel.app`) and click **Start**.
   - Review the PWABuilder audit (Manifest, Service Worker, Security).
   - Click **Package for Stores** -> **Windows**.
   - Enter your **Partner Center Package Identity Details** (from your Microsoft Partner Center reservation):
     - **Package ID / Name**: `[PUBLISHER_TO_PROVIDE_PACKAGE_ID]`
     - **Publisher ID**: `[PUBLISHER_TO_PROVIDE_PUBLISHER_ID]`
     - **Publisher Display Name**: `[PUBLISHER_TO_PROVIDE_PUBLISHER_NAME]`
     - **Package Version**: `1.2.0.0`
   - Download the generated `.msixbundle` / `.zip` package.

3. **Submit to Microsoft Partner Center**:
   - Log into [Microsoft Partner Center](https://partner.microsoft.com/dashboard).
   - Under **Apps & Games**, reserve the name **Business Expense Tracker – Small Business**.
   - Fill in **Product details**:
     - Use accurate copy from `microsoft-store/STORE_LISTING.md`.
     - Upload product screenshots.
     - Provide your standalone public HTTPS Privacy Policy URL (`https://business-expenses-tracker.vercel.app/privacy-policy`) and official publisher support email/website.
   - Under **Packages**, upload the `.msixbundle` downloaded from PWABuilder.
   - Configure **Pricing and availability** (Free base app with external/optional Pro subscriptions via Razorpay/PayPal — verify Microsoft Store policy compliance for external billing in your selected markets).
   - Complete the **Age ratings** questionnaire.
   - Submit for certification review.

---

## Method 2: Direct PWA Submission in Partner Center

Microsoft Partner Center also supports submitting a PWA directly using your hosted HTTPS URL:
1. In Partner Center, select **New app** -> **Progressive Web App**.
2. Enter your hosted HTTPS URL.
3. Validate manifest, icons, and service worker.
4. Complete store listing, privacy policy URL, and support contact details before submitting.

---

## Verification Checklist Before Final Submission

- [ ] Hosted on live public HTTPS domain (`https://business-expenses-tracker.vercel.app`).
- [ ] `NODE_ENV=production` enabled and strong `SERVER_INTEGRITY_SECRET` set.
- [ ] Live Razorpay & PayPal credentials configured on backend (not sandbox/test mode).
- [ ] Standalone public Privacy Policy returns HTTP 200 without login at `https://business-expenses-tracker.vercel.app/privacy-policy`.
- [ ] Service Worker caches app shell cleanly without hijacking `/privacy-policy` or `/privacy-policy.html`.
- [ ] Automated test suite (`npx tsx tests/runAllTests.ts`), `npm run build`, and `npm run lint` pass with 0 errors.
- [ ] No `window.alert`, `window.confirm`, or `window.prompt` calls remain.
- [ ] Zero API secrets present in client bundle or public endpoints.

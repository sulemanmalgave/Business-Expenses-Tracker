import React from 'react';
import { Scale, FileText, CheckCircle2, ShieldAlert, Key, ArrowLeft } from 'lucide-react';

interface TermsOfServiceViewProps {
  onBack?: () => void;
}

export const TermsOfServiceView: React.FC<TermsOfServiceViewProps> = ({ onBack }) => {
  return (
    <div className="max-w-4xl mx-auto space-y-8 py-4">
      {onBack && (
        <button
          onClick={onBack}
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors pointer-events-auto"
          id="terms-back-btn"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      )}

      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-500 rounded-xl flex items-center justify-center">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-500">Legal Agreement</span>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white leading-tight">Terms of Service</h1>
          </div>
        </div>
        <p className="text-xs text-slate-400 dark:text-slate-500 font-mono">Last Updated December 23, 2026 • Version 1.2.0</p>
      </header>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 md:p-8 space-y-6 shadow-sm">
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-500" />
            <span>1. Acceptance of Terms</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            By installing or using <strong>Business Expense Tracker – Small Business</strong> (via web browser, Progressive Web App, or Microsoft Store package), you agree to these Terms of Service. If you do not agree, stop using the application and remove it from your device.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Key className="w-5 h-5 text-indigo-500" />
            <span>2. Plans, Quotas, and Recurring Subscriptions</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            The Free Starter Plan includes core income and expense tracking for up to <strong>50 transactions</strong>, <strong>5 client profiles</strong>, <strong>3 invoices</strong>, and <strong>1 recurring bill</strong>, along with always-free CSV export and JSON backup/restore.
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Optional <strong>Pro Monthly</strong> and <strong>Pro Yearly</strong> recurring subscriptions unlock unlimited records, 6-digit PIN App Lock, advanced analytics, printable PDF statements, receipt attachments, batch receipt parsing, and multiple business workspaces. Subscriptions in India are billed in INR via{' '}
            <a href="https://razorpay.com/privacy-policy/" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 underline">Razorpay</a>{' '}
            (₹199/month or ₹1,999/year). Subscriptions outside India are billed in USD via{' '}
            <a href="https://www.paypal.com/in/legalhub/paypal/privacy-full" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 underline">PayPal</a>{' '}
            ($2.99/month or $29.99/year). Subscriptions renew automatically until cancelled through the Subscription page or directly with the payment provider. Expiry never locks you out of existing records or exports. Resetting or uninstalling the app on your device does not cancel an active subscription.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
            <span>3. Local Storage and User Backups</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Bookkeeping records are stored locally in your browser/app IndexedDB and localStorage on your device. Local browser storage is not permanent or guaranteed; clearing browser/app data, resetting the application, uninstalling, or experiencing device failure can permanently delete local records. You are responsible for regularly exporting JSON backups and CSV files to protect your business records.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-indigo-500" />
            <span>4. Disclaimer of Liability</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            This software is provided &ldquo;AS IS&rdquo; without warranties of any kind, express or implied, to the maximum extent permitted by applicable law.
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            The publisher is not liable for business losses, incorrect tax filings, operational interruptions, or local data loss arising from use of this application. Always review financial reports with a qualified accountant or tax advisor before filing official tax or statutory statements.
          </p>
        </section>
      </div>
    </div>
  );
};

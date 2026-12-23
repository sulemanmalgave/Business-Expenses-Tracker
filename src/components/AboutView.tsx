import React from 'react';
import { Info, Sparkles, PhoneCall, History, Check, ArrowLeft, Layers, Heart } from 'lucide-react';

interface AboutViewProps {
  onBack?: () => void;
  onNavigate?: (tab: string) => void;
}

export const AboutView: React.FC<AboutViewProps> = ({ onBack, onNavigate }) => {
  return (
    <div className="max-w-4xl mx-auto space-y-8 py-4">
      {onBack && (
        <button
          onClick={onBack}
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors pointer-events-auto"
          id="about-back-btn"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      )}

      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <img
            src="/app-icon.png"
            alt="Business Expense Tracker"
            className="w-12 h-12 rounded-2xl shadow-md object-contain border border-slate-700/60 bg-blue-600/10 shrink-0"
          />
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-500">Suite Information</span>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white leading-tight">About Business Expense Tracker</h1>
          </div>
        </div>
        <p className="text-xs text-slate-400 dark:text-slate-500 font-mono">App Version 1.2.0 • Built for Web &amp; Windows</p>
      </header>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 md:p-8 space-y-8 shadow-sm">
        {/* Core Description block */}
        <div className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-500" />
            <span>Product Mission</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <strong>Business Expense Tracker – Small Business</strong> is a local-first finance and bookkeeping application designed for freelancers, consultants, agencies, and small business owners. Financial records (income, expenses, clients, invoices, and receipts) are stored locally in your browser&apos;s IndexedDB storage on your device, with no ad trackers or analytics SDKs. Optional Pro subscriptions are processed through Razorpay (India) or PayPal (outside India).
          </p>
        </div>

        {/* Feature Checklists */}
        <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Core Feature Overview</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              {
                title: 'Local-First Bookkeeping Ledger',
                desc: 'Store transactions, clients, invoices, and receipts locally on your device using IndexedDB without mandatory cloud accounts.',
              },
              {
                title: 'Dynamic Financial Analytics',
                desc: 'Analyze income, expenses, category distributions, cash-flow trends, and Profit & Loss statements.',
              },
              {
                title: 'Always-Free Export & Backup',
                desc: 'Download CSV spreadsheets or full JSON backup archives at any time to keep independent copies of your records.',
              },
              {
                title: 'Web & Windows PWA Support',
                desc: 'Designed for desktop, laptop, and tablet displays with standalone Progressive Web App support.',
              },
            ].map((item, id) => (
              <div key={id} className="flex gap-3 items-start">
                <div className="w-5 h-5 rounded-full bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">{item.title}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed mt-0.5">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Release Notes section */}
        <div className="space-y-4 pt-6 border-t border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
            <History className="w-4 h-4 text-indigo-500" />
            <span>Product Release Notes (v1.2.0)</span>
          </h2>
          
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-slate-50 dark:bg-slate-800/20 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 space-y-1.5">
              <span className="inline-block text-[9px] font-bold bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded uppercase">December 2026 Release (v1.2.0)</span>
              <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">Production readiness, security hardening, and privacy transparency upgrade:</p>
              <ul className="list-disc pl-5 text-[11px] text-slate-600 dark:text-slate-400 space-y-1.5">
                <li>Upgraded Privacy Policy (v2.1) with accurate disclosures for local IndexedDB v3 storage, persistent server-side SQLite billing metadata, webhooks, and Razorpay (India) / PayPal (International) processing at <code>/privacy-policy</code>.</li>
                <li>Hardened server-side billing verification, Razorpay &amp; PayPal webhook endpoints, replay protection, audit logging, and strict live/sandbox environment separation.</li>
                <li>Upgraded Pro App Lock to salted PBKDF2-SHA256 hashing with persistent lockout backoff while guaranteeing expired subscribers are never locked out of their financial records.</li>
                <li>Improved IndexedDB v3 persistence with separate invoices/receipts/snapshots stores, per-business workspace isolation, and honest storage quota diagnostics.</li>
                <li>Updated PNG PWA icons, service worker API bypass, and manifest configuration for Microsoft PWABuilder compatibility.</li>
              </ul>
            </div>
          </div>
        </div>

        {/* Support & developer footer */}
        <div className="pt-6 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Heart className="w-4 h-4 text-rose-500 fill-rose-500" />
            <span>Business Expense Tracker – Small Business</span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/privacy-policy"
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition-colors pointer-events-auto"
            >
              Privacy Policy
            </a>
            <button
              type="button"
              onClick={() => onNavigate?.('help')}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors pointer-events-auto shadow-sm"
              id="about-support-btn"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Help &amp; Support</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

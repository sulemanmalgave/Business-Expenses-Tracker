import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronUp, Copy, CheckCircle2, Ticket, LifeBuoy, ArrowLeft } from 'lucide-react';
import { FREE_LIMITS } from '../utils/subscriptionService';

interface HelpSupportViewProps {
  onBack?: () => void;
}

export const HelpSupportView: React.FC<HelpSupportViewProps> = ({ onBack }) => {
  const [ticketName, setTicketName] = useState('');
  const [ticketEmail, setTicketEmail] = useState('');
  const [ticketSubject, setTicketSubject] = useState('General Inquiry');
  const [ticketMessage, setTicketMessage] = useState('');
  const [copiedSummary, setCopiedSummary] = useState(false);

  // FAQ Expand state
  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);

  const toggleFaq = (index: number) => {
    setExpandedFaq(expandedFaq === index ? null : index);
  };

  const handleCopySupportRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketName.trim() || !ticketEmail.trim() || !ticketMessage.trim()) return;

    const formatted = [
      `Application: Business Expense Tracker – Small Business (v1.2.0)`,
      `Subject: ${ticketSubject}`,
      `Name: ${ticketName.trim()}`,
      `Contact Email: ${ticketEmail.trim()}`,
      ``,
      `Details:`,
      ticketMessage.trim(),
    ].join('\n');

    try {
      await navigator.clipboard.writeText(formatted);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }

    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 8000);
  };

  const faqItems = [
    {
      q: 'Where is my financial transaction data stored?',
      a: 'Your bookkeeping records (income, expenses, clients, invoices, categories, recurring bills, and receipts) are stored locally on your device using browser IndexedDB and localStorage. They are not uploaded to remote accounting servers. Because local browser storage can be cleared by browser/OS resets or uninstalls, export regular JSON backups.',
    },
    {
      q: 'How do I transfer my business records to another device?',
      a: 'Open the "Backup & Restore" view and click "Export Full Backup" to save a JSON file. On your new device or browser, open "Backup & Restore", click "Restore from Backup", select your JSON file, and choose Merge or Replace.',
    },
    {
      q: 'What are the limits on the Free Starter Plan?',
      a: `The Free Starter Plan includes up to ${FREE_LIMITS.transactions} transactions, ${FREE_LIMITS.clients} clients, ${FREE_LIMITS.invoices} invoices, and ${FREE_LIMITS.recurringBills} recurring bill, plus always-free CSV export and JSON backup/restore. Upgrading to Pro Monthly or Pro Yearly removes these quotas and unlocks App Lock (6-digit PIN), advanced analytics, receipt attachments, multiple businesses, and PDF statements.`,
    },
    {
      q: 'How are Pro subscriptions billed and restored?',
      a: 'Pro Monthly and Pro Yearly subscriptions are billed via Razorpay (INR) for customers in India and via PayPal (USD) for customers outside India. Subscription state is verified against the provider and persisted in our billing database. To restore an active subscription on a new browser or after clearing storage, open Subscription -> Restore License and enter your Razorpay (sub_...) or PayPal (I-...) Subscription ID.',
    },
    {
      q: 'What happens to my records if my Pro subscription expires?',
      a: 'Your financial records remain completely accessible and exportable forever. Pro-only features (such as App Lock, Statements, Analytics, Batch Receipts, and creating additional businesses) pause until renewal, and you are never locked out of viewing or exporting your data.',
    },
    {
      q: 'Does resetting the app cancel my Pro subscription?',
      a: 'No. Reset Application only deletes financial data stored locally on your device. To stop recurring renewals, cancel from the Subscription page or directly inside your Razorpay/PayPal account.',
    },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-8 py-4">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors pointer-events-auto"
          id="help-back-btn"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      )}

      <header className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-500 rounded-xl flex items-center justify-center">
            <LifeBuoy className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-500">Resource Desk</span>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white leading-tight">Help &amp; Support Hub</h1>
          </div>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Review common bookkeeping, backup, and billing questions or prepare a formatted support request.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left column: FAQ accordion & troubleshooting */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5 border-b border-slate-100 dark:border-slate-800 pb-2">
              <HelpCircle className="w-4 h-4 text-indigo-500" />
              <span>Frequently Asked Questions</span>
            </h2>

            <div className="space-y-2">
              {faqItems.map((item, idx) => {
                const isOpen = expandedFaq === idx;
                return (
                  <div
                    key={idx}
                    className="border border-slate-100 dark:border-slate-800/80 rounded-2xl overflow-hidden hover:border-slate-200 dark:hover:border-slate-700 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFaq(idx)}
                      className="w-full flex items-center justify-between p-4 text-left text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/20 pointer-events-auto transition-colors"
                      aria-expanded={isOpen}
                    >
                      <span>{item.q}</span>
                      {isOpen ? <ChevronUp className="w-4 h-4 text-indigo-500 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
                    </button>

                    {isOpen && (
                      <div className="p-4 pt-1 border-t border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-800/10">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed font-sans">{item.a}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-sm space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Subscription Restoration</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed font-sans">
              If you have an active Pro Monthly or Pro Yearly subscription through Razorpay or PayPal and reinstalled or switched browsers, open <strong>Subscription → Restore License</strong> and enter your Subscription ID (<code className="font-mono">sub_...</code> or <code className="font-mono">I-...</code>) to re-verify your entitlement with the payment provider.
            </p>
          </section>
        </div>

        {/* Right column: Support Request Summary Builder */}
        <div className="lg:col-span-5">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800/60 pb-3">
              <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Ticket className="w-4 h-4 text-indigo-500" />
                <span>Prepare Support Request</span>
              </h2>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                Format your inquiry and send it to the official publisher support contact listed on the Microsoft Store product listing.
              </p>
            </div>

            {copiedSummary && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-400 rounded-2xl flex gap-2 items-start text-[11px]">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold">Support summary copied to clipboard</p>
                  <p className="opacity-85">
                    Paste your request into an email or support message sent to the official publisher support contact shown on the Microsoft Store listing. Do not include card numbers or passwords.
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={handleCopySupportRequest} className="space-y-4">
              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block" htmlFor="support-name">Your Name</label>
                <input
                  id="support-name"
                  type="text"
                  required
                  value={ticketName}
                  onChange={(e) => setTicketName(e.target.value)}
                  placeholder="Your name"
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block" htmlFor="support-email">Reply Email Address</label>
                <input
                  id="support-email"
                  type="email"
                  required
                  value={ticketEmail}
                  onChange={(e) => setTicketEmail(e.target.value)}
                  placeholder="you@business.com"
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block" htmlFor="support-subject">Inquiry Topic</label>
                <select
                  id="support-subject"
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none text-slate-700 dark:text-slate-300 pointer-events-auto"
                >
                  <option value="General Inquiry">General Inquiry</option>
                  <option value="Billing & Subscription">Billing &amp; Subscription (Razorpay / PayPal)</option>
                  <option value="Backup & Data Export">Backup, Restore &amp; CSV Export</option>
                  <option value="Privacy Question">Privacy &amp; Data Deletion Question</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block" htmlFor="support-message">Details</label>
                <textarea
                  id="support-message"
                  required
                  rows={4}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe your question (include your Subscription ID for billing issues, never card numbers or PINs)..."
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100 resize-none font-sans"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 pointer-events-auto transition-colors shadow-sm"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Formatted Support Request</span>
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};

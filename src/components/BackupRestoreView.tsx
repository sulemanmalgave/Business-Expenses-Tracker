import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Download, 
  Upload, 
  Database, 
  Trash2, 
  RefreshCw, 
  AlertCircle, 
  CheckCircle, 
  AlertTriangle,
  FileSpreadsheet,
  Layers,
  ArrowRight,
  ShieldCheck,
  X
} from 'lucide-react';
import { Transaction, Category, UserProfile, RecurringBill, Client, InvoiceRecord } from '../types';
import { parseCSVData, formatCurrency } from '../utils/financeUtils';
import { validateTransaction } from '../utils/financeCalculations';
import { FREE_LIMITS } from '../utils/subscriptionService';
import { getAllReceiptImages, persistReceiptImage, saveSafetySnapshot } from '../utils/indexedDbStorage';

interface BackupRestoreViewProps {
  transactions: Transaction[];
  categories: Category[];
  profile: UserProfile;
  recurringBills?: RecurringBill[];
  clients?: Client[];
  invoices?: InvoiceRecord[];
  onRestoreData: (
    restoredTransactions: Transaction[], 
    restoredCategories?: Category[], 
    restoredProfile?: UserProfile,
    restoredBills?: RecurringBill[],
    restoredClients?: Client[],
    restoredInvoices?: InvoiceRecord[]
  ) => void;
  onImportTransactions: (imported: Omit<Transaction, 'id'>[]) => void;
  onResetToDemo?: () => void;
  onClearAll: () => void;
  onResetApplication?: () => void;
  isPremium?: boolean;
  onUpgradeTrigger?: (reasonMessage?: string) => void;
}

interface BackupFilePayload {
  version: number;
  app: string;
  timestamp: string;
  transactions: Transaction[];
  categories: Category[];
  profile: UserProfile;
  recurringBills?: RecurringBill[];
  clients?: Client[];
  invoices?: InvoiceRecord[];
  receipts?: Record<string, string>;
}

const MAX_JSON_BACKUP_BYTES = 25 * 1024 * 1024;
const MAX_CSV_IMPORT_BYTES = 10 * 1024 * 1024;

export const BackupRestoreView: React.FC<BackupRestoreViewProps> = ({
  transactions,
  categories,
  profile,
  recurringBills = [],
  clients = [],
  invoices = [],
  onRestoreData,
  onImportTransactions,
  onResetToDemo,
  onClearAll,
  onResetApplication,
  isPremium = false,
  onUpgradeTrigger,
}) => {
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' | null }>({
    text: '',
    type: null,
  });

  // Restore Modal State
  const [pendingRestore, setPendingRestore] = useState<{
    payload: BackupFilePayload;
    duplicateCount: number;
    newCount: number;
    skippedInvalidCount: number;
  } | null>(null);

  // CSV Import Preview State
  const [pendingCsvRows, setPendingCsvRows] = useState<Partial<Transaction>[] | null>(null);
  const [csvValidationErrors, setCsvValidationErrors] = useState<string[]>([]);
  const [maintenanceAction, setMaintenanceAction] = useState<'demo' | 'clear' | 'reset_app' | null>(null);

  const fileInputJsonRef = useRef<HTMLInputElement>(null);
  const fileInputCsvRef = useRef<HTMLInputElement>(null);

  const triggerMsg = (text: string, type: 'success' | 'error' | 'info') => {
    setStatusMessage({ text, type });
    setTimeout(() => {
      setStatusMessage({ text: '', type: null });
    }, 6000);
  };

  // Compile and Export Full Versioned JSON Backup via Blob (handles arbitrarily large workspaces)
  const handleExportBackupJson = async () => {
    try {
      const receipts = await getAllReceiptImages();
      const backupPayload: BackupFilePayload = {
        version: 3,
        app: 'business_expense_tracker',
        timestamp: new Date().toISOString(),
        transactions,
        categories,
        profile,
        recurringBills,
        clients,
        invoices,
        receipts,
      };

      const dateTag = new Date().toISOString().split('T')[0];
      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', url);
      downloadAnchor.setAttribute('download', `business_expense_tracker_backup_${dateTag}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      document.body.removeChild(downloadAnchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      localStorage.setItem('finance_app_last_backup', new Date().toISOString());
      triggerMsg(
        `Database backup exported (${transactions.length} transactions, ${clients.length} clients, ${invoices.length} invoices, ${Object.keys(receipts).length} receipt files).`,
        'success'
      );
    } catch {
      triggerMsg('Failed to compile local database backup file.', 'error');
    }
  };

  // Validate and parse incoming JSON file
  const handleInspectJsonFile = (file: File) => {
    if (file.size > MAX_JSON_BACKUP_BYTES) {
      triggerMsg('Backup file exceeds the 25 MB limit.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const parsed = JSON.parse(text);

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          triggerMsg('Invalid backup file: Not a valid JSON backup object.', 'error');
          return;
        }

        const rawTxs: any[] = Array.isArray(parsed.transactions) ? parsed.transactions : [];
        const rawCats: any[] = Array.isArray(parsed.categories) ? parsed.categories : [];
        const rawClients: any[] = Array.isArray(parsed.clients) ? parsed.clients : [];
        const rawBills: any[] = Array.isArray(parsed.recurringBills) ? parsed.recurringBills : [];
        const rawInvoices: any[] = Array.isArray(parsed.invoices) ? parsed.invoices : [];
        const rawReceipts: Record<string, string> =
          parsed.receipts && typeof parsed.receipts === 'object' && !Array.isArray(parsed.receipts)
            ? parsed.receipts
            : {};

        let skippedInvalidCount = 0;
        const validTxs: Transaction[] = [];
        for (const t of rawTxs) {
          if (t && typeof t === 'object' && t.id && (t.type === 'income' || t.type === 'expense') && typeof t.amount === 'number' && isFinite(t.amount) && t.date) {
            validTxs.push({
              id: String(t.id),
              businessId: t.businessId ? String(t.businessId) : undefined,
              type: t.type,
              amount: Math.abs(t.amount),
              currency: t.currency || profile.currency,
              exchangeRate: typeof t.exchangeRate === 'number' && isFinite(t.exchangeRate) && t.exchangeRate > 0 ? t.exchangeRate : 1.0,
              category: t.category || (t.type === 'income' ? 'Client Services' : 'Other Expenses'),
              date: String(t.date),
              description: t.description ? String(t.description) : 'Restored Record',
              paymentMethod: t.paymentMethod,
              account: t.account,
              isTransfer: Boolean(t.isTransfer),
              transferToAccount: t.transferToAccount,
              isInvoice: Boolean(t.isInvoice),
              invoiceNumber: t.invoiceNumber,
              clientId: t.clientId,
              clientName: t.clientName,
              project: t.project,
              notes: t.notes,
              receipt: t.receipt,
              receiptRef: t.receiptRef,
              receiptName: t.receiptName,
              isRecurring: Boolean(t.isRecurring),
              recurrencePeriod: t.recurrencePeriod || 'none',
              createdAt: t.createdAt,
              updatedAt: t.updatedAt,
            });
          } else {
            skippedInvalidCount++;
          }
        }

        const validCats: Category[] = rawCats.filter(
          (c): c is Category =>
            Boolean(c && typeof c === 'object' && c.id && c.name && (c.type === 'income' || c.type === 'expense'))
        );

        const validClients: Client[] = rawClients.filter(
          (cl): cl is Client => Boolean(cl && typeof cl === 'object' && cl.id && cl.name)
        );

        const validBills: RecurringBill[] = rawBills.filter(
          (b): b is RecurringBill =>
            Boolean(
              b &&
                typeof b === 'object' &&
                b.id &&
                (b.type === 'income' || b.type === 'expense') &&
                typeof b.amount === 'number' &&
                isFinite(b.amount) &&
                b.nextDueDate
            )
        );

        const validInvoices: InvoiceRecord[] = rawInvoices.filter(
          (inv): inv is InvoiceRecord =>
            Boolean(inv && typeof inv === 'object' && inv.id && inv.documentNumber && Array.isArray(inv.items))
        );

        const existingIds = new Set(transactions.map((t) => t.id));
        let duplicateCount = 0;
        let newCount = 0;
        for (const t of validTxs) {
          if (existingIds.has(t.id)) duplicateCount++;
          else newCount++;
        }

        const payload: BackupFilePayload = {
          version: Number(parsed.version) || 1,
          app: parsed.app || 'business_expense_tracker',
          timestamp: parsed.timestamp || new Date().toISOString(),
          transactions: validTxs,
          categories: validCats,
          profile: parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : profile,
          recurringBills: validBills,
          clients: validClients,
          invoices: validInvoices,
          receipts: rawReceipts,
        };

        setPendingRestore({
          payload,
          duplicateCount,
          newCount,
          skippedInvalidCount,
        });
      } catch {
        triggerMsg('Could not parse backup file. Please ensure it is a valid JSON backup.', 'error');
      } finally {
        if (fileInputJsonRef.current) fileInputJsonRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const restoreReceiptsMap = async (receipts?: Record<string, string>) => {
    if (!receipts) return;
    const entries = Object.entries(receipts);
    for (const [id, data] of entries) {
      if (id && typeof data === 'string' && data.startsWith('data:')) {
        await persistReceiptImage(id, data);
      }
    }
  };

  // Perform Replace Restore with automatic IndexedDB pre-restore safety snapshot
  const executeReplaceRestore = async () => {
    if (!pendingRestore) return;

    await saveSafetySnapshot({
      timestamp: new Date().toISOString(),
      transactions,
      categories,
      profile,
      recurringBills,
      clients,
      invoices,
    });

    await restoreReceiptsMap(pendingRestore.payload.receipts);

    onRestoreData(
      pendingRestore.payload.transactions,
      pendingRestore.payload.categories,
      pendingRestore.payload.profile,
      pendingRestore.payload.recurringBills,
      pendingRestore.payload.clients,
      pendingRestore.payload.invoices
    );

    triggerMsg(
      `Restored ${pendingRestore.payload.transactions.length} transactions, ${pendingRestore.payload.clients?.length || 0} clients, and ${pendingRestore.payload.invoices?.length || 0} invoices. Pre-restore safety snapshot saved to IndexedDB.`,
      'success'
    );
    setPendingRestore(null);
  };

  // Perform Non-Destructive Merge Restore (merges ALL collections by stable ID)
  const executeMergeRestore = async () => {
    if (!pendingRestore) return;

    await saveSafetySnapshot({
      timestamp: new Date().toISOString(),
      transactions,
      categories,
      profile,
      recurringBills,
      clients,
      invoices,
    });

    const existingIds = new Set(transactions.map((t) => t.id));
    const mergedTxs = [...transactions];
    for (const t of pendingRestore.payload.transactions) {
      if (!existingIds.has(t.id)) {
        mergedTxs.push(t);
      }
    }

    const existingCatNames = new Set(categories.map((c) => `${c.name}_${c.type}`.toLowerCase()));
    const mergedCats = [...categories];
    for (const c of pendingRestore.payload.categories) {
      const key = `${c.name}_${c.type}`.toLowerCase();
      if (!existingCatNames.has(key)) {
        mergedCats.push(c);
      }
    }

    const existingClientIds = new Set(clients.map((cl) => cl.id));
    const existingClientNames = new Set(clients.map((cl) => cl.name.trim().toLowerCase()));
    const mergedClients = [...clients];
    for (const cl of pendingRestore.payload.clients || []) {
      if (!existingClientIds.has(cl.id) && !existingClientNames.has(cl.name.trim().toLowerCase())) {
        mergedClients.push(cl);
      }
    }

    const existingBillIds = new Set(recurringBills.map((b) => b.id));
    const mergedBills = [...recurringBills];
    for (const b of pendingRestore.payload.recurringBills || []) {
      if (!existingBillIds.has(b.id)) {
        mergedBills.push(b);
      }
    }

    const existingInvoiceIds = new Set(invoices.map((inv) => inv.id));
    const mergedInvoices = [...invoices];
    for (const inv of pendingRestore.payload.invoices || []) {
      if (!existingInvoiceIds.has(inv.id)) {
        mergedInvoices.push(inv);
      }
    }

    await restoreReceiptsMap(pendingRestore.payload.receipts);

    onRestoreData(mergedTxs, mergedCats, undefined, mergedBills, mergedClients, mergedInvoices);
    triggerMsg(`Merged ${pendingRestore.newCount} new transactions into active ledger (existing records preserved).`, 'success');
    setPendingRestore(null);
  };

  // CSV File Handler
  const handleInspectCsvFile = (file: File) => {
    if (file.size > MAX_CSV_IMPORT_BYTES) {
      triggerMsg('CSV file exceeds the 10 MB limit.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const parsedRaw = parseCSVData(text);

        if (parsedRaw.length === 0) {
          triggerMsg('CSV file is empty or missing required "Amount" column.', 'error');
          return;
        }

        const existingKeys = new Set(
          transactions.map((t) => `${t.date}|${t.type}|${t.amount}|${t.description.trim().toLowerCase()}`)
        );
        const errors: string[] = [];
        const validatedRows: Partial<Transaction>[] = [];

        parsedRaw.forEach((row, idx) => {
          const rowNum = idx + 2;
          const v = validateTransaction(row);
          if (!v.isValid) {
            errors.push(`Row ${rowNum}: ${v.errors.join(' ')}`);
            return;
          }
          const dupKey = `${row.date}|${row.type}|${row.amount}|${(row.description || '').trim().toLowerCase()}`;
          if (existingKeys.has(dupKey)) {
            errors.push(`Row ${rowNum}: Skipped potential duplicate (${row.date} ${row.description}).`);
            return;
          }
          existingKeys.add(dupKey);
          validatedRows.push(row);
        });

        setCsvValidationErrors(errors);
        setPendingCsvRows(validatedRows);
      } catch {
        triggerMsg('Error reading CSV file. Confirm valid comma-separated values.', 'error');
      } finally {
        if (fileInputCsvRef.current) fileInputCsvRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const executeCsvImport = () => {
    if (!pendingCsvRows || pendingCsvRows.length === 0) return;

    if (!isPremium && transactions.length + pendingCsvRows.length > FREE_LIMITS.transactions) {
      setPendingCsvRows(null);
      onUpgradeTrigger?.(
        `Importing ${pendingCsvRows.length} rows would exceed the Free plan limit of ${FREE_LIMITS.transactions} transactions (currently ${transactions.length}). Upgrade to Pro for unlimited imports.`
      );
      return;
    }

    const validImports: Omit<Transaction, 'id'>[] = pendingCsvRows.map((t) => ({
      type: t.type === 'income' ? 'income' : 'expense',
      amount: t.amount || 0,
      currency: t.currency || profile.currency,
      exchangeRate: typeof t.exchangeRate === 'number' && t.exchangeRate > 0 ? t.exchangeRate : 1.0,
      category: t.category || (t.type === 'income' ? 'Client Services' : 'Other Expenses'),
      date: t.date || new Date().toISOString().split('T')[0],
      description: t.description || 'Imported Transaction',
      project: t.project,
      clientName: t.clientName,
      account: t.account || 'Operating Account',
      paymentMethod: t.paymentMethod,
      isTransfer: Boolean(t.isTransfer),
      transferToAccount: t.transferToAccount,
      invoiceNumber: t.invoiceNumber,
      isRecurring: Boolean(t.isRecurring),
      recurrencePeriod: t.recurrencePeriod || 'none',
      notes: t.notes,
      createdAt: new Date().toISOString(),
    }));

    onImportTransactions(validImports);
    triggerMsg(`Successfully ingested ${validImports.length} transactions from CSV.`, 'success');
    setPendingCsvRows(null);
    setCsvValidationErrors([]);
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
          Data Portability & Safety
        </span>
        <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">
          Backup & Restore
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Export complete financial archives, restore snapshots with duplicate detection, or import CSV bank statements.
        </p>
      </div>

      {/* Notification Toast */}
      {statusMessage.text && (
        <div className={`p-4 rounded-2xl flex items-center gap-2.5 text-xs font-semibold ${
          statusMessage.type === 'success'
            ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/40'
            : statusMessage.type === 'error'
            ? 'bg-rose-50 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-900/40'
            : 'bg-blue-50 dark:bg-blue-950/20 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-900/40'
        }`}>
          {statusMessage.type === 'success' ? (
            <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Action Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* Card 1: Full JSON Backup Export & Restore */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-2xl">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">Full Workspace Backup (JSON)</h3>
              <p className="text-[11px] text-slate-400">Versioned backup containing transactions, categories, and settings</p>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Download a portable snapshot of all financial records. You can restore this file on any device or after reinstalling.
          </p>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              onClick={handleExportBackupJson}
              className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors pointer-events-auto shadow-sm"
            >
              <Download className="w-4 h-4" />
              <span>Export Full Backup</span>
            </button>

            <button
              onClick={() => fileInputJsonRef.current?.click()}
              className="flex-1 py-2.5 px-4 bg-white dark:bg-slate-800 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors pointer-events-auto"
            >
              <Upload className="w-4 h-4" />
              <span>Restore from Backup</span>
            </button>
            <input
              ref={fileInputJsonRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleInspectJsonFile(e.target.files[0]);
                }
              }}
            />
          </div>
        </div>

        {/* Card 2: CSV Import */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-2xl">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">Import Bank Statement (CSV)</h3>
              <p className="text-[11px] text-slate-400">Import CSV files with column mapping & error checks</p>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Ingest external records from banks or bookkeeping software. Standard headers: <code className="bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded font-mono text-[10px]">Date, Description, Amount, Category, Type</code>.
          </p>

          <div className="pt-2">
            <button
              onClick={() => fileInputCsvRef.current?.click()}
              className="w-full py-2.5 px-4 bg-white dark:bg-slate-800 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors pointer-events-auto"
            >
              <Upload className="w-4 h-4 text-emerald-600" />
              <span>Select CSV File</span>
            </button>
            <input
              ref={fileInputCsvRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleInspectCsvFile(e.target.files[0]);
                }
              }}
            />
          </div>
        </div>

      </div>

      {/* Restore Confirmation Modal */}
      <AnimatePresence>
        {pendingRestore && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-lg shadow-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-indigo-600" />
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                    Confirm Backup Restoration
                  </h3>
                </div>
                <button onClick={() => setPendingRestore(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Summary Stats */}
              <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Backup Export Date:</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                    {new Date(pendingRestore.payload.timestamp).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Records in File:</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                    {pendingRestore.payload.transactions.length} records
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">New (Unique) Records:</span>
                  <span className="font-mono font-bold text-emerald-600">
                    +{pendingRestore.newCount}
                  </span>
                </div>
                {pendingRestore.duplicateCount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Matching / Existing IDs:</span>
                    <span className="font-mono font-bold text-amber-500">
                      {pendingRestore.duplicateCount}
                    </span>
                  </div>
                )}
                {pendingRestore.skippedInvalidCount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Skipped Invalid Entries:</span>
                    <span className="font-mono font-bold text-rose-500">
                      {pendingRestore.skippedInvalidCount}
                    </span>
                  </div>
                )}
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Choose how you want to restore these records. Replacing creates an automatic pre-restore safety snapshot on this device. Your verified subscription entitlement is preserved independently of backup files.
              </p>

              {/* Actions */}
              <div className="space-y-2 pt-2">
                <button
                  onClick={executeMergeRestore}
                  className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 pointer-events-auto transition-colors"
                >
                  <span>Merge with Existing Records (Skip {pendingRestore.duplicateCount} duplicates)</span>
                </button>

                <button
                  onClick={executeReplaceRestore}
                  className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 pointer-events-auto transition-colors"
                >
                  <AlertTriangle className="w-4 h-4" />
                  <span>Replace Entire Workspace (Save Pre-Restore Backup)</span>
                </button>

                <button
                  onClick={() => setPendingRestore(null)}
                  className="w-full py-2 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* CSV Import Preview Modal */}
      <AnimatePresence>
        {pendingCsvRows && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-2xl max-h-[85vh] shadow-2xl p-6 flex flex-col space-y-4 overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                    CSV Records Preview ({pendingCsvRows.length} valid)
                  </h3>
                  <p className="text-[11px] text-slate-400">Review parsed rows before committing to your ledger</p>
                </div>
                <button onClick={() => setPendingCsvRows(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {csvValidationErrors.length > 0 && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 rounded-xl text-xs text-amber-800 dark:text-amber-400 space-y-1">
                  <span className="font-bold">Notice: Some rows were skipped due to formatting errors:</span>
                  <ul className="list-disc pl-4 text-[11px]">
                    {csvValidationErrors.slice(0, 3).map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                    {csvValidationErrors.length > 3 && <li>...and {csvValidationErrors.length - 3} more</li>}
                  </ul>
                </div>
              )}

              <div className="flex-1 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 font-bold uppercase text-[10px] text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Description</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pendingCsvRows.slice(0, 20).map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 font-mono text-slate-400">{r.date}</td>
                        <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">{r.description}</td>
                        <td className="py-2 px-3 text-slate-500">{r.category}</td>
                        <td className="py-2 px-3">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            r.type === 'income' ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/30' : 'text-rose-600 bg-rose-50 dark:bg-rose-950/30'
                          }`}>
                            {r.type}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                          {formatCurrency(r.amount || 0, profile.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  onClick={() => setPendingCsvRows(null)}
                  className="px-4 py-2 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  onClick={executeCsvImport}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition-colors"
                >
                  Import {pendingCsvRows.length} Transactions
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Danger Zone: Reset & Clean */}
      <div className="bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Local Data Maintenance &amp; Reset
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Manage or delete records stored locally on this device. Local resets do not cancel active Pro subscriptions or remove billing records retained by Razorpay or PayPal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {import.meta.env.DEV && onResetToDemo && (
            <button
              type="button"
              onClick={() => setMaintenanceAction('demo')}
              className="px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors pointer-events-auto"
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-500" />
              <span>Load Sample Data (Dev Only)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMaintenanceAction('clear')}
            className="px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/20 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-rose-600 flex items-center gap-1.5 transition-colors pointer-events-auto"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All Transactions</span>
          </button>

          {onResetApplication && (
            <button
              type="button"
              onClick={() => setMaintenanceAction('reset_app')}
              className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors pointer-events-auto shadow-xs"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Reset Application (Delete Local Data)</span>
            </button>
          )}
        </div>
      </div>

      {/* In-App Confirmation Modal for Maintenance Actions */}
      <AnimatePresence>
        {maintenanceAction && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4"
            >
              <div className="flex items-center gap-3">
                <div className={`p-3 rounded-2xl ${
                  maintenanceAction === 'demo'
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600'
                }`}>
                  {maintenanceAction === 'demo' ? <RefreshCw className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {maintenanceAction === 'reset_app'
                      ? 'Reset Application & Delete Local Data?'
                      : maintenanceAction === 'clear'
                      ? 'Clear All Transactions?'
                      : 'Load Sample Data?'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {maintenanceAction === 'reset_app'
                      ? 'Permanently removes local bookkeeping data stored on this device.'
                      : maintenanceAction === 'clear'
                      ? 'Removes existing transactions from local storage.'
                      : 'Populates the ledger with realistic small business starter data.'}
                  </p>
                </div>
              </div>

              {maintenanceAction === 'reset_app' ? (
                <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <p>
                    This action permanently deletes all local application data stored in IndexedDB and browser storage on this device, including:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-[11px]">
                    <li>All income, expense, and transfer records ({transactions.length} entries)</li>
                    <li>Client profiles ({clients.length}), custom categories, and recurring bills ({recurringBills.length})</li>
                    <li>Stored receipt attachments, workspace profile settings, and safety snapshots</li>
                  </ul>
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 text-[11px] text-amber-800 dark:text-amber-300">
                    <strong>Important:</strong> Resetting the application only deletes data stored on this device. It does <strong>not</strong> cancel an active Pro subscription or delete transaction records retained independently by Razorpay or PayPal. Export a JSON backup first if you wish to keep a copy of your records.
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {maintenanceAction === 'clear' ? (
                    <>You can export a JSON or CSV backup before proceeding. Are you sure you want to delete all {transactions.length} transactions?</>
                  ) : (
                    <>This will load sample income and expense records so you can test features and charts. Are you sure you want to proceed?</>
                  )}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setMaintenanceAction(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (maintenanceAction === 'reset_app') {
                      onResetApplication?.();
                    } else if (maintenanceAction === 'clear') {
                      onClearAll();
                    } else if (maintenanceAction === 'demo') {
                      onResetToDemo();
                    }
                    setMaintenanceAction(null);
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-bold text-white shadow-sm transition-colors ${
                    maintenanceAction === 'demo' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {maintenanceAction === 'reset_app'
                    ? 'Delete Local Data & Reset'
                    : maintenanceAction === 'clear'
                    ? 'Yes, Clear All'
                    : 'Load Sample Data'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
};

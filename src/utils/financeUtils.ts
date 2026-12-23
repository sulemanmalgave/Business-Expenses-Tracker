import { Transaction, Category, UserProfile } from '../types';

export const DEFAULT_CURRENCIES = [
  { code: 'INR', symbol: '₹', label: 'Indian Rupee (₹)' },
  { code: 'USD', symbol: '$', label: 'US Dollar ($)' },
  { code: 'EUR', symbol: '€', label: 'Euro (€)' },
  { code: 'GBP', symbol: '£', label: 'British Pound (£)' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen (¥)' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (A$)' },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (C$)' },
  { code: 'AED', symbol: 'د.إ', label: 'UAE Dirham (د.إ)' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar (S$)' },
  { code: 'CHF', symbol: 'CHF', label: 'Swiss Franc (CHF)' },
  { code: 'CNY', symbol: '¥', label: 'Chinese Yuan (¥)' },
  { code: 'NZD', symbol: 'NZ$', label: 'New Zealand Dollar (NZ$)' },
];

export const DEFAULT_CATEGORIES: Category[] = [
  // Income Categories
  { id: 'inc_client', name: 'Client Services', type: 'income', color: '#10b981', icon: 'Briefcase' },
  { id: 'inc_product', name: 'Product Sales', type: 'income', color: '#3b82f6', icon: 'ShoppingBag' },
  { id: 'inc_consult', name: 'Consulting & Advisory', type: 'income', color: '#8b5cf6', icon: 'Users' },
  { id: 'inc_affiliate', name: 'Affiliate & Ads', type: 'income', color: '#f59e0b', icon: 'Megaphone' },
  { id: 'inc_investment', name: 'Investments', type: 'income', color: '#ec4899', icon: 'TrendingUp' },
  { id: 'inc_other', name: 'Miscellaneous Income', type: 'income', color: '#6b7280', icon: 'Coins' },

  // Expense Categories
  { id: 'exp_rent', name: 'Office Rent & Workspace', type: 'expense', color: '#f43f5e', icon: 'Building' },
  { id: 'exp_salaries', name: 'Salaries & Contractors', type: 'expense', color: '#de66fa', icon: 'UserCheck' },
  { id: 'exp_software', name: 'Software & SaaS Tools', type: 'expense', color: '#06b6d4', icon: 'Cpu' },
  { id: 'exp_marketing', name: 'Marketing & Advertising', type: 'expense', color: '#f97316', icon: 'Sparkles' },
  { id: 'exp_travel', name: 'Travel & Meals', type: 'expense', color: '#14b8a6', icon: 'Plane' },
  { id: 'exp_supplies', name: 'Office Hardware & Supplies', type: 'expense', color: '#64748b', icon: 'Paperclip' },
  { id: 'exp_utilities', name: 'Utilities & Internet', type: 'expense', color: '#eab308', icon: 'Zap' },
  { id: 'exp_legal', name: 'Tax, Legal & Accounting', type: 'expense', color: '#6366f1', icon: 'Scale' },
  { id: 'exp_other', name: 'Other Expenses', type: 'expense', color: '#94a3b8', icon: 'FileText' },
];

export const DEFAULT_PROFILE: UserProfile = {
  businessName: 'Business Workspace',
  ownerName: '',
  currency: 'INR',
  email: '',
  taxRate: 18,
  businessType: 'Small Business / Freelance',
  financialYearStart: 'April',
  dateFormatPreference: 'DD-MM-YYYY',
  numberFormatPreference: 'en-IN',
};

// Generates highly realistic starting transactions for demonstration
export const getStarterTransactions = (): Transaction[] => {
  const currentDate = new Date();
  const formatOffsetDate = (daysAgo: number): string => {
    const d = new Date(currentDate);
    d.setDate(currentDate.getDate() - daysAgo);
    return d.toISOString().split('T')[0];
  };

  return [
    {
      id: 'tx_starter_1',
      type: 'income',
      amount: 4800,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Client Services',
      date: formatOffsetDate(2),
      description: 'Monthly Retainer - Milestone #3 - Zenith Digital Corp',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_2',
      type: 'expense',
      amount: 1200,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Office Rent & Workspace',
      date: formatOffsetDate(8),
      description: 'Downtown Premium Coworking & Boardroom Access',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_3',
      type: 'expense',
      amount: 340,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Software & SaaS Tools',
      date: formatOffsetDate(5),
      description: 'Google Suite, Slack, Figma & Vercel Subscriptions',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_4',
      type: 'income',
      amount: 1500,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Consulting & Advisory',
      date: formatOffsetDate(6),
      description: 'Strategy Consultation Workshop - Nova Ventures LLC',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_5',
      type: 'expense',
      amount: 850,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Salaries & Contractors',
      date: formatOffsetDate(10),
      description: 'Visual Design Contract Work - Freelancer Invoice #221',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_6',
      type: 'expense',
      amount: 450,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Marketing & Advertising',
      date: formatOffsetDate(3),
      description: 'LinkedIn Ads & Retargeting - Campaign A3',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_7',
      type: 'income',
      amount: 950,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Product Sales',
      date: formatOffsetDate(12),
      description: 'Strategy Guide Vol 2 & UI Resource Kits - Gumroad Payout',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_8',
      type: 'expense',
      amount: 75,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Travel & Meals',
      date: formatOffsetDate(1),
      description: 'Business Lunch with Executive Partner from Zenith Corp',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_9',
      type: 'income',
      amount: 3200,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Client Services',
      date: formatOffsetDate(15),
      description: 'Interactive Design Consultation - Stellar Labs',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_10',
      type: 'expense',
      amount: 250,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Utilities & Internet',
      date: formatOffsetDate(14),
      description: 'High-speed Fiber Broadband & AWS Cloud Server Hosting',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_11',
      type: 'expense',
      amount: 400,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Tax, Legal & Accounting',
      date: formatOffsetDate(18),
      description: 'Quarterly Corporate Tax Prep - QuickBooks Accounting Firm',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_12',
      type: 'income',
      amount: 420,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Affiliate & Ads',
      date: formatOffsetDate(20),
      description: 'Digital Ecosystem Blog Affiliate Fee - Monthly payout',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_13',
      type: 'expense',
      amount: 110,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Office Hardware & Supplies',
      date: formatOffsetDate(4),
      description: 'Ergonomic Accessories, Notebooks & Packaging Box',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_14',
      type: 'income',
      amount: 5200,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Client Services',
      date: formatOffsetDate(22),
      description: 'Monthly Retainer - Milestone #2 - Zenith Digital Corp',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_15',
      type: 'expense',
      amount: 1200,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Office Rent & Workspace',
      date: formatOffsetDate(35),
      description: 'Downtown Premium Coworking & Boardroom Access Previous Month',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_16',
      type: 'expense',
      amount: 340,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Software & SaaS Tools',
      date: formatOffsetDate(32),
      description: 'Google Suite, Figma & Web Host Suite Previous Month',
      isRecurring: true,
      recurrencePeriod: 'monthly',
    },
    {
      id: 'tx_starter_17',
      type: 'income',
      amount: 4100,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Client Services',
      date: formatOffsetDate(36),
      description: 'Project Initiation Deposit - Helios FinTech Systems',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
    {
      id: 'tx_starter_18',
      type: 'expense',
      amount: 600,
      currency: 'USD',
      exchangeRate: 1,
      category: 'Marketing & Advertising',
      date: formatOffsetDate(38),
      description: 'SEO Campaign Blast Prep - Organic Leads',
      isRecurring: false,
      recurrencePeriod: 'none',
    },
  ];
};

// Local storage namespacing
export const STORAGE_KEYS = {
  TRANSACTIONS: 'finance_app_transactions',
  CATEGORIES: 'finance_app_categories',
  PROFILE: 'finance_app_profile',
  THEME: 'finance_app_theme',
  CLIENTS: 'finance_app_clients',
};

// High-speed browser compression tool for receipts to avoid localStorage quota issues (exceeding 5MB)
export const compressImage = (base64Str: string, maxWidth = 400, maxHeight = 400): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64Str;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width;
      let height = img.height;

      // Calculate resizing scale
      if (width > height) {
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
      } else {
        if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        // Save as Medium quality JPEG
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      } else {
        resolve(base64Str);
      }
    };
    img.onerror = () => resolve(base64Str);
  });
};

// Currency Formatter
export const formatCurrency = (val: number, currencyCode: string = 'INR', numberFormatPreference?: string): string => {
  const currencyObj = DEFAULT_CURRENCIES.find((c) => c.code === currencyCode) || {
    code: currencyCode,
    symbol: currencyCode === 'INR' ? '₹' : currencyCode === 'USD' ? '$' : currencyCode === 'EUR' ? '€' : currencyCode === 'GBP' ? '£' : currencyCode,
    label: currencyCode,
  };
  // Default to en-IN when INR is selected, otherwise en-US
  const locale = numberFormatPreference || (currencyCode === 'INR' ? 'en-IN' : 'en-US');
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
  return `${currencyObj.symbol}${formatted}`;
};

// Shorthand formatter for Indian Lakhs and Crores
export const formatIndianLakhsCrores = (val: number, currencyCode: string = 'INR'): string => {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  const currencyObj = DEFAULT_CURRENCIES.find((c) => c.code === currencyCode) || { symbol: '₹' };
  const sym = currencyObj.symbol;

  if (abs >= 10000000) {
    return `${sign}${sym}${(abs / 10000000).toFixed(2)} Cr`;
  } else if (abs >= 100000) {
    return `${sign}${sym}${(abs / 100000).toFixed(2)} L`;
  } else if (abs >= 1000) {
    return `${sign}${sym}${(abs / 1000).toFixed(1)}k`;
  }
  return formatCurrency(val, currencyCode, 'en-IN');
};

// Date Formatter
export const formatDate = (dateStr: string, dateFormatPreference: string = 'YYYY-MM-DD'): string => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const [year, month, day] = parts;
  if (dateFormatPreference === 'DD-MM-YYYY') return `${day}-${month}-${year}`;
  if (dateFormatPreference === 'MM-DD-YYYY') return `${month}-${day}-${year}`;
  return `${year}-${month}-${day}`; // default YYYY-MM-DD
};

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) on text cells starting with =, +, -, @, tab, or CR.
 * Leaves plain numeric values (e.g. -125.50) untouched.
 */
export const neutralizeCsvFormula = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return String(val);
  const str = String(val);
  if (!str) return '';
  if (/^-?\d+(\.\d+)?$/.test(str.trim())) return str;
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
};

const csvCell = (val: unknown): string => {
  const safe = neutralizeCsvFormula(val);
  return `"${safe.replace(/"/g, '""')}"`;
};

const CSV_EXPORT_HEADERS = [
  'ID',
  'Type',
  'Category',
  'Amount',
  'Currency',
  'Exchange Rate',
  'Date',
  'Description',
  'Project',
  'Client Name',
  'Account',
  'Payment Method',
  'Transfer',
  'Transfer To Account',
  'Invoice Number',
  'Recurring',
  'Notes',
];

const buildTransactionCsvRow = (t: Transaction): string => {
  return [
    t.id,
    t.type.toUpperCase(),
    t.category,
    t.amount,
    t.currency || 'INR',
    t.exchangeRate ?? 1,
    t.date,
    t.description,
    t.project || '',
    t.clientName || '',
    t.account || '',
    t.paymentMethod || '',
    t.isTransfer ? 'YES' : 'NO',
    t.transferToAccount || '',
    t.invoiceNumber || '',
    t.isRecurring ? 'YES' : 'NO',
    t.notes || '',
  ]
    .map(csvCell)
    .join(',');
};

const downloadBlobFile = (blob: Blob, filename: string): void => {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// CSV Export Builder with comprehensive round-trip columns (uses Blob to avoid data-URL truncation on #, ?, &)
export const exportToCSV = (transactions: Transaction[], filename = 'business_transactions.csv') => {
  const csvContent = [
    CSV_EXPORT_HEADERS.map(csvCell).join(','),
    ...transactions.map(buildTransactionCsvRow),
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlobFile(blob, filename);
};

// CSV Export for Excel-style compatibility (with UTF-8 BOM and revoked object URL)
export const exportToExcelCSV = (transactions: Transaction[], filename = 'business_transactions_excel.csv') => {
  const csvContent = [
    CSV_EXPORT_HEADERS.map(csvCell).join(','),
    ...transactions.map(buildTransactionCsvRow),
  ].join('\r\n');

  const blob = new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csvContent], {
    type: 'text/csv;charset=utf-8;',
  });
  downloadBlobFile(blob, filename);
};

/**
 * Full RFC 4180 CSV parser handling quoted commas, escaped quotes (""), empty columns (,,),
 * UTF-8 BOM, CRLF/LF newlines, and multi-line quoted cells.
 */
export const parseCsvRows = (input: string): string[][] => {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
};

const stripFormulaPrefix = (val: string): string => {
  // Undo formula-neutralization apostrophe added during export only when followed by formula trigger
  if (/^'[=+\-@\t\r]/.test(val)) return val.slice(1);
  return val;
};

// RFC 4180 parser for CSV imports preserving all round-trip columns
export const parseCSVData = (text: string): Partial<Transaction>[] => {
  try {
    const rows = parseCsvRows(text);
    if (rows.length <= 1) return [];

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const findIdx = (...patterns: string[]) =>
      headers.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));

    const idIdx = findIdx('id', 'transaction id');
    const amtIdx = findIdx('amount', 'total', 'value');
    const typeIdx = findIdx('type');
    const catIdx = findIdx('category');
    const dateIdx = findIdx('date');
    const descIdx = findIdx('description', 'desc', 'memo');
    const currIdx = findIdx('currency');
    const rateIdx = findIdx('exchange rate', 'exchangerate');
    const projIdx = findIdx('project');
    const clientIdx = findIdx('client name', 'client');
    const acctIdx = findIdx('account');
    const methodIdx = findIdx('payment method', 'paymentmethod', 'method');
    const transferIdx = findIdx('transfer');
    const transferToIdx = findIdx('transfer to account', 'transfertoaccount', 'counterparty');
    const invoiceIdx = findIdx('invoice number', 'invoicenumber');
    const recurringIdx = findIdx('recurring');
    const notesIdx = findIdx('notes', 'note');

    if (amtIdx === -1) {
      console.warn('CSV import missing required "Amount" column.');
      return [];
    }

    const result: Partial<Transaction>[] = [];

    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i].map((c) => stripFormulaPrefix(c.trim()));
      const rawAmt = (cells[amtIdx] || '').replace(/[^0-9.\-]/g, '');
      const parsedAmount = parseFloat(rawAmt);
      if (!isFinite(parsedAmount) || parsedAmount === 0) {
        continue;
      }

      const rawType = (typeIdx >= 0 ? cells[typeIdx] : '').toLowerCase();
      const typeStr: 'income' | 'expense' = rawType.includes('income') || rawType === 'in' || rawType === 'credit'
        ? 'income'
        : 'expense';

      const category = (catIdx >= 0 && cells[catIdx]) || (typeStr === 'income' ? 'Client Services' : 'Other Expenses');
      const dateStr = (dateIdx >= 0 && cells[dateIdx]) || new Date().toISOString().split('T')[0];
      const description = (descIdx >= 0 && cells[descIdx]) || 'Imported Transaction';
      const rawRate = rateIdx >= 0 ? parseFloat(cells[rateIdx] || '') : NaN;
      const isTransferRaw = transferIdx >= 0 && /^(yes|true|1)$/i.test(cells[transferIdx] || '');
      const transferTo = transferToIdx >= 0 && cells[transferToIdx] ? cells[transferToIdx] : undefined;
      const isRecurringRaw = recurringIdx >= 0 && /^(yes|true|1)$/i.test(cells[recurringIdx] || '');

      const entry: Partial<Transaction> = {
        type: typeStr,
        amount: Math.abs(parsedAmount),
        currency: currIdx >= 0 && cells[currIdx] ? cells[currIdx].toUpperCase() : undefined,
        exchangeRate: isFinite(rawRate) && rawRate > 0 ? rawRate : 1,
        category,
        date: dateStr,
        description,
        project: projIdx >= 0 && cells[projIdx] ? cells[projIdx] : undefined,
        clientName: clientIdx >= 0 && cells[clientIdx] ? cells[clientIdx] : undefined,
        account: acctIdx >= 0 && cells[acctIdx] ? cells[acctIdx] : undefined,
        paymentMethod: methodIdx >= 0 && cells[methodIdx] ? cells[methodIdx] : undefined,
        isTransfer: isTransferRaw || Boolean(transferTo),
        transferToAccount: transferTo,
        invoiceNumber: invoiceIdx >= 0 && cells[invoiceIdx] ? cells[invoiceIdx] : undefined,
        isRecurring: isRecurringRaw,
        recurrencePeriod: isRecurringRaw ? 'monthly' : 'none',
        notes: notesIdx >= 0 && cells[notesIdx] ? cells[notesIdx] : undefined,
      };

      if (idIdx >= 0 && cells[idIdx]) {
        entry.id = cells[idIdx];
      }

      result.push(entry);
    }
    return result;
  } catch (err) {
    console.error('Error parsing CSV', err);
    return [];
  }
};

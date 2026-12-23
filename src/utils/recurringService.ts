import { RecurringBill, Transaction } from '../types';

const parseUtcDate = (dateStr: string): { y: number; m: number; d: number } | null => {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
};

const formatUtcDate = (y: number, m: number, d: number): string => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Calculates the next due date based on frequency with month-end and leap-year clamping.
 * E.g., 2026-01-31 + monthly => 2026-02-28; 2024-02-29 + yearly => 2025-02-28.
 */
export const advanceDueDate = (
  currentDueDate: string,
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'
): string => {
  const parts = parseUtcDate(currentDueDate);
  if (!parts) {
    const d = new Date(currentDueDate);
    if (isNaN(d.getTime())) {
      return new Date().toISOString().split('T')[0];
    }
    return advanceDueDate(d.toISOString().split('T')[0], frequency);
  }

  const { y, m, d } = parts;
  switch (frequency) {
    case 'daily':
      return formatUtcDate(y, m, d + 1);
    case 'weekly':
      return formatUtcDate(y, m, d + 7);
    case 'monthly': {
      const targetYear = m === 12 ? y + 1 : y;
      const targetMonth = m === 12 ? 1 : m + 1;
      const clampedDay = Math.min(d, daysInMonth(targetYear, targetMonth));
      return formatUtcDate(targetYear, targetMonth, clampedDay);
    }
    case 'yearly': {
      const targetYear = y + 1;
      const clampedDay = Math.min(d, daysInMonth(targetYear, m));
      return formatUtcDate(targetYear, m, clampedDay);
    }
  }
};

/**
 * Evaluates recurring bills and separates them into:
 * - Overdue (due before today)
 * - Due soon (due within next 7 days)
 * - Future (due > 7 days away)
 */
export const evaluateRecurringBills = (
  bills: RecurringBill[],
  todayStr: string = new Date().toISOString().split('T')[0]
) => {
  const activeBills = bills.filter((b) => b.isActive);
  const overdue: RecurringBill[] = [];
  const dueSoon: RecurringBill[] = [];
  const future: RecurringBill[] = [];

  const todayParts = parseUtcDate(todayStr);
  const todayMs = todayParts ? Date.UTC(todayParts.y, todayParts.m - 1, todayParts.d) : new Date(todayStr).getTime();
  const sevenDaysMs = todayMs + 7 * 24 * 60 * 60 * 1000;

  for (const bill of activeBills) {
    if (bill.endDate && bill.endDate < todayStr) {
      continue;
    }

    const dueParts = parseUtcDate(bill.nextDueDate);
    const dueMs = dueParts ? Date.UTC(dueParts.y, dueParts.m - 1, dueParts.d) : new Date(bill.nextDueDate).getTime();

    if (bill.nextDueDate < todayStr) {
      overdue.push(bill);
    } else if (dueMs <= sevenDaysMs) {
      dueSoon.push(bill);
    } else {
      future.push(bill);
    }
  }

  return {
    overdue,
    dueSoon,
    future,
    totalUpcomingCount: overdue.length + dueSoon.length,
  };
};

/**
 * Creates a genuine Transaction from a confirmed RecurringBill and advances its due date.
 * Prevents double-counting by returning the updated bill and the created transaction.
 */
export const processBillPayment = (
  bill: RecurringBill,
  paidDate: string = new Date().toISOString().split('T')[0],
  defaultCurrency: string = 'USD'
): { updatedBill: RecurringBill; newTransaction: Omit<Transaction, 'id'> } => {
  const newTransaction: Omit<Transaction, 'id'> = {
    type: bill.type,
    amount: bill.amount,
    currency: defaultCurrency || 'USD',
    exchangeRate: 1.0,
    category: bill.category,
    date: paidDate,
    description: `${bill.description} (Scheduled Bill)`,
    paymentMethod: bill.paymentMethod || 'Bank Transfer',
    account: bill.account || 'Operating Account',
    project: bill.project || undefined,
    notes: `Generated from recurring bill schedule: ${bill.frequency}. Paid on ${paidDate}.`,
    isRecurring: true,
    recurrencePeriod: bill.frequency,
    createdAt: new Date().toISOString(),
  };

  const nextDate = advanceDueDate(bill.nextDueDate, bill.frequency);

  const updatedBill: RecurringBill = {
    ...bill,
    lastPaidDate: paidDate,
    nextDueDate: nextDate,
  };

  return {
    updatedBill,
    newTransaction,
  };
};

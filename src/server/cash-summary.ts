import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from './db/index.js';
import { accounts, cashBookSettings, cashTransactions, expenseCategories, payments, settings } from './db/schema.js';
import { bookMonth, isValidDate, isValidMonth } from '../shared/domain.js';
import { calculateCashLedger, cashBookPeriod } from '../shared/cash-ledger.js';
import { CashServiceError, jakartaDateString } from './cash-book.js';

export type CashSummaryDailyBucket = {
  date: string;
  state: 'observed' | 'not_yet';
  incomeSen: number | null;
  expenseSen: number | null;
};

export type CashSummaryTransaction = {
  id: string;
  date: string;
  accountIds: string[];
  kind: 'dues' | 'other_income' | 'expense' | 'transfer' | 'payment_reversal' | 'cash_reversal';
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesId: string | null;
  safeDescription: string;
};

export type CashSummaryResponse =
  | { status: 'unconfigured'; openingMonth: null; message: string }
  | { status: 'before_opening'; openingMonth: string; message: string }
  | {
      status: 'ready';
      openingMonth: string;
      period: { month: string; startDate: string; endDate: string };
      asOfDate: string;
      generatedAt: string;
      totals: {
        openingBalanceSen: number;
        incomeSen: number;
        expenseSen: number;
        closingBalanceSen: number;
      };
      accounts: Array<{
        accountId: string;
        label: string;
        openingBalanceSen: number;
        incomeSen: number;
        expenseSen: number;
        transferNetSen: number;
        closingBalanceSen: number;
      }>;
      daily: CashSummaryDailyBucket[];
      expensesByCategory: Array<{ categoryId: number | null; label: string; amountSen: number }>;
      recentTransactions: CashSummaryTransaction[];
    };

const indonesianMonths = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

function formatMonthLong(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return `${indonesianMonths[monthNumber - 1]} ${year}`;
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(year, month - 1, day + days);
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, '0')}-${String(result.getDate()).padStart(2, '0')}`;
}

function* datesBetween(startDate: string, endDate: string): Generator<string> {
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    yield date;
  }
}

function accountLabel(accountId: string): string {
  if (accountId === 'bca') {
    return 'Rekening BCA';
  }
  if (accountId === 'cash') {
    return 'Cash';
  }
  return accountId;
}

function readCutoffSettings(db: AppDatabase) {
  const rows = db.select().from(settings).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    billingOpenDay: Number(values.billing_open_day ?? 25),
    bookCutoffDay: Number(values.book_cutoff_day ?? 24)
  };
}

export function getCashSummary(
  db: AppDatabase,
  input: { month?: string; asOfDate?: string; now?: Date } = {}
): CashSummaryResponse {
  const now = input.now ?? new Date();
  const cutoff = readCutoffSettings(db);
  const today = jakartaDateString(now);
  const month = input.month ?? bookMonth(today, cutoff);
  if (!isValidMonth(month)) {
    throw new CashServiceError('Bulan buku harus memakai format YYYY-MM.', 400);
  }
  if (input.asOfDate !== undefined && !isValidDate(input.asOfDate)) {
    throw new CashServiceError('Tanggal posisi harus memakai format YYYY-MM-DD yang valid.', 400);
  }

  const opening = db.select().from(cashBookSettings).where(eq(cashBookSettings.id, 'singleton')).get();
  if (!opening?.confirmedAt || !opening.cashOpeningMonth) {
    return {
      status: 'unconfigured',
      openingMonth: null,
      message: 'Tetapkan saldo awal di Pengaturan'
    };
  }
  if (month < opening.cashOpeningMonth) {
    return {
      status: 'before_opening',
      openingMonth: opening.cashOpeningMonth,
      message: `Pembukuan kas dimulai ${formatMonthLong(opening.cashOpeningMonth)}`
    };
  }

  const currentMonth = bookMonth(today, cutoff);
  if (month > currentMonth) {
    throw new CashServiceError('FUTURE_PERIOD', 422);
  }

  const period = cashBookPeriod(month, cutoff);
  let asOfDate = input.asOfDate ?? (today < period.endDate ? today : period.endDate);
  if (input.asOfDate !== undefined) {
    if (input.asOfDate < period.startDate || input.asOfDate > period.endDate || input.asOfDate > today) {
      throw new CashServiceError('INVALID_AS_OF_DATE', 422);
    }
  }
  if (asOfDate > today) {
    asOfDate = today;
  }

  const openingPeriod = cashBookPeriod(opening.cashOpeningMonth, cutoff);
  const accountRows = db.select().from(accounts).orderBy(asc(accounts.id)).all();
  const paymentRows = db.select().from(payments).all();
  const transactionRows = db.select({
    id: cashTransactions.id,
    txDate: cashTransactions.txDate,
    kind: cashTransactions.kind,
    accountId: cashTransactions.accountId,
    transferToAccountId: cashTransactions.transferToAccountId,
    categoryId: cashTransactions.categoryId,
    amountSen: cashTransactions.amountSen,
    entryKind: cashTransactions.entryKind,
    reversesTxId: cashTransactions.reversesTxId,
    createdAt: cashTransactions.createdAt
  }).from(cashTransactions).all();
  const categoryRows = db.select().from(expenseCategories).all();
  const categoryLabel = new Map(categoryRows.map((row) => [row.id, row.name]));

  const ledger = calculateCashLedger({
    openingMonth: opening.cashOpeningMonth,
    period: month,
    settings: cutoff,
    accounts: accountRows.map((row) => ({ id: row.id, openingBalanceSen: row.openingBalanceSen })),
    payments: paymentRows.map((row) => ({ accountId: row.accountId, paidOn: row.paidOn, amountSen: row.amountSen })),
    cashTransactions: transactionRows.map((row) => ({
      txDate: row.txDate,
      kind: row.kind,
      accountId: row.accountId,
      transferToAccountId: row.transferToAccountId,
      amountSen: row.amountSen
    })),
    asOfDate
  });

  const inLedgerWindow = (date: string) =>
    date >= openingPeriod.startDate && date >= period.startDate && date <= asOfDate;

  const incomeByDate = new Map<string, number>();
  const expenseByDate = new Map<string, number>();
  const bump = (map: Map<string, number>, date: string, amountSen: number) => {
    map.set(date, (map.get(date) ?? 0) + amountSen);
  };
  for (const payment of paymentRows) {
    if (inLedgerWindow(payment.paidOn)) {
      bump(incomeByDate, payment.paidOn, payment.amountSen);
    }
  }
  const expenseByCategory = new Map<number | null, number>();
  for (const transaction of transactionRows) {
    if (!inLedgerWindow(transaction.txDate)) {
      continue;
    }
    if (transaction.kind === 'other_income') {
      bump(incomeByDate, transaction.txDate, transaction.amountSen);
    } else if (transaction.kind === 'expense') {
      bump(expenseByDate, transaction.txDate, transaction.amountSen);
      expenseByCategory.set(
        transaction.categoryId,
        (expenseByCategory.get(transaction.categoryId) ?? 0) + transaction.amountSen
      );
    }
  }

  const daily: CashSummaryDailyBucket[] = [];
  for (const date of datesBetween(period.startDate, period.endDate)) {
    if (date <= asOfDate) {
      daily.push({
        date,
        state: 'observed',
        incomeSen: incomeByDate.get(date) ?? 0,
        expenseSen: expenseByDate.get(date) ?? 0
      });
    } else {
      daily.push({ date, state: 'not_yet', incomeSen: null, expenseSen: null });
    }
  }

  const expensesByCategory = [...expenseByCategory.entries()]
    .filter(([, amountSen]) => amountSen !== 0)
    .map(([categoryId, amountSen]) => ({
      categoryId,
      label: categoryId === null ? 'Pengeluaran lain' : categoryLabel.get(categoryId) ?? 'Pengeluaran lain',
      amountSen
    }))
    .sort((left, right) => right.amountSen - left.amountSen || left.label.localeCompare(right.label, 'id-ID'));

  type RecentEntry = CashSummaryTransaction & { createdAt: string; numericId: number };
  const recent: RecentEntry[] = [];
  for (const payment of paymentRows) {
    if (!inLedgerWindow(payment.paidOn)) {
      continue;
    }
    const reversal = payment.entryKind === 'reversal';
    recent.push({
      id: `payment:${payment.id}`,
      numericId: payment.id,
      date: payment.paidOn,
      accountIds: [payment.accountId],
      kind: reversal ? 'payment_reversal' : 'dues',
      amountSen: payment.amountSen,
      entryKind: payment.entryKind,
      reversesId: payment.reversesPaymentId === null ? null : `payment:${payment.reversesPaymentId}`,
      safeDescription: reversal ? 'Koreksi pembayaran' : 'Iuran',
      createdAt: payment.createdAt
    });
  }
  for (const transaction of transactionRows) {
    if (!inLedgerWindow(transaction.txDate)) {
      continue;
    }
    const reversal = transaction.entryKind === 'reversal';
    const baseLabel = reversal
      ? 'Koreksi kas'
      : transaction.kind === 'expense'
        ? (transaction.categoryId === null ? 'Pengeluaran' : categoryLabel.get(transaction.categoryId) ?? 'Pengeluaran')
        : transaction.kind === 'other_income'
          ? 'Pemasukan lain'
          : 'Pindah dana';
    recent.push({
      id: `cash:${transaction.id}`,
      numericId: transaction.id,
      date: transaction.txDate,
      accountIds: transaction.kind === 'transfer' && transaction.transferToAccountId
        ? [transaction.accountId, transaction.transferToAccountId]
        : [transaction.accountId],
      kind: reversal ? 'cash_reversal' : transaction.kind,
      amountSen: transaction.amountSen,
      entryKind: transaction.entryKind,
      reversesId: transaction.reversesTxId === null ? null : `cash:${transaction.reversesTxId}`,
      safeDescription: baseLabel,
      createdAt: transaction.createdAt
    });
  }
  recent.sort((left, right) =>
    right.date.localeCompare(left.date)
    || right.createdAt.localeCompare(left.createdAt)
    || right.id.localeCompare(left.id)
  );
  const recentTransactions: CashSummaryTransaction[] = recent.slice(0, 6).map((entry) => ({
    id: entry.id,
    date: entry.date,
    accountIds: entry.accountIds,
    kind: entry.kind,
    amountSen: entry.amountSen,
    entryKind: entry.entryKind,
    reversesId: entry.reversesId,
    safeDescription: entry.safeDescription
  }));

  return {
    status: 'ready',
    openingMonth: opening.cashOpeningMonth,
    period: { month, startDate: period.startDate, endDate: period.endDate },
    asOfDate,
    generatedAt: now.toISOString(),
    totals: {
      openingBalanceSen: ledger.totalOpeningBalanceSen,
      incomeSen: ledger.totalIncomeSen,
      expenseSen: ledger.totalExpenseSen,
      closingBalanceSen: ledger.totalClosingBalanceSen
    },
    accounts: ledger.accounts.map((account) => ({
      accountId: account.accountId,
      label: accountLabel(account.accountId),
      openingBalanceSen: account.openingBalanceSen,
      incomeSen: account.incomeSen,
      expenseSen: account.expenseSen,
      transferNetSen: account.transferInSen - account.transferOutSen,
      closingBalanceSen: account.closingBalanceSen
    })),
    daily,
    expensesByCategory,
    recentTransactions
  };
}

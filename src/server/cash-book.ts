import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { AppDatabase } from './db/index.js';
import { accounts, cashBookSettings, cashTransactions, expenseCategories, payments, settings } from './db/schema.js';
import { bookMonth, isValidMonth } from '../shared/domain.js';
import { calculateCashLedger, cashBookPeriod } from '../shared/cash-ledger.js';
import { isBalanceCorrectionDescription, isSafeIntegerSen, type CashTransactionInput } from '../shared/cash-transaction.js';

export class CashServiceError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

type CashTransactionRow = typeof cashTransactions.$inferSelect;
export type CashTransactionMetaRow = Omit<CashTransactionRow, 'receiptImage' | 'receiptMime'> & { hasReceipt: number };

export const cashTransactionMetaColumns = {
  id: cashTransactions.id,
  txDate: cashTransactions.txDate,
  accountId: cashTransactions.accountId,
  kind: cashTransactions.kind,
  categoryId: cashTransactions.categoryId,
  description: cashTransactions.description,
  amountSen: cashTransactions.amountSen,
  transferToAccountId: cashTransactions.transferToAccountId,
  entryKind: cashTransactions.entryKind,
  reversesTxId: cashTransactions.reversesTxId,
  idempotencyKey: cashTransactions.idempotencyKey,
  recordedBy: cashTransactions.recordedBy,
  createdAt: cashTransactions.createdAt,
  hasReceipt: sql<number>`${cashTransactions.receiptImage} is not null`
} as const;

export const cashLedgerTransactionColumns = {
  txDate: cashTransactions.txDate,
  kind: cashTransactions.kind,
  accountId: cashTransactions.accountId,
  transferToAccountId: cashTransactions.transferToAccountId,
  amountSen: cashTransactions.amountSen
} as const;

function metaTransactionById(db: AppDatabase, id: number) {
  return db.select(cashTransactionMetaColumns).from(cashTransactions)
    .where(eq(cashTransactions.id, id))
    .get();
}

export function jakartaDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function readCutoffSettings(db: AppDatabase) {
  const rows = db.select().from(settings).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    billingOpenDay: Number(values.billing_open_day ?? 25),
    bookCutoffDay: Number(values.book_cutoff_day ?? 24)
  };
}

function openingRow(db: AppDatabase) {
  return db.select().from(cashBookSettings).where(eq(cashBookSettings.id, 'singleton')).get() ?? null;
}

export function readCashOpening(db: AppDatabase) {
  const row = openingRow(db);
  const accountRows = db.select().from(accounts).orderBy(asc(accounts.id)).all();
  return {
    status: row?.confirmedAt ? 'confirmed' as const : 'unconfigured' as const,
    month: row?.confirmedAt ? row.cashOpeningMonth : null,
    balances: accountRows.map((account) => ({
      accountId: account.id,
      openingBalanceSen: account.openingBalanceSen
    })),
    confirmedAt: row?.confirmedAt ?? null
  };
}

export function confirmCashOpening(
  db: AppDatabase,
  input: { month: unknown; balances: unknown },
  userId: number
) {
  if (typeof input.month !== 'string' || !isValidMonth(input.month)) {
    throw new CashServiceError('Bulan awal pembukuan harus memakai format YYYY-MM.', 400);
  }
  if (!input.balances || typeof input.balances !== 'object' || Array.isArray(input.balances)) {
    throw new CashServiceError('Saldo awal kedua akun wajib diisi.', 400);
  }
  const balances = input.balances as Record<string, unknown>;
  const bca = balances.bca;
  const cash = balances.cash;
  if (!isSafeIntegerSen(bca) || !isSafeIntegerSen(cash)) {
    throw new CashServiceError('Saldo awal harus berupa integer sen.', 400);
  }

  const confirmedAt = new Date().toISOString();
  db.transaction((tx) => {
    const existing = tx.select().from(cashBookSettings).where(eq(cashBookSettings.id, 'singleton')).get();
    if (existing?.confirmedAt) {
      throw new CashServiceError('CASH_OPENING_LOCKED', 409);
    }
    for (const [accountId, openingBalanceSen] of [['bca', bca], ['cash', cash]] as const) {
      const account = tx.select().from(accounts).where(eq(accounts.id, accountId)).get();
      if (!account) {
        throw new CashServiceError(`Akun ${accountId} tidak ditemukan.`, 400);
      }
      tx.update(accounts).set({ openingBalanceSen }).where(eq(accounts.id, accountId)).run();
    }
    if (existing) {
      tx.update(cashBookSettings).set({
        cashOpeningMonth: input.month as string,
        confirmedAt,
        confirmedBy: userId
      }).where(eq(cashBookSettings.id, 'singleton')).run();
    } else {
      tx.insert(cashBookSettings).values({
        id: 'singleton',
        cashOpeningMonth: input.month as string,
        confirmedAt,
        confirmedBy: userId
      }).run();
    }
  });
  return readCashOpening(db);
}

export function requireConfirmedCashOpening(db: AppDatabase) {
  const row = openingRow(db);
  if (!row?.confirmedAt || !row.cashOpeningMonth) {
    throw new CashServiceError('CASH_OPENING_REQUIRED', 409);
  }
  return { ...row, cashOpeningMonth: row.cashOpeningMonth };
}

export function listExpenseCategories(db: AppDatabase) {
  return db.select().from(expenseCategories)
    .orderBy(asc(expenseCategories.id))
    .all()
    .map((row) => ({ id: row.id, name: row.name }));
}

export function createExpenseCategory(db: AppDatabase, nameValue: unknown) {
  if (typeof nameValue !== 'string' || nameValue.trim() === '' || nameValue.length > 80) {
    throw new CashServiceError('Nama kategori wajib diisi maksimal 80 karakter.', 400);
  }
  const name = nameValue.trim();
  const existing = db.select().from(expenseCategories).all()
    .find((row) => row.name.localeCompare(name, 'id-ID', { sensitivity: 'accent' }) === 0);
  if (existing) {
    throw new CashServiceError('Kategori pengeluaran sudah ada.', 409);
  }
  try {
    const row = db.insert(expenseCategories).values({ name }).returning().get();
    return { id: row.id, name: row.name };
  } catch {
    throw new CashServiceError('Kategori pengeluaran sudah ada.', 409);
  }
}

export function createCashTransaction(db: AppDatabase, input: CashTransactionInput, userId: number) {
  if (input.idempotencyKey) {
    const existing = db.select(cashTransactionMetaColumns).from(cashTransactions).where(eq(cashTransactions.idempotencyKey, input.idempotencyKey)).get();
    if (existing) {
      return { row: existing, created: false };
    }
  }

  const opening = requireConfirmedCashOpening(db);
  const cutoff = readCutoffSettings(db);
  const openingStartDate = cashBookPeriod(opening.cashOpeningMonth, cutoff).startDate;
  if (input.txDate < openingStartDate) {
    throw new CashServiceError('BEFORE_CASH_OPENING', 422);
  }
  const transactionBookMonth = bookMonth(input.txDate, cutoff);
  const expectedPeriod = input.period ?? bookMonth(jakartaDateString(new Date()), cutoff);
  if (transactionBookMonth !== expectedPeriod) {
    throw new CashServiceError('CASH_TX_PERIOD_MISMATCH', 422);
  }

  const account = db.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
  if (!account) {
    throw new CashServiceError('Akun kas tidak ditemukan.', 400);
  }
  if (input.transferToAccountId) {
    const destination = db.select().from(accounts).where(eq(accounts.id, input.transferToAccountId)).get();
    if (!destination) {
      throw new CashServiceError('Akun tujuan transfer tidak ditemukan.', 400);
    }
  }
  let categoryName = '';
  if (input.categoryId !== null) {
    const category = db.select().from(expenseCategories).where(eq(expenseCategories.id, input.categoryId)).get();
    if (!category) {
      throw new CashServiceError('Kategori pengeluaran tidak ditemukan.', 400);
    }
    categoryName = category.name;
  }
  const usesBalanceCorrectionMarker = input.kind === 'expense'
    ? categoryName.localeCompare('Koreksi saldo', 'id-ID', { sensitivity: 'accent' }) === 0
    : isBalanceCorrectionDescription(input.kind, input.description);
  if (usesBalanceCorrectionMarker && !input.isBalanceCorrection) {
    throw new CashServiceError('Penanda Koreksi saldo hanya boleh dibuat lewat alur Koreksi saldo.', 422);
  }
  if (usesBalanceCorrectionMarker && input.txDate !== jakartaDateString(new Date())) {
    throw new CashServiceError('Koreksi saldo harus bertanggal hari ini.', 422);
  }

  try {
    const inserted = db.insert(cashTransactions).values({
      txDate: input.txDate,
      accountId: input.accountId,
      kind: input.kind,
      categoryId: input.categoryId,
      description: input.description,
      amountSen: input.amountSen,
      transferToAccountId: input.transferToAccountId,
      receiptImage: null,
      receiptMime: null,
      entryKind: 'normal',
      reversesTxId: null,
      idempotencyKey: input.idempotencyKey,
      recordedBy: userId,
      createdAt: new Date().toISOString()
    }).returning({ id: cashTransactions.id }).get();
    const row = metaTransactionById(db, inserted.id);
    if (!row) {
      throw new Error('Transaksi kas gagal dibaca setelah disimpan.');
    }
    return { row, created: true };
  } catch (error) {
    if (input.idempotencyKey) {
      const existing = db.select(cashTransactionMetaColumns).from(cashTransactions).where(eq(cashTransactions.idempotencyKey, input.idempotencyKey)).get();
      if (existing) {
        return { row: existing, created: false };
      }
    }
    throw error;
  }
}

export function reverseCashTransaction(db: AppDatabase, idValue: string, userId: number) {
  if (!/^\d+$/.test(idValue)) {
    throw new CashServiceError('Transaksi kas tidak ditemukan.', 404);
  }
  const original = metaTransactionById(db, Number(idValue));
  if (!original) {
    throw new CashServiceError('Transaksi kas tidak ditemukan.', 404);
  }
  if (original.entryKind !== 'normal') {
    throw new CashServiceError('Entri reversal tidak dapat dibatalkan lagi.', 400);
  }
  const existing = db.select(cashTransactionMetaColumns).from(cashTransactions).where(eq(cashTransactions.reversesTxId, original.id)).get();
  if (existing) {
    return { row: existing, created: false };
  }

  const opening = requireConfirmedCashOpening(db);
  const cutoff = readCutoffSettings(db);
  const txDate = jakartaDateString(new Date());
  if (txDate < cashBookPeriod(opening.cashOpeningMonth, cutoff).startDate) {
    throw new CashServiceError('BEFORE_CASH_OPENING', 422);
  }

  try {
    const inserted = db.insert(cashTransactions).values({
      txDate,
      accountId: original.accountId,
      kind: original.kind,
      categoryId: original.categoryId,
      description: original.description,
      amountSen: -original.amountSen,
      transferToAccountId: original.transferToAccountId,
      receiptImage: null,
      receiptMime: null,
      entryKind: 'reversal',
      reversesTxId: original.id,
      idempotencyKey: null,
      recordedBy: userId,
      createdAt: new Date().toISOString()
    }).returning({ id: cashTransactions.id }).get();
    const row = metaTransactionById(db, inserted.id);
    if (!row) {
      throw new Error('Entri reversal gagal dibaca setelah disimpan.');
    }
    return { row, created: true };
  } catch (error) {
    const concurrent = db.select(cashTransactionMetaColumns).from(cashTransactions).where(eq(cashTransactions.reversesTxId, original.id)).get();
    if (concurrent) {
      return { row: concurrent, created: false };
    }
    throw error;
  }
}

export function findCashTransaction(db: AppDatabase, idValue: string) {
  if (!/^\d+$/.test(idValue)) {
    return null;
  }
  return metaTransactionById(db, Number(idValue)) ?? null;
}

export function readReceiptImage(db: AppDatabase, idValue: string) {
  if (!/^\d+$/.test(idValue)) {
    return null;
  }
  return db.select({
    id: cashTransactions.id,
    receiptImage: cashTransactions.receiptImage,
    receiptMime: cashTransactions.receiptMime
  }).from(cashTransactions).where(eq(cashTransactions.id, Number(idValue))).get() ?? null;
}

export function listCashTransactions(db: AppDatabase, month: string) {
  const cutoff = readCutoffSettings(db);
  const period = cashBookPeriod(month, cutoff);
  return db.select(cashTransactionMetaColumns).from(cashTransactions)
    .where(and(
      gte(cashTransactions.txDate, period.startDate),
      lte(cashTransactions.txDate, period.endDate)
    ))
    .orderBy(asc(cashTransactions.txDate), asc(cashTransactions.id))
    .all();
}

export function reversedTransactionId(db: AppDatabase, transactionId: number): number | null {
  return db.select({ id: cashTransactions.id }).from(cashTransactions)
    .where(eq(cashTransactions.reversesTxId, transactionId))
    .get()?.id ?? null;
}

export function reversedTransactionIds(db: AppDatabase, transactionIds: number[]): Map<number, number> {
  if (transactionIds.length === 0) {
    return new Map();
  }
  const rows = db.select({
    id: cashTransactions.id,
    reversesTxId: cashTransactions.reversesTxId
  }).from(cashTransactions)
    .where(inArray(cashTransactions.reversesTxId, transactionIds))
    .all();
  const result = new Map<number, number>();
  for (const row of rows) {
    if (row.reversesTxId !== null) {
      result.set(row.reversesTxId, row.id);
    }
  }
  return result;
}

export function serializeCashTransaction(row: CashTransactionMetaRow, reversedByTxId: number | null = null) {
  return {
    id: row.id,
    txDate: row.txDate,
    accountId: row.accountId,
    kind: row.kind,
    categoryId: row.categoryId,
    description: row.description,
    amountSen: row.amountSen,
    transferToAccountId: row.transferToAccountId,
    entryKind: row.entryKind,
    reversesTxId: row.reversesTxId,
    reversedByTxId,
    recordedBy: row.recordedBy,
    createdAt: row.createdAt,
    hasReceipt: Boolean(row.hasReceipt)
  };
}

export function getCashBook(db: AppDatabase, month: string, asOfDate?: string) {
  if (!isValidMonth(month)) {
    throw new CashServiceError('Bulan buku harus memakai format YYYY-MM.', 400);
  }
  const opening = openingRow(db);
  if (!opening?.confirmedAt || !opening.cashOpeningMonth) {
    return { status: 'unconfigured' as const, month };
  }
  if (month < opening.cashOpeningMonth) {
    return {
      status: 'before_opening' as const,
      month,
      openingMonth: opening.cashOpeningMonth,
      message: `Pembukuan kas dimulai ${opening.cashOpeningMonth}`
    };
  }

  const cutoff = readCutoffSettings(db);
  const accountRows = db.select().from(accounts).orderBy(asc(accounts.id)).all();
  const paymentRows = db.select().from(payments).all();
  const transactionRows = db.select(cashLedgerTransactionColumns).from(cashTransactions).all();
  return calculateCashLedger({
    openingMonth: opening.cashOpeningMonth,
    period: month,
    settings: cutoff,
    accounts: accountRows.map((row) => ({ id: row.id, openingBalanceSen: row.openingBalanceSen })),
    payments: paymentRows.map((row) => ({ accountId: row.accountId, paidOn: row.paidOn, amountSen: row.amountSen })),
    cashTransactions: transactionRows,
    asOfDate
  });
}

export function updateReceipt(db: AppDatabase, row: Pick<CashTransactionRow, 'id' | 'kind'>, image: Buffer, mime: string) {
  requireConfirmedCashOpening(db);
  if (row.kind !== 'expense') {
    throw new CashServiceError('Foto nota hanya dapat dilampirkan pada pengeluaran.', 400);
  }
  db.update(cashTransactions).set({
    receiptImage: image,
    receiptMime: mime
  }).where(eq(cashTransactions.id, row.id)).run();
  return findCashTransaction(db, String(row.id));
}

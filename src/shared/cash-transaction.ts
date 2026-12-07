import { isValidDate, isValidMonth } from './domain.js';

export const cashTransactionKinds = ['expense', 'other_income', 'transfer'] as const;
export type CashTransactionKind = typeof cashTransactionKinds[number];

export type CashTransactionInput = {
  txDate: string;
  kind: CashTransactionKind;
  accountId: string;
  transferToAccountId: string | null;
  categoryId: number | null;
  description: string;
  amountSen: number;
  period: string | null;
  idempotencyKey: string | null;
  isBalanceCorrection: boolean;
};

export function isSafeIntegerSen(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export function validateCashTransactionInput(body: Record<string, unknown>):
  { ok: true; value: CashTransactionInput } | { ok: false; error: string } {
  const txDate = body.txDate;
  if (typeof txDate !== 'string' || !isValidDate(txDate)) {
    return { ok: false, error: 'Tanggal transaksi harus memakai format YYYY-MM-DD yang valid.' };
  }

  const kind = body.kind;
  if (kind !== 'expense' && kind !== 'other_income' && kind !== 'transfer') {
    return { ok: false, error: 'Jenis transaksi kas tidak valid.' };
  }

  const accountId = body.accountId;
  if (typeof accountId !== 'string' || accountId.trim() === '') {
    return { ok: false, error: 'Akun kas wajib dipilih.' };
  }

  const normalizedAccountId = accountId.trim();
  const transferToAccountId = body.transferToAccountId;
  const normalizedTransferToAccountId = typeof transferToAccountId === 'string' ? transferToAccountId.trim() : null;
  if (kind === 'transfer') {
    if (!normalizedTransferToAccountId) {
      return { ok: false, error: 'Akun tujuan transfer wajib dipilih.' };
    }
    if (normalizedTransferToAccountId === normalizedAccountId) {
      return { ok: false, error: 'Akun asal dan tujuan transfer harus berbeda.' };
    }
  } else if (transferToAccountId !== undefined && transferToAccountId !== null) {
    return { ok: false, error: 'Akun tujuan hanya boleh diisi untuk transfer.' };
  }

  const categoryId = body.categoryId;
  if (kind === 'expense') {
    if (typeof categoryId !== 'number' || !Number.isInteger(categoryId) || categoryId < 1) {
      return { ok: false, error: 'Kategori pengeluaran wajib dipilih.' };
    }
  } else if (categoryId !== undefined && categoryId !== null) {
    return { ok: false, error: 'Kategori hanya boleh diisi untuk pengeluaran.' };
  }

  const description = body.description;
  if (typeof description !== 'string' || description.trim() === '' || description.length > 240) {
    return { ok: false, error: 'Keterangan transaksi wajib diisi maksimal 240 karakter.' };
  }

  const amountSen = body.amountSen;
  if (!isSafeIntegerSen(amountSen) || amountSen <= 0) {
    return { ok: false, error: 'Nominal transaksi harus berupa integer sen positif.' };
  }

  const period = body.period;
  if (period !== undefined && period !== null && (typeof period !== 'string' || !isValidMonth(period))) {
    return { ok: false, error: 'Periode harus memakai format YYYY-MM.' };
  }

  const idempotencyKey = body.idempotencyKey;
  if (idempotencyKey !== undefined && idempotencyKey !== null
    && (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0 || idempotencyKey.length > 128)) {
    return { ok: false, error: 'Idempotency key tidak valid.' };
  }

  const isBalanceCorrection = body.isBalanceCorrection;
  if (isBalanceCorrection !== undefined && isBalanceCorrection !== null && typeof isBalanceCorrection !== 'boolean') {
    return { ok: false, error: 'Flag koreksi saldo tidak valid.' };
  }

  return {
    ok: true,
    value: {
      txDate,
      kind,
      accountId: normalizedAccountId,
      transferToAccountId: kind === 'transfer' ? normalizedTransferToAccountId : null,
      categoryId: kind === 'expense' ? categoryId as number : null,
      description: description.trim(),
      amountSen,
      period: typeof period === 'string' ? period : null,
      idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : null,
      isBalanceCorrection: isBalanceCorrection === true
    }
  };
}

export function isBalanceCorrectionDescription(kind: CashTransactionKind, description: string): boolean {
  return kind === 'other_income' && description.startsWith('Koreksi saldo');
}

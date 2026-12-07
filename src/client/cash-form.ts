import { bookMonth, isValidDate, isValidMonth, type BillingSettings } from '../shared/domain.js';
import { parseRupiahInput } from './rupiah-input.js';

export type CashTransactionFormValues = {
  kind: string;
  txDate: string;
  accountId: string;
  transferToAccountId: string;
  categoryId: string;
  description: string;
  amountRupiah: string;
};

export type CashTransactionPayload = {
  txDate: string;
  kind: 'expense' | 'other_income' | 'transfer';
  accountId: string;
  transferToAccountId: string | null;
  categoryId: number | null;
  description: string;
  amountSen: number;
  period: string;
  idempotencyKey: string;
  isBalanceCorrection?: boolean;
};

type CashValidationContext = {
  period: string;
  settings: BillingSettings;
  openingStartDate: string;
  idempotencyKey: string;
  allowBalanceCorrection?: boolean;
};

type PayloadResult =
  | { ok: true; payload: CashTransactionPayload }
  | { ok: false; error: string };

export function emptyCashTransactionForm(today: string): CashTransactionFormValues {
  return {
    kind: 'expense',
    txDate: today,
    accountId: '',
    transferToAccountId: '',
    categoryId: '',
    description: '',
    amountRupiah: ''
  };
}

export function cashOpeningPayloadFromForm(form: { month: string; bcaRupiah: string; cashRupiah: string }):
  { ok: true; payload: { month: string; balances: { bca: number; cash: number } } } | { ok: false; error: string } {
  if (!isValidMonth(form.month)) {
    return { ok: false, error: 'Bulan buku pertama harus memakai format YYYY-MM yang valid.' };
  }
  const bca = parseRupiahInput(form.bcaRupiah);
  if (!bca.ok) {
    return { ok: false, error: 'Saldo awal Rekening BCA harus memakai format Rupiah, contoh 10.000.000 atau 0.' };
  }
  const cash = parseRupiahInput(form.cashRupiah);
  if (!cash.ok) {
    return { ok: false, error: 'Saldo awal Cash harus memakai format Rupiah, contoh 10.000.000 atau 0.' };
  }
  return {
    ok: true,
    payload: {
      month: form.month,
      balances: { bca: bca.valueSen, cash: cash.valueSen }
    }
  };
}

export function cashTransactionPayloadFromForm(form: CashTransactionFormValues, context: CashValidationContext): PayloadResult {
  if (!isValidMonth(context.period)) {
    return { ok: false, error: 'Periode buku harus memakai format YYYY-MM yang valid.' };
  }
  if (!isValidDate(form.txDate)) {
    return { ok: false, error: 'Tanggal transaksi harus memakai format YYYY-MM-DD yang valid.' };
  }
  if (bookMonth(form.txDate, context.settings) !== context.period) {
    return { ok: false, error: 'Tanggal transaksi berada di luar periode buku yang dipilih.' };
  }
  if (form.txDate < context.openingStartDate) {
    return { ok: false, error: 'Tanggal transaksi tidak boleh sebelum awal pembukuan kas.' };
  }
  if (form.kind !== 'expense' && form.kind !== 'other_income' && form.kind !== 'transfer') {
    return { ok: false, error: 'Jenis transaksi kas tidak valid.' };
  }
  if (form.accountId === '') {
    return { ok: false, error: 'Akun kas wajib dipilih.' };
  }

  let transferToAccountId: string | null = null;
  if (form.kind === 'transfer') {
    if (form.transferToAccountId === '') {
      return { ok: false, error: 'Akun tujuan transfer wajib dipilih.' };
    }
    if (form.transferToAccountId === form.accountId) {
      return { ok: false, error: 'Akun asal dan tujuan transfer harus berbeda.' };
    }
    transferToAccountId = form.transferToAccountId;
  } else if (form.transferToAccountId !== '') {
    return { ok: false, error: 'Akun tujuan hanya boleh diisi untuk transfer.' };
  }

  let categoryId: number | null = null;
  if (form.kind === 'expense') {
    if (!/^\d+$/.test(form.categoryId) || Number(form.categoryId) < 1) {
      return { ok: false, error: 'Kategori pengeluaran wajib dipilih.' };
    }
    categoryId = Number(form.categoryId);
  } else if (form.categoryId !== '') {
    return { ok: false, error: 'Kategori hanya boleh diisi untuk pengeluaran.' };
  }

  const description = form.description.trim();
  if (description === '' || description.length > 240) {
    return { ok: false, error: 'Keterangan transaksi wajib diisi maksimal 240 karakter.' };
  }
  if (form.kind === 'other_income' && description.startsWith('Koreksi saldo') && context.allowBalanceCorrection !== true) {
    return { ok: false, error: 'Keterangan berawalan Koreksi saldo hanya boleh dibuat lewat alur Koreksi saldo.' };
  }

  const amount = parseRupiahInput(form.amountRupiah);
  if (!amount.ok || amount.valueSen <= 0) {
    return { ok: false, error: 'Nominal transaksi harus berupa Rupiah positif, contoh 150.000.' };
  }

  return {
    ok: true,
    payload: {
      txDate: form.txDate,
      kind: form.kind,
      accountId: form.accountId,
      transferToAccountId,
      categoryId,
      description,
      amountSen: amount.valueSen,
      period: context.period,
      idempotencyKey: context.idempotencyKey
    }
  };
}

export function balanceCorrectionPayloadFromForm(form: {
  direction: string;
  accountId: string;
  amountRupiah: string;
  note: string;
}, context: CashValidationContext & { today: string; correctionCategoryId: number }): PayloadResult {
  if (form.direction !== 'increase' && form.direction !== 'decrease') {
    return { ok: false, error: 'Arah koreksi saldo tidak valid.' };
  }
  if (!Number.isInteger(context.correctionCategoryId) || context.correctionCategoryId < 1) {
    return { ok: false, error: 'Kategori Koreksi saldo tidak ditemukan.' };
  }
  const note = form.note.trim();
  const description = note === '' ? 'Koreksi saldo' : `Koreksi saldo — ${note}`;
  const parsed = cashTransactionPayloadFromForm({
    kind: form.direction === 'increase' ? 'other_income' : 'expense',
    txDate: context.today,
    accountId: form.accountId,
    transferToAccountId: '',
    categoryId: form.direction === 'increase' ? '' : String(context.correctionCategoryId),
    description,
    amountRupiah: form.amountRupiah
  }, { ...context, allowBalanceCorrection: true });
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, payload: { ...parsed.payload, isBalanceCorrection: true } };
}

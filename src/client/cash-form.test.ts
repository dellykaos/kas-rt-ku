import { describe, expect, it } from 'vitest';
import {
  balanceCorrectionPayloadFromForm,
  cashOpeningPayloadFromForm,
  cashTransactionPayloadFromForm,
  emptyCashTransactionForm
} from './cash-form';

const settings = { billingOpenDay: 25, bookCutoffDay: 24 };

describe('cashOpeningPayloadFromForm', () => {
  it('mengubah bulan dan dua saldo awal menjadi payload integer sen, termasuk saldo nol yang sah', () => {
    expect(cashOpeningPayloadFromForm({
      month: '2026-01',
      bcaRupiah: '10.000.000',
      cashRupiah: '0'
    })).toEqual({
      ok: true,
      payload: {
        month: '2026-01',
        balances: { bca: 1000000000, cash: 0 }
      }
    });
  });

  it('menyebut akun yang salah saat nominal saldo awal tidak dapat dibaca', () => {
    expect(cashOpeningPayloadFromForm({
      month: '2026-01',
      bcaRupiah: 'abc',
      cashRupiah: '0'
    })).toEqual({
      ok: false,
      error: 'Saldo awal Rekening BCA harus memakai format Rupiah, contoh 10.000.000 atau 0.'
    });
  });

  it('menolak bulan awal yang tidak valid sebelum confirm', () => {
    expect(cashOpeningPayloadFromForm({
      month: '2026-13',
      bcaRupiah: '1.000',
      cashRupiah: '1.000'
    })).toEqual({ ok: false, error: 'Bulan buku pertama harus memakai format YYYY-MM yang valid.' });
  });
});

describe('cashTransactionPayloadFromForm', () => {
  const baseForm = {
    ...emptyCashTransactionForm('2026-01-10'),
    kind: 'expense',
    accountId: 'bca',
    categoryId: '2',
    description: 'Token listrik',
    amountRupiah: '150.000'
  };

  it('membuat payload expense dengan kategori integer, nominal sen, dan periode eksplisit', () => {
    expect(cashTransactionPayloadFromForm(baseForm, {
      period: '2026-01',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    })).toEqual({
      ok: true,
      payload: {
        txDate: '2026-01-10',
        kind: 'expense',
        accountId: 'bca',
        transferToAccountId: null,
        categoryId: 2,
        description: 'Token listrik',
        amountSen: 15000000,
        period: '2026-01',
        idempotencyKey: 'key-1'
      }
    });
  });

  it('menerima 28 Januari hanya untuk periode Februari', () => {
    const form = { ...baseForm, txDate: '2026-01-28' };
    const result = cashTransactionPayloadFromForm(form, {
      period: '2026-02',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    });

    expect(result).toMatchObject({ ok: true, payload: { period: '2026-02' } });
  });

  it('menerapkan batas buku: 24 Januari masih Januari dan 25 Januari masuk Februari', () => {
    const context = {
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    };

    expect(cashTransactionPayloadFromForm({ ...baseForm, txDate: '2026-01-24' }, {
      ...context,
      period: '2026-01'
    })).toMatchObject({ ok: true });
    expect(cashTransactionPayloadFromForm({ ...baseForm, txDate: '2026-01-25' }, {
      ...context,
      period: '2026-01'
    })).toEqual({
      ok: false,
      error: 'Tanggal transaksi berada di luar periode buku yang dipilih.'
    });
    expect(cashTransactionPayloadFromForm({ ...baseForm, txDate: '2026-01-25' }, {
      ...context,
      period: '2026-02'
    })).toMatchObject({ ok: true, payload: { period: '2026-02' } });
  });

  it('menolak 28 Januari bila periode yang dipilih Januari', () => {
    const result = cashTransactionPayloadFromForm({ ...baseForm, txDate: '2026-01-28' }, {
      period: '2026-01',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    });

    expect(result).toEqual({
      ok: false,
      error: 'Tanggal transaksi berada di luar periode buku yang dipilih.'
    });
  });

  it('menolak tanggal sebelum awal pembukuan kas', () => {
    const result = cashTransactionPayloadFromForm({ ...baseForm, txDate: '2025-12-24' }, {
      period: '2025-12',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    });

    expect(result).toEqual({
      ok: false,
      error: 'Tanggal transaksi tidak boleh sebelum awal pembukuan kas.'
    });
  });

  it('menolak pemasukan biasa yang menyamar sebagai koreksi saldo di luar alur khusus', () => {
    const result = cashTransactionPayloadFromForm({
      ...baseForm,
      kind: 'other_income',
      categoryId: '',
      description: 'Koreksi saldo titipan'
    }, {
      period: '2026-01',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    });

    expect(result).toEqual({
      ok: false,
      error: 'Keterangan berawalan Koreksi saldo hanya boleh dibuat lewat alur Koreksi saldo.'
    });
  });

  it('menolak transfer ke akun yang sama', () => {
    const result = cashTransactionPayloadFromForm({
      ...baseForm,
      kind: 'transfer',
      categoryId: '',
      transferToAccountId: 'bca'
    }, {
      period: '2026-01',
      settings,
      openingStartDate: '2025-12-25',
      idempotencyKey: 'key-1'
    });

    expect(result).toEqual({ ok: false, error: 'Akun asal dan tujuan transfer harus berbeda.' });
  });
});

describe('balanceCorrectionPayloadFromForm', () => {
  it('membuat pemasukan koreksi saldo dengan prefix wajib pada tanggal hari koreksi', () => {
    expect(balanceCorrectionPayloadFromForm({
      direction: 'increase',
      accountId: 'cash',
      amountRupiah: '25.000',
      note: 'selisih hitung tunai'
    }, {
      today: '2026-02-03',
      period: '2026-02',
      settings,
      openingStartDate: '2025-12-25',
      correctionCategoryId: 5,
      idempotencyKey: 'fix-1'
    })).toEqual({
      ok: true,
      payload: {
        txDate: '2026-02-03',
        kind: 'other_income',
        accountId: 'cash',
        transferToAccountId: null,
        categoryId: null,
        description: 'Koreksi saldo — selisih hitung tunai',
        amountSen: 2500000,
        period: '2026-02',
        idempotencyKey: 'fix-1',
        isBalanceCorrection: true
      }
    });
  });

  it('membuat pengeluaran koreksi saldo memakai kategori khusus', () => {
    const result = balanceCorrectionPayloadFromForm({
      direction: 'decrease',
      accountId: 'bca',
      amountRupiah: '10.000',
      note: ''
    }, {
      today: '2026-02-03',
      period: '2026-02',
      settings,
      openingStartDate: '2025-12-25',
      correctionCategoryId: 5,
      idempotencyKey: 'fix-1'
    });

    expect(result).toMatchObject({
      ok: true,
      payload: {
        kind: 'expense',
        categoryId: 5,
        description: 'Koreksi saldo',
        isBalanceCorrection: true
      }
    });
  });

  it('menolak tanggal koreksi yang tidak masuk periode buku hari ini', () => {
    const result = balanceCorrectionPayloadFromForm({
      direction: 'increase',
      accountId: 'cash',
      amountRupiah: '25.000',
      note: ''
    }, {
      today: '2026-01-28',
      period: '2026-01',
      settings,
      openingStartDate: '2025-12-25',
      correctionCategoryId: 5,
      idempotencyKey: 'fix-1'
    });

    expect(result).toEqual({
      ok: false,
      error: 'Tanggal transaksi berada di luar periode buku yang dipilih.'
    });
  });
});

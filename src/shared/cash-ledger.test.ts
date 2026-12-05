import { describe, expect, it } from 'vitest';
import { bookMonth } from './domain.js';
import { calculateCashLedger, cashBookPeriod } from './cash-ledger.js';

const settings = { billingOpenDay: 25, bookCutoffDay: 24 };

describe('cash ledger bersama', () => {
  it('menghitung contoh induk: transfer mempengaruhi dua akun tetapi bukan masuk/keluar gabungan', () => {
    const result = calculateCashLedger({
      openingMonth: '2026-01',
      period: '2026-01',
      settings,
      accounts: [
        { id: 'bca', openingBalanceSen: 1_000_000_000 },
        { id: 'cash', openingBalanceSen: 5_000_000 }
      ],
      payments: [
        { accountId: 'bca', paidOn: '2026-01-05', amountSen: 715_000_000 }
      ],
      cashTransactions: [
        { txDate: '2026-01-07', kind: 'expense', accountId: 'bca', transferToAccountId: null, amountSen: 650_000_000 },
        { txDate: '2026-01-08', kind: 'transfer', accountId: 'bca', transferToAccountId: 'cash', amountSen: 50_000_000 },
        { txDate: '2026-01-10', kind: 'expense', accountId: 'cash', transferToAccountId: null, amountSen: 40_000_000 }
      ]
    });

    const bca = result.accounts.find((row) => row.accountId === 'bca');
    const cash = result.accounts.find((row) => row.accountId === 'cash');
    expect(bca).toMatchObject({
      openingBalanceSen: 1_000_000_000,
      incomeSen: 715_000_000,
      expenseSen: 650_000_000,
      transferOutSen: 50_000_000,
      transferInSen: 0,
      closingBalanceSen: 1_015_000_000
    });
    expect(cash).toMatchObject({
      openingBalanceSen: 5_000_000,
      incomeSen: 0,
      expenseSen: 40_000_000,
      transferInSen: 50_000_000,
      transferOutSen: 0,
      closingBalanceSen: 15_000_000
    });
    expect(result.totalOpeningBalanceSen).toBe(1_005_000_000);
    expect(result.totalClosingBalanceSen).toBe(1_030_000_000);
    expect(result.totalIncomeSen).toBe(715_000_000);
    expect(result.totalExpenseSen).toBe(690_000_000);
  });

  it('menolak mutasi sebelum titik awal dan menggulung mutasi antarperiode ke saldo awal bulan berikutnya', () => {
    const result = calculateCashLedger({
      openingMonth: '2026-01',
      period: '2026-02',
      settings,
      accounts: [{ id: 'bca', openingBalanceSen: 100_000 }],
      payments: [
        { accountId: 'bca', paidOn: '2025-12-24', amountSen: 999_999 },
        { accountId: 'bca', paidOn: '2025-12-25', amountSen: 10_000 },
        { accountId: 'bca', paidOn: '2026-01-24', amountSen: 20_000 },
        { accountId: 'bca', paidOn: '2026-01-25', amountSen: 30_000 }
      ],
      cashTransactions: []
    });

    expect(result.accounts[0]).toMatchObject({
      openingBalanceSen: 130_000,
      incomeSen: 30_000,
      closingBalanceSen: 160_000
    });
  });

  it('menghitung reversal pada tanggal koreksi, bukan tanggal transaksi asal', () => {
    const result = calculateCashLedger({
      openingMonth: '2025-12',
      period: '2026-01',
      settings,
      accounts: [{ id: 'cash', openingBalanceSen: 100_000 }],
      payments: [],
      cashTransactions: [
        { txDate: '2025-12-10', kind: 'expense', accountId: 'cash', transferToAccountId: null, amountSen: 40_000 },
        { txDate: '2026-01-05', kind: 'expense', accountId: 'cash', transferToAccountId: null, amountSen: -40_000 }
      ]
    });

    expect(result.accounts[0]).toMatchObject({
      openingBalanceSen: 60_000,
      expenseSen: -40_000,
      closingBalanceSen: 100_000
    });
  });

  it('memetakan batas 24/25, 28 Januari, dan pergantian tahun ke bulan buku yang benar', () => {
    expect(cashBookPeriod('2026-02', settings)).toEqual({ startDate: '2026-01-25', endDate: '2026-02-24' });
    expect(cashBookPeriod('2027-01', settings)).toEqual({ startDate: '2026-12-25', endDate: '2027-01-24' });
    expect(bookMonth('2026-01-24', settings)).toBe('2026-01');
    expect(bookMonth('2026-01-25', settings)).toBe('2026-02');
    expect(bookMonth('2026-01-28', settings)).toBe('2026-02');
    expect(bookMonth('2026-12-25', settings)).toBe('2027-01');
  });

  it('menjadikan saldo akhir bulan pertama sebagai saldo awal bulan berikutnya', () => {
    const base = {
      openingMonth: '2026-01',
      settings,
      accounts: [{ id: 'bca', openingBalanceSen: 500_000 }],
      payments: [{ accountId: 'bca', paidOn: '2026-01-05', amountSen: 200_000 }],
      cashTransactions: [
        { txDate: '2026-01-06', kind: 'expense' as const, accountId: 'bca', transferToAccountId: null, amountSen: 50_000 }
      ]
    };
    const january = calculateCashLedger({ ...base, period: '2026-01' });
    const february = calculateCashLedger({ ...base, period: '2026-02' });
    expect(january.accounts[0].closingBalanceSen).toBe(650_000);
    expect(february.accounts[0].openingBalanceSen).toBe(january.accounts[0].closingBalanceSen);
    expect(february.accounts[0].closingBalanceSen).toBe(january.accounts[0].closingBalanceSen);
  });

  it('membatasi mutasi dalam periode sampai asOfDate bila diberikan', () => {
    const result = calculateCashLedger({
      openingMonth: '2026-01',
      period: '2026-01',
      settings,
      accounts: [{ id: 'bca', openingBalanceSen: 500_000 }],
      payments: [
        { accountId: 'bca', paidOn: '2026-01-05', amountSen: 200_000 },
        { accountId: 'bca', paidOn: '2026-01-06', amountSen: 300_000 }
      ],
      cashTransactions: [],
      asOfDate: '2026-01-05'
    });
    expect(result.accounts[0]).toMatchObject({ incomeSen: 200_000, closingBalanceSen: 700_000 });
  });

  it('menghitung reversal transfer signed ke dua akun tanpa mengubah total gabungan', () => {
    const result = calculateCashLedger({
      openingMonth: '2026-01',
      period: '2026-01',
      settings,
      accounts: [
        { id: 'bca', openingBalanceSen: 500_000 },
        { id: 'cash', openingBalanceSen: 100_000 }
      ],
      payments: [],
      cashTransactions: [
        { txDate: '2026-01-05', kind: 'transfer', accountId: 'bca', transferToAccountId: 'cash', amountSen: 50_000 },
        { txDate: '2026-01-06', kind: 'transfer', accountId: 'bca', transferToAccountId: 'cash', amountSen: -50_000 }
      ]
    });

    expect(result.accounts.find((row) => row.accountId === 'bca')?.closingBalanceSen).toBe(500_000);
    expect(result.accounts.find((row) => row.accountId === 'cash')?.closingBalanceSen).toBe(100_000);
    expect(result.totalIncomeSen).toBe(0);
    expect(result.totalExpenseSen).toBe(0);
  });
});

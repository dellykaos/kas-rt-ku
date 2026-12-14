import { describe, expect, it } from 'vitest';
import {
  buildMonthlyReport,
  type MonthlyReportCashTransactionInput,
  type MonthlyReportInput,
  type MonthlyReportPaymentInput,
  type MonthlyReportReady
} from './monthly-report.js';

const monthlyFeeSen = 20_000_000;

const settings = {
  billingOpenDay: 25,
  bookCutoffDay: 24,
  dueDay: 5,
  monthlyFeeSen,
  treasurerName: 'Bendahara Fiktif',
  deputyName: 'Wakil Fiktif',
  chairmanName: 'Ketua Fiktif',
  reportKopLines: [],
  reportTitleName: ''
};

const signature = {
  place: 'Kota Fiktif',
  date: '2026-01-24'
};

function accountInput(openingBca = 0, openingCash = 0) {
  return [
    { id: 'bca', name: 'Rekening BCA', openingBalanceSen: openingBca },
    { id: 'cash', name: 'Cash', openingBalanceSen: openingCash }
  ];
}

function payment(overrides: Partial<MonthlyReportPaymentInput> & Pick<MonthlyReportPaymentInput, 'id' | 'paidOn' | 'amountSen'>): MonthlyReportPaymentInput {
  return {
    householdId: 1,
    accountId: 'bca',
    entryKind: 'normal',
    reversesPaymentId: null,
    allocations: [],
    ...overrides
  };
}

function feeAllocation(billMonth: string, amountSen = monthlyFeeSen) {
  return { billMonth, amountSen, isOpeningArrears: false };
}

function cashTransaction(overrides: Partial<MonthlyReportCashTransactionInput> & Pick<MonthlyReportCashTransactionInput, 'id' | 'txDate' | 'kind' | 'amountSen'>): MonthlyReportCashTransactionInput {
  return {
    accountId: 'bca',
    transferToAccountId: null,
    categoryId: null,
    description: 'Transaksi fiktif',
    entryKind: 'normal',
    reversesTxId: null,
    ...overrides
  };
}

function input(overrides: Partial<MonthlyReportInput> = {}): MonthlyReportInput {
  return {
    month: '2026-01',
    opening: { status: 'confirmed', month: '2026-01' },
    settings,
    accounts: accountInput(),
    payments: [],
    cashTransactions: [],
    expenseCategories: [
      { id: 1, name: 'Token listrik' },
      { id: 2, name: 'Gaji security' },
      { id: 3, name: 'Kebersihan lingkungan' },
      { id: 4, name: 'Lain-lain' },
      { id: 5, name: 'Koreksi saldo' }
    ],
    reportAssets: { logoLeft: false, logoRight: false },
    households: [],
    signature,
    ...overrides
  };
}

function ready(report: ReturnType<typeof buildMonthlyReport>): MonthlyReportReady {
  if (report.status !== 'ready') {
    throw new Error(`Report tidak ready: ${report.status}`);
  }
  return report;
}

describe('buildMonthlyReport', () => {
  it('mengembalikan state non-numerik sebelum opening dikonfirmasi atau sebelum bulan awal pembukuan', () => {
    const unconfigured = buildMonthlyReport(input({ opening: { status: 'unconfigured', month: null } }));
    expect(unconfigured).toEqual({ status: 'unconfigured', month: '2026-01' });

    const beforeOpening = buildMonthlyReport(input({
      month: '2025-12',
      opening: { status: 'confirmed', month: '2026-01' }
    }));
    expect(beforeOpening).toEqual({
      status: 'before_opening',
      month: '2025-12',
      openingMonth: '2026-01',
      message: 'Pembukuan kas dimulai 2026-01'
    });
    expect('openingBalances' in beforeOpening).toBe(false);
  });

  it('menyusun fixture induk menjadi 10 bagian dan kedua cek silang saldo seimbang', () => {
    const duesPayments = Array.from({ length: 30 }, (_, index) => payment({
      id: index + 1,
      householdId: index + 1,
      paidOn: '2026-01-05',
      amountSen: monthlyFeeSen,
      allocations: [feeAllocation('2026-01')]
    }));
    const advancePayment = payment({
      id: 31,
      householdId: 31,
      paidOn: '2026-01-06',
      amountSen: 100_000_000,
      allocations: ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((month) => feeAllocation(month))
    });
    const report = ready(buildMonthlyReport(input({
      accounts: accountInput(1_000_000_000, 5_000_000),
      payments: [...duesPayments, advancePayment],
      cashTransactions: [
        cashTransaction({ id: 1, txDate: '2026-01-03', kind: 'other_income', amountSen: 15_000_000, description: 'Parkir rumah kosong fiktif' }),
        cashTransaction({ id: 2, txDate: '2026-01-07', kind: 'expense', amountSen: 400_000_000, categoryId: 2, description: 'Gaji security fiktif' }),
        cashTransaction({ id: 3, txDate: '2026-01-08', kind: 'expense', amountSen: 250_000_000, categoryId: 3, description: 'Kebersihan fiktif' }),
        cashTransaction({ id: 4, txDate: '2026-01-08', kind: 'transfer', amountSen: 50_000_000, accountId: 'bca', transferToAccountId: 'cash', description: 'Pindah dana fiktif' }),
        cashTransaction({ id: 5, txDate: '2026-01-10', kind: 'expense', amountSen: 40_000_000, accountId: 'cash', categoryId: 1, description: 'Token listrik fiktif' })
      ]
    })));

    expect(report.title).toBe('Laporan Kas Bulanan');
    expect(report.period).toEqual({ startDate: '2025-12-25', endDate: '2026-01-24' });
    expect(report.openingBalances).toEqual({
      accounts: [
        { accountId: 'bca', label: 'Rekening BCA', amountSen: 1_000_000_000 },
        { accountId: 'cash', label: 'Cash', amountSen: 5_000_000 }
      ],
      totalSen: 1_005_000_000
    });
    expect(report.bca.receipts).toMatchObject({
      duesSen: 600_000_000,
      additionalDuesSen: 100_000_000,
      uniqueCodeSen: 0,
      totalSen: 715_000_000
    });
    expect(report.bca.receipts.otherIncome).toHaveLength(1);
    expect(report.bca.expenses.totalSen).toBe(650_000_000);
    expect(report.cash.expenses.totalSen).toBe(40_000_000);
    expect(report.transfers).toHaveLength(1);
    expect(report.transfers[0]).toMatchObject({ amountSen: 50_000_000, fromLabel: 'Rekening BCA', toLabel: 'Cash' });
    expect(report.closingBalances).toEqual({
      accounts: [
        { accountId: 'bca', label: 'Rekening BCA', amountSen: 1_015_000_000 },
        { accountId: 'cash', label: 'Cash', amountSen: 15_000_000 }
      ],
      totalSen: 1_030_000_000
    });
    expect(report.signature).toEqual({
      place: 'Kota Fiktif',
      date: '2026-01-24',
      treasurerName: 'Bendahara Fiktif',
      deputyName: 'Wakil Fiktif',
      chairmanName: 'Ketua Fiktif'
    });
    expect(report.expenseDetails.map((row) => row.id)).toEqual([2, 3, 5]);
    expect(report.householdStatuses).toEqual([]);
    expect(report.crossCheck).toEqual({
      openingTotalSen: 1_005_000_000,
      signedIncomeSen: 715_000_000,
      signedExpenseSen: 690_000_000,
      expectedClosingTotalSen: 1_030_000_000,
      accountClosingTotalSen: 1_030_000_000,
      balanced: true
    });
  });

  it('menjadikan saldo akhir bulan pertama sebagai saldo awal bulan kedua dan tidak menghitung payment sebelum titik awal', () => {
    const payments = [
      payment({
        id: 1,
        paidOn: '2025-12-24',
        amountSen: 999_999_999,
        allocations: [feeAllocation('2026-01')]
      }),
      payment({
        id: 2,
        householdId: 2,
        paidOn: '2026-01-05',
        amountSen: monthlyFeeSen,
        allocations: [feeAllocation('2026-01')]
      })
    ];
    const base = input({
      accounts: accountInput(500_000, 0),
      payments,
      cashTransactions: [cashTransaction({ id: 1, txDate: '2026-01-06', kind: 'expense', amountSen: 50_000, categoryId: 4 })],
      households: [{ id: 1, label: '6A', billingStartMonth: '2026-01', openingArrearsMonths: 0, statusChanges: [] }]
    });

    const january = ready(buildMonthlyReport(base));
    const february = ready(buildMonthlyReport({ ...base, month: '2026-02' }));

    expect(january.bca.receipts.totalSen).toBe(monthlyFeeSen);
    expect(january.householdStatuses[0]).toMatchObject({ label: '6A', status: 'Sudah' });
    expect(january.closingBalances.accounts[0].amountSen).toBe(20_450_000);
    expect(february.openingBalances.accounts[0].amountSen).toBe(january.closingBalances.accounts[0].amountSen);
    expect(february.bca.receipts.totalSen).toBe(0);
    expect(february.crossCheck.balanced).toBe(true);
  });

  it('memisahkan iuran, penambahan iuran, dan kode unik transfer sesuai nominal transfer aktual', () => {
    const report = ready(buildMonthlyReport(input({
      payments: [
        payment({
          id: 1,
          householdId: 1,
          paidOn: '2026-01-05',
          amountSen: 20_006_100,
          allocations: [feeAllocation('2026-01')]
        }),
        payment({
          id: 2,
          householdId: 2,
          paidOn: '2026-01-06',
          amountSen: 60_010_000,
          allocations: [feeAllocation('2026-01'), feeAllocation('2026-02'), feeAllocation('2026-03')]
        }),
        payment({
          id: 3,
          householdId: 3,
          accountId: 'cash',
          paidOn: '2026-01-07',
          amountSen: 20_000_500,
          allocations: [feeAllocation('2026-01')]
        })
      ]
    })));

    expect(report.bca.receipts.duesSen).toBe(40_000_000);
    expect(report.bca.receipts.additionalDuesSen).toBe(40_000_000);
    expect(report.bca.receipts.uniqueCodeSen).toBe(16_100);
    expect(report.bca.receipts.totalSen).toBe(80_016_100);
    expect(report.cash.receipts.duesSen).toBe(20_000_000);
    expect(report.cash.receipts.uniqueCodeSen).toBe(500);
    expect(report.cash.receipts.totalSen).toBe(20_000_500);
    expect(report.crossCheck.balanced).toBe(true);
  });

  it('memetakan pembayaran 25-31 Desember untuk Januari sebagai iuran Januari dan menolak 28 Januari masuk laporan Januari', () => {
    const report = ready(buildMonthlyReport(input({
      opening: { status: 'confirmed', month: '2025-12' },
      payments: [
        payment({ id: 1, householdId: 1, paidOn: '2025-12-25', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-01')] }),
        payment({ id: 2, householdId: 2, paidOn: '2025-12-31', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-01')] }),
        payment({ id: 3, householdId: 3, paidOn: '2026-01-24', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-01')] }),
        payment({ id: 4, householdId: 4, paidOn: '2026-01-25', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-02')] }),
        payment({ id: 5, householdId: 5, paidOn: '2026-01-28', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-02')] })
      ]
    })));

    expect(report.bca.receipts.duesSen).toBe(60_000_000);
    expect(report.bca.receipts.additionalDuesSen).toBe(0);
    expect(report.bca.receipts.totalSen).toBe(60_000_000);

    const february = ready(buildMonthlyReport(input({
      month: '2026-02',
      opening: { status: 'confirmed', month: '2025-12' },
      payments: [
        payment({ id: 4, householdId: 4, paidOn: '2026-01-25', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-02')] }),
        payment({ id: 5, householdId: 5, paidOn: '2026-01-28', amountSen: monthlyFeeSen, allocations: [feeAllocation('2026-02')] })
      ]
    })));
    expect(february.bca.receipts.duesSen).toBe(40_000_000);
    expect(february.bca.receipts.additionalDuesSen).toBe(0);
  });

  it('menampilkan reversal pembayaran lintas periode tanpa mengubah saldo atau status lunas laporan lama', () => {
    const original = payment({
      id: 1,
      householdId: 1,
      paidOn: '2025-12-10',
      amountSen: 20_006_100,
      allocations: [feeAllocation('2025-12')]
    });
    const reversal = payment({
      id: 2,
      householdId: 1,
      paidOn: '2026-01-10',
      amountSen: -20_006_100,
      entryKind: 'reversal',
      reversesPaymentId: 1,
      allocations: [feeAllocation('2025-12', -monthlyFeeSen)]
    });
    const household = {
      id: 1,
      label: '6A',
      billingStartMonth: '2025-12',
      openingArrearsMonths: 0,
      statusChanges: []
    };
    const base = input({
      month: '2025-12',
      opening: { status: 'confirmed', month: '2025-12' },
      payments: [original, reversal],
      households: [household]
    });

    const december = ready(buildMonthlyReport(base));
    expect(december.bca.receipts.paymentCorrections).toEqual([]);
    expect(december.bca.receipts.totalSen).toBe(20_006_100);
    expect(december.closingBalances.accounts[0].amountSen).toBe(20_006_100);
    expect(december.householdStatuses[0]).toMatchObject({ label: '6A', status: 'Sudah' });

    const january = ready(buildMonthlyReport({ ...base, month: '2026-01' }));
    expect(january.openingBalances.accounts[0].amountSen).toBe(20_006_100);
    expect(january.bca.receipts.paymentCorrections).toEqual([
      { paymentId: 2, paidOn: '2026-01-10', label: 'Koreksi pembayaran', amountSen: -20_006_100 }
    ]);
    expect(january.bca.receipts.totalSen).toBe(-20_006_100);
    expect(january.closingBalances.accounts[0].amountSen).toBe(0);
    expect(january.householdStatuses[0]).toMatchObject({ label: '6A', status: 'Belum' });
    expect(january.crossCheck.balanced).toBe(true);
  });

  it('menampilkan reversal expense, income, dan transfer lintas periode sebagai mutasi signed pecahan sen', () => {
    const base = input({
      month: '2025-12',
      opening: { status: 'confirmed', month: '2025-12' },
      accounts: accountInput(5_000_000, 1_000_000),
      cashTransactions: [
        cashTransaction({ id: 1, txDate: '2025-12-10', kind: 'expense', amountSen: 1_000_050, categoryId: 1, description: 'Expense fiktif' }),
        cashTransaction({ id: 2, txDate: '2025-12-11', kind: 'other_income', amountSen: 2_000_025, description: 'Income fiktif' }),
        cashTransaction({ id: 3, txDate: '2025-12-12', kind: 'transfer', amountSen: 500_000, transferToAccountId: 'cash', description: 'Transfer fiktif' }),
        cashTransaction({ id: 4, txDate: '2026-01-05', kind: 'expense', amountSen: -1_000_050, categoryId: 1, entryKind: 'reversal', reversesTxId: 1, description: 'Expense fiktif' }),
        cashTransaction({ id: 5, txDate: '2026-01-05', kind: 'other_income', amountSen: -2_000_025, entryKind: 'reversal', reversesTxId: 2, description: 'Income fiktif' }),
        cashTransaction({ id: 6, txDate: '2026-01-05', kind: 'transfer', amountSen: -500_000, transferToAccountId: 'cash', entryKind: 'reversal', reversesTxId: 3, description: 'Transfer fiktif' })
      ]
    });

    const december = ready(buildMonthlyReport(base));
    expect(december.closingBalances.accounts).toEqual([
      { accountId: 'bca', label: 'Rekening BCA', amountSen: 5_499_975 },
      { accountId: 'cash', label: 'Cash', amountSen: 1_500_000 }
    ]);

    const january = ready(buildMonthlyReport({ ...base, month: '2026-01' }));
    expect(january.bca.expenses.totalSen).toBe(-1_000_050);
    expect(january.bca.expenses.byCategory[0].items[0]).toMatchObject({ label: 'Koreksi pengeluaran', amountSen: -1_000_050 });
    expect(january.bca.receipts.otherIncome[0]).toMatchObject({ label: 'Koreksi pemasukan', amountSen: -2_000_025 });
    expect(january.transfers[0]).toMatchObject({ entryKind: 'reversal', amountSen: -500_000 });
    expect(january.bca.receipts.totalSen).toBe(-2_000_025);
    expect(january.closingBalances.accounts).toEqual([
      { accountId: 'bca', label: 'Rekening BCA', amountSen: 5_000_000 },
      { accountId: 'cash', label: 'Cash', amountSen: 1_000_000 }
    ]);
    expect(january.crossCheck.balanced).toBe(true);
  });

  it('memastikan transfer dan reversal transfer tidak menambah penerimaan atau pengeluaran gabungan', () => {
    const report = ready(buildMonthlyReport(input({
      accounts: accountInput(500_000, 100_000),
      cashTransactions: [
        cashTransaction({ id: 1, txDate: '2026-01-05', kind: 'transfer', amountSen: 50_000, transferToAccountId: 'cash' }),
        cashTransaction({ id: 2, txDate: '2026-01-06', kind: 'transfer', amountSen: -50_000, transferToAccountId: 'cash', entryKind: 'reversal', reversesTxId: 1 })
      ]
    })));

    expect(report.bca.receipts.totalSen).toBe(0);
    expect(report.cash.receipts.totalSen).toBe(0);
    expect(report.bca.expenses.totalSen).toBe(0);
    expect(report.cash.expenses.totalSen).toBe(0);
    expect(report.closingBalances.totalSen).toBe(600_000);
    expect(report.transfers).toHaveLength(2);
  });

  it('menolak nominal non-integer, non-safe integer, dan normal non-positif', () => {
    expect(() => buildMonthlyReport(input({
      payments: [payment({ id: 1, paidOn: '2026-01-05', amountSen: 20_000_000.5 })]
    }))).toThrow('integer sen');
    expect(() => buildMonthlyReport(input({
      payments: [payment({ id: 1, paidOn: '2026-01-05', amountSen: Number.MAX_SAFE_INTEGER + 1 })]
    }))).toThrow('integer sen');
    expect(() => buildMonthlyReport(input({
      payments: [payment({ id: 1, paidOn: '2026-01-05', amountSen: -1 })]
    }))).toThrow('payment normal');
  });

  it('menghitung status kavling, tunggakan aktif/beku, dan bayar di muka memakai data fiktif', () => {
    const households = [
      { id: 1, label: '1', billingStartMonth: '2025-12', openingArrearsMonths: 2, statusChanges: [] },
      { id: 2, label: '6A', billingStartMonth: '2026-01', openingArrearsMonths: 0, statusChanges: [] },
      { id: 3, label: '10', billingStartMonth: '2026-01', openingArrearsMonths: 0, statusChanges: [{ status: 'kosong' as const, effectiveMonth: '2026-01' }] },
      { id: 4, label: '43', billingStartMonth: '2025-12', openingArrearsMonths: 0, statusChanges: [{ status: 'disita' as const, effectiveMonth: '2026-01' }] }
    ];
    const report = ready(buildMonthlyReport(input({
      households,
      payments: [
        payment({
          id: 1,
          householdId: 2,
          paidOn: '2026-01-05',
          amountSen: 60_000_000,
          allocations: [feeAllocation('2026-01'), feeAllocation('2026-02'), feeAllocation('2026-03')]
        })
      ]
    })));

    const byLabel = new Map(report.householdStatuses.map((row) => [row.label, row]));
    expect(byLabel.get('1')).toMatchObject({ status: 'Belum', activeArrearsMonths: 4, frozenArrearsMonths: 0, remainingArrearsMonths: 4 });
    expect(byLabel.get('6A')).toMatchObject({ status: 'Sudah', activeArrearsMonths: 0, remainingArrearsMonths: 0 });
    expect(byLabel.get('10')).toMatchObject({ status: 'Kosong' });
    expect(byLabel.get('43')).toMatchObject({ status: 'Sita bank', activeArrearsMonths: 0, frozenArrearsMonths: 1, remainingArrearsMonths: 1 });
  });

  it('tidak membocorkan sentinel nama KK, WA, identitas rekening, atau foto nota ke DTO', () => {
    const sentinelSettings = {
      ...settings,
      bca_account_no: 'SENTINEL_NO_REKENING_FIKTIF',
      bca_account_name: 'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF'
    } as MonthlyReportInput['settings'];
    const households = [{
      id: 1,
      label: '6A',
      billingStartMonth: '2026-01',
      openingArrearsMonths: 0,
      statusChanges: [],
      headName: 'SENTINEL_NAMA_KK_FIKTIF',
      waPhone: 'SENTINEL_WA_FIKTIF'
    }] as unknown as MonthlyReportInput['households'];
    const transactions = [
      cashTransaction({ id: 1, txDate: '2026-01-05', kind: 'expense', amountSen: 100_000, categoryId: 1 })
    ] as MonthlyReportCashTransactionInput[];
    (transactions[0] as MonthlyReportCashTransactionInput & { receiptImage?: string }).receiptImage = 'SENTINEL_FOTO_NOTA_FIKTIF';

    const report = ready(buildMonthlyReport(input({
      settings: sentinelSettings,
      households,
      cashTransactions: transactions
    })));
    const serialized = JSON.stringify(report);
    for (const sentinel of [
      'SENTINEL_NAMA_KK_FIKTIF',
      'SENTINEL_WA_FIKTIF',
      'SENTINEL_NO_REKENING_FIKTIF',
      'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF',
      'SENTINEL_FOTO_NOTA_FIKTIF'
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
    expect(serialized).toContain('Bendahara Fiktif');
    expect(serialized).toContain('Wakil Fiktif');
  });
});

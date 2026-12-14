import { describe, expect, it } from 'vitest';
import { buildMonthlyReport, type MonthlyReportReady } from './monthly-report.js';
import { monthlyReportToCsv, monthlyReportWhatsappSummary } from './monthly-report-view.js';

function fixtureReport(): MonthlyReportReady {
  const report = buildMonthlyReport({
    month: '2026-01',
    opening: { status: 'confirmed', month: '2026-01' },
    settings: {
      billingOpenDay: 25,
      bookCutoffDay: 24,
      dueDay: 5,
      monthlyFeeSen: 20_000_000,
      treasurerName: 'Bendahara Fiktif',
      deputyName: 'Wakil Fiktif',
      chairmanName: 'Ketua Fiktif',
      reportKopLines: [],
      reportTitleName: ''
    },
    accounts: [
      { id: 'bca', openingBalanceSen: 1_000_000_000 },
      { id: 'cash', openingBalanceSen: 5_000_000 }
    ],
    payments: [
      {
        id: 1,
        householdId: 1,
        accountId: 'bca',
        paidOn: '2026-01-05',
        amountSen: 20_006_100,
        entryKind: 'normal',
        reversesPaymentId: null,
        allocations: [{ billMonth: '2026-01', amountSen: 20_000_000, isOpeningArrears: false }]
      }
    ],
    cashTransactions: [
      {
        id: 1,
        txDate: '2026-01-07',
        kind: 'other_income',
        accountId: 'bca',
        transferToAccountId: null,
        categoryId: null,
        description: '+Subsidi fiktif',
        amountSen: 15_000_000,
        entryKind: 'normal',
        reversesTxId: null
      },
      {
        id: 2,
        txDate: '2026-01-08',
        kind: 'expense',
        accountId: 'bca',
        transferToAccountId: null,
        categoryId: 1,
        description: '  =HYPERLINK("https://jahat.invalid","x")',
        amountSen: 100_000_000,
        entryKind: 'normal',
        reversesTxId: null
      },
      {
        id: 3,
        txDate: '2026-01-09',
        kind: 'expense',
        accountId: 'bca',
        transferToAccountId: null,
        categoryId: 1,
        description: '-Koreksi token fiktif',
        amountSen: -25_000_000,
        entryKind: 'reversal',
        reversesTxId: 2
      },
      {
        id: 4,
        txDate: '2026-01-10',
        kind: 'transfer',
        accountId: 'bca',
        transferToAccountId: 'cash',
        categoryId: null,
        description: '@Pindah dana fiktif',
        amountSen: 50_000_000,
        entryKind: 'normal',
        reversesTxId: null
      }
    ],
    expenseCategories: [{ id: 1, name: 'Token listrik' }],
    reportAssets: { logoLeft: false, logoRight: false },
    households: [],
    signature: { place: 'Kota Fiktif', date: '2026-01-24' }
  });
  if (report.status !== 'ready') {
    throw new Error('fixture harus ready');
  }
  return report;
}

describe('monthlyReportWhatsappSummary', () => {
  it('merangkum bagian 2/3/4/7 dengan nominal signed dari DTO yang sama', () => {
    const summary = monthlyReportWhatsappSummary(fixtureReport());

    expect(summary).toContain('Laporan Kas Bulanan Januari 2026');
    expect(summary).toContain('2. Saldo awal');
    expect(summary).toContain('3. Penerimaan rekening');
    expect(summary).toContain('4. Pengeluaran rekening');
    expect(summary).toContain('7. Saldo akhir');
    expect(summary).toContain('Kode unik transfer: Rp61');
    expect(summary).toContain('Pemasukan lain: Rp150.000');
    expect(summary).toContain('Total pengeluaran rekening: Rp750.000');
    expect(summary).toContain('Sisa saldo: Rp9.650.061');
    expect(summary).not.toContain('Bagian 5');
  });
});

describe('monthlyReportToCsv', () => {
  it('menetralkan formula injection pada teks tanpa mengubah nominal signed numerik', () => {
    const csv = monthlyReportToCsv(fixtureReport());

    expect(csv).toContain('\'  =HYPERLINK');
    expect(csv).toContain('\'+Subsidi fiktif');
    expect(csv).toContain('\'-Koreksi token fiktif');
    expect(csv).toContain('\'@Pindah dana fiktif');
    expect(csv).toMatch(/,\s*-25000000(?:\r?\n|,)/);
    expect(csv).not.toContain(',\'-25000000');
    expect(csv).toContain('Koreksi pengeluaran');
    expect(csv).toContain('Bagian 10 - Status iuran per kavling');
  });
});

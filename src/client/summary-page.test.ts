import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DuesSummary } from './api';
import SummaryPage from './SummaryPage';
import {
  arrearsBarPercent,
  cashBarHeightPercent,
  cashBalanceSparklinePoints,
  cashChartMaxSen,
  cashDayAriaLabel,
  expenseSharePercent,
  filterHouseholdsByLabel,
  formatMonthLong,
  signedRupiah,
  summaryCoverageCaption,
  summaryCoveragePercent,
  summaryCoverageText,
  summaryRunningStatus
} from './summary-page';
import type { CashSummaryDaily, Household } from './api';

const baseSummary: DuesSummary = {
  date: '2026-12-04',
  book_month: '2026-12',
  household_count: 44,
  billed_month: '2026-12',
  due_date: '2026-12-05',
  cycle_status: 'open',
  billed_count: 44,
  paid_count: 36,
  running_count: 8,
  running_amount_sen: 160_000_000,
  arrears_households: 5,
  arrears_amount_sen: 240_000_000,
  coverage_ratio: 36 / 44,
  top_arrears: []
};

describe('summary page helpers', () => {
  it('memformat bulan iuran dalam Bahasa Indonesia', () => {
    expect(formatMonthLong('2026-12')).toBe('Desember 2026');
  });

  it('menyatakan cakupan sebagai teks dan tidak mengklaim cakupan saat denominator nol', () => {
    expect(summaryCoverageText(baseSummary)).toBe('82% — 36 dari 44 kavling lunas');
    expect(summaryCoveragePercent(baseSummary)).toBe('82%');
    expect(summaryCoverageText({ ...baseSummary, billed_count: 0, paid_count: 0, coverage_ratio: 0 })).toBe('Belum ada kavling yang ditagih');
    expect(summaryCoveragePercent({ ...baseSummary, billed_count: 0, paid_count: 0, coverage_ratio: 0 })).toBe('—');
  });

  it('mengganti KPI tagihan berjalan dengan status eksplisit setelah jatuh tempo', () => {
    expect(summaryRunningStatus({ ...baseSummary, cycle_status: 'due_passed', running_count: 0, running_amount_sen: 0 }))
      .toBe('Iuran Desember 2026 sudah jatuh tempo');
    expect(summaryRunningStatus({ ...baseSummary, running_count: 0 })).toBe('Semua kavling yang ditagih sudah lunas');
  });

  it('caption cakupan tidak mengulang persen yang sudah tampil di gauge', () => {
    expect(summaryCoverageCaption(baseSummary)).toBe('36 dari 44 kavling lunas');
    expect(summaryCoverageCaption(baseSummary)).not.toContain('%');
    expect(summaryCoverageCaption({ ...baseSummary, billed_count: 0 })).toBe('Belum ada kavling yang ditagih');
  });

  it('menghitung batang tunggakan relatif terhadap nominal terbesar dengan minimum visual', () => {
    expect(arrearsBarPercent(80_000_000, 80_000_000)).toBe(100);
    expect(arrearsBarPercent(40_000_000, 80_000_000)).toBe(50);
    expect(arrearsBarPercent(1, 80_000_000)).toBe(6);
    expect(arrearsBarPercent(0, 80_000_000)).toBe(0);
  });
});

describe('SummaryPage server-rendered loading state', () => {
  it('mengumumkan loading tanpa menampilkan Rp0 palsu', () => {
    const html = renderToStaticMarkup(createElement(SummaryPage, {
      role: 'bendahara',
      onOpenHouseholds: () => undefined,
      onOpenHousehold: () => undefined,
      onOpenPayments: () => undefined,
      onOpenArrears: () => undefined,
      onOpenCash: () => undefined,
      onOpenReport: () => undefined,
      onOpenSettings: () => undefined
    }));

    expect(html).toContain('role="status"');
    expect(html).toContain('Memuat iuran dan tunggakan');
    expect(html).toContain('Tanggal posisi');
    expect(html).not.toContain('Rp0');
  });
});

describe('cash summary helpers', () => {
  const daily: CashSummaryDaily[] = [
    { date: '2025-11-25', state: 'observed', incomeSen: 0, expenseSen: 0 },
    { date: '2025-11-26', state: 'observed', incomeSen: 500_000_000, expenseSen: 100_000_000 },
    { date: '2025-11-27', state: 'not_yet', incomeSen: null, expenseSen: null }
  ];

  it('menskala batang grafik terhadap nominal terbesar dengan minimum visual', () => {
    expect(cashChartMaxSen(daily)).toBe(500_000_000);
    expect(cashBarHeightPercent(500_000_000, 500_000_000)).toBe(100);
    expect(cashBarHeightPercent(250_000_000, 500_000_000)).toBe(50);
    expect(cashBarHeightPercent(1, 500_000_000)).toBe(4);
    expect(cashBarHeightPercent(0, 500_000_000)).toBe(0);
  });


  it('membuat sparkline saldo dari saldo awal dan mutasi harian yang sudah terjadi', () => {
    const points = cashBalanceSparklinePoints(daily, 400_000_000, 110, 40);
    expect(points).toBe('2,36 108,6');
  });

  it('menghasilkan garis datar yang valid saat saldo tidak berubah atau hanya ada satu hari', () => {
    expect(cashBalanceSparklinePoints([daily[0]], 400_000_000, 110, 40)).toBe('2,20 108,20');
    expect(cashBalanceSparklinePoints(daily.slice(2), 400_000_000, 110, 40)).toBe('');
  });

  it('membedakan label tanggal observed dan not_yet untuk pembaca layar', () => {
    expect(cashDayAriaLabel(daily[0])).toBe('25 November 2025: masuk Rp0, keluar Rp0');
    expect(cashDayAriaLabel(daily[2])).toBe('27 November 2025: belum terjadi');
  });

  it('menandai nominal bertanda dengan plus dan minus, bukan warna', () => {
    expect(signedRupiah(100_000)).toBe('+Rp1.000');
    expect(signedRupiah(-100_000)).toBe('\u2212Rp1.000');
  });

  it('menghitung komposisi pengeluaran dengan minimum visual', () => {
    expect(expenseSharePercent(300_000_000, 600_000_000)).toBe(50);
    expect(expenseSharePercent(0, 600_000_000)).toBe(0);
    expect(expenseSharePercent(1, 600_000_000)).toBe(4);
  });
});

describe('filterHouseholdsByLabel', () => {
  const rows = [
    { id: 1, label: '12A' },
    { id: 2, label: '21' },
    { id: 3, label: '12B' },
    { id: 4, label: '12C' },
    { id: 5, label: '12D' },
    { id: 6, label: '12E' },
    { id: 7, label: '12F' },
    { id: 8, label: '12G' },
    { id: 9, label: '12H' },
    { id: 10, label: '12I' }
  ] as unknown as Household[];

  it('mencocokkan nomor kavling sebagian tanpa mempedulikan kapital', () => {
    expect(filterHouseholdsByLabel(rows, '2').map((row) => row.label)).toContain('12A');
    expect(filterHouseholdsByLabel(rows, 'a').map((row) => row.label)).toEqual(['12A']);
    expect(filterHouseholdsByLabel(rows, '99')).toEqual([]);
  });

  it('membatasi hasil maksimal delapan baris dan kosong untuk kueri kosong', () => {
    expect(filterHouseholdsByLabel(rows, '1').length).toBeLessThanOrEqual(8);
    expect(filterHouseholdsByLabel(rows, '')).toEqual([]);
    expect(filterHouseholdsByLabel(rows, '   ')).toEqual([]);
  });
});

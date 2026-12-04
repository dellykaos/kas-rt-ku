import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DuesSummary } from './api';
import SummaryPage from './SummaryPage';
import {
  arrearsBarPercent,
  formatMonthLong,
  summaryCoveragePercent,
  summaryCoverageText,
  summaryRunningStatus
} from './summary-page';

const baseSummary: DuesSummary = {
  date: '2026-12-04',
  household_count: 44,
  billed_month: '2026-12',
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
      onOpenHouseholds: () => undefined,
      onOpenPayments: () => undefined,
      onOpenArrears: () => undefined
    }));

    expect(html).toContain('role="status"');
    expect(html).toContain('Memuat iuran dan tunggakan');
    expect(html).toContain('Tanggal posisi');
    expect(html).not.toContain('Rp0');
  });
});

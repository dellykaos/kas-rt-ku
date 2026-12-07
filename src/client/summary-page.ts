import type { CashSummaryDaily, DuesSummary, Household } from './api';
import { formatRupiah } from '../shared/domain.js';

export function formatMonthLong(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

export function summaryBilledTitle(summary: DuesSummary): string {
  return summary.billed_month ? `Iuran ${formatMonthLong(summary.billed_month)}` : 'Iuran belum dibuka';
}

export function summaryCoverageText(summary: DuesSummary): string {
  if (summary.billed_count === 0) {
    return 'Belum ada kavling yang ditagih';
  }
  return `${Math.round(summary.coverage_ratio * 100)}% — ${summary.paid_count} dari ${summary.billed_count} kavling lunas`;
}

export function summaryCoverageCaption(summary: DuesSummary): string {
  if (summary.billed_count === 0) {
    return 'Belum ada kavling yang ditagih';
  }
  return `${summary.paid_count} dari ${summary.billed_count} kavling lunas`;
}

export function summaryCoveragePercent(summary: DuesSummary): string {
  return summary.billed_count === 0 ? '—' : `${Math.round(summary.coverage_ratio * 100)}%`;
}

export function summaryRunningStatus(summary: DuesSummary): string {
  if (summary.cycle_status === 'no_cycle' || !summary.billed_month) {
    return 'Belum ada kavling yang ditagih';
  }
  if (summary.cycle_status === 'due_passed') {
    return `Iuran ${formatMonthLong(summary.billed_month)} sudah jatuh tempo`;
  }
  if (summary.running_count === 0) {
    return 'Semua kavling yang ditagih sudah lunas';
  }
  return `${summary.running_count} kavling belum lunas`;
}

export function summaryProgressCaption(summary: DuesSummary): string {
  if (summary.cycle_status !== 'open') {
    return 'Tagihan berjalan dan tunggakan selalu dipisahkan.';
  }
  if (summary.running_count === 0) {
    return 'Tidak ada tagihan berjalan yang belum lunas.';
  }
  return `${summary.running_count} kavling belum lunas. Belum termasuk tunggakan lama.`;
}

export function arrearsBarPercent(amountSen: number, largestAmountSen: number): number {
  if (largestAmountSen <= 0 || amountSen <= 0) {
    return 0;
  }
  return Math.max(6, Math.round((amountSen / largestAmountSen) * 100));
}

export function formatDateShort(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(new Date(year, month - 1, day));
}

export function formatDateLong(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(year, month - 1, day));
}

export function signedRupiah(amountSen: number): string {
  if (amountSen < 0) {
    return `\u2212${formatRupiah(-amountSen)}`;
  }
  return `+${formatRupiah(amountSen)}`;
}

export function cashChartMaxSen(daily: CashSummaryDaily[]): number {
  let max = 0;
  for (const bucket of daily) {
    max = Math.max(max, Math.abs(bucket.incomeSen ?? 0), Math.abs(bucket.expenseSen ?? 0));
  }
  return max;
}

export function cashBarHeightPercent(valueSen: number, maxSen: number): number {
  if (maxSen <= 0 || valueSen === 0) {
    return 0;
  }
  return Math.max(4, Math.round((Math.abs(valueSen) / maxSen) * 100));
}

export function cashDayAriaLabel(bucket: CashSummaryDaily): string {
  const date = formatDateLong(bucket.date);
  if (bucket.state === 'not_yet') {
    return `${date}: belum terjadi`;
  }
  return `${date}: masuk ${formatRupiah(bucket.incomeSen ?? 0)}, keluar ${formatRupiah(bucket.expenseSen ?? 0)}`;
}

export function filterHouseholdsByLabel(households: Household[], query: string, maxResults = 8): Household[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') {
    return [];
  }
  return households
    .filter((row) => row.label.toLowerCase().includes(normalized))
    .slice(0, maxResults);
}

export function expenseSharePercent(amountSen: number, totalSen: number): number {
  if (totalSen <= 0 || amountSen <= 0) {
    return 0;
  }
  return Math.max(4, Math.round((amountSen / totalSen) * 100));
}

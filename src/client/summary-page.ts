import type { DuesSummary } from './api';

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

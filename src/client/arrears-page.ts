import type { ArrearsMonthEntry } from './api';

export function formatMonthShort(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

export type ArrearsMonthLabel = {
  text: string;
  frozen: boolean;
};

export function arrearsMonthLabels(entries: readonly ArrearsMonthEntry[]): ArrearsMonthLabel[] {
  const openingEntries = entries.filter((entry) => entry.is_opening_arrears);
  const labels: ArrearsMonthLabel[] = [];
  if (openingEntries.length > 0) {
    labels.push({
      text: `Tunggakan lama (${openingEntries.length} bulan)`,
      frozen: openingEntries.every((entry) => entry.frozen)
    });
  }
  for (const entry of entries) {
    if (!entry.is_opening_arrears) {
      labels.push({ text: formatMonthShort(entry.month), frozen: entry.frozen });
    }
  }
  return labels;
}

export function allArrearsFrozen(entries: readonly ArrearsMonthEntry[]): boolean {
  return entries.length > 0 && entries.every((entry) => entry.frozen);
}

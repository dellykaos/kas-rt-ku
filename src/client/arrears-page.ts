import type { ReminderRow } from './api';
import { billingCycleForDate } from '../shared/domain.js';

type ArrearsLabelEntry = {
  month: string;
  amount_sen?: number;
  is_opening_arrears: boolean;
  frozen?: boolean;
};

export function formatMonthShort(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

export type ArrearsMonthLabel = {
  text: string;
  frozen: boolean;
};

export function arrearsMonthLabels(entries: readonly ArrearsLabelEntry[]): ArrearsMonthLabel[] {
  const openingEntries = entries.filter((entry) => entry.is_opening_arrears);
  const labels: ArrearsMonthLabel[] = [];
  if (openingEntries.length > 0) {
    labels.push({
      text: `Tunggakan lama (${openingEntries.length} bulan)`,
      frozen: openingEntries.every((entry) => entry.frozen === true)
    });
  }
  for (const entry of entries) {
    if (!entry.is_opening_arrears) {
      labels.push({ text: formatMonthShort(entry.month), frozen: entry.frozen === true });
    }
  }
  return labels;
}

export function allArrearsFrozen(entries: readonly ArrearsLabelEntry[]): boolean {
  return entries.length > 0 && entries.every((entry) => entry.frozen === true);
}

export function splitReminderRows(rows: readonly ReminderRow[]): {
  withArrears: ReminderRow[];
  runningOnly: ReminderRow[];
} {
  return {
    withArrears: rows.filter((row) => row.arrears.length > 0),
    runningOnly: rows.filter((row) => row.arrears.length === 0 && row.running !== null)
  };
}

export function arrearsOnlyAmountSen(row: ReminderRow): number {
  return row.arrears.reduce((total, entry) => total + entry.amount_sen, 0);
}

export function formatReminderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function reminderAgeDays(lastRemindedAt: string, now = new Date()): number {
  const remindedAt = new Date(lastRemindedAt).getTime();
  if (Number.isNaN(remindedAt)) {
    return 0;
  }
  return Math.max(0, Math.floor((now.getTime() - remindedAt) / (24 * 60 * 60 * 1000)));
}

export function reminderWarningText(row: ReminderRow, now = new Date()): string | null {
  if (!row.warned_recently || !row.last_reminded_at) {
    return null;
  }
  return `Sudah diingatkan ${reminderAgeDays(row.last_reminded_at, now)} hari lalu`;
}

export type ImportReminderReason = 'missing-or-stale' | 'cycle-open' | 'after-due';

export type ImportReminderNotice = {
  reasons: ImportReminderReason[];
  message: string;
  lastImportText: string;
};

export type ImportReminderSettings = {
  billing_open_day: number;
  due_day: number;
  book_cutoff_day: number;
};

const importReminderReasonMessages: Record<ImportReminderReason, string> = {
  'missing-or-stale': 'Impor mutasi belum pernah dilakukan atau sudah lebih dari 31 hari.',
  'cycle-open': 'Siklus iuran berjalan belum memiliki impor sejak tanggal buka tagihan.',
  'after-due': 'Jatuh tempo sudah lewat dan belum ada impor setelah tanggal jatuh tempo.'
};

function parseLocalDateInput(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error('Tanggal harus memakai format YYYY-MM-DD yang valid.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error('Tanggal harus memakai format YYYY-MM-DD yang valid.');
  }
  return date;
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function calendarAgeInDays(later: Date, earlier: Date): number {
  const laterUtc = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  const earlierUtc = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  return Math.floor((laterUtc - earlierUtc) / (24 * 60 * 60 * 1000));
}

export function importReminderNotice(
  lastImportAt: string | null,
  today: string,
  settings: ImportReminderSettings
): ImportReminderNotice | null {
  const todayDate = parseLocalDateInput(today);
  const todayStart = startOfLocalDay(todayDate);
  const importedAt = lastImportAt === null ? null : new Date(lastImportAt);
  const hasImport = importedAt !== null && !Number.isNaN(importedAt.getTime());
  const cycle = billingCycleForDate(today, {
    billingOpenDay: settings.billing_open_day,
    bookCutoffDay: settings.book_cutoff_day,
    dueDay: settings.due_day
  });

  const reasons: ImportReminderReason[] = [];
  if (!hasImport || calendarAgeInDays(todayDate, importedAt) > 31) {
    reasons.push('missing-or-stale');
  }

  const [billedYear, billedMonthNumber] = cycle.billedMonth.split('-').map(Number);
  const cycleOpenDate = new Date(billedYear, billedMonthNumber - 2, settings.billing_open_day);
  const cycleOpenStart = startOfLocalDay(cycleOpenDate);
  if (todayStart >= cycleOpenStart && (!hasImport || importedAt.getTime() < cycleOpenStart)) {
    reasons.push('cycle-open');
  }

  const dueDate = parseLocalDateInput(cycle.dueDate);
  const afterDueStart = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate() + 1).getTime();
  if (todayStart >= afterDueStart && (!hasImport || importedAt.getTime() < afterDueStart)) {
    reasons.push('after-due');
  }

  if (reasons.length === 0) {
    return null;
  }
  return {
    reasons,
    message: reasons.map((reason) => importReminderReasonMessages[reason]).join(' '),
    lastImportText: hasImport
      ? `Impor terakhir: ${formatReminderDate(lastImportAt ?? '')}.`
      : 'Belum pernah ada impor mutasi.'
  };
}

export type ReminderTab = {
  location: { href: string };
  focus?: () => void;
  opener?: unknown;
};

export type ReminderClickResult = {
  status: 'no-wa' | 'cancelled' | 'opened' | 'uncertain';
  logFailed: boolean;
  loggedAt: string | null;
  popupUncertain: boolean;
};

export async function logReminderThenOpen(row: ReminderRow, deps: {
  confirmWarning: (message: string) => boolean;
  openBlank: () => ReminderTab | null;
  openUrl: (url: string) => ReminderTab | null;
  logReminder: (row: ReminderRow) => Promise<string>;
  now?: () => Date;
}): Promise<ReminderClickResult> {
  if (!row.wa_url) {
    return { status: 'no-wa', logFailed: false, loggedAt: null, popupUncertain: false };
  }

  const warning = reminderWarningText(row, deps.now?.());
  if (warning) {
    const approved = deps.confirmWarning(`Kavling ${row.household_label} sudah diingatkan ${reminderAgeDays(row.last_reminded_at ?? '', deps.now?.())} hari lalu. Buka WhatsApp lagi?`);
    if (!approved) {
      return { status: 'cancelled', logFailed: false, loggedAt: null, popupUncertain: false };
    }
  }

  const reservedTab = deps.openBlank();
  if (reservedTab) {
    reservedTab.opener = null;
  }

  let loggedAt: string | null = null;
  let logFailed = false;
  try {
    loggedAt = await deps.logReminder(row);
  } catch {
    logFailed = true;
  }

  if (reservedTab) {
    reservedTab.location.href = row.wa_url;
    reservedTab.focus?.();
    return { status: 'opened', logFailed, loggedAt, popupUncertain: false };
  }

  const fallbackTab = deps.openUrl(row.wa_url);
  fallbackTab?.focus?.();
  const popupUncertain = fallbackTab === null;
  return {
    status: popupUncertain ? 'uncertain' : 'opened',
    logFailed,
    loggedAt,
    popupUncertain
  };
}

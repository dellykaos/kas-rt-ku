import type { ReminderRow } from './api';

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

export type ReminderTab = {
  location: { href: string };
  focus?: () => void;
  opener?: unknown;
};

export type ReminderClickResult = {
  status: 'no-wa' | 'cancelled' | 'opened' | 'blocked';
  logFailed: boolean;
  loggedAt: string | null;
  popupBlocked: boolean;
};

export async function logReminderThenOpen(row: ReminderRow, deps: {
  confirmWarning: (message: string) => boolean;
  openBlank: () => ReminderTab | null;
  openUrl: (url: string) => ReminderTab | null;
  logReminder: (row: ReminderRow) => Promise<string>;
  now?: () => Date;
}): Promise<ReminderClickResult> {
  if (!row.wa_url) {
    return { status: 'no-wa', logFailed: false, loggedAt: null, popupBlocked: false };
  }

  const warning = reminderWarningText(row, deps.now?.());
  if (warning) {
    const approved = deps.confirmWarning(`Kavling ${row.household_label} sudah diingatkan ${reminderAgeDays(row.last_reminded_at ?? '', deps.now?.())} hari lalu. Buka WhatsApp lagi?`);
    if (!approved) {
      return { status: 'cancelled', logFailed: false, loggedAt: null, popupBlocked: false };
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
    return { status: 'opened', logFailed, loggedAt, popupBlocked: false };
  }

  const fallbackTab = deps.openUrl(row.wa_url);
  fallbackTab?.focus?.();
  const popupBlocked = fallbackTab === null;
  return {
    status: popupBlocked ? 'blocked' : 'opened',
    logFailed,
    loggedAt,
    popupBlocked
  };
}

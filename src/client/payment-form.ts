import type { PaymentEntry } from './api';
import { receiptMessage, waUrl } from '../shared/wa-reminder.js';

export type PaymentFormValues = Record<'household_id' | 'paid_on' | 'months_count' | 'method' | 'account_id', string>;

export type PaymentPayload = {
  household_id: number;
  paid_on: string;
  months_count: number;
  method: 'transfer' | 'cash';
  account_id: string;
};

export function emptyPaymentForm(today: string): PaymentFormValues {
  return {
    household_id: '',
    paid_on: today,
    months_count: '1',
    method: 'transfer',
    account_id: ''
  };
}

export function paymentPayloadFromForm(form: PaymentFormValues):
  { ok: true; payload: PaymentPayload } | { ok: false; error: string } {
  if (form.household_id === '' || form.account_id === '') {
    return { ok: false, error: 'Rumah dan akun pembayaran wajib dipilih.' };
  }
  if (!/^\d+$/.test(form.household_id)) {
    return { ok: false, error: 'Rumah wajib dipilih.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.paid_on)) {
    return { ok: false, error: 'Tanggal pembayaran harus memakai format YYYY-MM-DD.' };
  }
  if (!/^\d+$/.test(form.months_count)) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }
  const monthsCount = Number(form.months_count);
  if (!Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > 12) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }
  if (form.method !== 'transfer' && form.method !== 'cash') {
    return { ok: false, error: 'Metode pembayaran harus transfer atau cash.' };
  }
  return {
    ok: true,
    payload: {
      household_id: Number(form.household_id),
      paid_on: form.paid_on,
      months_count: monthsCount,
      method: form.method,
      account_id: form.account_id
    }
  };
}

export type ReceiptDraft = {
  household_id: number;
  message: string;
  wa_url: string;
};

export function receiptDraftForPayment(payment: Pick<PaymentEntry,
  'household_id' | 'head_name' | 'wa_phone' | 'amount_sen' | 'entry_kind' | 'reversed_by_payment_id' | 'allocations'
>): ReceiptDraft | null {
  if (payment.entry_kind !== 'normal' || payment.reversed_by_payment_id !== null) {
    return null;
  }
  const message = receiptMessage({
    headName: payment.head_name,
    billMonths: payment.allocations.map((allocation) => allocation.bill_month),
    amountSen: payment.amount_sen
  });
  const url = waUrl(payment.wa_phone, message);
  return url ? { household_id: payment.household_id, message, wa_url: url } : null;
}

export type ReceiptTab = {
  location: { href: string };
  focus?: () => void;
  opener?: unknown;
  closed?: boolean;
};

function receiptTabClosed(tab: ReceiptTab): boolean {
  return tab.closed === true;
}

function navigateReservedReceiptTab(tab: ReceiptTab, url: string): boolean {
  if (receiptTabClosed(tab)) {
    return false;
  }
  try {
    tab.location.href = url;
    tab.focus?.();
    return !receiptTabClosed(tab);
  } catch {
    return false;
  }
}

function receiptTabIsOpen(tab: ReceiptTab | null): tab is ReceiptTab {
  if (tab === null || receiptTabClosed(tab)) {
    return false;
  }
  try {
    tab.focus?.();
    return !receiptTabClosed(tab);
  } catch {
    return false;
  }
}

export type ReceiptClickResult = {
  status: 'unavailable' | 'opened' | 'uncertain' | 'blocked';
  logFailed: boolean;
  popupBlocked: boolean;
  popupUncertain: boolean;
  draft: ReceiptDraft | null;
};

export async function logReceiptThenOpen(payment: Parameters<typeof receiptDraftForPayment>[0], deps: {
  openBlank: () => ReceiptTab | null;
  openUrl: (url: string) => ReceiptTab | null;
  logReceipt: (draft: ReceiptDraft) => Promise<void>;
}): Promise<ReceiptClickResult> {
  const draft = receiptDraftForPayment(payment);
  if (!draft) {
    return { status: 'unavailable', logFailed: false, popupBlocked: false, popupUncertain: false, draft: null };
  }

  const reservedTab = deps.openBlank();
  if (reservedTab) {
    reservedTab.opener = null;
  }

  let logFailed = false;
  try {
    await deps.logReceipt(draft);
  } catch {
    logFailed = true;
  }

  if (reservedTab) {
    const opened = navigateReservedReceiptTab(reservedTab, draft.wa_url);
    return { status: opened ? 'opened' : 'blocked', logFailed, popupBlocked: !opened, popupUncertain: false, draft };
  }

  const fallbackTab = deps.openUrl(draft.wa_url);
  const popupUncertain = fallbackTab === null;
  const popupBlocked = fallbackTab !== null && !receiptTabIsOpen(fallbackTab);
  return {
    status: popupUncertain ? 'uncertain' : popupBlocked ? 'blocked' : 'opened',
    logFailed,
    popupBlocked,
    popupUncertain,
    draft
  };
}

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

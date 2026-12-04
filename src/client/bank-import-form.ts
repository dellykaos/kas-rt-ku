export type ManualConfirmFormValues = {
  household_id: string;
  months_count: string;
  sender_name: string;
};

export type ManualConfirmPayload = {
  household_id: number;
  months_count: number;
  sender_name: string | null;
};

export function defaultManualMonths(amountSen: number, monthlyFeeSen: number): number {
  const roundedSen = Math.floor(amountSen / 100_000) * 100_000;
  if (roundedSen <= 0 || roundedSen % monthlyFeeSen !== 0) {
    return 1;
  }
  const months = roundedSen / monthlyFeeSen;
  return months >= 1 && months <= 12 ? months : 1;
}

export function manualConfirmPayloadFromForm(form: ManualConfirmFormValues):
  { ok: true; payload: ManualConfirmPayload } | { ok: false; error: string } {
  if (!/^\d+$/.test(form.household_id)) {
    return { ok: false, error: 'Rumah wajib dipilih.' };
  }
  if (!/^\d+$/.test(form.months_count)) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }
  const monthsCount = Number(form.months_count);
  if (!Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > 12) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }
  const senderName = form.sender_name.trim();
  return {
    ok: true,
    payload: {
      household_id: Number(form.household_id),
      months_count: monthsCount,
      sender_name: senderName === '' ? null : senderName
    }
  };
}

import type { Settings } from './api';

export type SettingsFormValues = Record<string, string>;

export type SettingsPayloadResult =
  | { ok: true; payload: Settings }
  | { ok: false; error: string };

const invalidRupiahMessage = 'Format iuran tidak valid. Gunakan angka Rupiah, contoh 200.000 atau 200.000,50.';

export function settingsPayloadFromForm(form: SettingsFormValues): SettingsPayloadResult {
  const monthlyFee = parseRupiahInput(form.monthly_fee_rupiah ?? '');
  if (!monthlyFee.ok) {
    return monthlyFee;
  }

  return {
    ok: true,
    payload: {
      billing_open_day: Number(form.billing_open_day),
      due_day: Number(form.due_day),
      book_cutoff_day: Number(form.book_cutoff_day),
      monthly_fee_sen: monthlyFee.valueSen,
      bca_account_no: form.bca_account_no ?? '',
      bca_account_name: form.bca_account_name ?? '',
      treasurer_name: form.treasurer_name ?? '',
      deputy_name: form.deputy_name ?? '',
      wa_reminder_template: form.wa_reminder_template ?? ''
    }
  };
}

export function settingsToForm(settings: Settings): SettingsFormValues {
  return {
    billing_open_day: String(settings.billing_open_day),
    due_day: String(settings.due_day),
    book_cutoff_day: String(settings.book_cutoff_day),
    monthly_fee_rupiah: formatRupiahInput(settings.monthly_fee_sen),
    bca_account_no: settings.bca_account_no,
    bca_account_name: settings.bca_account_name,
    treasurer_name: settings.treasurer_name,
    deputy_name: settings.deputy_name,
    wa_reminder_template: settings.wa_reminder_template
  };
}

export function parseRupiahInput(input: string): { ok: true; valueSen: number } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (trimmed === '') {
    return { ok: false, error: 'Iuran bulanan tidak boleh kosong.' };
  }

  const withoutCurrency = trimmed.replace(/^rp\s*/i, '');
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(withoutCurrency)) {
    return { ok: false, error: invalidRupiahMessage };
  }

  const [wholePart, fractionPart = ''] = withoutCurrency.split(',');
  const whole = BigInt(wholePart.replaceAll('.', ''));
  const fraction = BigInt(fractionPart.padEnd(2, '0') || '0');
  const valueSen = whole * 100n + fraction;
  if (valueSen > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: 'Nominal iuran terlalu besar.' };
  }
  return { ok: true, valueSen: Number(valueSen) };
}

export function formatRupiahInput(amountSen: number): string {
  const sign = amountSen < 0 ? '-' : '';
  const absolute = Math.abs(amountSen);
  const whole = Math.trunc(absolute / 100);
  const fraction = absolute % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped}${fraction === 0 ? '' : `,${String(fraction).padStart(2, '0')}`}`;
}

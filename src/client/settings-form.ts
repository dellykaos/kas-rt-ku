import type { Settings } from './api';
import { formatRupiahInput, parseRupiahInput } from './rupiah-input.js';

export type SettingsFormValues = Record<string, string>;

export type SettingsPayloadResult =
  | { ok: true; payload: Settings }
  | { ok: false; error: string };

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
      ketua_rt_name: form.ketua_rt_name ?? '',
      report_kop_line_1: form.report_kop_line_1 ?? '',
      report_kop_line_2: form.report_kop_line_2 ?? '',
      report_kop_line_3: form.report_kop_line_3 ?? '',
      report_kop_line_4: form.report_kop_line_4 ?? '',
      report_title_name: form.report_title_name ?? '',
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
    ketua_rt_name: settings.ketua_rt_name,
    report_kop_line_1: settings.report_kop_line_1,
    report_kop_line_2: settings.report_kop_line_2,
    report_kop_line_3: settings.report_kop_line_3,
    report_kop_line_4: settings.report_kop_line_4,
    report_title_name: settings.report_title_name,
    wa_reminder_template: settings.wa_reminder_template
  };
}

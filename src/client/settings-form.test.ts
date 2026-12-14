import { describe, expect, it } from 'vitest';
import { settingsPayloadFromForm, settingsToForm } from './settings-form.js';
import type { Settings } from './api';

const baseForm = {
  billing_open_day: '25',
  due_day: '5',
  book_cutoff_day: '24',
  monthly_fee_rupiah: '200.000',
  bca_account_no: '',
  bca_account_name: '',
  treasurer_name: '',
  deputy_name: '',
  ketua_rt_name: '',
  report_kop_line_1: '',
  report_kop_line_2: '',
  report_kop_line_3: '',
  report_kop_line_4: '',
  report_title_name: '',
  wa_reminder_template: 'Template'
};

describe('settingsPayloadFromForm', () => {
  it('menolak teks non-numerik tanpa mengubahnya menjadi nol', () => {
    const result = settingsPayloadFromForm({ ...baseForm, monthly_fee_rupiah: 'abc' });

    expect(result).toEqual({
      ok: false,
      error: 'Format iuran tidak valid. Gunakan angka Rupiah, contoh 200.000 atau 200.000,50.'
    });
  });

  it('menolak format ribuan yang tidak lengkap', () => {
    const result = settingsPayloadFromForm({ ...baseForm, monthly_fee_rupiah: '20000.000' });

    expect(result.ok).toBe(false);
  });

  it('memparse format ribuan Indonesia dan desimal sen secara eksplisit', () => {
    const result = settingsPayloadFromForm({ ...baseForm, monthly_fee_rupiah: '200.000,50' });

    expect(result).toMatchObject({
      ok: true,
      payload: { monthly_fee_sen: 20000050 }
    });
  });

  it('mempertahankan nominal saat load lalu save tanpa perubahan', () => {
    const settings: Settings = {
      billing_open_day: 25,
      due_day: 5,
      book_cutoff_day: 24,
      monthly_fee_sen: 20000005,
      bca_account_no: '',
      bca_account_name: '',
      treasurer_name: '',
      deputy_name: '',
      ketua_rt_name: '',
      report_kop_line_1: '',
      report_kop_line_2: '',
      report_kop_line_3: '',
      report_kop_line_4: '',
      report_title_name: '',
      wa_reminder_template: 'Template'
    };

    const form = settingsToForm(settings);
    const result = settingsPayloadFromForm(form);

    expect(result).toMatchObject({
      ok: true,
      payload: { monthly_fee_sen: 20000005 }
    });
  });
});

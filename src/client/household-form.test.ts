import { describe, expect, it } from 'vitest';
import { householdPayloadFromForm, householdToForm } from './household-form.js';
import type { Household } from './api';

describe('householdPayloadFromForm', () => {
  it('mengubah form kavling menjadi payload API snake_case', () => {
    expect(householdPayloadFromForm({
      house_number: '17',
      house_letter: 'b',
      head_name: 'Kepala Fiktif 17B',
      wa_phone: '081200000017',
      billing_start_month: '2026-09',
      opening_arrears_months: '2'
    })).toEqual({
      ok: true,
      payload: {
        house_number: 17,
        house_letter: 'b',
        head_name: 'Kepala Fiktif 17B',
        wa_phone: '081200000017',
        billing_start_month: '2026-09',
        opening_arrears_months: 2
      }
    });
  });

  it('menolak nomor rumah dan saldo tunggakan non-numerik sebelum request', () => {
    expect(householdPayloadFromForm({
      house_number: 'enam',
      house_letter: 'A',
      head_name: 'Kepala Fiktif',
      wa_phone: '',
      billing_start_month: '2026-09',
      opening_arrears_months: '0'
    })).toEqual({ ok: false, error: 'Nomor rumah harus berupa angka.' });

    expect(householdPayloadFromForm({
      house_number: '6',
      house_letter: 'A',
      head_name: 'Kepala Fiktif',
      wa_phone: '',
      billing_start_month: '2026-09',
      opening_arrears_months: 'banyak'
    })).toEqual({ ok: false, error: 'Saldo awal tunggakan harus berupa angka.' });
  });

  it('mengubah data API menjadi nilai form saat edit', () => {
    const household: Household = {
      id: 1,
      house_number: 6,
      house_letter: 'A',
      label: '6A',
      unique_code: 61,
      head_name: 'Kepala Fiktif',
      wa_phone: null,
      billing_start_month: '2026-09',
      opening_arrears_months: 0,
      created_at: '2026-12-03T00:00:00.000Z',
      status_changes: []
    };

    expect(householdToForm(household)).toEqual({
      house_number: '6',
      house_letter: 'A',
      head_name: 'Kepala Fiktif',
      wa_phone: '',
      billing_start_month: '2026-09',
      opening_arrears_months: '0'
    });
  });
});

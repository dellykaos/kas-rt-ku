import type { Household, HouseholdPayload } from './api';

export type HouseholdFormValues = Record<'house_number' | 'house_letter' | 'head_name' | 'wa_phone' | 'billing_start_month' | 'opening_arrears_months', string>;

export const emptyHouseholdForm: HouseholdFormValues = {
  house_number: '',
  house_letter: '',
  head_name: '',
  wa_phone: '',
  billing_start_month: '',
  opening_arrears_months: '0'
};

export function householdPayloadFromForm(form: HouseholdFormValues):
  { ok: true; payload: HouseholdPayload } | { ok: false; error: string } {
  if (!/^\d+$/.test(form.house_number.trim())) {
    return { ok: false, error: 'Nomor rumah harus berupa angka.' };
  }
  if (!/^\d+$/.test(form.opening_arrears_months.trim())) {
    return { ok: false, error: 'Saldo awal tunggakan harus berupa angka.' };
  }
  return {
    ok: true,
    payload: {
      house_number: Number(form.house_number.trim()),
      house_letter: form.house_letter.trim(),
      head_name: form.head_name.trim(),
      wa_phone: form.wa_phone.trim() || null,
      billing_start_month: form.billing_start_month,
      opening_arrears_months: Number(form.opening_arrears_months.trim())
    }
  };
}

export function householdToForm(household: Household): HouseholdFormValues {
  return {
    house_number: String(household.house_number),
    house_letter: household.house_letter,
    head_name: household.head_name,
    wa_phone: household.wa_phone ?? '',
    billing_start_month: household.billing_start_month,
    opening_arrears_months: String(household.opening_arrears_months)
  };
}

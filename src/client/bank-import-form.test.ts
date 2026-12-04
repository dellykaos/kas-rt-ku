import { describe, expect, it } from 'vitest';
import { defaultManualMonths, manualConfirmPayloadFromForm } from './bank-import-form';

describe('bank import manual form', () => {
  it('menyarankan jumlah bulan dari nominal yang dibulatkan ke bawah ke ribuan', () => {
    expect(defaultManualMonths(20_007_000, 20_000_000)).toBe(1);
    expect(defaultManualMonths(60_010_000, 20_000_000)).toBe(3);
    expect(defaultManualMonths(15_006_100, 20_000_000)).toBe(1);
  });

  it('mengubah input konfirmasi manual valid menjadi payload API', () => {
    expect(manualConfirmPayloadFromForm({ household_id: '61', months_count: '2', sender_name: ' Joko Susilo ' })).toEqual({
      ok: true,
      payload: { household_id: 61, months_count: 2, sender_name: 'Joko Susilo' }
    });
  });

  it('menolak rumah kosong dan jumlah bulan di luar rentang', () => {
    expect(manualConfirmPayloadFromForm({ household_id: '', months_count: '1', sender_name: '' })).toEqual({
      ok: false,
      error: 'Rumah wajib dipilih.'
    });
    expect(manualConfirmPayloadFromForm({ household_id: '61', months_count: '13', sender_name: '' })).toEqual({
      ok: false,
      error: 'Jumlah bulan harus berupa integer 1 sampai 12.'
    });
  });
});

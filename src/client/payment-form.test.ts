import { describe, expect, it } from 'vitest';
import { emptyPaymentForm, paymentPayloadFromForm } from './payment-form';

describe('payment form', () => {
  it('mengubah input form valid menjadi payload API', () => {
    expect(paymentPayloadFromForm({
      household_id: '7',
      paid_on: '2026-12-01',
      months_count: '3',
      method: 'transfer',
      account_id: 'bca'
    })).toEqual({
      ok: true,
      payload: {
        household_id: 7,
        paid_on: '2026-12-01',
        months_count: 3,
        method: 'transfer',
        account_id: 'bca'
      }
    });
  });

  it('menolak jumlah bulan di luar 1 sampai 12 sebelum menyentuh API', () => {
    expect(paymentPayloadFromForm({
      household_id: '7',
      paid_on: '2026-12-01',
      months_count: '13',
      method: 'transfer',
      account_id: 'bca'
    })).toEqual({ ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' });
  });

  it('menolak rumah atau akun yang belum dipilih', () => {
    expect(paymentPayloadFromForm({
      ...emptyPaymentForm('2026-12-01'),
      method: 'cash'
    })).toEqual({ ok: false, error: 'Rumah dan akun pembayaran wajib dipilih.' });
  });
});

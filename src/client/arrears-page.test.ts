import { describe, expect, it } from 'vitest';
import { allArrearsFrozen, arrearsMonthLabels, formatMonthShort } from './arrears-page';

describe('arrears page helpers', () => {
  it('mengelompokkan blok tunggakan lama tanpa mengarang bulan kalender aslinya', () => {
    expect(arrearsMonthLabels([
      { month: '2026-07', amount_sen: 20_000_000, is_opening_arrears: true, frozen: false },
      { month: '2026-08', amount_sen: 20_000_000, is_opening_arrears: true, frozen: false },
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toEqual([
      { text: 'Tunggakan lama (2 bulan)', frozen: false },
      { text: 'Okt 2026', frozen: false }
    ]);
  });

  it('memformat bulan reguler secara ringkas dalam Bahasa Indonesia', () => {
    expect(formatMonthShort('2026-12')).toBe('Des 2026');
  });

  it('mempertahankan tanda frozen pada tiap bulan agar rumah yang kembali dihuni dapat memakai campuran', () => {
    expect(arrearsMonthLabels([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true },
      { month: '2027-06', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toEqual([
      { text: 'Okt 2026', frozen: true },
      { text: 'Jun 2027', frozen: false }
    ]);
  });

  it('mendeteksi bila seluruh tunggakan beku', () => {
    expect(allArrearsFrozen([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true }
    ])).toBe(true);
    expect(allArrearsFrozen([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true },
      { month: '2027-06', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toBe(false);
  });
});

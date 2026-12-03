import { describe, expect, it } from 'vitest';
import { bookMonth, formatRupiah, uniqueCode, validateHouseNumber } from './domain.js';

describe('bookMonth', () => {
  it('memetakan tanggal 25 bulan sebelumnya sampai 24 bulan berjalan ke bulan buku berjalan', () => {
    expect(bookMonth('2026-11-25')).toBe('2026-12');
    expect(bookMonth('2026-12-24')).toBe('2026-12');
    expect(bookMonth('2026-12-01')).toBe('2026-12');
  });

  it('memindahkan tanggal mulai penagihan ke bulan berikutnya', () => {
    expect(bookMonth('2026-12-25')).toBe('2027-01');
    expect(bookMonth('2026-12-31')).toBe('2027-01');
  });

  it('memakai tanggal tutup buku dari pengaturan', () => {
    expect(bookMonth('2026-12-20', { billingOpenDay: 25, bookCutoffDay: 20 })).toBe('2026-12');
    expect(bookMonth('2026-12-21', { billingOpenDay: 25, bookCutoffDay: 20 })).toBe('2027-01');
  });
});

describe('uniqueCode', () => {
  it('menghitung kode unik sesuai contoh spec', () => {
    expect(uniqueCode(6, 'A')).toBe(61);
    expect(uniqueCode(17, 'B')).toBe(172);
    expect(uniqueCode(10, '')).toBe(100);
    expect(uniqueCode(43, '')).toBe(430);
  });
});

describe('validateHouseNumber', () => {
  it('menerima nomor 1 sampai 99 dan huruf kosong atau A sampai I', () => {
    expect(validateHouseNumber(1, '')).toEqual({ ok: true });
    expect(validateHouseNumber(99, 'I')).toEqual({ ok: true });
  });

  it('menolak nomor 100 atau lebih dengan pesan Bahasa Indonesia', () => {
    expect(validateHouseNumber(100, '')).toEqual({
      ok: false,
      error: 'Nomor rumah harus kurang dari 100.'
    });
  });

  it('menolak huruf setelah I dengan pesan Bahasa Indonesia', () => {
    expect(validateHouseNumber(6, 'J')).toEqual({
      ok: false,
      error: 'Huruf rumah hanya boleh A sampai I.'
    });
  });
});

describe('formatRupiah', () => {
  it('menampilkan nominal sen sebagai Rupiah dengan format Indonesia', () => {
    expect(formatRupiah(20_000_000)).toBe('Rp200.000');
  });
});

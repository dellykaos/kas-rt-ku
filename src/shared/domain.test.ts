import { describe, expect, it } from 'vitest';
import { bookMonth, formatRupiah, parseHouseholdCsv, statusAt, uniqueCode, validateHouseholdInput, validateHouseNumber } from './domain.js';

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

describe('household domain S0', () => {
  it('menghitung seluruh contoh kode unik dari spec', () => {
    expect(uniqueCode(1, '')).toBe(10);
    expect(uniqueCode(1, 'A')).toBe(11);
    expect(uniqueCode(6, 'A')).toBe(61);
    expect(uniqueCode(6, 'B')).toBe(62);
    expect(uniqueCode(10, '')).toBe(100);
    expect(uniqueCode(17, 'B')).toBe(172);
    expect(uniqueCode(43, '')).toBe(430);
  });

  it('menolak input rumah duplikat berdasarkan label yang sudah ada', () => {
    const result = validateHouseholdInput({
      houseNumber: 6,
      houseLetter: 'A',
      headName: 'Kepala Fiktif',
      waPhone: '081200000001',
      billingStartMonth: '2026-09',
      openingArrearsMonths: 0
    }, ['1', '6A']);

    expect(result).toEqual({ ok: false, error: 'Nomor rumah sudah terdaftar.' });
  });

  it('menerima input rumah valid dan menormalkan huruf besar', () => {
    const result = validateHouseholdInput({
      houseNumber: 17,
      houseLetter: 'b',
      headName: 'Kepala Fiktif',
      waPhone: '',
      billingStartMonth: '2026-09',
      openingArrearsMonths: 2
    }, []);

    expect(result).toEqual({
      ok: true,
      value: {
        houseNumber: 17,
        houseLetter: 'B',
        label: '17B',
        uniqueCode: 172,
        headName: 'Kepala Fiktif',
        waPhone: null,
        billingStartMonth: '2026-09',
        openingArrearsMonths: 2
      }
    });
  });

  it('statusAt memakai perubahan terakhir sampai bulan yang diminta dan default dihuni', () => {
    const changes = [
      { status: 'disita' as const, effectiveMonth: '2027-01' },
      { status: 'dihuni' as const, effectiveMonth: '2027-06' }
    ];

    expect(statusAt(changes, '2026-12')).toBe('dihuni');
    expect(statusAt(changes, '2027-01')).toBe('disita');
    expect(statusAt(changes, '2027-05')).toBe('disita');
    expect(statusAt(changes, '2027-06')).toBe('dihuni');
    expect(statusAt([], '2027-06')).toBe('dihuni');
  });

  it('parseHouseholdCsv menerima baris valid dan melaporkan baris yang ditolak', () => {
    const csv = [
      'nomor,nama KK,WA,bulan mulai iuran,saldo awal tunggakan',
      '6A,Kepala Fiktif 6A,081200000006,2026-09,2',
      '10,Kepala Fiktif 10,,2026-09,0',
      '100,Kepala Fiktif 100,,2026-09,0',
      '6A,Duplikat Fiktif,,2026-09,0'
    ].join('\n');

    const result = parseHouseholdCsv(csv, []);
    expect(result.accepted).toEqual([
      {
        houseNumber: 6,
        houseLetter: 'A',
        label: '6A',
        uniqueCode: 61,
        headName: 'Kepala Fiktif 6A',
        waPhone: '081200000006',
        billingStartMonth: '2026-09',
        openingArrearsMonths: 2
      },
      {
        houseNumber: 10,
        houseLetter: '',
        label: '10',
        uniqueCode: 100,
        headName: 'Kepala Fiktif 10',
        waPhone: null,
        billingStartMonth: '2026-09',
        openingArrearsMonths: 0
      }
    ]);
    expect(result.rejected).toEqual([
      { rowNumber: 4, reason: 'Nomor rumah harus kurang dari 100.' },
      { rowNumber: 5, reason: 'Nomor rumah sudah terdaftar.' }
    ]);
  });

  it('parseHouseholdCsv mempertahankan nomor baris asli walau ada baris kosong', () => {
    const csv = 'nomor,nama KK,WA,bulan mulai iuran,saldo awal tunggakan\n\n100,Kepala Fiktif,,2026-09,0';
    expect(parseHouseholdCsv(csv, []).rejected).toEqual([
      { rowNumber: 3, reason: 'Nomor rumah harus kurang dari 100.' }
    ]);
  });

  it('parseHouseholdCsv menolak label yang sudah ada di database', () => {
    const csv = 'nomor,nama KK,WA,bulan mulai iuran,saldo awal tunggakan\n6A,Kepala Fiktif,,2026-09,0';
    expect(parseHouseholdCsv(csv, ['6A']).rejected).toEqual([
      { rowNumber: 2, reason: 'Nomor rumah sudah terdaftar.' }
    ]);
  });
});

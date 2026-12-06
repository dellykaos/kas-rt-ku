import { describe, expect, it } from 'vitest';
import { allocatePayment, arrearsFor, bookMonth, compareHouseholdLabels, formatRupiah, parseHouseholdCsv, statusAt, uniqueCode, validateHouseholdInput, validateHouseNumber } from './domain.js';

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

  it('menolak tanggal yang tidak nyata', () => {
    expect(() => bookMonth('2026-02-31')).toThrow('Tanggal harus memakai format YYYY-MM-DD yang valid.');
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

describe('compareHouseholdLabels', () => {
  it('mengurutkan nomor rumah secara numerik lalu huruf kosong sebelum A sampai I', () => {
    expect(['10', '6A', '2', '6', '6B'].sort(compareHouseholdLabels)).toEqual(['2', '6', '6A', '6B', '10']);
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


describe('allocatePayment', () => {
  const settings = { billingOpenDay: 25, bookCutoffDay: 24, monthlyFeeSen: 20_000_000 };
  const household = { billingStartMonth: '2026-09', openingArrearsMonths: 0 };
  const paidSeptember = [{ billMonth: '2026-09', amountSen: 20_000_000 }];

  function allocate(paidOn: string, monthsCount: number, existingAllocations = paidSeptember, openingArrearsMonths = 0) {
    return allocatePayment({
      household: { ...household, openingArrearsMonths },
      paidOn,
      monthsCount,
      existingAllocations,
      settings
    }).map((allocation) => allocation.billMonth);
  }

  it('mengalokasikan 1 bulan pada 1 Desember ke bulan buku Desember dan menyisakan tunggakan lama', () => {
    expect(allocate('2026-12-01', 1)).toEqual(['2026-12']);
  });

  it('mengalokasikan 2 bulan pada 1 Desember ke Desember lalu tunggakan Oktober', () => {
    expect(allocate('2026-12-01', 2)).toEqual(['2026-12', '2026-10']);
  });

  it('mengalokasikan 3 bulan pada 10 Desember ke Desember, Oktober, dan November', () => {
    expect(allocate('2026-12-10', 3)).toEqual(['2026-12', '2026-10', '2026-11']);
  });

  it('mengalokasikan 1 bulan pada 26 Desember ke bulan buku Januari walau tunggakan lama masih ada', () => {
    expect(allocate('2026-12-26', 1)).toEqual(['2027-01']);
  });

  it('mengalokasikan rumah yang lunas sampai November ke Desember, Januari, dan Februari', () => {
    const paidThroughNovember = [
      { billMonth: '2026-09', amountSen: 20_000_000 },
      { billMonth: '2026-10', amountSen: 20_000_000 },
      { billMonth: '2026-11', amountSen: 20_000_000 }
    ];
    expect(allocate('2026-12-01', 3, paidThroughNovember)).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('melewati bulan yang sudah lunas sehingga tidak membuat alokasi ganda', () => {
    const paidDecember = [
      ...paidSeptember,
      { billMonth: '2026-12', amountSen: 20_000_000 }
    ];
    expect(allocate('2026-12-01', 2, paidDecember)).toEqual(['2026-10', '2026-11']);
  });

  it('membatalkan efek bulan yang alokasinya sudah di-reversal', () => {
    const reversedDecember = [
      ...paidSeptember,
      { billMonth: '2026-12', amountSen: 20_000_000 },
      { billMonth: '2026-12', amountSen: -20_000_000 }
    ];
    expect(allocate('2026-12-01', 1, reversedDecember)).toEqual(['2026-12']);
  });

  it('memakai blok tunggakan lama sebagai tunggakan paling tua setelah bulan buku', () => {
    expect(allocate('2026-12-01', 3, paidSeptember, 2)).toEqual(['2026-12', '2026-07', '2026-08']);
  });

  it('melanjutkan blok tunggakan lama ke tunggakan bulan reguler dari yang paling tua', () => {
    expect(allocate('2026-12-01', 5, paidSeptember, 2)).toEqual(['2026-12', '2026-07', '2026-08', '2026-10', '2026-11']);
  });

  it('melewati bulan blok tunggakan lama yang sudah lunas', () => {
    const paidOpeningMonth = [
      ...paidSeptember,
      { billMonth: '2026-07', amountSen: 20_000_000 }
    ];
    expect(allocate('2026-12-01', 3, paidOpeningMonth, 2)).toEqual(['2026-12', '2026-08', '2026-10']);
  });

  it('menandai alokasi blok tunggakan lama agar dapat ditampilkan berbeda', () => {
    const result = allocatePayment({
      household: { ...household, openingArrearsMonths: 2 },
      paidOn: '2026-12-01',
      monthsCount: 2,
      existingAllocations: paidSeptember,
      settings
    });
    expect(result).toEqual([
      { billMonth: '2026-12', amountSen: 20_000_000, isOpeningArrears: false },
      { billMonth: '2026-07', amountSen: 20_000_000, isOpeningArrears: true }
    ]);
  });

  it('tidak pernah mengalokasikan bulan reguler sebelum bulan mulai iuran', () => {
    expect(allocatePayment({
      household: { billingStartMonth: '2027-01', openingArrearsMonths: 0 },
      paidOn: '2026-12-01',
      monthsCount: 2,
      existingAllocations: [],
      settings
    }).map((allocation) => allocation.billMonth)).toEqual(['2027-01', '2027-02']);
  });

  it('menghitung alokasi yang ditandai tunggakan lama walau bulannya tidak lagi berada sebelum bulan mulai iuran', () => {
    const result = allocatePayment({
      household: { billingStartMonth: '2026-06', openingArrearsMonths: 2 },
      paidOn: '2026-12-01',
      monthsCount: 3,
      existingAllocations: [
        { billMonth: '2026-07', amountSen: 20_000_000, isOpeningArrears: true }
      ],
      settings
    }).map((allocation) => allocation.billMonth);

    expect(result).toEqual(['2026-12', '2026-05', '2026-06']);
  });

  it('menolak ledger yang berisi dua alokasi aktif untuk bulan yang sama', () => {
    expect(() => allocatePayment({
      household,
      paidOn: '2026-12-01',
      monthsCount: 1,
      existingAllocations: [
        { billMonth: '2026-12', amountSen: 20_000_000 },
        { billMonth: '2026-12', amountSen: 20_000_000 }
      ],
      settings
    })).toThrow('Alokasi ganda untuk bulan 2026-12.');
  });

  it('menolak jumlah bulan di luar 1 sampai 12', () => {
    expect(() => allocatePayment({
      household,
      paidOn: '2026-12-01',
      monthsCount: 13,
      existingAllocations: [],
      settings
    })).toThrow('Jumlah bulan harus berupa integer 1 sampai 12.');
  });
});


describe('arrearsFor', () => {
  const settings = {
    billingOpenDay: 25,
    dueDay: 5,
    bookCutoffDay: 24,
    monthlyFeeSen: 20_000_000
  };
  const household = { billingStartMonth: '2026-09', openingArrearsMonths: 0 };
  const paidSeptember = [{ billMonth: '2026-09', amountSen: 20_000_000, isOpeningArrears: false }];

  function calculate(asOfDate: string, overrides: Partial<Parameters<typeof arrearsFor>[0]> = {}) {
    return arrearsFor({
      household,
      statusChanges: [],
      asOfDate,
      existingAllocations: paidSeptember,
      settings,
      ...overrides
    });
  }

  function months(result: ReturnType<typeof arrearsFor>) {
    return result.arrears.map((entry) => entry.month);
  }

  it('24 November 2026 menghitung Oktober dan November sebagai tunggakan tanpa tagihan berjalan', () => {
    const result = calculate('2026-11-24');

    expect(months(result)).toEqual(['2026-10', '2026-11']);
    expect(result.totalActiveAmountSen).toBe(40_000_000);
    expect(result.activeArrearsMonths).toBe(2);
    expect(result.running).toBeNull();
  });

  it('25 November 2026 membuka Desember sebagai tagihan berjalan, bukan tunggakan', () => {
    const result = calculate('2026-11-25');

    expect(months(result)).toEqual(['2026-10', '2026-11']);
    expect(result.running).toEqual({ month: '2026-12', amountSen: 20_000_000 });
    expect(result.totalActiveAmountSen).toBe(40_000_000);
  });

  it('5 Desember 2026 tetap memisahkan Desember sebagai tagihan berjalan sampai jatuh tempo', () => {
    const result = calculate('2026-12-05');

    expect(months(result)).toEqual(['2026-10', '2026-11']);
    expect(result.running).toEqual({ month: '2026-12', amountSen: 20_000_000 });
  });

  it('6 Desember 2026 memindahkan Desember ke tunggakan', () => {
    const result = calculate('2026-12-06');

    expect(months(result)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(result.totalActiveAmountSen).toBe(60_000_000);
    expect(result.activeArrearsMonths).toBe(3);
    expect(result.running).toBeNull();
  });

  it('tidak menghitung bulan sebelum bulan mulai iuran', () => {
    const result = calculate('2026-09-06', {
      existingAllocations: []
    });

    expect(months(result)).toEqual(['2026-09']);
  });

  it('menghitung sisa blok tunggakan lama sebagai tunggakan tertua dengan nominal per bulan', () => {
    const result = calculate('2026-12-06', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 2 }
    });

    expect(result.arrears.map((entry) => ({ month: entry.month, isOpeningArrears: entry.isOpeningArrears }))).toEqual([
      { month: '2026-07', isOpeningArrears: true },
      { month: '2026-08', isOpeningArrears: true },
      { month: '2026-10', isOpeningArrears: false },
      { month: '2026-11', isOpeningArrears: false },
      { month: '2026-12', isOpeningArrears: false }
    ]);
    expect(result.totalActiveAmountSen).toBe(100_000_000);
  });

  it('mengurangi blok tunggakan lama dengan alokasi tunggakan lama yang aktif', () => {
    const result = calculate('2026-12-06', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 2 },
      existingAllocations: [
        ...paidSeptember,
        { billMonth: '2026-07', amountSen: 20_000_000, isOpeningArrears: true }
      ]
    });

    expect(result.arrears.filter((entry) => entry.isOpeningArrears).map((entry) => entry.month)).toEqual(['2026-08']);
  });

  it('mengabaikan alokasi tunggakan lama yang sudah reversal', () => {
    const result = calculate('2026-12-06', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 1 },
      existingAllocations: [
        ...paidSeptember,
        { billMonth: '2026-08', amountSen: 20_000_000, isOpeningArrears: true },
        { billMonth: '2026-08', amountSen: -20_000_000, isOpeningArrears: true }
      ]
    });

    expect(result.arrears.filter((entry) => entry.isOpeningArrears).map((entry) => entry.month)).toEqual(['2026-08']);
  });

  it('tidak membekukan tunggakan atau blok lama sebelum bulan sita berlaku', () => {
    const result = calculate('2026-12-06', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 1 },
      statusChanges: [{ status: 'disita', effectiveMonth: '2027-01' }]
    });

    expect(months(result)).toEqual(['2026-08', '2026-10', '2026-11', '2026-12']);
    expect(result.arrears.every((entry) => !entry.frozen)).toBe(true);
    expect(result.activeArrearsMonths).toBe(4);
    expect(result.totalActiveAmountSen).toBe(80_000_000);
  });

  it('pada tanggal buka 25 bulan sebelumnya tetap aktif dan tidak membuka bulan sita sebagai running', () => {
    const result = calculate('2026-12-25', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 1 },
      statusChanges: [{ status: 'disita', effectiveMonth: '2027-01' }]
    });

    expect(months(result)).toEqual(['2026-08', '2026-10', '2026-11', '2026-12']);
    expect(result.arrears.every((entry) => !entry.frozen)).toBe(true);
    expect(result.activeArrearsMonths).toBe(4);
    expect(result.totalActiveAmountSen).toBe(80_000_000);
    expect(result.running).toBeNull();
  });

  it('menandai tunggakan pra-sita frozen dan tidak menagih bulan sejak disita', () => {
    const result = calculate('2027-01-10', {
      household: { billingStartMonth: '2026-09', openingArrearsMonths: 1 },
      statusChanges: [{ status: 'disita', effectiveMonth: '2027-01' }]
    });

    expect(months(result)).toEqual(['2026-08', '2026-10', '2026-11', '2026-12']);
    expect(result.arrears.every((entry) => entry.frozen)).toBe(true);
    expect(result.activeArrearsMonths).toBe(0);
    expect(result.totalActiveAmountSen).toBe(0);
    expect(result.running).toBeNull();
  });

  it('tidak menyertakan bulan selama disita setelah rumah kembali dihuni', () => {
    const result = calculate('2027-06-10', {
      statusChanges: [
        { status: 'disita', effectiveMonth: '2027-01' },
        { status: 'dihuni', effectiveMonth: '2027-06' }
      ]
    });

    expect(months(result)).toEqual(['2026-10', '2026-11', '2026-12', '2027-06']);
    expect(result.arrears.map((entry) => [entry.month, entry.frozen])).toEqual([
      ['2026-10', true],
      ['2026-11', true],
      ['2026-12', true],
      ['2027-06', false]
    ]);
    expect(result.activeArrearsMonths).toBe(1);
    expect(result.totalActiveAmountSen).toBe(20_000_000);
  });

  it('bulan yang sudah dibayar di muka tidak muncul saat bulan itu dibuka atau jatuh tempo', () => {
    const result = calculate('2026-12-06', {
      existingAllocations: [
        ...paidSeptember,
        { billMonth: '2026-12', amountSen: 20_000_000, isOpeningArrears: false }
      ]
    });

    expect(months(result)).toEqual(['2026-10', '2026-11']);
    expect(result.running).toBeNull();
  });
});

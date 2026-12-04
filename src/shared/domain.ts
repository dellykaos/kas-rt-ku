export type BillingSettings = {
  billingOpenDay: number;
  bookCutoffDay: number;
};

export const defaultBillingSettings: BillingSettings = {
  billingOpenDay: 25,
  bookCutoffDay: 24
};

const monthFormatter = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit'
});

export function bookMonth(dateInput: string | Date, settings: BillingSettings = defaultBillingSettings): string {
  const date = typeof dateInput === 'string' ? parseLocalDate(dateInput) : dateInput;
  const result = new Date(date.getFullYear(), date.getMonth(), 1);
  if (date.getDate() > settings.bookCutoffDay) {
    result.setMonth(result.getMonth() + 1);
  }
  return monthFormatter.format(result);
}

function parseLocalDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error('Tanggal harus memakai format YYYY-MM-DD.');
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function uniqueCode(houseNumber: number, houseLetter: string): number {
  const validation = validateHouseNumber(houseNumber, houseLetter);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  return houseNumber * 10 + letterIndex(houseLetter);
}

export function validateHouseNumber(
  houseNumber: number,
  houseLetter: string
): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(houseNumber) || houseNumber < 1 || houseNumber >= 100) {
    return { ok: false, error: 'Nomor rumah harus kurang dari 100.' };
  }
  if (houseLetter !== '' && !/^[A-I]$/.test(houseLetter)) {
    return { ok: false, error: 'Huruf rumah hanya boleh A sampai I.' };
  }
  return { ok: true };
}

function letterIndex(houseLetter: string): number {
  return houseLetter === '' ? 0 : houseLetter.charCodeAt(0) - 64;
}

export function formatRupiah(amountSen: number): string {
  const rupiah = amountSen / 100;
  const hasSen = amountSen % 100 !== 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: hasSen ? 2 : 0,
    maximumFractionDigits: hasSen ? 2 : 0
  }).format(rupiah).replace(/\s/g, '');
}

export type HouseStatus = 'dihuni' | 'kosong' | 'disita';

export type HouseholdInput = {
  houseNumber: number;
  houseLetter: string;
  headName: string;
  waPhone: string | null;
  billingStartMonth: string;
  openingArrearsMonths: number;
};

export type HouseholdValue = {
  houseNumber: number;
  houseLetter: string;
  label: string;
  uniqueCode: number;
  headName: string;
  waPhone: string | null;
  billingStartMonth: string;
  openingArrearsMonths: number;
};

export type HouseholdStatusChange = {
  status: HouseStatus;
  effectiveMonth: string;
};

export function householdLabel(houseNumber: number, houseLetter: string): string {
  return `${houseNumber}${houseLetter}`;
}

export function validateHouseholdInput(
  input: HouseholdInput,
  existingLabels: readonly string[],
  currentLabel?: string
): { ok: true; value: HouseholdValue } | { ok: false; error: string } {
  const houseLetter = input.houseLetter.trim().toUpperCase();
  const numberValidation = validateHouseNumber(input.houseNumber, houseLetter);
  if (!numberValidation.ok) {
    return numberValidation;
  }

  const headName = input.headName.trim();
  if (!headName) {
    return { ok: false, error: 'Nama kepala keluarga wajib diisi.' };
  }
  if (!isValidMonth(input.billingStartMonth)) {
    return { ok: false, error: 'Bulan mulai iuran harus memakai format YYYY-MM.' };
  }
  if (!Number.isInteger(input.openingArrearsMonths) || input.openingArrearsMonths < 0) {
    return { ok: false, error: 'Saldo awal tunggakan harus berupa jumlah bulan bulat nol atau lebih.' };
  }

  const label = householdLabel(input.houseNumber, houseLetter);
  if (existingLabels.some((existing) => existing === label && existing !== currentLabel)) {
    return { ok: false, error: 'Nomor rumah sudah terdaftar.' };
  }

  const waPhone = input.waPhone?.trim() ?? '';
  if (waPhone && !/^\+?[0-9][0-9 -]{6,18}$/.test(waPhone)) {
    return { ok: false, error: 'Nomor WA tidak valid.' };
  }

  return {
    ok: true,
    value: {
      houseNumber: input.houseNumber,
      houseLetter,
      label,
      uniqueCode: uniqueCode(input.houseNumber, houseLetter),
      headName,
      waPhone: waPhone || null,
      billingStartMonth: input.billingStartMonth,
      openingArrearsMonths: input.openingArrearsMonths
    }
  };
}

export function isValidMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

export function statusAt(changes: readonly HouseholdStatusChange[], month: string): HouseStatus {
  const effective = changes
    .filter((change) => change.effectiveMonth <= month)
    .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
  return effective.at(-1)?.status ?? 'dihuni';
}

export type HouseholdCsvRow = HouseholdValue;

export type HouseholdCsvResult = {
  accepted: HouseholdCsvRow[];
  rejected: Array<{ rowNumber: number; reason: string }>;
};

const householdCsvColumns = [
  'nomor',
  'namakk',
  'wa',
  'bulanmulaiiuran',
  'saldoawaltunggakan'
] as const;

export function parseHouseholdCsv(csv: string, existingLabels: readonly string[]): HouseholdCsvResult {
  const rows = parseCsvRows(csv);
  const headerRowIndex = rows.findIndex((row) => row.some((cell) => cell.trim() !== ''));
  if (headerRowIndex === -1) {
    return { accepted: [], rejected: [{ rowNumber: 1, reason: 'CSV kosong.' }] };
  }

  const header = rows[headerRowIndex].map(normalizeCsvHeader);
  const missing = householdCsvColumns.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return { accepted: [], rejected: [{ rowNumber: 1, reason: 'Header CSV harus berisi: nomor, nama KK, WA, bulan mulai iuran, saldo awal tunggakan.' }] };
  }

  const accepted: HouseholdCsvRow[] = [];
  const rejected: Array<{ rowNumber: number; reason: string }> = [];
  const labels = new Set(existingLabels);

  for (let index = headerRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    const rowNumber = index + 1;
    if (!row.some((cell) => cell.trim() !== '')) {
      continue;
    }
    const get = (column: typeof householdCsvColumns[number]) => row[header.indexOf(column)]?.trim() ?? '';
    const parsedNumber = parseHouseholdNumber(get('nomor'));
    if (!parsedNumber.ok) {
      rejected.push({ rowNumber, reason: parsedNumber.error });
      continue;
    }

    const arrearsRaw = get('saldoawaltunggakan') || '0';
    const openingArrearsMonths = /^-?\d+$/.test(arrearsRaw) ? Number(arrearsRaw) : Number.NaN;
    const validation = validateHouseholdInput({
      houseNumber: parsedNumber.houseNumber,
      houseLetter: parsedNumber.houseLetter,
      headName: get('namakk'),
      waPhone: get('wa'),
      billingStartMonth: get('bulanmulaiiuran'),
      openingArrearsMonths
    }, [...labels]);

    if (!validation.ok) {
      rejected.push({ rowNumber, reason: validation.error });
      continue;
    }

    labels.add(validation.value.label);
    accepted.push(validation.value);
  }

  return { accepted, rejected };
}

function normalizeCsvHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseHouseholdNumber(value: string): { ok: true; houseNumber: number; houseLetter: string } | { ok: false; error: string } {
  const match = /^(\d{1,3})\s*([A-Za-z]?)$/.exec(value.trim());
  if (!match) {
    return { ok: false, error: 'Nomor rumah harus berupa angka dengan huruf opsional A sampai I.' };
  }
  const houseNumber = Number(match[1]);
  const houseLetter = match[2].toUpperCase();
  const validation = validateHouseNumber(houseNumber, houseLetter);
  if (!validation.ok) {
    return validation;
  }
  return { ok: true, houseNumber, houseLetter };
}

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"') {
        if (csv[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[index + 1] === '\n') {
        index += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  row.push(cell);
  rows.push(row);
  return rows;
}

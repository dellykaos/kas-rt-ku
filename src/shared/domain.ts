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
    throw new Error('Tanggal harus memakai format YYYY-MM-DD yang valid.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error('Tanggal harus memakai format YYYY-MM-DD yang valid.');
  }
  return date;
}

export function isValidDate(value: string): boolean {
  try {
    parseLocalDate(value);
    return true;
  } catch {
    return false;
  }
}

export type BillingCycle = {
  billedMonth: string;
  dueDate: string;
  status: 'open' | 'due_passed';
};

export function billingCycleForDate(
  asOfDate: string,
  settings: BillingSettings & { dueDay: number }
): BillingCycle {
  if (!Number.isInteger(settings.billingOpenDay) || settings.billingOpenDay < 1 || settings.billingOpenDay > 28
    || !Number.isInteger(settings.dueDay) || settings.dueDay < 1 || settings.dueDay > 28) {
    throw new Error('Tanggal pengaturan harus berupa integer 1 sampai 28.');
  }
  const asOf = parseLocalDate(asOfDate);
  const asOfMonth = `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, '0')}`;
  const billedMonth = asOf.getDate() >= settings.billingOpenDay
    ? addMonths(asOfMonth, 1)
    : asOfMonth;
  const dueDate = `${billedMonth}-${String(settings.dueDay).padStart(2, '0')}`;
  return {
    billedMonth,
    dueDate,
    status: asOf.getTime() <= parseLocalDate(dueDate).getTime() ? 'open' : 'due_passed'
  };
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

export function compareHouseholdLabels(left: string, right: string): number {
  const leftMatch = /^(\d{1,2})([A-I]?)$/.exec(left);
  const rightMatch = /^(\d{1,2})([A-I]?)$/.exec(right);
  if (!leftMatch || !rightMatch) {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  return Number(leftMatch[1]) - Number(rightMatch[1])
    || letterIndex(leftMatch[2]) - letterIndex(rightMatch[2]);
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

export type PaymentAllocationInput = {
  billMonth: string;
  amountSen: number;
  isOpeningArrears?: boolean;
};

export type PaymentAllocationPlanItem = {
  billMonth: string;
  amountSen: number;
  isOpeningArrears: boolean;
};

export type AllocatePaymentInput = {
  household: {
    billingStartMonth: string;
    openingArrearsMonths: number;
  };
  paidOn: string;
  monthsCount: number;
  existingAllocations: readonly PaymentAllocationInput[];
  settings: BillingSettings & { monthlyFeeSen: number };
};

export function allocatePayment(input: AllocatePaymentInput): PaymentAllocationPlanItem[] {
  if (!Number.isInteger(input.monthsCount) || input.monthsCount < 1 || input.monthsCount > 12) {
    throw new Error('Jumlah bulan harus berupa integer 1 sampai 12.');
  }
  if (!isValidMonth(input.household.billingStartMonth)) {
    throw new Error('Bulan mulai iuran harus memakai format YYYY-MM.');
  }
  if (!Number.isInteger(input.household.openingArrearsMonths) || input.household.openingArrearsMonths < 0) {
    throw new Error('Saldo awal tunggakan harus berupa jumlah bulan bulat nol atau lebih.');
  }
  if (!Number.isInteger(input.settings.monthlyFeeSen) || input.settings.monthlyFeeSen <= 0) {
    throw new Error('Iuran bulanan harus berupa integer sen positif.');
  }

  const currentBookMonth = bookMonth(input.paidOn, input.settings);
  const activeCountByMonth = new Map<string, number>();
  let activeOpeningArrearsCount = 0;
  for (const allocation of input.existingAllocations) {
    const direction = allocation.amountSen === 0 ? 0 : allocation.amountSen > 0 ? 1 : -1;
    activeCountByMonth.set(allocation.billMonth, (activeCountByMonth.get(allocation.billMonth) ?? 0) + direction);
    const isOpeningArrears = allocation.isOpeningArrears ?? allocation.billMonth < input.household.billingStartMonth;
    if (isOpeningArrears) {
      activeOpeningArrearsCount += direction;
    }
  }
  for (const [billMonth, activeCount] of activeCountByMonth) {
    if (activeCount > 1) {
      throw new Error(`Alokasi ganda untuk bulan ${billMonth}.`);
    }
  }

  const candidates: Array<{ billMonth: string; isOpeningArrears: boolean }> = [];
  const seen = new Set<string>();
  const pushIfUnpaid = (billMonth: string, isOpeningArrears: boolean) => {
    if (!seen.has(billMonth) && (activeCountByMonth.get(billMonth) ?? 0) <= 0) {
      seen.add(billMonth);
      candidates.push({ billMonth, isOpeningArrears });
    }
  };

  if (compareMonth(currentBookMonth, input.household.billingStartMonth) >= 0) {
    pushIfUnpaid(currentBookMonth, false);
  }

  if (activeOpeningArrearsCount > input.household.openingArrearsMonths) {
    throw new Error('Alokasi tunggakan lama melebihi saldo awal tunggakan.');
  }
  const openingStartIndex = Math.max(0, activeOpeningArrearsCount);
  for (let index = openingStartIndex; index < input.household.openingArrearsMonths; index += 1) {
    const offset = input.household.openingArrearsMonths - index;
    pushIfUnpaid(addMonths(input.household.billingStartMonth, -offset), true);
  }

  for (let month = input.household.billingStartMonth; compareMonth(month, currentBookMonth) < 0; month = addMonths(month, 1)) {
    pushIfUnpaid(month, false);
  }

  let futureMonth = compareMonth(currentBookMonth, input.household.billingStartMonth) < 0
    ? input.household.billingStartMonth
    : addMonths(currentBookMonth, 1);
  while (candidates.length < input.monthsCount) {
    pushIfUnpaid(futureMonth, false);
    futureMonth = addMonths(futureMonth, 1);
  }

  return candidates.slice(0, input.monthsCount).map((candidate) => ({
    billMonth: candidate.billMonth,
    amountSen: input.settings.monthlyFeeSen,
    isOpeningArrears: candidate.isOpeningArrears
  }));
}

function addMonths(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function compareMonth(left: string, right: string): number {
  return left.localeCompare(right);
}

export type ArrearsInput = {
  household: {
    billingStartMonth: string;
    openingArrearsMonths: number;
  };
  statusChanges: readonly HouseholdStatusChange[];
  asOfDate: string;
  existingAllocations: readonly PaymentAllocationInput[];
  settings: BillingSettings & { dueDay: number; monthlyFeeSen: number };
};

export type ArrearsMonth = {
  month: string;
  amountSen: number;
  isOpeningArrears: boolean;
  frozen: boolean;
};

export type ArrearsResult = {
  arrears: ArrearsMonth[];
  running: { month: string; amountSen: number } | null;
  activeArrearsMonths: number;
  totalActiveAmountSen: number;
};

export function arrearsFor(input: ArrearsInput): ArrearsResult {
  if (!isValidMonth(input.household.billingStartMonth)) {
    throw new Error('Bulan mulai iuran harus memakai format YYYY-MM.');
  }
  if (!Number.isInteger(input.household.openingArrearsMonths) || input.household.openingArrearsMonths < 0) {
    throw new Error('Saldo awal tunggakan harus berupa jumlah bulan bulat nol atau lebih.');
  }
  if (!Number.isInteger(input.settings.monthlyFeeSen) || input.settings.monthlyFeeSen <= 0) {
    throw new Error('Iuran bulanan harus berupa integer sen positif.');
  }
  if (!Number.isInteger(input.settings.billingOpenDay) || input.settings.billingOpenDay < 1 || input.settings.billingOpenDay > 28
    || !Number.isInteger(input.settings.dueDay) || input.settings.dueDay < 1 || input.settings.dueDay > 28) {
    throw new Error('Tanggal pengaturan harus berupa integer 1 sampai 28.');
  }

  const asOf = parseLocalDate(input.asOfDate);
  const asOfMonth = `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, '0')}`;
  const latestOpenedMonth = billingCycleForDate(input.asOfDate, input.settings).billedMonth;
  const seizureMonths = input.statusChanges
    .filter((change) => change.status === 'disita' && compareMonth(change.effectiveMonth, asOfMonth) <= 0)
    .map((change) => change.effectiveMonth)
    .sort();

  const activeCountByMonth = new Map<string, number>();
  let activeOpeningArrearsCount = 0;
  for (const allocation of input.existingAllocations) {
    const direction = allocation.amountSen === 0 ? 0 : allocation.amountSen > 0 ? 1 : -1;
    activeCountByMonth.set(allocation.billMonth, (activeCountByMonth.get(allocation.billMonth) ?? 0) + direction);
    const isOpeningArrears = allocation.isOpeningArrears ?? allocation.billMonth < input.household.billingStartMonth;
    if (isOpeningArrears) {
      activeOpeningArrearsCount += direction;
    }
  }
  for (const [billMonth, activeCount] of activeCountByMonth) {
    if (activeCount > 1) {
      throw new Error(`Alokasi ganda untuk bulan ${billMonth}.`);
    }
  }

  const arrears: ArrearsMonth[] = [];
  let running: { month: string; amountSen: number } | null = null;
  const outstandingOpeningMonths = Math.max(0, input.household.openingArrearsMonths - Math.max(0, activeOpeningArrearsCount));
  for (let offset = outstandingOpeningMonths; offset >= 1; offset -= 1) {
    arrears.push({
      month: addMonths(input.household.billingStartMonth, -offset),
      amountSen: input.settings.monthlyFeeSen,
      isOpeningArrears: true,
      frozen: seizureMonths.length > 0
    });
  }

  for (let month = input.household.billingStartMonth; compareMonth(month, latestOpenedMonth) <= 0; month = addMonths(month, 1)) {
    if (statusAt(input.statusChanges, month) === 'disita') {
      continue;
    }
    if ((activeCountByMonth.get(month) ?? 0) > 0) {
      continue;
    }

    const dueDate = parseLocalDate(`${month}-${String(input.settings.dueDay).padStart(2, '0')}`);
    if (asOf.getTime() <= dueDate.getTime()) {
      running = { month, amountSen: input.settings.monthlyFeeSen };
    } else {
      arrears.push({
        month,
        amountSen: input.settings.monthlyFeeSen,
        isOpeningArrears: false,
        frozen: seizureMonths.some((seizureMonth) => compareMonth(month, seizureMonth) < 0)
      });
    }
  }

  const activeArrears = arrears.filter((entry) => !entry.frozen);
  return {
    arrears,
    running,
    activeArrearsMonths: activeArrears.length,
    totalActiveAmountSen: activeArrears.reduce((total, entry) => total + entry.amountSen, 0)
  };
}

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
  if (date.getDate() >= settings.billingOpenDay) {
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

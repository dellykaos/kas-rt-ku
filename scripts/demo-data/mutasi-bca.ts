import { cashBookPeriod } from '../../src/shared/cash-ledger.js';
import { bookMonth, type BillingSettings } from '../../src/shared/domain.js';
import { demoHouseholds } from './households.js';

const demoBillingSettings: BillingSettings = {
  billingOpenDay: 25,
  bookCutoffDay: 24
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function dateOnly(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseIsoDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + days);
  return result;
}

function formatBcaDate(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function transferReference(date: Date): string {
  return `${pad2(date.getDate())}${pad2(date.getMonth() + 1)}`;
}

function monthDayReference(date: Date): string {
  return `${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}

function formatBcaAmount(amountSen: number): string {
  return `${Math.floor(amountSen / 100)}.${pad2(amountSen % 100)}`;
}

function demoTransferAmount(label: string, monthsCount: number): string {
  const household = demoHouseholds.find((row) => row.label === label);
  if (!household) {
    throw new Error(`Kavling demo untuk mutasi tidak ditemukan: ${label}.`);
  }
  return formatBcaAmount(monthsCount * 20_000_000 + household.uniqueCode * 100);
}

function transactionDates(now: Date): Date[] {
  const period = cashBookPeriod(bookMonth(now, demoBillingSettings), demoBillingSettings);
  const periodStart = parseIsoDate(period.startDate);
  const today = dateOnly(now);
  const preferredStart = addDays(today, -3);
  const start = preferredStart < periodStart ? periodStart : preferredStart;
  return [0, 1, 2, 3].map((offset) => {
    const candidate = addDays(start, offset);
    return candidate > today ? today : candidate;
  });
}

export function buildDemoMutasiCsv(now: Date): string {
  const dates = transactionDates(now);
  const pendingReference = transferReference(dates[3]);
  const amount6A = demoTransferAmount('6A', 1);
  const amount10 = demoTransferAmount('10', 3);
  const amount17B = demoTransferAmount('17B', 2);
  const rows = [
    "No. Rekening,=,'1234567890",
    'Nama,=,BENDAHARA CONTOH',
    'Mata Uang,=,IDR',
    '',
    'Tanggal,Keterangan,Cabang,Jumlah,,Saldo',
    `'${formatBcaDate(dates[0])},TRSF E-BANKING CR ${transferReference(dates[0])}/FTSCY/WS95031         ${amount6A}IURAN 6A                       BUDI SANTOSA DEMO,'0000,${amount6A},CR,1200061.00`,
    `'${formatBcaDate(dates[1])},TRSF E-BANKING CR ${transferReference(dates[1])}/FTSCY/WS95032         ${amount10}IURAN 10                       SITI AMINAH DEMO,'0000,${amount10},CR,1800161.00`,
    `'${formatBcaDate(dates[2])},TRSF E-BANKING CR ${transferReference(dates[2])}/FTSCY/WS95033         ${amount17B}IURAN 17B                      WULAN MAHARANI DEMO,'0000,${amount17B},CR,2200333.00`,
    `'${formatBcaDate(dates[2])},SWITCHING CR TRF TRANSFER PT CONTOH SEJAHTERA,'0998,5000000.00,CR,7200333.00`,
    `'${formatBcaDate(dates[3])},TRANSAKSI DEBIT TGL: ${monthDayReference(dates[3])}         QR  914           00000.00WARUNG CONTOH,'0000,75500.00,DB,7124833.00`,
    `'${formatBcaDate(dates[3])},BIAYA ADM ,'0998,15000.00,DB,7109833.00`,
    `'PEND,TRSF E-BANKING CR ${pendingReference}/FTSCY/WS95035         200010.00                               ANDI WIJAYA DEMO,'0000,200010.00,CR,7309843.00`,
    'Saldo Awal,=,1000000.00',
    'Kredit,=,6400343.00',
    'Debet,=,90500.00',
    'Saldo Akhir,=,7309843.00'
  ];
  return `${rows.join('\n')}\n`;
}

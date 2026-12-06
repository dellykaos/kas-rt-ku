import { formatRupiah } from './domain.js';

const monthNamesLong = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
] as const;

const monthNamesShort = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
] as const;

export function normalizeWaPhone(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits.length >= 9 ? digits : null;
}

export function reminderMessage(input: {
  headName: string;
  label: string;
  arrears: { month: string; amountSen: number }[];
  running: { month: string; amountSen: number } | null;
  dueDate: string;
  bcaAccountNo: string;
  bcaAccountName: string;
  uniqueCode: number;
  template: string;
  cycleStatus: 'open' | 'due_passed';
}): string {
  const totalSen = input.arrears.reduce((total, entry) => total + entry.amountSen, 0)
    + (input.running?.amountSen ?? 0);
  const transferSen = totalSen + input.uniqueCode * 100;
  const details: string[] = [];

  if (input.arrears.length > 0) {
    details.push([
      'Tunggakan:',
      ...input.arrears.map((entry) => `- iuran ${formatMonthLong(entry.month)} sebesar ${formatRupiah(entry.amountSen)}`)
    ].join('\n'));
  }
  if (input.running) {
    const runningLine = `iuran ${formatMonthLong(input.running.month)} ${formatRupiah(input.running.amountSen)}, jatuh tempo ${formatDateShort(input.dueDate)}`;
    details.push(input.arrears.length > 0 ? `Tagihan berjalan: ${runningLine}` : runningLine);
  }

  const replacements: Record<string, string> = {
    nama: input.headName,
    kavling: input.label,
    rincian: details.join('\n\n'),
    total: formatRupiah(totalSen),
    nominal_transfer: formatRupiah(transferSen),
    rekening: input.bcaAccountNo || '(rekening belum diisi di Pengaturan)',
    atas_nama: input.bcaAccountName,
    jatuh_tempo: formatDateShort(input.dueDate),
    batas_transfer: input.cycleStatus === 'open'
      ? `paling lambat ${formatDateShort(input.dueDate)}`
      : 'untuk melunasi tunggakan'
  };

  let rendered = input.template;
  for (const [key, value] of Object.entries(replacements)) {
    rendered = rendered.split(`{${key}}`).join(value);
  }
  return rendered;
}

export function receiptMessage(input: {
  headName: string;
  billMonths: string[];
  amountSen: number;
}): string {
  const months = [...input.billMonths].sort().map(formatMonthLong).join(', ');
  return [
    `Assalamu'alaikum Bapak/Ibu ${input.headName},`,
    '',
    `Pembayaran iuran untuk ${months} sebesar ${formatRupiah(input.amountSen)} sudah tercatat. Terima kasih.`
  ].join('\n');
}

export function waUrl(phone: string | null, message: string): string | null {
  const normalized = normalizeWaPhone(phone);
  return normalized ? `https://wa.me/${normalized}?text=${encodeURIComponent(message)}` : null;
}

function formatMonthLong(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return `${monthNamesLong[monthNumber - 1]} ${year}`;
}

function formatDateShort(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${monthNamesShort[month - 1]} ${year}`;
}

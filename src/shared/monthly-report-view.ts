import { formatRupiah } from './domain.js';
import type { ReportReadyForRole } from './monthly-report-projection.js';

export function formatReportMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

export function formatReportDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day));
}

export function monthlyReportWhatsappSummary(report: ReportReadyForRole): string {
  const paymentCorrectionTotalSen = report.bca.receipts.paymentCorrections
    .reduce((total, row) => total + row.amountSen, 0);
  const otherIncomeTotalSen = report.bca.receipts.otherIncome
    .reduce((total, row) => total + row.amountSen, 0);

  const expenseLines = report.bca.expenses.byCategory.length === 0
    ? ['Tidak ada pengeluaran: Rp0']
    : report.bca.expenses.byCategory.map((category) => `${category.categoryName}: ${formatRupiah(category.totalSen)}`);

  return [
    `Laporan Kas Bulanan ${formatReportMonth(report.month)}`,
    `Periode: ${formatReportDate(report.period.startDate)}–${formatReportDate(report.period.endDate)}`,
    '',
    '2. Saldo awal',
    ...report.openingBalances.accounts.map((account) => `${account.label}: ${formatRupiah(account.amountSen)}`),
    `Total saldo awal: ${formatRupiah(report.openingBalances.totalSen)}`,
    '',
    '3. Penerimaan rekening',
    `Iuran warga: ${formatRupiah(report.bca.receipts.duesSen)}`,
    `Penambahan iuran: ${formatRupiah(report.bca.receipts.additionalDuesSen)}`,
    `Kode unik transfer: ${formatRupiah(report.bca.receipts.uniqueCodeSen)}`,
    `Pemasukan lain: ${formatRupiah(otherIncomeTotalSen)}`,
    `Koreksi pembayaran: ${formatRupiah(paymentCorrectionTotalSen)}`,
    `Total penerimaan rekening: ${formatRupiah(report.bca.receipts.totalSen)}`,
    '',
    '4. Pengeluaran rekening',
    ...expenseLines,
    `Total pengeluaran rekening: ${formatRupiah(report.bca.expenses.totalSen)}`,
    '',
    '7. Saldo akhir',
    ...report.closingBalances.accounts.map((account) => `${account.label}: ${formatRupiah(account.amountSen)}`),
    `Sisa saldo: ${formatRupiah(report.closingBalances.totalSen)}`
  ].join('\n');
}

type CsvValue = string | number;
type CsvRow = CsvValue[];

export function monthlyReportToCsv(report: ReportReadyForRole): string {
  const rows: CsvRow[] = [];
  const push = (...values: CsvValue[]) => rows.push(values);
  const blank = () => rows.push([]);

  push('Laporan Kas Bulanan');
  push('Bulan', formatReportMonth(report.month));
  push('Periode', `${formatReportDate(report.period.startDate)} s.d. ${formatReportDate(report.period.endDate)}`);
  blank();

  push('Bagian 2 - Saldo awal');
  push('Akun', 'Nominal (sen)');
  for (const account of report.openingBalances.accounts) {
    push(account.label, account.amountSen);
  }
  push('Total', report.openingBalances.totalSen);
  blank();

  push('Bagian 3 - Penerimaan rekening');
  push('Tanggal', 'Jenis', 'Keterangan', 'Nominal (sen)');
  push('', 'Iuran warga', '', report.bca.receipts.duesSen);
  push('', 'Penambahan iuran', '', report.bca.receipts.additionalDuesSen);
  push('', 'Kode unik transfer', '', report.bca.receipts.uniqueCodeSen);
  for (const correction of report.bca.receipts.paymentCorrections) {
    push(correction.paidOn, correction.label, 'paymentId' in correction ? `Payment #${correction.paymentId}` : '', correction.amountSen);
  }
  for (const income of report.bca.receipts.otherIncome) {
    push(income.txDate, income.label, 'description' in income ? income.description : '', income.amountSen);
  }
  push('', 'Total', '', report.bca.receipts.totalSen);
  blank();

  push('Bagian 4 - Pengeluaran rekening');
  push('Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal (sen)');
  for (const category of report.bca.expenses.byCategory) {
    for (const item of category.items) {
      push(item.txDate, item.label, category.categoryName, 'description' in item ? item.description : '', item.amountSen);
    }
    push('', '', `${category.categoryName} - subtotal`, '', category.totalSen);
  }
  push('', '', 'Total', '', report.bca.expenses.totalSen);
  blank();

  push('Bagian 5 - Penerimaan dan pengeluaran Cash');
  push('Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal (sen)');
  push('', 'Iuran warga', '', '', report.cash.receipts.duesSen);
  push('', 'Penambahan iuran', '', '', report.cash.receipts.additionalDuesSen);
  push('', 'Kode unik transfer', '', '', report.cash.receipts.uniqueCodeSen);
  for (const correction of report.cash.receipts.paymentCorrections) {
    push(correction.paidOn, correction.label, '', 'paymentId' in correction ? `Payment #${correction.paymentId}` : '', correction.amountSen);
  }
  for (const income of report.cash.receipts.otherIncome) {
    push(income.txDate, income.label, '', 'description' in income ? income.description : '', income.amountSen);
  }
  for (const category of report.cash.expenses.byCategory) {
    for (const item of category.items) {
      push(item.txDate, item.label, category.categoryName, 'description' in item ? item.description : '', item.amountSen);
    }
  }
  push('', 'Total penerimaan Cash', '', '', report.cash.receipts.totalSen);
  push('', 'Total pengeluaran Cash', '', '', report.cash.expenses.totalSen);
  blank();

  push('Bagian 6 - Pindah dana');
  push('Tanggal', 'Jenis', 'Dari', 'Ke', 'Keterangan', 'Nominal (sen)');
  for (const transfer of report.transfers) {
    push(transfer.txDate, 'label' in transfer ? transfer.label : (transfer.entryKind === 'reversal' ? 'Koreksi transfer' : 'Pindah dana'), transfer.fromLabel, transfer.toLabel, 'description' in transfer ? transfer.description : '', transfer.amountSen);
  }
  blank();

  push('Bagian 7 - Saldo akhir');
  push('Akun', 'Nominal (sen)');
  for (const account of report.closingBalances.accounts) {
    push(account.label, account.amountSen);
  }
  push('Sisa saldo', report.closingBalances.totalSen);
  blank();

  push('Bagian 8 - Tanda tangan');
  push('Tempat', report.signature.place);
  push('Tanggal cetak', report.signature.date);
  if ('treasurerName' in report.signature) {
    push('Bendahara', report.signature.treasurerName);
    push('Wakil Bendahara', report.signature.deputyName);
  }
  blank();

  push('Bagian 9 - Detail pengeluaran');
  push('Tanggal', 'Jenis', 'Akun', 'Kategori', 'Keterangan', 'Nominal (sen)');
  for (const expense of report.expenseDetails) {
    push(expense.txDate, expense.label, expense.accountLabel, 'categoryName' in expense ? expense.categoryName : expense.label, 'description' in expense ? expense.description : '', expense.amountSen);
  }
  blank();

  push('Bagian 10 - Status iuran per kavling');
  push('Kavling', 'Status', 'Sisa tunggakan (bulan)', 'Tunggakan aktif (sen)');
  for (const household of report.householdStatuses) {
    push(household.label, household.status, household.remainingArrearsMonths, household.totalActiveArrearsAmountSen);
  }
  blank();

  push('Cek silang');
  push('Saldo awal total', report.crossCheck.openingTotalSen);
  push('Penerimaan signed', report.crossCheck.signedIncomeSen);
  push('Pengeluaran signed', report.crossCheck.signedExpenseSen);
  push('Saldo akhir dihitung', report.crossCheck.expectedClosingTotalSen);
  push('Saldo akhir akun', report.crossCheck.accountClosingTotalSen);

  return `\ufeff${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function csvCell(value: CsvValue): string {
  if (typeof value === 'number') {
    return String(value);
  }
  const safeValue = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safeValue)) {
    return `"${safeValue.replace(/"/g, '""')}"`;
  }
  return safeValue;
}

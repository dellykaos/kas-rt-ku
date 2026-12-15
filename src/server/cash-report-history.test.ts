import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ParsedXlsxCell, ParsedXlsxSheet, ParsedXlsxWorkbook } from './import-history.js';
import { parseXlsxWorkbookFile } from './import-history-parser.js';
import categoryManifestJson from './cash-report-category-mapping.json';
import {
  analyzeCashReportHistory,
  bookPeriodForMonth,
  cashReportHistoryParserLimits,
  type CashReportCategoryManifest
} from './cash-report-history.js';

const manifest = categoryManifestJson as CashReportCategoryManifest;

type TxInput = {
  description: string;
  amountSen: number;
  row?: number;
};

type CanonicalOptions = {
  openingBcaSen?: number;
  openingCashSen?: number;
  incomeBca?: TxInput[];
  expenseBca?: TxInput[];
  incomeCash?: TxInput[];
  expenseCash?: TxInput[];
  detail?: TxInput[];
  expenseBcaFormula?: string;
  missingCachedFormula?: boolean;
};

function cell(row: number, column: number, value: string | number, formula: string | null = null, missingCachedFormula = false): ParsedXlsxCell {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let remaining = column;
  let refColumn = '';
  while (remaining > 0) {
    const mod = (remaining - 1) % 26;
    refColumn = letters[mod] + refColumn;
    remaining = Math.floor((remaining - 1) / 26);
  }
  const stringValue = String(value);
  return {
    ref: `${refColumn}${row}`,
    row,
    column,
    type: typeof value === 'number' ? 'n' : 's',
    value: missingCachedFormula ? null : stringValue,
    formula,
    styleIndex: null,
    nonDefaultFill: false
  };
}

function sen(value: number): string {
  return (value / 100).toString();
}

function sum(inputs: readonly TxInput[]): number {
  return inputs.reduce((total, input) => total + input.amountSen, 0);
}

function transactionCells(startRow: number, inputs: readonly TxInput[], amountFormulaRows?: number[]): ParsedXlsxCell[] {
  return inputs.flatMap((input, index) => {
    const row = input.row ?? startRow + index;
    return [
      cell(row, 4, input.description),
      cell(row, 6, sen(input.amountSen), amountFormulaRows?.includes(row) ? `F${row}` : null)
    ];
  });
}

function canonicalSheet(name: string, index: number, options: CanonicalOptions = {}): ParsedXlsxSheet {
  const openingBcaSen = options.openingBcaSen ?? 100000000;
  const openingCashSen = options.openingCashSen ?? 50000000;
  const incomeBca = options.incomeBca ?? [
    { description: '3/1 Iuran warga fiktif', amountSen: 45000000 }
  ];
  const expenseBca = options.expenseBca ?? [
    { description: '5/1 Gaji security fiktif', amountSen: 20000000 },
    { description: '6/1 Token listrik fiktif', amountSen: 5000000 },
    { description: '7/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }
  ];
  const incomeCash = options.incomeCash ?? [
    { description: '8/1 Penerimaan cash fiktif', amountSen: 5000000 },
    { description: '9/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }
  ];
  const expenseCash = options.expenseCash ?? [
    { description: '10/1 Biaya kebersihan fiktif', amountSen: 5000000 }
  ];
  const detail = options.detail ?? [
    { description: 'Gaji security fiktif', amountSen: 20000000 },
    { description: 'Token listrik fiktif', amountSen: 5000000 },
    { description: 'Biaya kebersihan fiktif', amountSen: 5000000 }
  ];

  const cells: ParsedXlsxCell[] = [
    cell(5, 3, 'SALDO AWAL PERIODE'),
    cell(6, 4, 'AKUN'),
    cell(6, 6, 'SALDO'),
    cell(7, 4, 'REKENING BCA'),
    cell(7, 6, sen(openingBcaSen)),
    cell(8, 4, 'CASH'),
    cell(8, 6, sen(openingCashSen)),
    cell(9, 3, 'TOTAL SALDO AWAL PERIODE'),
    cell(9, 6, sen(openingBcaSen + openingCashSen), 'SUM(F7:F8)')
  ];

  let row = 11;
  cells.push(cell(row, 3, 'PENERIMAAN REKENING'));
  row += 2;
  const incomeBcaStart = row;
  cells.push(...transactionCells(row, incomeBca));
  row += Math.max(incomeBca.length, 1) + 1;
  const incomeBcaEnd = incomeBcaStart + incomeBca.length - 1;
  const incomeBcaTotalRow = row;
  cells.push(cell(row, 3, 'TOTAL PENERIMAAN REKENING'));
  cells.push(cell(row, 6, sen(sum(incomeBca)), `SUM(F${incomeBcaStart}:F${incomeBcaEnd})`));

  row += 2;
  cells.push(cell(row, 3, 'PENGELUARAN REKENING'));
  row += 2;
  const expenseBcaStart = row;
  cells.push(...transactionCells(row, expenseBca));
  row += Math.max(expenseBca.length, 1) + 1;
  const expenseBcaEnd = expenseBcaStart + expenseBca.length - 1;
  const expenseBcaTotalRow = row;
  cells.push(cell(row, 3, 'TOTAL PENGELUARAN REKENING'));
  cells.push(cell(row, 6, sen(sum(expenseBca)), options.expenseBcaFormula ?? `SUM(F${expenseBcaStart}:F${expenseBcaEnd})`, options.missingCachedFormula ?? false));

  row += 2;
  cells.push(cell(row, 3, 'PENERIMAAN CASH'));
  row += 2;
  const incomeCashStart = row;
  cells.push(...transactionCells(row, incomeCash));
  row += Math.max(incomeCash.length, 1) + 1;
  const incomeCashEnd = incomeCashStart + incomeCash.length - 1;
  cells.push(cell(row, 3, 'TOTAL PENERIMAAN CASH'));
  cells.push(cell(row, 6, sen(sum(incomeCash)), `SUM(F${incomeCashStart}:F${incomeCashEnd})`));

  row += 2;
  cells.push(cell(row, 3, 'PENGELUARAN CASH'));
  row += 2;
  const expenseCashStart = row;
  cells.push(...transactionCells(row, expenseCash));
  row += Math.max(expenseCash.length, 1) + 1;
  const expenseCashEnd = expenseCashStart + expenseCash.length - 1;
  cells.push(cell(row, 3, 'TOTAL PENGELUARAN CASH'));
  cells.push(cell(row, 6, sen(sum(expenseCash)), `SUM(F${expenseCashStart}:F${expenseCashEnd})`));

  const closingBcaSen = openingBcaSen + sum(incomeBca) - sum(expenseBca);
  const closingCashSen = openingCashSen + sum(incomeCash) - sum(expenseCash);
  row += 2;
  cells.push(cell(row, 3, 'SALDO AKHIR PERIODE'));
  cells.push(cell(row + 1, 4, 'AKUN'));
  cells.push(cell(row + 1, 6, 'SALDO'));
  row += 2;
  cells.push(cell(row, 4, 'REKENING BCA'));
  cells.push(cell(row, 6, sen(closingBcaSen), `F7+F${incomeBcaTotalRow}-F${expenseBcaTotalRow}`));
  row += 1;
  cells.push(cell(row, 4, 'CASH'));
  cells.push(cell(row, 6, sen(closingCashSen), 'F8+F1-F2'));
  row += 1;
  cells.push(cell(row, 3, 'SISA SALDO'));
  cells.push(cell(row, 6, sen(closingBcaSen + closingCashSen), `F${row - 2}+F${row - 1}`));

  row += 4;
  cells.push(cell(row, 3, 'DETAIL PENGELUARAN'));
  row += 2;
  const detailStart = row;
  detail.forEach((input, index) => {
    const detailRow = row + index;
    cells.push(cell(detailRow, 4, `1/1`));
    cells.push(cell(detailRow, 5, input.description));
    cells.push(cell(detailRow, 6, sen(input.amountSen)));
  });
  row += detail.length + 1;
  cells.push(cell(row, 3, 'TOTAL PENGELUARAN'));
  cells.push(cell(row, 6, sen(sum(detail)), `SUM(F${detailStart}:F${row - 2})`));

  return { index, name, cells };
}

type LegacyOptions = {
  openingSen?: number;
  income?: TxInput[];
  expense?: TxInput[];
  missingCachedFormula?: boolean;
};

function legacySheet(name: string, index: number, options: LegacyOptions = {}): ParsedXlsxSheet {
  const openingSen = options.openingSen ?? 80000000;
  const income = options.income ?? [{ description: '5/5 Iuran warga fiktif', amountSen: 30000000 }];
  const expense = options.expense ?? [{ description: '8/5 Gaji security fiktif', amountSen: 20000000 }];
  const closingSen = openingSen + sum(income) - sum(expense);
  const cells: ParsedXlsxCell[] = [
    cell(5, 3, 'PEMASUKAN'),
    cell(7, 4, 'SISA SALDO BULAN LALU'),
    cell(7, 6, sen(openingSen)),
    ...transactionCells(8, income)
  ];
  const incomeEnd = 7 + income.length;
  const incomeTotalRow = incomeEnd + 1;
  cells.push(cell(incomeTotalRow, 3, 'TOTAL PEMASUKAN'));
  cells.push(cell(incomeTotalRow, 6, sen(openingSen + sum(income)), `SUM(F7:F${incomeEnd})`, options.missingCachedFormula ?? false));
  const expenseHeaderRow = incomeTotalRow + 2;
  cells.push(cell(expenseHeaderRow, 3, 'PENGELUARAN'));
  const expenseStart = expenseHeaderRow + 2;
  cells.push(...transactionCells(expenseStart, expense));
  const expenseTotalRow = expenseStart + expense.length + 1;
  cells.push(cell(expenseTotalRow, 3, 'TOTAL PENGELUARAN'));
  cells.push(cell(expenseTotalRow, 6, sen(sum(expense)), `SUM(F${expenseStart}:F${expenseTotalRow - 1})`));
  cells.push(cell(expenseTotalRow + 1, 3, 'TOTAL SALDO AKHIR MEI 2024'));
  cells.push(cell(expenseTotalRow + 1, 6, sen(closingSen), `F${incomeTotalRow}-F${expenseTotalRow}`));
  return { index, name, cells };
}

function workbook(sheets: readonly ParsedXlsxSheet[], path = 'synthetic.xlsx', sha256 = 'hash-synthetic'): ParsedXlsxWorkbook {
  return { path, sha256, sheets };
}

function period(result: ReturnType<typeof analyzeCashReportHistory>, key: string) {
  const found = result.periods.find((entry) => entry.period === key);
  expect(found, `period ${key}`).toBeDefined();
  return found!;
}

describe('normalisasi dry-run laporan kas historis', () => {
  it('menghitung periode buku 25-24 dengan cutoff 24', () => {
    expect(bookPeriodForMonth('2026-01', 24)).toEqual({ start: '2025-12-25', end: '2026-01-24' });
    expect(bookPeriodForMonth('2024-05', 24)).toEqual({ start: '2024-04-25', end: '2024-05-24' });
  });

  it('menormalkan layout canonical, exact sen, kategori, transfer pair, dan rekonsiliasi balanced', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1)]), year: 2026 }],
      categoryManifest: manifest
    });
    const jan = period(result, '2026-01');
    expect(jan.layout).toBe('canonical_split');
    expect(jan.verdict).toBe('review');
    expect(jan.flags.some((flag) => flag.code === 'other_category_review_required')).toBe(true);
    expect(jan.openingBalances).toEqual({ bca: 100000000, cash: 50000000 });
    expect(jan.closingBalances).toEqual({ bca: 115000000, cash: 55000000 });
    expect(jan.workbookTotals).toMatchObject({ incomeBca: 45000000, expenseBca: 30000000, incomeCash: 10000000, expenseCash: 5000000 });
    expect(jan.reconciliation.bca).toMatchObject({ differenceSen: 0, status: 'pass' });
    expect(jan.reconciliation.cash).toMatchObject({ differenceSen: 0, status: 'pass' });
    expect(jan.transferPairCount).toBe(1);
    expect(result.categoryCounts.security).toBe(1);
    expect(result.categoryCounts.electricity).toBe(1);
    expect(result.counts.candidate).toBeGreaterThan(0);
    expect(result.counts.conflict).toBe(1);
  });

  it('mengikuti priority manifest sehingga iuran RW tidak tertelan keyword biaya transfer', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Iuran RW biaya transfer fiktif', amountSen: 20000000 }]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(result.rows.find((entry) => entry.section === 'expense_bca')?.sourceCategoryKey).toBe('rw_rt_fee');
  });

  it('menolak endpoint range formula di luar batas row parser sebelum ekspansi', () => {
    const startedAt = performance.now();
    expect(() => analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBcaFormula: 'SUM(F22:F999999999)'
      })]), year: 2026 }],
      categoryManifest: manifest
    })).toThrow(/range formula|batas row/i);
    expect(performance.now() - startedAt).toBeLessThan(250);
  });

  it('menolak noise floating point dan nominal lebih dari dua desimal', () => {
    const sheet = canonicalSheet('Januari', 1, {
      expenseBca: [{ description: '5/1 Gaji security fiktif', amountSen: 20000000 }]
    });
    const expenseRow = sheet.cells.find((entry) => entry.value === '5/1 Gaji security fiktif')!.row;
    const amount = sheet.cells.find((entry) => entry.row === expenseRow && entry.column === 6);
    expect(amount).toBeDefined();
    amount!.value = '200000.001';
    expect(() => analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2026 }],
      categoryManifest: manifest
    })).toThrow(/dua desimal|floating/i);
  });

  it('membaca scientific notation XML sebagai decimal exact dan menolak noise exponent', () => {
    const sheet = canonicalSheet('Januari', 1);
    const opening = sheet.cells.find((entry) => entry.row === 7 && entry.column === 6)!;
    opening.value = '1.000000e+6';
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(period(result, '2026-01').openingBalances.bca).toBe(100000000);
    opening.value = '1.000000000000001e+6';
    expect(() => analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2026 }],
      categoryManifest: manifest
    })).toThrow(/dua desimal|floating/i);
  });

  it('menandai tanggal di luar periode sheet sebagai conflict tanpa memindahkan periode', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        incomeBca: [{ description: '25/1 Iuran warga fiktif', amountSen: 40000000 }]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const row = result.rows.find((entry) => entry.period === '2026-01' && entry.section === 'income_bca')!;
    expect(row.period).toBe('2026-01');
    expect(row.transactionDate).toBe('2026-01-25');
    expect(row.dateInPeriod).toBe(false);
    expect(row.disposition).toBe('conflict');
    expect(period(result, '2026-01').verdict).toBe('review');
  });

  it('menjadikan nonzero row di luar range total formula sebagai blocking conflict', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBcaFormula: 'SUM(F22:F22)'
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const jan = period(result, '2026-01');
    expect(jan.flags.some((flag) => flag.code === 'total_formula_gap' && flag.severity === 'blocking')).toBe(true);
    expect(jan.verdict).toBe('blocked');
  });

  it('menormalkan legacy_combined pada level total gabungan', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([legacySheet('Mei', 1)]), year: 2024 }],
      categoryManifest: manifest
    });
    const mei = period(result, '2024-05');
    expect(mei.layout).toBe('legacy_combined');
    expect(mei.openingBalances.legacy_combined).toBe(80000000);
    expect(mei.workbookTotals.incomeCombined).toBe(30000000);
    expect(mei.workbookTotals.expenseCombined).toBe(20000000);
    expect(mei.closingBalances.legacy_combined).toBe(90000000);
    expect(mei.reconciliation.legacy_combined).toMatchObject({ status: 'pass', differenceSen: 0 });
  });

  it('menerima alias struktural penerimaan pada layout legacy Juni', () => {
    const sheet = legacySheet('Juni', 1);
    for (const entry of sheet.cells) {
      if (entry.value === 'PEMASUKAN') entry.value = 'PENERIMAAN';
      if (entry.value === 'TOTAL PEMASUKAN') entry.value = 'TOTAL PENERIMAAN';
    }
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2024 }],
      categoryManifest: manifest
    });
    expect(period(result, '2024-06').layout).toBe('legacy_combined');
    expect(period(result, '2024-06').reconciliation.legacy_combined).toMatchObject({ status: 'pass' });
  });

  it('menjaga placeholder legacy transfer-like bernominal kosong sebagai rejected, bukan conflict ambiguous', () => {
    const sheet = legacySheet('Juni', 1, {
      income: [{ description: '5/5 Pemindahan uang fiktif', amountSen: 1000000 }]
    });
    const transferCell = sheet.cells.find((entry) => entry.value === '5/5 Pemindahan uang fiktif')!;
    const amount = sheet.cells.find((entry) => entry.row === transferCell.row && entry.column === 6)!;
    amount.value = '';
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2024 }],
      categoryManifest: manifest
    });
    const row = result.rows.find((entry) => entry.provenance.row === transferCell.row)!;
    expect(row.amountSen).toBeNull();
    expect(row.disposition).toBe('rejected');
    expect(row.rejectionReason).toBe('missing_amount');
    expect(row.flags.some((flag) => flag.code === 'legacy_transfer_ambiguous')).toBe(false);
    expect(result.counts.ambiguousTransferRows).toBe(0);
  });

  it('menghitung placeholder legacy bernominal kosong sebagai source row rejected tanpa mengubah nominal atau rekonsiliasi', () => {
    const baseline = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([legacySheet('Mei', 1)]), year: 2024 }],
      categoryManifest: manifest
    });
    const sheet = legacySheet('Mei', 1);
    const expenseTotalRow = sheet.cells.find((entry) => entry.value === 'TOTAL PENGELUARAN')!.row;
    (sheet.cells as ParsedXlsxCell[]).push(cell(expenseTotalRow - 1, 4, 'Placeholder legacy fiktif'));
    const withPlaceholder = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2024 }],
      categoryManifest: manifest
    });
    expect(withPlaceholder.counts.sourceRows).toBe(baseline.counts.sourceRows + 1);
    expect(withPlaceholder.counts.missingAmountRows).toBe(baseline.counts.missingAmountRows + 1);
    expect(withPlaceholder.counts.rejected).toBe(baseline.counts.rejected + 1);
    expect(withPlaceholder.counts.nonzeroRows).toBe(baseline.counts.nonzeroRows);
    expect(withPlaceholder.categoryCounts).toEqual(baseline.categoryCounts);
    expect(period(withPlaceholder, '2024-05').workbookTotals).toEqual(period(baseline, '2024-05').workbookTotals);
    expect(period(withPlaceholder, '2024-05').reconciliation.legacy_combined).toEqual(period(baseline, '2024-05').reconciliation.legacy_combined);
  });

  it('memeriksa chain canonical-canonical dan legacy gabungan ke split BCA+Cash', () => {
    const jan = canonicalSheet('Januari', 1);
    const feb = canonicalSheet('Februari', 2, { openingBcaSen: 115000000, openingCashSen: 55000000 });
    const splitResult = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([jan, feb], 'chain.xlsx', 'hash-chain'), year: 2026 }],
      categoryManifest: manifest
    });
    expect(splitResult.chainChecks.find((entry) => entry.fromPeriod === '2026-01' && entry.toPeriod === '2026-02')).toMatchObject({ status: 'pass', scope: 'per_account' });

    const legacy = legacySheet('Juni', 1);
    const july = canonicalSheet('Juli', 2);
    const transition = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([legacy, july], 'transition.xlsx', 'hash-transition'), year: 2024 }],
      categoryManifest: manifest
    });
    const check = transition.chainChecks.find((entry) => entry.fromPeriod === '2024-06' && entry.toPeriod === '2024-07');
    expect(check).toMatchObject({ scope: 'combined_to_split', status: 'fail' });
    expect(period(transition, '2024-07').verdict).toBe('blocked');
  });

  it('mengklasifikasi duplicate lintas sheet/file secara deterministic', () => {
    const first = canonicalSheet('Januari', 1);
    const second = canonicalSheet('Januari', 1);
    const result = analyzeCashReportHistory({
      workbooks: [
        { workbook: workbook([first], 'a.xlsx', 'hash-a'), year: 2026 },
        { workbook: workbook([second], 'b.xlsx', 'hash-b'), year: 2026 }
      ],
      categoryManifest: manifest
    });
    expect(result.counts.duplicate).toBeGreaterThan(0);
    expect(result.rows.filter((entry) => entry.disposition === 'duplicate').every((entry) => entry.provenance.workbookSha256 === 'hash-b')).toBe(true);
  });

  it('menahan transfer unmatched dan ambiguous tanpa auto-pair', () => {
    const unmatched = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }],
        incomeCash: []
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const unmatchedTransfer = unmatched.rows.find((entry) => entry.isInternalTransfer && entry.section === 'expense_bca')!;
    expect(unmatchedTransfer.transferPairStatus).toBe('unmatched');
    expect(unmatchedTransfer.flags.some((flag) => flag.code === 'transfer_unmatched' && flag.severity === 'hold')).toBe(true);
    expect(period(unmatched, '2026-01').verdict).toBe('review');

    const ambiguous = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }],
        incomeCash: [
          { description: '6/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 },
          { description: '7/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }
        ]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(ambiguous.rows.filter((entry) => entry.isInternalTransfer && entry.transferPairStatus === 'paired').length).toBe(2);
    expect(ambiguous.rows.filter((entry) => entry.isInternalTransfer && entry.transferPairStatus === 'unmatched').length).toBe(1);
    expect(period(ambiguous, '2026-01').unmatchedTransferCount).toBe(1);
  });

  it('membaca tarik cash sebagai arah penarikan BCA ke cash dan menghitung ambiguous rows', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [
          { description: '5/1 Tarik cash fiktif', amountSen: 5000000 },
          { description: '6/1 Pemindahan fiktif', amountSen: 7000000 }
        ],
        incomeCash: [{ description: '7/1 Tarik cash fiktif', amountSen: 5000000 }]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(result.rows.filter((entry) => entry.isInternalTransfer && entry.transferPairStatus === 'paired').length).toBe(2);
    expect(result.counts.ambiguousTransferRows).toBe(1);
    expect(period(result, '2026-01').ambiguousTransferCount).toBe(1);
  });

  it('tidak menghitung transfer bernominal kosong sebagai kandidat unmatched', () => {
    const sheet = canonicalSheet('Januari', 1, {
      expenseBca: [],
      incomeCash: [{ description: '7/1 Tarik tunai untuk cash fiktif', amountSen: 5000000 }]
    });
    const transfer = sheet.cells.find((entry) => entry.value === '7/1 Tarik tunai untuk cash fiktif')!;
    const amount = sheet.cells.find((entry) => entry.row === transfer.row && entry.column === 6)!;
    amount.value = '';
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(result.counts.internalTransferRows).toBe(0);
    expect(result.counts.unmatchedTransferRows).toBe(0);
    expect(period(result, '2026-01').unmatchedTransferCount).toBe(0);
  });

  it('tidak menebak alias ke kas sebagai akun cash tanpa arah eksplisit sesuai kontrak', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Pemindahan ke kas fiktif', amountSen: 5000000 }],
        incomeCash: []
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const row = result.rows.find((entry) => entry.section === 'expense_bca')!;
    expect(row.isInternalTransfer).toBe(false);
    expect(row.flags.some((flag) => flag.code === 'transfer_direction_ambiguous')).toBe(true);
  });

  it('mewajibkan keyword gerakan transfer selain frasa arah cash/rekening', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Pengeluaran ke cash fiktif', amountSen: 5000000 }],
        incomeCash: []
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const row = result.rows.find((entry) => entry.section === 'expense_bca')!;
    expect(row.isInternalTransfer).toBe(false);
    expect(row.transferLike).toBe(false);
  });

  it('tidak mengaktifkan keyword transfer generik di luar arah eksplisit kontrak', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Ambil uang fiktif', amountSen: 5000000 }],
        expenseCash: [{ description: '6/1 Setor tunai fiktif', amountSen: 3000000 }]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const genericRows = result.rows.filter((entry) => entry.normalizedDescription.includes('ambil uang') || entry.normalizedDescription.includes('setor tunai'));
    expect(genericRows).toHaveLength(2);
    expect(genericRows.every((entry) => !entry.isInternalTransfer)).toBe(true);
    expect(genericRows.find((entry) => entry.normalizedDescription.includes('ambil uang'))?.transferLike).toBe(false);
    expect(genericRows.find((entry) => entry.normalizedDescription.includes('setor tunai'))?.flags.some((flag) => flag.code === 'transfer_direction_ambiguous')).toBe(true);
  });

  it('menjadikan keyword transfer tanpa arah jelas sebagai conflict, bukan tebakan internal', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [{ description: '5/1 Pemindahan fiktif', amountSen: 5000000 }]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const row = result.rows.find((entry) => entry.section === 'expense_bca')!;
    expect(row.isInternalTransfer).toBe(false);
    expect(row.transferLike).toBe(true);
    expect(row.disposition).toBe('conflict');
    expect(row.flags.some((flag) => flag.code === 'transfer_direction_ambiguous')).toBe(true);
  });

  it('memasangkan banyak kandidat exact dengan jumlah sisi sama secara deterministic', () => {
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, {
        expenseBca: [
          { description: '5/1 Pemindahan ke cash fiktif', amountSen: 5000000 },
          { description: '6/1 Pemindahan ke cash fiktif', amountSen: 5000000 }
        ],
        incomeCash: [
          { description: '7/1 Pemindahan dari rekening fiktif', amountSen: 5000000 },
          { description: '8/1 Pemindahan dari rekening fiktif', amountSen: 5000000 }
        ]
      })]), year: 2026 }],
      categoryManifest: manifest
    });
    const transferRows = result.rows.filter((entry) => entry.isInternalTransfer);
    expect(transferRows).toHaveLength(4);
    expect(transferRows.every((entry) => entry.transferPairStatus === 'paired')).toBe(true);
    expect(new Set(transferRows.map((entry) => entry.transferPairId)).size).toBe(2);
  });

  it('menghitung zero/missing row sebagai rejected dan menjaga klasifikasi mutually exclusive', () => {
    const sheet = canonicalSheet('Januari', 1, {
      expenseBca: [
        { description: '5/1 Gaji security fiktif', amountSen: 20000000 },
        { description: '6/1 Token listrik fiktif', amountSen: 0 }
      ]
    });
    const expenseTotalRow = sheet.cells.find((entry) => entry.value === 'TOTAL PENGELUARAN REKENING')!.row;
    (sheet.cells as ParsedXlsxCell[]).push(cell(expenseTotalRow - 1, 4, '7/1 Biaya kebersihan fiktif'));
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([sheet]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(result.rows.filter((entry) => entry.disposition === 'rejected').length).toBeGreaterThanOrEqual(2);
    const allRows = result.rows;
    expect(new Set(allRows.map((entry) => entry.key)).size).toBe(allRows.length);
    expect(allRows.every((entry) => ['candidate', 'duplicate', 'conflict', 'rejected'].includes(entry.disposition))).toBe(true);
  });

  it('gagal tertutup bila formula finansial tidak punya cached value', () => {
    expect(() => analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1, { missingCachedFormula: true })]), year: 2026 }],
      categoryManifest: manifest
    })).toThrow(/cached value/i);
  });

  it('menandai numeric noise pada Recap sebagai control conflict tanpa menggugurkan transaksi', () => {
    const recap: ParsedXlsxSheet = {
      index: 2,
      name: 'Recap 2026',
      cells: [
        cell(2, 2, 'Pemasukan'),
        cell(2, 3, 'Pengeluaran'),
        cell(3, 1, 'Januari'),
        cell(3, 2, '450000.00000001'),
        cell(3, 3, '250000')
      ]
    };
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1), recap]), year: 2026 }],
      categoryManifest: manifest
    });
    expect(period(result, '2026-01').reconciliation.bca?.status).toBe('pass');
    const control = result.controlSheets.find((entry) => entry.sheetName === 'Recap 2026');
    expect(control?.status).toBe('conflict');
    expect(control?.flags.some((flag) => flag.code === 'recap_control_numeric_invalid')).toBe(true);
    expect(period(result, '2026-01').verdict).toBe('blocked');
    expect(period(result, '2026-01').flags.some((flag) => flag.code === 'recap_control_numeric_invalid' && flag.severity === 'blocking')).toBe(true);
  });

  it('menjadikan cached value Recap yang hilang sebagai blocking conflict periode', () => {
    const recap: ParsedXlsxSheet = {
      index: 2,
      name: 'Recap 2026',
      cells: [
        cell(2, 2, 'Pemasukan'),
        cell(2, 3, 'Pengeluaran'),
        cell(3, 1, 'Januari'),
        cell(3, 2, '0', 'SUM(F3)', true),
        cell(3, 3, '250000')
      ]
    };
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: workbook([canonicalSheet('Januari', 1), recap]), year: 2026 }],
      categoryManifest: manifest
    });
    const control = result.controlSheets.find((entry) => entry.sheetName === 'Recap 2026');
    expect(control?.status).toBe('conflict');
    expect(control?.flags.some((flag) => flag.code === 'recap_control_missing_cached_value')).toBe(true);
    expect(period(result, '2026-01').verdict).toBe('blocked');
  });

  it('membaca fixture sintetis XLSX T1 dan memenuhi kontrol canonical/legacy', async () => {
    const fixturePath = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url);
    const parsed = await parseXlsxWorkbookFile(fixturePath.pathname, cashReportHistoryParserLimits);
    const fixtureManifest = JSON.parse(await readFile(new URL('./fixtures/synthetic-fixture-manifest.json', import.meta.url), 'utf8')) as {
      expectedCanonical: Record<string, unknown>;
      expectedLegacy: Record<string, unknown>;
    };
    const result = analyzeCashReportHistory({
      workbooks: [{ workbook: parsed, year: 2026, sheetPeriods: { Mei: '2024-05' } }],
      categoryManifest: manifest
    });
    const jan = period(result, '2026-01');
    const mei = period(result, '2024-05');
    expect((jan.openingBalances.bca ?? 0) + (jan.openingBalances.cash ?? 0)).toBe(fixtureManifest.expectedCanonical.openingTotalSen);
    expect(jan.workbookTotals.incomeBca).toBe(fixtureManifest.expectedCanonical.incomeBcaSen);
    expect(jan.workbookTotals.expenseBca).toBe(fixtureManifest.expectedCanonical.expenseBcaSen);
    expect(jan.workbookTotals.incomeCash).toBe(fixtureManifest.expectedCanonical.incomeCashSen);
    expect(jan.workbookTotals.expenseCash).toBe(fixtureManifest.expectedCanonical.expenseCashSen);
    expect((jan.closingBalances.bca ?? 0) + (jan.closingBalances.cash ?? 0)).toBe(fixtureManifest.expectedCanonical.closingTotalSen);
    expect(jan.transferPairCount).toBe(fixtureManifest.expectedCanonical.transferPairs);
    expect(jan.controls.detail.status).toBe('pass');
    expect(mei.workbookTotals.incomeCombined).toBe(fixtureManifest.expectedLegacy.incomeCombinedSen);
    expect(mei.workbookTotals.expenseCombined).toBe(fixtureManifest.expectedLegacy.expenseCombinedSen);
    expect(mei.openingBalances.legacy_combined).toBe(fixtureManifest.expectedLegacy.openingSen);
    expect(mei.closingBalances.legacy_combined).toBe(fixtureManifest.expectedLegacy.closingSen);
    expect(result.controlSheets.some((entry) => entry.sheetName === 'Recap 2026' && entry.status === 'pass')).toBe(true);
    expect(result.controlSheets.find((entry) => entry.sheetName === 'Simulasi')?.status).toBe('excluded');
  });
});

import { createHash } from 'node:crypto';
import type { ParsedXlsxCell, ParsedXlsxSheet, ParsedXlsxWorkbook } from './import-history.js';
import type { ImportHistoryParserLimits } from './import-history-parser.js';

export const cashReportHistoryParserLimits: ImportHistoryParserLimits = {
  maxArchiveBytes: 1024 * 1024,
  maxTotalUncompressedBytes: 4 * 1024 * 1024,
  maxCompressionRatio: 20,
  maxEntries: 128,
  maxEntryUncompressedBytes: 4 * 1024 * 1024,
  maxSheets: 32,
  maxColumnsPerSheet: 128,
  maxRowsPerSheet: 2048,
  maxSharedStrings: 4096,
  maxStringChars: 1024,
  maxFormulaChars: 512,
  maxXmlCells: 100_000,
  maxMeaningfulCells: 12_288,
  maxMeaningfulCellsPerSheet: 8_192,
  maxMergedRangesPerSheet: 128,
  allowPassiveExternalHyperlinks: false
};

export type CashReportCategoryManifest = {
  version: string;
  expense_categories: Record<string, { keywords?: string[]; fallback?: boolean }>;
  income_categories: Record<string, { keywords?: string[]; fallback?: boolean }>;
};

export type CashReportAccountKey = 'bca' | 'cash' | 'legacy_combined';
export type CashReportLayout = 'canonical_split' | 'legacy_combined';
export type CashReportSectionKey = 'income_bca' | 'expense_bca' | 'income_cash' | 'expense_cash' | 'income_combined' | 'expense_combined';
export type CashReportDisposition = 'candidate' | 'duplicate' | 'conflict' | 'rejected';
export type CashReportTransferPairStatus = 'not_transfer' | 'paired' | 'unmatched' | 'ambiguous';
export type CashReportFlagSeverity = 'warning' | 'hold' | 'blocking';

export type CashReportFlag = {
  code: string;
  severity: CashReportFlagSeverity;
  period?: string;
  account?: CashReportAccountKey;
  sheetName?: string;
  row?: number;
};

export type CashReportProvenance = {
  workbookPathHash: string;
  workbookSha256: string;
  sheetName: string;
  sheetIndex: number;
  row: number;
  descriptionColumn: number;
  amountColumn: number;
};

export type CashReportNormalizedRow = {
  key: string;
  period: string;
  layout: CashReportLayout;
  account: CashReportAccountKey;
  section: CashReportSectionKey;
  direction: 'income' | 'expense';
  description: string;
  normalizedDescription: string;
  normalizedLabel: string;
  descriptionHash: string;
  amountSen: number | null;
  transactionDate: string | null;
  dateGranularity: 'day' | 'period_aggregate';
  dateInPeriod: boolean | null;
  sourceCategoryKey: string;
  isInternalTransfer: boolean;
  transferLike: boolean;
  transferDirection: 'bca_to_cash' | 'cash_to_bca' | null;
  transferPairStatus: CashReportTransferPairStatus;
  transferPairId: string | null;
  disposition: CashReportDisposition;
  rejectionReason: string | null;
  includedInTotalFormula: boolean;
  flags: CashReportFlag[];
  provenance: CashReportProvenance;
};

export type CashReportDetailRow = {
  key: string;
  period: string;
  row: number;
  date: string | null;
  dateInPeriod: boolean | null;
  description: string;
  descriptionHash: string;
  amountSen: number | null;
  flags: CashReportFlag[];
};

export type CashReportReconciliation = {
  openingSen: number;
  incomeSen: number;
  expenseSen: number;
  transferInSen: number;
  transferOutSen: number;
  expectedClosingSen: number;
  actualClosingSen: number;
  differenceSen: number;
  status: 'pass' | 'fail';
};

export type CashReportPeriodReport = {
  period: string;
  layout: CashReportLayout;
  verdict: 'ready' | 'review' | 'blocked';
  openingBalances: Partial<Record<CashReportAccountKey, number>>;
  closingBalances: Partial<Record<CashReportAccountKey, number>>;
  workbookTotals: {
    incomeBca: number;
    expenseBca: number;
    incomeCash: number;
    expenseCash: number;
    incomeCombined: number;
    expenseCombined: number;
  };
  rowSums: {
    incomeBca: number;
    expenseBca: number;
    incomeCash: number;
    expenseCash: number;
    incomeCombined: number;
    expenseCombined: number;
  };
  reconciliation: Partial<Record<CashReportAccountKey, CashReportReconciliation>>;
  controls: {
    detail: { status: 'pass' | 'warning' | 'not_present'; detailTotalSen: number; nonTransferExpenseSen: number; differenceSen: number | null };
    openingDisplay: { status: 'pass' | 'warning'; differenceSen: number | null };
    closingDisplay: { status: 'pass' | 'warning'; differenceSen: number | null };
  };
  transferPairCount: number;
  unmatchedTransferCount: number;
  ambiguousTransferCount: number;
  flags: CashReportFlag[];
};

export type CashReportChainCheck = {
  fromPeriod: string;
  toPeriod: string;
  scope: 'per_account' | 'combined_total' | 'combined_to_split';
  status: 'pass' | 'fail' | 'missing_period';
  expectedSen: number | null;
  actualSen: number | null;
  differenceSen: number | null;
  details: { account: CashReportAccountKey; expectedSen: number; actualSen: number; differenceSen: number }[];
};

export type CashReportControlSheet = {
  workbookSha256: string;
  sheetName: string;
  role: 'recap_control' | 'summary_private_reference' | 'simulation_excluded';
  status: 'pass' | 'conflict' | 'warning' | 'excluded' | 'reference_only';
  checkedCellCount: number;
  mismatchCount: number;
  flags: CashReportFlag[];
};

export type CashReportOtherGroup = {
  sourceCategoryKey: 'other_income' | 'other_expense';
  normalizedLabel: string;
  descriptionHash: string;
  count: number;
  totalSen: number;
  rowKeys: string[];
};

export type CashReportHistoryAnalysis = {
  categoryManifestVersion: string;
  inputFingerprint: string;
  rows: CashReportNormalizedRow[];
  detailRows: CashReportDetailRow[];
  periods: CashReportPeriodReport[];
  chainChecks: CashReportChainCheck[];
  controlSheets: CashReportControlSheet[];
  counts: {
    sourceRows: number;
    candidate: number;
    duplicate: number;
    conflict: number;
    rejected: number;
    nonzeroRows: number;
    zeroRows: number;
    missingAmountRows: number;
    internalTransferRows: number;
    pairedTransferRows: number;
    unmatchedTransferRows: number;
    ambiguousTransferRows: number;
    detailRows: number;
    validPeriods: number;
    readyPeriods: number;
    reviewPeriods: number;
    blockedPeriods: number;
  };
  categoryCounts: Record<string, number>;
  otherGroups: CashReportOtherGroup[];
  exclusions: { period: string; sheetName: string; workbookSha256: string; reason: string }[];
};

export type CashReportWorkbookInput = {
  workbook: ParsedXlsxWorkbook;
  year: number;
  sheetPeriods?: Record<string, string>;
};

export type CashReportAnalyzeInput = {
  workbooks: readonly CashReportWorkbookInput[];
  categoryManifest: CashReportCategoryManifest;
  bookCutoffDay?: number;
};

const monthNumberByName: Record<string, number> = {
  januari: 1,
  februari: 2,
  maret: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  agustus: 8,
  september: 9,
  oktober: 10,
  november: 11,
  desember: 12
};

type SectionSpec = {
  section: CashReportSectionKey;
  account: CashReportAccountKey;
  direction: 'income' | 'expense';
  headerRow: number;
  totalRow: number;
  totalCell: ParsedXlsxCell;
  totalSen: number;
  coveredRows: Set<number>;
};

type ExtractedSheet = {
  inputOrder: number;
  workbook: ParsedXlsxWorkbook;
  sheet: ParsedXlsxSheet;
  period: string;
  layout: CashReportLayout;
  openingBalances: Partial<Record<CashReportAccountKey, number>>;
  closingBalances: Partial<Record<CashReportAccountKey, number>>;
  workbookTotals: CashReportPeriodReport['workbookTotals'];
  rowSums: CashReportPeriodReport['rowSums'];
  rows: CashReportNormalizedRow[];
  detailRows: CashReportDetailRow[];
  detailControl: CashReportPeriodReport['controls']['detail'];
  openingDisplay: CashReportPeriodReport['controls']['openingDisplay'];
  closingDisplay: CashReportPeriodReport['controls']['closingDisplay'];
  flags: CashReportFlag[];
};

export function bookPeriodForMonth(month: string, cutoffDay: number): { start: string; end: string } {
  const [yearValue, monthValue] = month.split('-').map(Number);
  if (!Number.isInteger(yearValue) || !Number.isInteger(monthValue) || monthValue < 1 || monthValue > 12 || !Number.isInteger(cutoffDay) || cutoffDay < 1 || cutoffDay > 28) {
    throw new Error('Periode buku invalid.');
  }
  const startDay = cutoffDay + 1;
  const startDate = new Date(Date.UTC(yearValue, monthValue - 2, startDay));
  const endDate = new Date(Date.UTC(yearValue, monthValue - 1, cutoffDay));
  return { start: isoDate(startDate), end: isoDate(endDate) };
}

export function analyzeCashReportHistory(input: CashReportAnalyzeInput): CashReportHistoryAnalysis {
  const cutoffDay = input.bookCutoffDay ?? 24;
  if (input.categoryManifest.version !== 't1-approved-2026-12-15') {
    throw new Error('Versi category mapping manifest tidak sesuai kontrak T1.');
  }
  const extracted: ExtractedSheet[] = [];
  const exclusions: CashReportHistoryAnalysis['exclusions'] = [];
  input.workbooks.forEach((workbookInput, inputOrder) => {
    for (const sheet of workbookInput.workbook.sheets) {
      const explicitPeriod = workbookInput.sheetPeriods?.[sheet.name];
      const month = monthNumberByName[normalizeText(sheet.name)];
      const period = explicitPeriod ?? (month ? `${workbookInput.year}-${String(month).padStart(2, '0')}` : null);
      if (!period) continue;
      if (!isValidHistoricalPeriod(period)) {
        exclusions.push({
          period,
          sheetName: sheet.name,
          workbookSha256: workbookInput.workbook.sha256,
          reason: period === '2026-12' ? 'overlap_opening_cash_book' : 'outside_valid_historical_range'
        });
        continue;
      }
      extracted.push(extractMonthSheet(workbookInput.workbook, sheet, period, cutoffDay, inputOrder, input.categoryManifest));
    }
  });

  const rows = extracted.flatMap((entry) => entry.rows);
  const detailRows = extracted.flatMap((entry) => entry.detailRows);
  applyTransferPairing(rows);
  applyDuplicateClassification(rows);
  applyReviewGates(rows);
  const periods = buildPeriodReports(extracted);
  const chainChecks = buildChainChecks(periods);
  applyChainFlags(periods, chainChecks);
  const controlSheets = input.workbooks.flatMap((workbookInput) => extractControlSheets(workbookInput.workbook, extracted));
  applyControlSheetFlags(periods, controlSheets);
  const categoryCounts: Record<string, number> = {};
  const otherGroupMap = new Map<string, CashReportOtherGroup>();
  for (const row of rows) {
    if (row.amountSen === null || row.amountSen === 0 || row.disposition === 'duplicate') continue;
    categoryCounts[row.sourceCategoryKey] = (categoryCounts[row.sourceCategoryKey] ?? 0) + 1;
    if (row.sourceCategoryKey === 'other_income' || row.sourceCategoryKey === 'other_expense') {
      const key = `${row.sourceCategoryKey}|${row.normalizedLabel}`;
      const existing = otherGroupMap.get(key) ?? {
        sourceCategoryKey: row.sourceCategoryKey,
        normalizedLabel: row.normalizedLabel,
        descriptionHash: hashText(row.normalizedLabel),
        count: 0,
        totalSen: 0,
        rowKeys: []
      };
      existing.count += 1;
      existing.totalSen += row.amountSen;
      existing.rowKeys.push(row.key);
      otherGroupMap.set(key, existing);
    }
  }

  const counts = {
    sourceRows: rows.length,
    candidate: rows.filter((row) => row.disposition === 'candidate').length,
    duplicate: rows.filter((row) => row.disposition === 'duplicate').length,
    conflict: rows.filter((row) => row.disposition === 'conflict').length,
    rejected: rows.filter((row) => row.disposition === 'rejected').length,
    nonzeroRows: rows.filter((row) => row.amountSen !== null && row.amountSen !== 0).length,
    zeroRows: rows.filter((row) => row.amountSen === 0).length,
    missingAmountRows: rows.filter((row) => row.amountSen === null).length,
    internalTransferRows: rows.filter((row) => row.isInternalTransfer && row.amountSen !== null && row.amountSen !== 0).length,
    pairedTransferRows: rows.filter((row) => row.transferPairStatus === 'paired').length,
    unmatchedTransferRows: rows.filter((row) => row.transferPairStatus === 'unmatched').length,
    ambiguousTransferRows: rows.filter((row) => row.flags.some((flag) => flag.code === 'transfer_direction_ambiguous' || flag.code === 'legacy_transfer_ambiguous')).length,
    detailRows: detailRows.length,
    validPeriods: periods.length,
    readyPeriods: periods.filter((period) => period.verdict === 'ready').length,
    reviewPeriods: periods.filter((period) => period.verdict === 'review').length,
    blockedPeriods: periods.filter((period) => period.verdict === 'blocked').length
  };
  const inputFingerprint = hashText(JSON.stringify({
    workbooks: input.workbooks.map((entry) => entry.workbook.sha256).sort(),
    rows: rows.length,
    manifest: input.categoryManifest.version
  }));
  return {
    categoryManifestVersion: input.categoryManifest.version,
    inputFingerprint,
    rows,
    detailRows,
    periods,
    chainChecks,
    controlSheets,
    counts,
    categoryCounts,
    otherGroups: [...otherGroupMap.values()].sort((a, b) => a.sourceCategoryKey.localeCompare(b.sourceCategoryKey) || a.descriptionHash.localeCompare(b.descriptionHash)),
    exclusions
  };
}

export function buildCashReportPublicSummary(analysis: CashReportHistoryAnalysis): Record<string, unknown> {
  return {
    categoryManifestVersion: analysis.categoryManifestVersion,
    inputFingerprint: analysis.inputFingerprint,
    counts: analysis.counts,
    categoryCounts: Object.fromEntries(Object.entries(analysis.categoryCounts).sort(([a], [b]) => a.localeCompare(b))),
    otherGroups: analysis.otherGroups.map((group) => ({
      sourceCategoryKey: group.sourceCategoryKey,
      descriptionHash: group.descriptionHash,
      count: group.count,
      rowCount: group.rowKeys.length
    })),
    periods: analysis.periods.map((period) => ({
      period: period.period,
      layout: period.layout,
      verdict: period.verdict,
      flags: period.flags.map((flag) => ({ code: flag.code, severity: flag.severity, account: flag.account, row: flag.row })),
      transferPairCount: period.transferPairCount,
      unmatchedTransferCount: period.unmatchedTransferCount,
      ambiguousTransferCount: period.ambiguousTransferCount,
      reconciliation: Object.fromEntries(Object.entries(period.reconciliation).map(([account, value]) => [account, value?.status]))
    })),
    chainChecks: analysis.chainChecks.map((check) => ({
      fromPeriod: check.fromPeriod,
      toPeriod: check.toPeriod,
      scope: check.scope,
      status: check.status,
      accountMismatchCount: check.details.filter((detail) => detail.differenceSen !== 0).length
    })),
    controlSheets: analysis.controlSheets.map((sheet) => ({
      workbookSha256: sheet.workbookSha256,
      sheetName: sheet.sheetName,
      role: sheet.role,
      status: sheet.status,
      checkedCellCount: sheet.checkedCellCount,
      mismatchCount: sheet.mismatchCount
    })),
    exclusions: analysis.exclusions
  };
}

function extractMonthSheet(
  workbook: ParsedXlsxWorkbook,
  sheet: ParsedXlsxSheet,
  period: string,
  cutoffDay: number,
  inputOrder: number,
  manifest: CashReportCategoryManifest
): ExtractedSheet {
  for (const cell of sheet.cells) {
    if (cell.formula !== null && cell.value === null) {
      throw new Error(`Formula tanpa cached value pada sheet bulan ${sheet.name} row ${cell.row}.`);
    }
  }
  const layout = hasExactLabel(sheet, 'saldo awal periode') ? 'canonical_split' : 'legacy_combined';
  return layout === 'canonical_split'
    ? extractCanonicalSheet(workbook, sheet, period, cutoffDay, inputOrder, manifest)
    : extractLegacySheet(workbook, sheet, period, cutoffDay, inputOrder, manifest);
}

function extractCanonicalSheet(
  workbook: ParsedXlsxWorkbook,
  sheet: ParsedXlsxSheet,
  period: string,
  cutoffDay: number,
  inputOrder: number,
  manifest: CashReportCategoryManifest
): ExtractedSheet {
  const openingHeader = requiredLabel(sheet, 'saldo awal periode');
  const openingTotal = requiredLabel(sheet, 'total saldo awal periode');
  const incomeBcaHeader = requiredLabel(sheet, 'penerimaan rekening');
  const incomeBcaTotal = requiredLabel(sheet, 'total penerimaan rekening');
  const expenseBcaHeader = requiredLabel(sheet, 'pengeluaran rekening');
  const expenseBcaTotal = requiredLabel(sheet, 'total pengeluaran rekening');
  const incomeCashHeader = requiredLabel(sheet, 'penerimaan cash');
  const incomeCashTotal = requiredLabel(sheet, 'total penerimaan cash');
  const expenseCashHeader = requiredLabel(sheet, 'pengeluaran cash');
  const expenseCashTotal = requiredLabel(sheet, 'total pengeluaran cash');
  const closingHeader = requiredLabel(sheet, 'saldo akhir periode');
  const closingTotal = requiredLabel(sheet, 'sisa saldo');
  const detailHeader = requiredLabel(sheet, 'detail pengeluaran');
  const detailTotal = requiredLabelAfter(sheet, 'total pengeluaran', detailHeader.row);

  const openingBalances = extractCanonicalBalances(sheet, openingHeader.row + 1, openingTotal.row - 1, period, 'opening');
  const closingBalances = extractCanonicalBalances(sheet, closingHeader.row + 1, closingTotal.row - 1, period, 'closing');
  const specs = [
    sectionSpec(sheet, 'income_bca', 'bca', 'income', incomeBcaHeader.row, incomeBcaTotal.row),
    sectionSpec(sheet, 'expense_bca', 'bca', 'expense', expenseBcaHeader.row, expenseBcaTotal.row),
    sectionSpec(sheet, 'income_cash', 'cash', 'income', incomeCashHeader.row, incomeCashTotal.row),
    sectionSpec(sheet, 'expense_cash', 'cash', 'expense', expenseCashHeader.row, expenseCashTotal.row)
  ];
  const rows = specs.flatMap((spec) => extractTransactionRows(workbook, sheet, period, 'canonical_split', cutoffDay, spec, manifest));
  const detailExtraction = extractDetailRows(workbook, sheet, period, cutoffDay, detailHeader.row, detailTotal.row);
  const workbookTotals = emptyTotals();
  const rowSums = emptyTotals();
  const flags: CashReportFlag[] = [];
  for (const spec of specs) {
    workbookTotals[totalKeyForSection(spec.section)] = spec.totalSen;
    rowSums[totalKeyForSection(spec.section)] = rows.filter((row) => row.section === spec.section && row.includedInTotalFormula && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
    for (const row of rows.filter((entry) => entry.section === spec.section)) {
      if (!row.includedInTotalFormula && row.amountSen !== null && row.amountSen !== 0) {
        row.flags.push({ code: 'total_formula_gap', severity: 'blocking', period, account: row.account, sheetName: sheet.name, row: row.provenance.row });
        row.disposition = 'conflict';
        flags.push({ code: 'total_formula_gap', severity: 'blocking', period, account: row.account, sheetName: sheet.name, row: row.provenance.row });
      }
    }
    if (rowSums[totalKeyForSection(spec.section)] !== spec.totalSen) {
      flags.push({ code: 'total_formula_row_sum_mismatch', severity: 'blocking', period, account: spec.account, sheetName: sheet.name, row: spec.totalRow });
    }
  }
  const openingDisplayTotal = parseRequiredAmount(requiredAmountCell(sheet, openingTotal.row, 6, 'total saldo awal').value, 'total saldo awal');
  const closingDisplayTotal = parseRequiredAmount(requiredAmountCell(sheet, closingTotal.row, 6, 'sisa saldo').value, 'sisa saldo');
  const openingDifference = openingDisplayTotal - sumBalances(openingBalances);
  const closingDifference = closingDisplayTotal - sumBalances(closingBalances);
  if (openingDifference !== 0) flags.push({ code: 'opening_display_mismatch', severity: 'warning', period, sheetName: sheet.name, row: openingTotal.row });
  if (closingDifference !== 0) flags.push({ code: 'closing_display_mismatch', severity: 'warning', period, sheetName: sheet.name, row: closingTotal.row });
  const nonTransferExpense = rows.filter((row) => row.direction === 'expense' && !row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  const detailTotalSen = parseRequiredAmount(requiredAmountCell(sheet, detailTotal.row, 6, 'total detail pengeluaran').value, 'total detail pengeluaran');
  const detailDifference = detailTotalSen - nonTransferExpense;
  if (detailDifference !== 0) flags.push({ code: 'detail_control_mismatch', severity: 'warning', period, sheetName: sheet.name, row: detailTotal.row });
  return {
    inputOrder,
    workbook,
    sheet,
    period,
    layout: 'canonical_split',
    openingBalances,
    closingBalances,
    workbookTotals,
    rowSums,
    rows,
    detailRows: detailExtraction.rows,
    detailControl: {
      status: detailDifference === 0 ? 'pass' : 'warning',
      detailTotalSen,
      nonTransferExpenseSen: nonTransferExpense,
      differenceSen: detailDifference
    },
    openingDisplay: { status: openingDifference === 0 ? 'pass' : 'warning', differenceSen: openingDifference },
    closingDisplay: { status: closingDifference === 0 ? 'pass' : 'warning', differenceSen: closingDifference },
    flags: [...flags, ...detailExtraction.flags]
  };
}


function isLegacyOpeningDescription(description: string): boolean {
  return description.includes('saldo awal') || description.includes('sisa saldo');
}

function extractLegacySheet(
  workbook: ParsedXlsxWorkbook,
  sheet: ParsedXlsxSheet,
  period: string,
  cutoffDay: number,
  inputOrder: number,
  manifest: CashReportCategoryManifest
): ExtractedSheet {
  const incomeHeader = requiredAnyLabel(sheet, ['pemasukan', 'penerimaan']);
  const incomeTotal = requiredAnyLabel(sheet, ['total pemasukan', 'total penerimaan']);
  const expenseHeader = requiredLabelAfter(sheet, 'pengeluaran', incomeTotal.row);
  const expenseTotal = requiredLabelAfter(sheet, 'total pengeluaran', expenseHeader.row);
  const closingCell = findClosingLegacyCell(sheet, expenseTotal.row + 1);
  if (!closingCell) throw new Error(`Label saldo akhir legacy tidak ditemukan pada sheet ${sheet.name}.`);
  let openingSen = 0;
  for (let row = incomeHeader.row + 1; row < incomeTotal.row; row += 1) {
    const description = normalizeText(cellAt(sheet, row, 4)?.value ?? '');
    if (!isLegacyOpeningDescription(description)) continue;
    openingSen += parseRequiredAmount(requiredAmountCell(sheet, row, 6, 'saldo awal legacy').value, 'saldo awal legacy');
  }
  const incomeSpec = sectionSpec(sheet, 'income_combined', 'legacy_combined', 'income', incomeHeader.row, incomeTotal.row);
  const expenseSpec = sectionSpec(sheet, 'expense_combined', 'legacy_combined', 'expense', expenseHeader.row, expenseTotal.row);
  const rows = [
    ...extractTransactionRows(workbook, sheet, period, 'legacy_combined', cutoffDay, incomeSpec, manifest, (row) => !isLegacyOpeningDescription(row.normalizedDescription)),
    ...extractTransactionRows(workbook, sheet, period, 'legacy_combined', cutoffDay, expenseSpec, manifest)
  ];
  for (const row of rows) {
    if (row.transferLike && row.disposition !== 'rejected') {
      row.flags.push({ code: 'legacy_transfer_ambiguous', severity: 'hold', period, account: 'legacy_combined', sheetName: sheet.name, row: row.provenance.row });
      row.disposition = 'conflict';
    }
  }
  const workbookTotals = emptyTotals();
  const rowSums = emptyTotals();
  workbookTotals.incomeCombined = incomeSpec.totalSen - openingSen;
  workbookTotals.expenseCombined = expenseSpec.totalSen;
  rowSums.incomeCombined = rows.filter((row) => row.section === 'income_combined' && row.includedInTotalFormula && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  rowSums.expenseCombined = rows.filter((row) => row.section === 'expense_combined' && row.includedInTotalFormula && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  const flags: CashReportFlag[] = [];
  if (rowSums.incomeCombined !== workbookTotals.incomeCombined) flags.push({ code: 'total_formula_row_sum_mismatch', severity: 'blocking', period, account: 'legacy_combined', sheetName: sheet.name, row: incomeTotal.row });
  if (rowSums.expenseCombined !== workbookTotals.expenseCombined) flags.push({ code: 'total_formula_row_sum_mismatch', severity: 'blocking', period, account: 'legacy_combined', sheetName: sheet.name, row: expenseTotal.row });
  const detailHeader = findExactLabel(sheet, 'detail pengeluaran');
  let detailRows: CashReportDetailRow[] = [];
  let detailFlags: CashReportFlag[] = [];
  let detailControl: ExtractedSheet['detailControl'] = { status: 'not_present', detailTotalSen: 0, nonTransferExpenseSen: 0, differenceSen: null };
  if (detailHeader) {
    const detailTotal = requiredLabelAfter(sheet, 'total pengeluaran', detailHeader.row);
    const detail = extractDetailRows(workbook, sheet, period, cutoffDay, detailHeader.row, detailTotal.row);
    detailRows = detail.rows;
    detailFlags = detail.flags;
    const detailTotalSen = parseRequiredAmount(requiredAmountCell(sheet, detailTotal.row, 6, 'total detail pengeluaran').value, 'total detail pengeluaran');
    const nonTransferExpense = rows.filter((row) => row.direction === 'expense' && !row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
    const difference = detailTotalSen - nonTransferExpense;
    detailControl = { status: difference === 0 ? 'pass' : 'warning', detailTotalSen, nonTransferExpenseSen: nonTransferExpense, differenceSen: difference };
    if (difference !== 0) flags.push({ code: 'detail_control_mismatch', severity: 'warning', period, sheetName: sheet.name, row: detailTotal.row });
  }
  return {
    inputOrder,
    workbook,
    sheet,
    period,
    layout: 'legacy_combined',
    openingBalances: { legacy_combined: openingSen },
    closingBalances: { legacy_combined: parseRequiredAmount(closingCell.value, 'saldo akhir legacy') },
    workbookTotals,
    rowSums,
    rows,
    detailRows,
    detailControl,
    openingDisplay: { status: 'pass', differenceSen: null },
    closingDisplay: { status: 'pass', differenceSen: null },
    flags: [...flags, ...detailFlags]
  };
}

function extractCanonicalBalances(sheet: ParsedXlsxSheet, startRow: number, endRow: number, period: string, kind: 'opening' | 'closing'): Partial<Record<CashReportAccountKey, number>> {
  const result: Partial<Record<CashReportAccountKey, number>> = {};
  for (let row = startRow; row <= endRow; row += 1) {
    const label = normalizeText(cellAt(sheet, row, 4)?.value ?? '');
    if (!label || isColumnHeaderLabel(label)) continue;
    const account = label === 'rekening bca' ? 'bca' : label === 'cash' ? 'cash' : null;
    if (!account) throw new Error(`Akun tidak dikenal pada ${kind} ${period} row ${row}.`);
    result[account] = parseRequiredAmount(requiredAmountCell(sheet, row, 6, `${kind} balance`).value, `${kind} balance`);
  }
  if (result.bca === undefined || result.cash === undefined) throw new Error(`Akun BCA/Cash tidak lengkap pada ${kind} ${period}.`);
  return result;
}

function sectionSpec(
  sheet: ParsedXlsxSheet,
  section: CashReportSectionKey,
  account: CashReportAccountKey,
  direction: 'income' | 'expense',
  headerRow: number,
  totalRow: number
): SectionSpec {
  const totalCell = requiredAmountCell(sheet, totalRow, 6, `total ${section}`);
  return {
    section,
    account,
    direction,
    headerRow,
    totalRow,
    totalCell,
    totalSen: parseRequiredAmount(totalCell.value, `total ${section}`),
    coveredRows: totalCell.formula === null
      ? new Set(Array.from({ length: Math.max(0, totalRow - headerRow - 1) }, (_, index) => headerRow + index + 1))
      : formulaCoveredRows(totalCell.formula)
  };
}

function extractTransactionRows(
  workbook: ParsedXlsxWorkbook,
  sheet: ParsedXlsxSheet,
  period: string,
  layout: CashReportLayout,
  cutoffDay: number,
  spec: SectionSpec,
  manifest: CashReportCategoryManifest,
  includeRow: (row: CashReportNormalizedRow) => boolean = () => true
): CashReportNormalizedRow[] {
  const rows: CashReportNormalizedRow[] = [];
  const periodRange = bookPeriodForMonth(period, cutoffDay);
  for (let rowNumber = spec.headerRow + 1; rowNumber < spec.totalRow; rowNumber += 1) {
    const descriptionCell = cellAt(sheet, rowNumber, 4);
    const amountCell = cellAt(sheet, rowNumber, 6);
    const description = (descriptionCell?.value ?? '').trim();
    const normalizedDescription = normalizeText(description);
    if (isColumnHeaderLabel(normalizedDescription)) continue;
    if (!description && amountCell?.value === undefined) continue;
    if (!description && !amountCell) continue;
    const normalizedLabel = normalizeLabelForGrouping(normalizedDescription);
    const provenance: CashReportProvenance = {
      workbookPathHash: hashText(workbook.path),
      workbookSha256: workbook.sha256,
      sheetName: sheet.name,
      sheetIndex: sheet.index,
      row: rowNumber,
      descriptionColumn: 4,
      amountColumn: 6
    };
    const key = hashText(JSON.stringify([workbook.sha256, sheet.index, rowNumber, spec.section]));
    const date = parseDatePrefix(description, period);
    const flags: CashReportFlag[] = [];
    let amountSen: number | null = null;
    let negativeAmount = false;
    if (amountCell?.value !== null && amountCell?.value !== undefined && amountCell.value.trim() !== '') {
      const parsedAmount = parseAmount(amountCell.value, `${sheet.name} row ${rowNumber}`);
      amountSen = parsedAmount.amountSen;
      negativeAmount = parsedAmount.negative;
    }
    const dateInPeriod = date ? date.iso >= periodRange.start && date.iso <= periodRange.end : null;
    if (date && !date.monthMatchesSheet && dateInPeriod === false) flags.push({ code: 'date_prefix_month_mismatch', severity: 'warning', period, account: spec.account, sheetName: sheet.name, row: rowNumber });
    if (date && dateInPeriod === false) flags.push({ code: 'date_outside_book_period', severity: 'warning', period, account: spec.account, sheetName: sheet.name, row: rowNumber });
    if (negativeAmount) flags.push({ code: 'negative_amount', severity: 'hold', period, account: spec.account, sheetName: sheet.name, row: rowNumber });
    const transferDirection = detectTransferDirection(normalizedDescription, spec.section);
    const ambiguousTransferKeyword = transferDirection === null && hasAmbiguousTransferKeyword(normalizedDescription);
    const transferLike = transferDirection !== null || ambiguousTransferKeyword;
    const isInternalTransfer = layout === 'canonical_split' && transferDirection !== null;
    if (ambiguousTransferKeyword && layout === 'canonical_split') flags.push({ code: 'transfer_direction_ambiguous', severity: 'hold', period, account: spec.account, sheetName: sheet.name, row: rowNumber });
    const sourceCategoryKey = isInternalTransfer ? 'internal_transfer' : categorize(spec.direction, normalizedDescription, manifest);
    const row: CashReportNormalizedRow = {
      key,
      period,
      layout,
      account: spec.account,
      section: spec.section,
      direction: spec.direction,
      description,
      normalizedDescription,
      normalizedLabel,
      descriptionHash: hashText(normalizedDescription),
      amountSen,
      transactionDate: date?.iso ?? null,
      dateGranularity: date ? 'day' : 'period_aggregate',
      dateInPeriod,
      sourceCategoryKey,
      isInternalTransfer,
      transferLike,
      transferDirection,
      transferPairStatus: isInternalTransfer && amountSen !== null && amountSen !== 0 ? 'unmatched' : 'not_transfer',
      transferPairId: null,
      disposition: 'candidate',
      rejectionReason: null,
      includedInTotalFormula: spec.coveredRows.has(rowNumber),
      flags,
      provenance
    };
    if (amountSen === null) {
      row.disposition = 'rejected';
      row.rejectionReason = 'missing_amount';
    } else if (amountSen === 0) {
      row.disposition = 'rejected';
      row.rejectionReason = 'zero_amount';
    } else if (negativeAmount || flags.length > 0) {
      row.disposition = 'conflict';
    }
    if (includeRow(row)) rows.push(row);
  }
  return rows;
}

function extractDetailRows(
  workbook: ParsedXlsxWorkbook,
  sheet: ParsedXlsxSheet,
  period: string,
  cutoffDay: number,
  headerRow: number,
  totalRow: number
): { rows: CashReportDetailRow[]; flags: CashReportFlag[] } {
  const rows: CashReportDetailRow[] = [];
  const flags: CashReportFlag[] = [];
  const range = bookPeriodForMonth(period, cutoffDay);
  for (let rowNumber = headerRow + 1; rowNumber < totalRow; rowNumber += 1) {
    const dateCell = cellAt(sheet, rowNumber, 4);
    const descriptionCell = cellAt(sheet, rowNumber, 5);
    const amountCell = cellAt(sheet, rowNumber, 6);
    const description = (descriptionCell?.value ?? '').trim();
    if (isColumnHeaderLabel(normalizeText(description)) || (!description && !amountCell && !dateCell)) continue;
    const date = parseDetailDate(dateCell?.value ?? null, period);
    const amountSen = amountCell?.value === null || amountCell?.value === undefined || amountCell.value.trim() === '' ? null : parseAmount(amountCell.value, `${sheet.name} detail row ${rowNumber}`).amountSen;
    const dateInPeriod = date ? date >= range.start && date <= range.end : null;
    const rowFlags: CashReportFlag[] = [];
    if (!date) rowFlags.push({ code: 'detail_date_missing', severity: 'warning', period, sheetName: sheet.name, row: rowNumber });
    if (dateInPeriod === false) rowFlags.push({ code: 'detail_date_outside_book_period', severity: 'warning', period, sheetName: sheet.name, row: rowNumber });
    if (amountSen === null) rowFlags.push({ code: 'detail_amount_missing', severity: 'warning', period, sheetName: sheet.name, row: rowNumber });
    flags.push(...rowFlags);
    rows.push({
      key: hashText(JSON.stringify([workbook.sha256, sheet.index, rowNumber, 'detail'])),
      period,
      row: rowNumber,
      date,
      dateInPeriod,
      description,
      descriptionHash: hashText(normalizeText(description)),
      amountSen,
      flags: rowFlags
    });
  }
  return { rows, flags };
}

function applyTransferPairing(rows: CashReportNormalizedRow[]): void {
  const groups = new Map<string, CashReportNormalizedRow[]>();
  for (const row of rows.filter((entry) => entry.isInternalTransfer && entry.amountSen !== null && entry.amountSen !== 0)) {
    const key = `${row.period}|${row.transferDirection}|${row.amountSen}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const [groupKey, group] of groups) {
    const direction = group[0]?.transferDirection;
    const outSections: CashReportSectionKey[] = direction === 'bca_to_cash' ? ['expense_bca'] : ['expense_cash'];
    const inSections: CashReportSectionKey[] = direction === 'bca_to_cash' ? ['income_cash'] : ['income_bca'];
    const outgoing = group.filter((row) => outSections.includes(row.section)).sort(compareRowOrder);
    const incoming = group.filter((row) => inSections.includes(row.section)).sort(compareRowOrder);
    const pairCount = Math.min(outgoing.length, incoming.length);
    const pairedRows = new Set<CashReportNormalizedRow>();
    for (let index = 0; index < pairCount; index += 1) {
      const pairId = hashText(`transfer|${groupKey}|${outgoing[index].key}|${incoming[index].key}`);
      for (const row of [outgoing[index], incoming[index]]) {
        row.transferPairStatus = 'paired';
        row.transferPairId = pairId;
        pairedRows.add(row);
      }
    }
    for (const row of group) {
      if (!pairedRows.has(row)) row.transferPairStatus = 'unmatched';
    }
  }
}

function applyReviewGates(rows: CashReportNormalizedRow[]): void {
  for (const row of rows) {
    if (row.disposition === 'duplicate' || row.amountSen === null || row.amountSen === 0) continue;
    const flagSpecs: { code: string; applies: boolean }[] = [
      { code: 'transfer_unmatched', applies: row.transferPairStatus === 'unmatched' },
      { code: 'other_category_review_required', applies: row.sourceCategoryKey === 'other_income' || row.sourceCategoryKey === 'other_expense' }
    ];
    for (const spec of flagSpecs) {
      if (!spec.applies || row.flags.some((flag) => flag.code === spec.code)) continue;
      row.flags.push({ code: spec.code, severity: 'hold', period: row.period, account: row.account, sheetName: row.provenance.sheetName, row: row.provenance.row });
    }
    if (row.flags.some((flag) => flag.severity !== 'warning') && row.disposition === 'candidate') {
      row.disposition = 'conflict';
    }
  }
}

function applyDuplicateClassification(rows: CashReportNormalizedRow[]): void {
  const seen = new Map<string, { workbookSha256: string; sheetName: string }>();
  for (const row of rows) {
    const duplicateKey = [row.period, row.account, row.section, row.normalizedDescription, row.amountSen ?? 'missing', row.transactionDate ?? 'no-date'].join('|');
    const previous = seen.get(duplicateKey);
    if (previous && (previous.workbookSha256 !== row.provenance.workbookSha256 || previous.sheetName !== row.provenance.sheetName)) {
      row.disposition = 'duplicate';
      row.rejectionReason = null;
      row.flags.push({ code: 'duplicate_cross_sheet_or_file', severity: 'blocking', period: row.period, account: row.account, sheetName: row.provenance.sheetName, row: row.provenance.row });
    } else if (!previous) {
      seen.set(duplicateKey, { workbookSha256: row.provenance.workbookSha256, sheetName: row.provenance.sheetName });
    }
  }
}

function buildPeriodReports(extracted: ExtractedSheet[]): CashReportPeriodReport[] {
  const firstByPeriod = new Map<string, ExtractedSheet>();
  for (const entry of extracted.sort((a, b) => a.inputOrder - b.inputOrder || a.workbook.sha256.localeCompare(b.workbook.sha256) || a.sheet.index - b.sheet.index)) {
    if (!firstByPeriod.has(entry.period)) firstByPeriod.set(entry.period, entry);
  }
  return [...firstByPeriod.values()].sort((a, b) => a.period.localeCompare(b.period)).map((entry) => {
    const flags = [...entry.flags];
    for (const row of entry.rows) flags.push(...row.flags);
    for (const detail of entry.detailRows) flags.push(...detail.flags);
    const duplicateSheet = extracted.filter((candidate) => candidate.period === entry.period).length > 1;
    if (duplicateSheet) flags.push({ code: 'duplicate_period_sheet', severity: 'blocking', period: entry.period, sheetName: entry.sheet.name });
    const reconciliation: CashReportPeriodReport['reconciliation'] = {};
    if (entry.layout === 'canonical_split') {
      reconciliation.bca = buildReconciliation(entry.openingBalances.bca ?? 0, entry.workbookTotals.incomeBca, entry.workbookTotals.expenseBca, entry.closingBalances.bca ?? 0, entry.rows, 'bca');
      reconciliation.cash = buildReconciliation(entry.openingBalances.cash ?? 0, entry.workbookTotals.incomeCash, entry.workbookTotals.expenseCash, entry.closingBalances.cash ?? 0, entry.rows, 'cash');
    } else {
      reconciliation.legacy_combined = buildReconciliation(entry.openingBalances.legacy_combined ?? 0, entry.workbookTotals.incomeCombined, entry.workbookTotals.expenseCombined, entry.closingBalances.legacy_combined ?? 0, entry.rows, 'legacy_combined');
    }
    for (const [account, check] of Object.entries(reconciliation)) {
      if (check?.status === 'fail') flags.push({ code: 'period_arithmetic_mismatch', severity: 'blocking', period: entry.period, account: account as CashReportAccountKey, sheetName: entry.sheet.name });
    }
    const verdict = flags.some((flag) => flag.severity === 'blocking') ? 'blocked' : flags.length > 0 ? 'review' : 'ready';
    const transferRows = entry.rows.filter((row) => row.isInternalTransfer);
    return {
      period: entry.period,
      layout: entry.layout,
      verdict,
      openingBalances: entry.openingBalances,
      closingBalances: entry.closingBalances,
      workbookTotals: entry.workbookTotals,
      rowSums: entry.rowSums,
      reconciliation,
      controls: { detail: entry.detailControl, openingDisplay: entry.openingDisplay, closingDisplay: entry.closingDisplay },
      transferPairCount: new Set(transferRows.filter((row) => row.transferPairStatus === 'paired').map((row) => row.transferPairId)).size,
      unmatchedTransferCount: transferRows.filter((row) => row.transferPairStatus === 'unmatched').length,
      ambiguousTransferCount: entry.rows.filter((row) => row.flags.some((flag) => flag.code === 'transfer_direction_ambiguous' || flag.code === 'legacy_transfer_ambiguous')).length,
      flags
    };
  });
}

function applyControlSheetFlags(periods: CashReportPeriodReport[], controlSheets: CashReportControlSheet[]): void {
  const byPeriod = new Map(periods.map((period) => [period.period, period]));
  for (const control of controlSheets) {
    for (const flag of control.flags) {
      if (!flag.period) continue;
      const period = byPeriod.get(flag.period);
      if (!period) continue;
      if (!period.flags.some((existing) => existing.code === flag.code && existing.sheetName === flag.sheetName && existing.row === flag.row)) {
        period.flags.push(flag);
      }
    }
  }
  for (const period of periods) {
    period.verdict = period.flags.some((flag) => flag.severity === 'blocking') ? 'blocked' : period.flags.length > 0 ? 'review' : 'ready';
  }
}

function buildReconciliation(
  openingSen: number,
  incomeSen: number,
  expenseSen: number,
  closingSen: number,
  rows: CashReportNormalizedRow[],
  account: CashReportAccountKey
): CashReportReconciliation {
  const transferIn = rows.filter((row) => row.account === account && row.direction === 'income' && row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  const transferOut = rows.filter((row) => row.account === account && row.direction === 'expense' && row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  const expected = openingSen + incomeSen - expenseSen;
  return {
    openingSen,
    incomeSen,
    expenseSen,
    transferInSen: transferIn,
    transferOutSen: transferOut,
    expectedClosingSen: expected,
    actualClosingSen: closingSen,
    differenceSen: expected - closingSen,
    status: expected === closingSen ? 'pass' : 'fail'
  };
}

function buildChainChecks(periods: CashReportPeriodReport[]): CashReportChainCheck[] {
  const byPeriod = new Map(periods.map((period) => [period.period, period]));
  const ordered = periods.map((period) => period.period).sort();
  const checks: CashReportChainCheck[] = [];
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const fromPeriod = ordered[index];
    const toPeriod = ordered[index + 1];
    const expectedNext = addOneMonth(fromPeriod);
    const from = byPeriod.get(fromPeriod)!;
    const to = byPeriod.get(toPeriod)!;
    if (toPeriod !== expectedNext) {
      checks.push({ fromPeriod, toPeriod, scope: scopeForChain(from, to), status: 'missing_period', expectedSen: null, actualSen: null, differenceSen: null, details: [] });
      continue;
    }
    const details: CashReportChainCheck['details'] = [];
    let expected: number | null = null;
    let actual: number | null = null;
    if (from.layout === 'canonical_split' && to.layout === 'canonical_split') {
      for (const account of ['bca', 'cash'] as const) {
        const expectedValue = from.closingBalances[account] ?? 0;
        const actualValue = to.openingBalances[account] ?? 0;
        details.push({ account, expectedSen: expectedValue, actualSen: actualValue, differenceSen: expectedValue - actualValue });
      }
    } else if (from.layout === 'legacy_combined' && to.layout === 'legacy_combined') {
      expected = from.closingBalances.legacy_combined ?? 0;
      actual = to.openingBalances.legacy_combined ?? 0;
      details.push({ account: 'legacy_combined', expectedSen: expected, actualSen: actual, differenceSen: expected - actual });
    } else if (from.layout === 'legacy_combined' && to.layout === 'canonical_split') {
      expected = from.closingBalances.legacy_combined ?? 0;
      actual = (to.openingBalances.bca ?? 0) + (to.openingBalances.cash ?? 0);
      details.push({ account: 'legacy_combined', expectedSen: expected, actualSen: actual, differenceSen: expected - actual });
    }
    checks.push({
      fromPeriod,
      toPeriod,
      scope: scopeForChain(from, to),
      status: details.every((detail) => detail.differenceSen === 0) ? 'pass' : 'fail',
      expectedSen: expected,
      actualSen: actual,
      differenceSen: expected === null || actual === null ? null : expected - actual,
      details
    });
  }
  return checks;
}

function applyChainFlags(periods: CashReportPeriodReport[], checks: CashReportChainCheck[]): void {
  const byPeriod = new Map(periods.map((period) => [period.period, period]));
  for (const check of checks) {
    if (check.status === 'pass') continue;
    const severity = check.status === 'fail' ? 'blocking' : 'warning';
    for (const key of [check.fromPeriod, check.toPeriod]) {
      const period = byPeriod.get(key);
      if (!period) continue;
      period.flags.push({ code: check.status === 'fail' ? 'chain_continuity_break' : 'chain_missing_period', severity, period: key });
      if (severity === 'blocking') period.verdict = 'blocked';
      else if (period.verdict === 'ready') period.verdict = 'review';
    }
  }
}

function extractControlSheets(workbook: ParsedXlsxWorkbook, extracted: readonly ExtractedSheet[]): CashReportControlSheet[] {
  const controls: CashReportControlSheet[] = [];
  const extractedByPeriod = new Map<string, ExtractedSheet>();
  for (const entry of extracted) {
    if (entry.workbook.sha256 === workbook.sha256 && !extractedByPeriod.has(entry.period)) extractedByPeriod.set(entry.period, entry);
  }
  for (const sheet of workbook.sheets) {
    const normalizedName = normalizeText(sheet.name);
    if (normalizedName === 'simulasi') {
      controls.push({ workbookSha256: workbook.sha256, sheetName: sheet.name, role: 'simulation_excluded', status: 'excluded', checkedCellCount: 0, mismatchCount: 0, flags: [] });
      continue;
    }
    if (normalizedName === 'summary') {
      const missingCached = sheet.cells.filter((cell) => cell.formula !== null && cell.value === null).length;
      controls.push({
        workbookSha256: workbook.sha256,
        sheetName: sheet.name,
        role: 'summary_private_reference',
        status: missingCached > 0 ? 'warning' : 'reference_only',
        checkedCellCount: 0,
        mismatchCount: 0,
        flags: missingCached > 0 ? [{ code: 'summary_formula_missing_cached_value', severity: 'warning', sheetName: sheet.name }] : []
      });
      continue;
    }
    if (!normalizedName.startsWith('recap ')) continue;
    controls.push(checkRecapSheet(workbook, sheet, extractedByPeriod));
  }
  return controls;
}

function checkRecapSheet(workbook: ParsedXlsxWorkbook, sheet: ParsedXlsxSheet, extractedByPeriod: ReadonlyMap<string, ExtractedSheet>): CashReportControlSheet {
  const yearMatch = /(20\d{2})/.exec(sheet.name);
  const recapYear = yearMatch ? Number(yearMatch[1]) : null;
  const hasBalanceColumns = sheet.cells.some((entry) => entry.column === 2 && normalizeText(entry.value ?? '') === 'saldo awal');
  let checkedCellCount = 0;
  let mismatchCount = 0;
  const flags: CashReportFlag[] = [];
  for (const cell of sheet.cells.filter((entry) => entry.column === 1)) {
    const month = monthNumberByName[normalizeText(cell.value ?? '')];
    if (!month || recapYear === null) continue;
    const period = `${recapYear}-${String(month).padStart(2, '0')}`;
    const extracted = extractedByPeriod.get(period);
    if (!extracted) continue;
    const comparisons = hasBalanceColumns
      ? [
        { column: 2, actual: sumBalances(extracted.openingBalances), kind: 'opening' },
        { column: 3, actual: operationalIncomeTotal(extracted), kind: 'income' },
        { column: 4, actual: operationalExpenseTotal(extracted), kind: 'expense' },
        { column: 5, actual: sumBalances(extracted.closingBalances), kind: 'closing' }
      ]
      : [
        { column: 2, actual: operationalIncomeTotal(extracted), kind: 'income' },
        { column: 3, actual: operationalExpenseTotal(extracted), kind: 'expense' }
      ];
    for (const comparison of comparisons) {
      const controlCell = cellAt(sheet, cell.row, comparison.column);
      if (!controlCell) continue;
      if (controlCell.value === null || controlCell.value.trim() === '') {
        if (controlCell.formula !== null) {
          mismatchCount += 1;
          flags.push({ code: 'recap_control_missing_cached_value', severity: 'blocking', period, sheetName: sheet.name, row: cell.row });
        }
        continue;
      }
      let controlValue: number;
      try {
        controlValue = parseAmount(controlCell.value, `${sheet.name} control row ${cell.row}`).amountSen;
      } catch {
        mismatchCount += 1;
        flags.push({ code: 'recap_control_numeric_invalid', severity: 'blocking', period, sheetName: sheet.name, row: cell.row });
        continue;
      }
      checkedCellCount += 1;
      if (controlValue !== comparison.actual) {
        mismatchCount += 1;
        flags.push({ code: `recap_${comparison.kind}_mismatch`, severity: 'blocking', period, sheetName: sheet.name, row: cell.row });
      }
    }
  }
  return {
    workbookSha256: workbook.sha256,
    sheetName: sheet.name,
    role: 'recap_control',
    status: mismatchCount > 0 ? 'conflict' : checkedCellCount > 0 ? 'pass' : 'warning',
    checkedCellCount,
    mismatchCount,
    flags
  };
}

function categorize(direction: 'income' | 'expense', normalizedDescription: string, manifest: CashReportCategoryManifest): string {
  const categories = direction === 'expense' ? manifest.expense_categories : manifest.income_categories;
  const priority = direction === 'expense'
    ? ['electricity', 'rw_rt_fee', 'security', 'cleaning', 'utilities', 'bank_admin', 'community_event', 'social_gift']
    : ['dues_aggregate', 'program_contribution', 'bank_interest', 'refund_or_correction'];
  for (const key of priority) {
    const config = categories[key];
    if (!config || config.fallback) continue;
    if ((config.keywords ?? []).some((keyword) => keyword && normalizedDescription.includes(keyword))) return key;
  }
  for (const [key, config] of Object.entries(categories)) {
    if (config.fallback || priority.includes(key)) continue;
    if ((config.keywords ?? []).some((keyword) => keyword && normalizedDescription.includes(keyword))) return key;
  }
  if (direction === 'income' && normalizedDescription.includes('iuran')) return 'program_contribution';
  return direction === 'expense' ? 'other_expense' : 'other_income';
}

function detectTransferDirection(normalizedDescription: string, section: CashReportSectionKey): 'bca_to_cash' | 'cash_to_bca' | null {
  if (isBankAdminDescription(normalizedDescription)) return null;
  const hasBcaCashMovement = /(pemindahan|penarikan|tarik)/.test(normalizedDescription);
  const hasCashBcaMovement = /(setor|pemindahan)/.test(normalizedDescription);
  const explicitBcaToCash = hasBcaCashMovement && /(ke cash|dari rekening|tarik tunai|penarikan cash|tarik cash)/.test(normalizedDescription);
  const explicitCashToBca = hasCashBcaMovement && /(ke rekening|ke bank|dari cash)/.test(normalizedDescription);
  if (explicitBcaToCash && (section === 'expense_bca' || section === 'income_cash')) return 'bca_to_cash';
  if (explicitCashToBca && (section === 'expense_cash' || section === 'income_bca')) return 'cash_to_bca';
  if ((explicitBcaToCash || explicitCashToBca) && (section === 'income_combined' || section === 'expense_combined')) return 'bca_to_cash';
  return null;
}

function hasAmbiguousTransferKeyword(normalizedDescription: string): boolean {
  if (isBankAdminDescription(normalizedDescription)) return false;
  return /(transfer|pindah|pemindahan|penarikan|tarik tunai|tarik cash|tarik kas|setor tunai|setor rekening)/.test(normalizedDescription);
}

function isBankAdminDescription(normalizedDescription: string): boolean {
  return /(biaya admin|biaya transfer|admin bank|admin rekening|biaya rekening)/.test(normalizedDescription);
}

function formulaCoveredRows(formula: string | null): Set<number> {
  const rows = new Set<number>();
  if (!formula) return rows;
  const maxRow = cashReportHistoryParserLimits.maxRowsPerSheet;
  const validEndpoint = (raw: string): number => {
    const row = Number(raw);
    if (!Number.isSafeInteger(row) || row < 1 || row > maxRow) {
      throw new Error(`Endpoint range formula berada di luar batas row parser (${maxRow}).`);
    }
    return row;
  };
  const rangePattern = /\bF\$?(\d+)\s*:\s*F\$?(\d+)\b/gi;
  const consumed = new Set<string>();
  for (const match of formula.matchAll(rangePattern)) {
    const start = validEndpoint(match[1]);
    const end = validEndpoint(match[2]);
    for (let row = Math.min(start, end); row <= Math.max(start, end); row += 1) rows.add(row);
    consumed.add(match[0].toLowerCase());
  }
  let withoutRanges = formula;
  for (const text of consumed) withoutRanges = withoutRanges.replace(new RegExp(escapeRegExp(text), 'i'), '');
  for (const match of withoutRanges.matchAll(/\bF\$?(\d+)\b/gi)) rows.add(validEndpoint(match[1]));
  return rows;
}

function parseAmount(raw: string, context = 'nominal'): { amountSen: number; negative: boolean } {
  const value = raw.trim();
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const decimalParts = exactDecimalParts(unsigned);
  if (!decimalParts) throw new Error(`Nominal bukan decimal exact yang valid pada ${context}.`);
  const { integerPart, fractionPart } = decimalParts;
  if (fractionPart.length > 2 && /[1-9]/.test(fractionPart.slice(2))) {
    throw new Error(`Nominal memiliki lebih dari dua desimal atau noise floating-point pada ${context}.`);
  }
  const cents = Number(integerPart) * 100 + Number((fractionPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) throw new Error('Nominal melebihi integer aman.');
  return { amountSen: negative ? -cents : cents, negative };
}

function exactDecimalParts(unsigned: string): { integerPart: string; fractionPart: string } | null {
  const plain = /^(\d+)(?:\.(\d+))?$/.exec(unsigned);
  if (plain) return { integerPart: plain[1], fractionPart: plain[2] ?? '' };
  const scientific = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(unsigned);
  if (!scientific) return null;
  const exponent = Number(scientific[3]);
  if (!Number.isInteger(exponent) || exponent < -20 || exponent > 20) return null;
  const digits = `${scientific[1]}${scientific[2] ?? ''}`;
  const fractionalLength = (scientific[2] ?? '').length - exponent;
  if (fractionalLength <= 0) return { integerPart: `${digits}${'0'.repeat(-fractionalLength)}`, fractionPart: '' };
  if (fractionalLength >= digits.length) return { integerPart: '0', fractionPart: `${'0'.repeat(fractionalLength - digits.length)}${digits}` };
  const splitAt = digits.length - fractionalLength;
  return { integerPart: digits.slice(0, splitAt), fractionPart: digits.slice(splitAt) };
}

function parseRequiredAmount(raw: string | null, context: string): number {
  if (raw === null || raw.trim() === '') throw new Error(`Nominal wajib kosong pada ${context}.`);
  return parseAmount(raw).amountSen;
}

function parseDatePrefix(description: string, period: string): { iso: string; monthMatchesSheet: boolean } | null {
  const match = /^\s*(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?(?=\s|$)/.exec(description);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const sheetYear = Number(period.slice(0, 4));
  const sheetMonth = Number(period.slice(5, 7));
  let year = sheetYear;
  if (match[3]) {
    const parsedYear = Number(match[3]);
    year = parsedYear < 100 ? 2000 + parsedYear : parsedYear;
  }
  if (!validDate(year, month, day)) return null;
  return { iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, monthMatchesSheet: month === sheetMonth };
}

function parseDetailDate(raw: string | null, period: string): string | null {
  if (raw === null || raw.trim() === '') return null;
  const trimmed = raw.trim();
  const prefix = parseDatePrefix(trimmed, period);
  if (prefix) return prefix.iso;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const serial = Number(trimmed);
  if (!Number.isFinite(serial) || serial < 20000 || serial > 60000) return null;
  const millis = Math.round((serial - 25569) * 86400 * 1000);
  return isoDate(new Date(millis));
}

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isValidHistoricalPeriod(period: string): boolean {
  return period >= '2024-05' && period <= '2026-11';
}

function addOneMonth(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
}

function scopeForChain(from: CashReportPeriodReport, to: CashReportPeriodReport): CashReportChainCheck['scope'] {
  if (from.layout === 'canonical_split' && to.layout === 'canonical_split') return 'per_account';
  if (from.layout === 'legacy_combined' && to.layout === 'canonical_split') return 'combined_to_split';
  return 'combined_total';
}

function operationalIncomeTotal(entry: ExtractedSheet): number {
  const workbookTotal = entry.layout === 'legacy_combined' ? entry.workbookTotals.incomeCombined : entry.workbookTotals.incomeBca + entry.workbookTotals.incomeCash;
  const transferTotal = entry.rows.filter((row) => row.direction === 'income' && row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  return workbookTotal - transferTotal;
}

function operationalExpenseTotal(entry: ExtractedSheet): number {
  const workbookTotal = entry.layout === 'legacy_combined' ? entry.workbookTotals.expenseCombined : entry.workbookTotals.expenseBca + entry.workbookTotals.expenseCash;
  const transferTotal = entry.rows.filter((row) => row.direction === 'expense' && row.isInternalTransfer && row.amountSen !== null).reduce((total, row) => total + (row.amountSen ?? 0), 0);
  return workbookTotal - transferTotal;
}

function sumBalances(balances: Partial<Record<CashReportAccountKey, number>>): number {
  return Object.values(balances).reduce((total, value) => total + (value ?? 0), 0);
}

function emptyTotals(): CashReportPeriodReport['workbookTotals'] {
  return { incomeBca: 0, expenseBca: 0, incomeCash: 0, expenseCash: 0, incomeCombined: 0, expenseCombined: 0 };
}

function totalKeyForSection(section: CashReportSectionKey): keyof CashReportPeriodReport['workbookTotals'] {
  switch (section) {
    case 'income_bca': return 'incomeBca';
    case 'expense_bca': return 'expenseBca';
    case 'income_cash': return 'incomeCash';
    case 'expense_cash': return 'expenseCash';
    case 'income_combined': return 'incomeCombined';
    case 'expense_combined': return 'expenseCombined';
  }
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeLabelForGrouping(normalizedDescription: string): string {
  return normalizedDescription.replace(/^\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?(?=\s|$)\s*/, '').trim();
}

function isColumnHeaderLabel(normalized: string): boolean {
  return ['no', 'tanggal', 'uraian', 'keterangan', 'nominal', 'jumlah', 'akun', 'saldo'].includes(normalized);
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function cellAt(sheet: ParsedXlsxSheet, row: number, column: number): ParsedXlsxCell | undefined {
  return sheet.cells.find((cell) => cell.row === row && cell.column === column);
}

function findExactLabel(sheet: ParsedXlsxSheet, label: string): ParsedXlsxCell | undefined {
  return sheet.cells.find((cell) => cell.column <= 8 && normalizeText(cell.value ?? '') === label);
}

function requiredLabel(sheet: ParsedXlsxSheet, label: string): ParsedXlsxCell {
  const cell = findExactLabel(sheet, label);
  if (!cell) throw new Error(`Label section wajib tidak ditemukan pada sheet ${sheet.name}.`);
  return cell;
}

function requiredAnyLabel(sheet: ParsedXlsxSheet, labels: readonly string[]): ParsedXlsxCell {
  for (const label of labels) {
    const cell = findExactLabel(sheet, label);
    if (cell) return cell;
  }
  throw new Error(`Label section wajib tidak ditemukan pada sheet ${sheet.name}.`);
}

function requiredLabelAfter(sheet: ParsedXlsxSheet, label: string, row: number): ParsedXlsxCell {
  const cell = sheet.cells.find((entry) => entry.column <= 8 && entry.row > row && normalizeText(entry.value ?? '') === label);
  if (!cell) throw new Error(`Label section wajib tidak ditemukan pada sheet ${sheet.name}.`);
  return cell;
}

function hasExactLabel(sheet: ParsedXlsxSheet, label: string): boolean {
  return findExactLabel(sheet, label) !== undefined;
}

function requiredAmountCell(sheet: ParsedXlsxSheet, row: number, column: number, context: string): ParsedXlsxCell {
  const cell = cellAt(sheet, row, column);
  if (!cell) throw new Error(`Sel nominal wajib tidak ditemukan pada ${context} row ${row}.`);
  return cell;
}

function findClosingLegacyCell(sheet: ParsedXlsxSheet, startRow: number): ParsedXlsxCell | undefined {
  for (const cell of sheet.cells.filter((entry) => entry.row >= startRow && entry.column <= 8).sort((a, b) => a.row - b.row || a.column - b.column)) {
    const label = normalizeText(cell.value ?? '');
    if (label === 'sisa saldo' || label.startsWith('total saldo akhir')) {
      return cellAt(sheet, cell.row, 6);
    }
  }
  return undefined;
}

function compareRowOrder(a: CashReportNormalizedRow, b: CashReportNormalizedRow): number {
  return a.provenance.row - b.provenance.row || a.key.localeCompare(b.key);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

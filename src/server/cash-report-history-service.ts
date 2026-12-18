import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from './db/index.js';
import { cashReportDetailRows, cashReportPeriodAccounts, cashReportPeriods, cashReportRows } from './db/schema.js';
import { isValidMonth } from '../shared/domain.js';

export const historicalCashReportFirstMonth = '2024-05';
export const historicalCashReportLastMonth = '2026-11';

export type HistoricalCashReportAccount = {
  accountKey: 'bca' | 'cash' | 'legacy_combined';
  label: string;
  openingBalanceSen: number;
  closingBalanceSen: number;
  workbookIncomeSen: number;
  workbookExpenseSen: number;
  rowIncomeSen: number;
  rowExpenseSen: number;
  transferInSen: number;
  transferOutSen: number;
  reconciliationStatus: 'pass' | 'fail';
  reconciliationDifferenceSen: number;
};

export type HistoricalCashReportRow = {
  accountKey: 'bca' | 'cash' | 'legacy_combined';
  accountLabel: string;
  section: string;
  direction: 'income' | 'expense';
  description: string;
  normalizedLabel: string;
  sourceCategoryKey: string;
  amountSen: number;
  transactionDate: string | null;
  dateGranularity: 'day' | 'period_aggregate';
  isInternalTransfer: boolean;
  transferDirection: 'in' | 'out' | null;
  transferPairStatus: string;
  flags: Array<{ code: string; severity: string }>;
};

export type HistoricalCashReportDetailRow = {
  detailDate: string | null;
  description: string;
  amountSen: number | null;
  dateInPeriod: boolean | null;
  flags: Array<{ code: string; severity: string }>;
};

export type HistoricalCashReportReady = {
  status: 'ready';
  source: 'historical_workbook';
  readOnly: true;
  month: string;
  layout: 'canonical_split' | 'legacy_combined';
  verdict: 'ready' | 'review' | 'blocked';
  notice: string;
  period: { startDate: string; endDate: string };
  accounts: HistoricalCashReportAccount[];
  incomeRows: HistoricalCashReportRow[];
  expenseRows: HistoricalCashReportRow[];
  transferRows: HistoricalCashReportRow[];
  expenseDetails: HistoricalCashReportDetailRow[];
  reviewCounts: {
    flags: number;
    transferPairs: number;
    unmatchedTransfers: number;
    ambiguousTransfers: number;
  };
};

export type HistoricalCashReportUnavailable = {
  status: 'unavailable';
  source: 'historical_workbook';
  readOnly: true;
  month: string;
  reason: 'before_available_range' | 'after_historical_range' | 'not_imported';
  message: string;
};

export type HistoricalCashReportResponse = HistoricalCashReportReady | HistoricalCashReportUnavailable;
export type ViewerHistoricalCashReportReady = Omit<HistoricalCashReportReady, 'incomeRows' | 'expenseRows' | 'transferRows' | 'expenseDetails'> & {
  projection: 'viewer';
  incomeRows: HistoricalCashReportRow[];
  expenseRows: HistoricalCashReportRow[];
  transferRows: HistoricalCashReportRow[];
  expenseDetails: HistoricalCashReportDetailRow[];
};

const notice = 'Laporan historis hasil impor workbook lama. Data ini read-only dan bukan pembukuan kas berjalan.';

export function getHistoricalCashReport(db: AppDatabase, month: string): HistoricalCashReportResponse {
  if (!isValidMonth(month)) throw new Error('Bulan laporan historis harus memakai format YYYY-MM.');
  if (month < historicalCashReportFirstMonth) return unavailable(month, 'before_available_range');
  if (month > historicalCashReportLastMonth) return unavailable(month, 'after_historical_range');
  const period = db.select().from(cashReportPeriods).where(eq(cashReportPeriods.period, month)).get();
  if (!period) return unavailable(month, 'not_imported');

  const accounts = db.select().from(cashReportPeriodAccounts)
    .where(eq(cashReportPeriodAccounts.periodId, period.id))
    .orderBy(asc(cashReportPeriodAccounts.id))
    .all()
    .map((account) => ({
      accountKey: account.accountKey,
      label: historicalAccountLabel(account.accountKey),
      openingBalanceSen: account.openingBalanceSen,
      closingBalanceSen: account.closingBalanceSen,
      workbookIncomeSen: account.workbookIncomeSen,
      workbookExpenseSen: account.workbookExpenseSen,
      rowIncomeSen: account.rowIncomeSen,
      rowExpenseSen: account.rowExpenseSen,
      transferInSen: account.transferInSen,
      transferOutSen: account.transferOutSen,
      reconciliationStatus: account.reconciliationStatus,
      reconciliationDifferenceSen: account.reconciliationDifferenceSen
    }));
  const rows = db.select().from(cashReportRows)
    .where(eq(cashReportRows.periodId, period.id))
    .orderBy(asc(cashReportRows.id))
    .all()
    .map((row): HistoricalCashReportRow => ({
      accountKey: row.accountKey,
      accountLabel: historicalAccountLabel(row.accountKey),
      section: row.section,
      direction: row.direction,
      description: row.description,
      normalizedLabel: row.normalizedLabel,
      sourceCategoryKey: row.sourceCategoryKey,
      amountSen: row.amountSen,
      transactionDate: row.transactionDate,
      dateGranularity: row.dateGranularity,
      isInternalTransfer: row.isInternalTransfer,
      transferDirection: row.transferDirection === 'in' || row.transferDirection === 'out' ? row.transferDirection : null,
      transferPairStatus: row.transferPairStatus,
      flags: publicFlags(row.flagsJson)
    }));
  const expenseDetails = db.select().from(cashReportDetailRows)
    .where(eq(cashReportDetailRows.periodId, period.id))
    .orderBy(asc(cashReportDetailRows.id))
    .all()
    .map((row) => ({
      detailDate: row.detailDate,
      description: row.description,
      amountSen: row.amountSen,
      dateInPeriod: row.dateInPeriod,
      flags: publicFlags(row.flagsJson)
    }));

  return {
    status: 'ready',
    source: 'historical_workbook',
    readOnly: true,
    month,
    layout: period.layout,
    verdict: period.verdict,
    notice,
    period: historicalBookPeriod(month),
    accounts,
    incomeRows: rows.filter((row) => row.direction === 'income' && !row.isInternalTransfer),
    expenseRows: rows.filter((row) => row.direction === 'expense' && !row.isInternalTransfer),
    transferRows: rows.filter((row) => row.isInternalTransfer),
    expenseDetails,
    reviewCounts: {
      flags: publicFlags(period.flagsJson).length,
      transferPairs: period.transferPairCount,
      unmatchedTransfers: period.unmatchedTransferCount,
      ambiguousTransfers: period.ambiguousTransferCount
    }
  };
}

export function projectHistoricalCashReportForViewer(report: HistoricalCashReportReady): ViewerHistoricalCashReportReady {
  const projectRow = (row: HistoricalCashReportRow): HistoricalCashReportRow => {
    const label = viewerRowLabel(row);
    return {
      ...row,
      description: label,
      normalizedLabel: label
    };
  };
  return {
    ...report,
    projection: 'viewer',
    incomeRows: report.incomeRows.map(projectRow),
    expenseRows: report.expenseRows.map(projectRow),
    transferRows: report.transferRows.map(projectRow),
    expenseDetails: report.expenseDetails.map((row) => ({ ...row, description: 'Pengeluaran' }))
  };
}

function unavailable(month: string, reason: HistoricalCashReportUnavailable['reason']): HistoricalCashReportUnavailable {
  return {
    status: 'unavailable',
    source: 'historical_workbook',
    readOnly: true,
    month,
    reason,
    message: 'Data tidak tersedia untuk periode historis ini.'
  };
}

function historicalBookPeriod(month: string): { startDate: string; endDate: string } {
  const [yearRaw, monthRaw] = month.split('-');
  const year = Number(yearRaw);
  const monthNumber = Number(monthRaw);
  return {
    startDate: isoDate(new Date(Date.UTC(year, monthNumber - 2, 25))),
    endDate: isoDate(new Date(Date.UTC(year, monthNumber - 1, 24)))
  };
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function historicalAccountLabel(accountKey: 'bca' | 'cash' | 'legacy_combined'): string {
  if (accountKey === 'bca') return 'Rekening BCA';
  if (accountKey === 'cash') return 'Cash';
  return 'BCA + Cash (akun gabungan workbook)';
}

function publicFlags(json: string): Array<{ code: string; severity: string }> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((flag) => {
      if (!flag || typeof flag !== 'object') return [];
      const entry = flag as { code?: unknown; severity?: unknown };
      return typeof entry.code === 'string' && typeof entry.severity === 'string'
        ? [{ code: entry.code, severity: entry.severity }]
        : [];
    });
  } catch {
    return [];
  }
}

function viewerRowLabel(row: HistoricalCashReportRow): string {
  if (row.isInternalTransfer) return 'Pemindahan dana';
  if (row.direction === 'expense') return 'Pengeluaran';
  if (row.sourceCategoryKey.startsWith('dues')) return 'Iuran warga';
  return 'Penerimaan lain';
}

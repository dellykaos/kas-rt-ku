import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { isValidMonth } from '../shared/domain.js';
import type {
  CashReportAccountKey,
  CashReportHistoryAnalysis,
  CashReportNormalizedRow,
  CashReportPeriodReport
} from './cash-report-history.js';

export const cashReportHistoryContractVersion = 1;

export type CashReportHistoryRowDecision = {
  rowKey: string;
  action: 'include' | 'exclude';
  reasonCode: string;
};

export type CashReportHistoryManifest = {
  schemaVersion: number;
  contractVersion: number;
  kind: 'cash_report_history_import';
  generatedAt: string;
  dryRun: boolean;
  apply: boolean;
  databaseWrites: number;
  categoryManifestVersion: string;
  inputFingerprint: string;
  resultFingerprint: string;
  analysis: CashReportHistoryAnalysis;
  rowDecisions: CashReportHistoryRowDecision[];
  approval: null | {
    batchId: string;
    operatorLabel: string;
    approvedAt: string;
    targetFingerprint: string;
  };
};

export type ApplyCashReportHistoryResult = {
  status: 'applied' | 'replayed';
  batchId: string;
  insertedPeriodCount: number;
  insertedRowCount: number;
  excludedRowCount: number;
  insertedDetailRowCount: number;
};

type ApprovedManifest = CashReportHistoryManifest & {
  approval: NonNullable<CashReportHistoryManifest['approval']>;
};

export function cashReportHistoryResultFingerprint(analysis: CashReportHistoryAnalysis): string {
  return sha256(stableStringify(analysis));
}

export function createCashReportHistoryManifestDraft(analysis: CashReportHistoryAnalysis): CashReportHistoryManifest {
  return {
    schemaVersion: cashReportHistoryContractVersion,
    contractVersion: cashReportHistoryContractVersion,
    kind: 'cash_report_history_import',
    generatedAt: new Date().toISOString(),
    dryRun: true,
    apply: false,
    databaseWrites: 0,
    categoryManifestVersion: analysis.categoryManifestVersion,
    inputFingerprint: analysis.inputFingerprint,
    resultFingerprint: cashReportHistoryResultFingerprint(analysis),
    analysis,
    rowDecisions: analysis.rows.map(defaultDecisionForRow),
    approval: null
  };
}

export function computeCashReportTargetFingerprint(sqlite: Database.Database): string {
  return sha256(stableStringify({
    schemaVersion: cashReportHistoryContractVersion,
    batches: tableRows(sqlite, 'SELECT * FROM cash_report_import_batches ORDER BY id'),
    periods: tableRows(sqlite, 'SELECT * FROM cash_report_periods ORDER BY id'),
    periodAccounts: tableRows(sqlite, 'SELECT * FROM cash_report_period_accounts ORDER BY id'),
    rows: tableRows(sqlite, 'SELECT * FROM cash_report_rows ORDER BY id'),
    detailRows: tableRows(sqlite, 'SELECT * FROM cash_report_detail_rows ORDER BY id')
  }));
}

export function applyCashReportHistory(input: {
  sqlite: Database.Database;
  manifest: unknown;
  inputFingerprint: string;
  resultFingerprint: string;
  now?: () => Date;
}): ApplyCashReportHistoryResult {
  const manifest = validateManifestShape(input.manifest);
  const now = input.now?.() ?? new Date();
  const createdAt = now.toISOString();
  const actualResultFingerprint = cashReportHistoryResultFingerprint(manifest.analysis);
  if (actualResultFingerprint !== manifest.resultFingerprint) {
    throw new Error('Manifest berubah atau fingerprint hasil dry-run tidak cocok.');
  }
  if (manifest.inputFingerprint !== input.inputFingerprint) {
    throw new Error('Fingerprint sumber tidak cocok dengan manifest.');
  }
  const manifestSha256 = sha256(stableStringify(manifest));
  const payloadHash = sha256(stableStringify({ analysis: manifest.analysis, rowDecisions: manifest.rowDecisions }));
  const includeRows = rowsToInsert(manifest);
  const detailRows = manifest.analysis.detailRows;

  let outcome: ApplyCashReportHistoryResult | null = null;
  const transaction = input.sqlite.transaction(() => {
    const existingBatch = input.sqlite.prepare(`
      SELECT id, contract_version AS contractVersion, input_fingerprint AS inputFingerprint,
        result_fingerprint AS resultFingerprint, target_fingerprint AS targetFingerprint,
        manifest_sha256 AS manifestSha256, payload_hash AS payloadHash,
        inserted_period_count AS insertedPeriodCount, inserted_row_count AS insertedRowCount
      FROM cash_report_import_batches WHERE id = ?
    `).get(manifest.approval.batchId) as {
      contractVersion: number;
      inputFingerprint: string;
      resultFingerprint: string;
      targetFingerprint: string;
      manifestSha256: string;
      payloadHash: string;
    } | undefined;

    if (existingBatch) {
      const identical = existingBatch.contractVersion === cashReportHistoryContractVersion
        && existingBatch.inputFingerprint === manifest.inputFingerprint
        && existingBatch.resultFingerprint === manifest.resultFingerprint
        && existingBatch.targetFingerprint === manifest.approval.targetFingerprint
        && existingBatch.manifestSha256 === manifestSha256
        && existingBatch.payloadHash === payloadHash;
      if (!identical) throw new Error('Batch laporan historis sudah ada dengan payload berbeda; overwrite ditolak.');
      outcome = {
        status: 'replayed',
        batchId: manifest.approval.batchId,
        insertedPeriodCount: 0,
        insertedRowCount: 0,
        excludedRowCount: 0,
        insertedDetailRowCount: 0
      };
      return;
    }

    if (actualResultFingerprint !== input.resultFingerprint) {
      throw new Error('Fingerprint hasil dry-run tidak cocok dengan analisis sumber saat ini.');
    }
    if (computeCashReportTargetFingerprint(input.sqlite) !== manifest.approval.targetFingerprint) {
      throw new Error('Fingerprint target tidak cocok; dry-run basi atau database berubah.');
    }

    const periodConflict = input.sqlite.prepare(`
      SELECT period FROM cash_report_periods WHERE period = ? LIMIT 1
    `);
    for (const period of manifest.analysis.periods) {
      if (periodConflict.get(period.period)) {
        throw new Error(`Konflik laporan historis periode ${period.period} yang sudah ada; overwrite ditolak.`);
      }
    }
    const rowConflict = input.sqlite.prepare('SELECT row_key AS rowKey FROM cash_report_rows WHERE row_key = ? LIMIT 1');
    for (const row of includeRows) {
      if (rowConflict.get(row.key)) {
        throw new Error('Konflik baris laporan historis yang sudah ada; overwrite ditolak.');
      }
    }

    input.sqlite.prepare(`
      INSERT INTO cash_report_import_batches (
        id, contract_version, input_fingerprint, result_fingerprint, target_fingerprint,
        manifest_sha256, payload_hash, operator_label, inserted_period_count, inserted_row_count,
        excluded_row_count, inserted_detail_row_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      manifest.approval.batchId,
      cashReportHistoryContractVersion,
      manifest.inputFingerprint,
      manifest.resultFingerprint,
      manifest.approval.targetFingerprint,
      manifestSha256,
      payloadHash,
      manifest.approval.operatorLabel,
      manifest.analysis.periods.length,
      includeRows.length,
      manifest.rowDecisions.length - includeRows.length,
      detailRows.length,
      createdAt
    );

    const insertPeriod = input.sqlite.prepare(`
      INSERT INTO cash_report_periods (
        batch_id, period, layout, verdict, source_sheet_name, flags_json,
        transfer_pair_count, unmatched_transfer_count, ambiguous_transfer_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertAccount = input.sqlite.prepare(`
      INSERT INTO cash_report_period_accounts (
        period_id, account_key, opening_balance_sen, closing_balance_sen,
        workbook_income_sen, workbook_expense_sen, row_income_sen, row_expense_sen,
        transfer_in_sen, transfer_out_sen, reconciliation_status, reconciliation_difference_sen
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRow = input.sqlite.prepare(`
      INSERT INTO cash_report_rows (
        period_id, batch_id, row_key, account_key, section, direction, description, normalized_label,
        source_category_key, amount_sen, transaction_date, date_granularity, is_internal_transfer,
        transfer_direction, transfer_pair_status, transfer_pair_id, included_in_total_formula,
        flags_json, provenance_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertDetail = input.sqlite.prepare(`
      INSERT INTO cash_report_detail_rows (
        period_id, batch_id, row_key, detail_date, description, amount_sen, date_in_period,
        flags_json, provenance_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const periodIds = new Map<string, number>();
    const rowsByPeriod = new Map<string, CashReportNormalizedRow[]>();
    for (const row of includeRows) {
      rowsByPeriod.set(row.period, [...(rowsByPeriod.get(row.period) ?? []), row]);
    }
    for (const period of manifest.analysis.periods) {
      const inserted = insertPeriod.run(
        manifest.approval.batchId,
        period.period,
        period.layout,
        period.verdict,
        sourceSheetNameForPeriod(manifest.analysis, period.period),
        JSON.stringify(period.flags),
        period.transferPairCount,
        period.unmatchedTransferCount,
        period.ambiguousTransferCount,
        createdAt
      );
      const periodId = Number(inserted.lastInsertRowid);
      periodIds.set(period.period, periodId);
      for (const account of accountRowsForPeriod(period)) {
        insertAccount.run(
          periodId,
          account.accountKey,
          account.openingBalanceSen,
          account.closingBalanceSen,
          account.workbookIncomeSen,
          account.workbookExpenseSen,
          account.rowIncomeSen,
          account.rowExpenseSen,
          account.transferInSen,
          account.transferOutSen,
          account.reconciliationStatus,
          account.reconciliationDifferenceSen
        );
      }
      for (const row of rowsByPeriod.get(period.period) ?? []) {
        insertRow.run(
          periodId,
          manifest.approval.batchId,
          row.key,
          row.account,
          row.section,
          row.direction,
          row.description,
          row.normalizedLabel,
          row.sourceCategoryKey,
          row.amountSen,
          row.transactionDate,
          row.dateGranularity,
          row.isInternalTransfer ? 1 : 0,
          row.transferDirection,
          row.transferPairStatus,
          row.transferPairId,
          row.includedInTotalFormula ? 1 : 0,
          JSON.stringify(row.flags),
          JSON.stringify(publicProvenance(row)),
          createdAt
        );
      }
      for (const detail of detailRows.filter((entry) => entry.period === period.period)) {
        insertDetail.run(
          periodId,
          manifest.approval.batchId,
          detail.key,
          detail.date,
          detail.description,
          detail.amountSen,
          detail.dateInPeriod === null ? null : detail.dateInPeriod ? 1 : 0,
          JSON.stringify(detail.flags),
          JSON.stringify({ source: 'detail_pengeluaran', sheetRow: detail.row }),
          createdAt
        );
      }
    }

    outcome = {
      status: 'applied',
      batchId: manifest.approval.batchId,
      insertedPeriodCount: manifest.analysis.periods.length,
      insertedRowCount: includeRows.length,
      excludedRowCount: manifest.rowDecisions.length - includeRows.length,
      insertedDetailRowCount: detailRows.length
    };
  });
  transaction.immediate();
  if (!outcome) throw new Error('Apply laporan kas historis gagal tanpa hasil.');
  return outcome;
}

function defaultDecisionForRow(row: CashReportNormalizedRow): CashReportHistoryRowDecision {
  if (row.disposition === 'rejected') {
    return { rowKey: row.key, action: 'exclude', reasonCode: `excluded_${row.rejectionReason ?? 'rejected'}` };
  }
  if (row.disposition === 'duplicate') {
    return { rowKey: row.key, action: 'exclude', reasonCode: 'excluded_duplicate_cross_sheet_or_file' };
  }
  if (row.flags.some((flag) => flag.severity === 'blocking')) {
    return { rowKey: row.key, action: 'exclude', reasonCode: 'excluded_blocking_conflict_requires_review' };
  }
  return {
    rowKey: row.key,
    action: 'include',
    reasonCode: row.disposition === 'candidate' ? 'candidate_in_batch' : 'conflict_preserved_for_historical_fidelity'
  };
}

function validateManifestShape(value: unknown): ApprovedManifest {
  const manifest = value as Partial<CashReportHistoryManifest>;
  if (!manifest || typeof manifest !== 'object') throw new Error('Manifest laporan historis tidak valid.');
  if (manifest.schemaVersion !== cashReportHistoryContractVersion
    || manifest.contractVersion !== cashReportHistoryContractVersion
    || manifest.kind !== 'cash_report_history_import'
    || manifest.dryRun !== true
    || manifest.apply !== false
    || manifest.databaseWrites !== 0) {
    throw new Error('Versi atau jenis manifest laporan historis tidak didukung.');
  }
  if (typeof manifest.generatedAt !== 'string' || Number.isNaN(Date.parse(manifest.generatedAt))) {
    throw new Error('Waktu generated manifest tidak valid.');
  }
  for (const fingerprint of [manifest.inputFingerprint, manifest.resultFingerprint]) {
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Fingerprint manifest tidak valid.');
  }
  if (!manifest.analysis || !Array.isArray(manifest.analysis.rows) || !Array.isArray(manifest.analysis.periods) || !Array.isArray(manifest.analysis.detailRows)) {
    throw new Error('Manifest tidak memuat hasil dry-run lengkap.');
  }
  if (!Array.isArray(manifest.rowDecisions)) {
    throw new Error('Manifest tidak memuat keputusan baris lengkap.');
  }
  if (!manifest.approval || typeof manifest.approval !== 'object') {
    throw new Error('Manifest laporan historis belum memiliki approval operator.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/.test(manifest.approval.batchId)) throw new Error('Batch id approval tidak valid.');
  if (typeof manifest.approval.operatorLabel !== 'string' || manifest.approval.operatorLabel.trim().length < 2 || manifest.approval.operatorLabel.length > 80) {
    throw new Error('Identitas operator approval tidak valid.');
  }
  if (typeof manifest.approval.approvedAt !== 'string' || Number.isNaN(Date.parse(manifest.approval.approvedAt))) throw new Error('Waktu approval tidak valid.');
  if (!/^[a-f0-9]{64}$/.test(manifest.approval.targetFingerprint)) throw new Error('Fingerprint target approval tidak valid.');
  const approved = manifest as ApprovedManifest;
  validateAnalysisShape(approved.analysis);
  validateDecisionCoverage(approved);
  return approved;
}

function validateAnalysisShape(analysis: CashReportHistoryAnalysis): void {
  const periods = new Set<string>();
  for (const period of analysis.periods) {
    if (!isValidMonth(period.period)) throw new Error('Periode laporan historis tidak valid.');
    if (periods.has(period.period)) throw new Error('Periode duplikat pada hasil dry-run.');
    periods.add(period.period);
    if (!['canonical_split', 'legacy_combined'].includes(period.layout)) throw new Error('Layout periode tidak valid.');
    if (!['ready', 'review', 'blocked'].includes(period.verdict)) throw new Error('Verdict periode tidak valid.');
    const expectedAccounts = period.layout === 'canonical_split' ? ['bca', 'cash'] : ['legacy_combined'];
    for (const account of expectedAccounts) {
      if (!period.reconciliation[account as CashReportAccountKey]) throw new Error(`Rekonsiliasi akun ${account} untuk ${period.period} tidak lengkap.`);
    }
  }
  const rowKeys = new Set<string>();
  for (const row of analysis.rows) {
    if (!periods.has(row.period)) throw new Error('Baris dry-run menunjuk periode yang tidak ada.');
    if (!/^[a-f0-9]{64}$/.test(row.key) || rowKeys.has(row.key)) throw new Error('Row key dry-run tidak valid atau duplikat.');
    rowKeys.add(row.key);
    if (row.amountSen !== null && (!Number.isSafeInteger(row.amountSen) || row.amountSen === 0)) throw new Error('Nominal baris dry-run tidak valid.');
    if (row.transactionDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(row.transactionDate)) throw new Error('Tanggal baris dry-run tidak valid.');
    if (typeof row.description !== 'string' || row.description.length === 0 || row.description.length > 1024) throw new Error('Deskripsi baris dry-run tidak valid.');
  }
  const detailKeys = new Set<string>();
  for (const row of analysis.detailRows) {
    if (!periods.has(row.period)) throw new Error('Detail dry-run menunjuk periode yang tidak ada.');
    if (!/^[a-f0-9]{64}$/.test(row.key) || detailKeys.has(row.key)) throw new Error('Detail key dry-run tidak valid atau duplikat.');
    detailKeys.add(row.key);
    if (row.amountSen !== null && (!Number.isSafeInteger(row.amountSen) || row.amountSen === 0)) throw new Error('Nominal detail dry-run tidak valid.');
    if (typeof row.description !== 'string' || row.description.length === 0 || row.description.length > 1024) throw new Error('Deskripsi detail dry-run tidak valid.');
  }
}

function validateDecisionCoverage(manifest: ApprovedManifest): void {
  if (manifest.rowDecisions.length !== manifest.analysis.rows.length) {
    throw new Error('Setiap baris dry-run wajib memiliki tepat satu keputusan include/exclude.');
  }
  const rowByKey = new Map(manifest.analysis.rows.map((row) => [row.key, row]));
  const seen = new Set<string>();
  for (const decision of manifest.rowDecisions) {
    if (!/^[a-f0-9]{64}$/.test(decision.rowKey) || seen.has(decision.rowKey) || !rowByKey.has(decision.rowKey)) {
      throw new Error('Keputusan manifest tidak cocok satu-satu dengan baris dry-run.');
    }
    seen.add(decision.rowKey);
    if (decision.action !== 'include' && decision.action !== 'exclude') throw new Error('Aksi keputusan baris tidak valid.');
    if (typeof decision.reasonCode !== 'string' || !/^[a-z0-9][a-z0-9_]{1,79}$/.test(decision.reasonCode)) {
      throw new Error('Reason code keputusan baris wajib eksplisit.');
    }
    const row = rowByKey.get(decision.rowKey)!;
    if (decision.action === 'include' && (row.disposition === 'rejected' || row.amountSen === null || row.amountSen === 0)) {
      throw new Error('Baris rejected atau tanpa nominal non-zero tidak boleh diinclude.');
    }
  }
  if (seen.size !== rowByKey.size) throw new Error('Ada baris dry-run tanpa keputusan eksplisit.');
}

function rowsToInsert(manifest: ApprovedManifest): CashReportNormalizedRow[] {
  const includeKeys = new Set(manifest.rowDecisions.filter((decision) => decision.action === 'include').map((decision) => decision.rowKey));
  return manifest.analysis.rows.filter((row) => includeKeys.has(row.key));
}

function accountRowsForPeriod(period: CashReportPeriodReport): Array<{
  accountKey: CashReportAccountKey;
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
}> {
  const accountKeys = period.layout === 'canonical_split' ? ['bca', 'cash'] as const : ['legacy_combined'] as const;
  return accountKeys.map((accountKey) => {
    const reconciliation = period.reconciliation[accountKey];
    if (!reconciliation) throw new Error(`Rekonsiliasi akun ${accountKey} pada ${period.period} tidak lengkap.`);
    return {
      accountKey,
      openingBalanceSen: period.openingBalances[accountKey] ?? 0,
      closingBalanceSen: period.closingBalances[accountKey] ?? 0,
      workbookIncomeSen: workbookIncomeFor(period, accountKey),
      workbookExpenseSen: workbookExpenseFor(period, accountKey),
      rowIncomeSen: rowIncomeFor(period, accountKey),
      rowExpenseSen: rowExpenseFor(period, accountKey),
      transferInSen: reconciliation.transferInSen,
      transferOutSen: reconciliation.transferOutSen,
      reconciliationStatus: reconciliation.status,
      reconciliationDifferenceSen: reconciliation.differenceSen
    };
  });
}

function workbookIncomeFor(period: CashReportPeriodReport, account: CashReportAccountKey): number {
  if (account === 'bca') return period.workbookTotals.incomeBca;
  if (account === 'cash') return period.workbookTotals.incomeCash;
  return period.workbookTotals.incomeCombined;
}

function workbookExpenseFor(period: CashReportPeriodReport, account: CashReportAccountKey): number {
  if (account === 'bca') return period.workbookTotals.expenseBca;
  if (account === 'cash') return period.workbookTotals.expenseCash;
  return period.workbookTotals.expenseCombined;
}

function rowIncomeFor(period: CashReportPeriodReport, account: CashReportAccountKey): number {
  if (account === 'bca') return period.rowSums.incomeBca;
  if (account === 'cash') return period.rowSums.incomeCash;
  return period.rowSums.incomeCombined;
}

function rowExpenseFor(period: CashReportPeriodReport, account: CashReportAccountKey): number {
  if (account === 'bca') return period.rowSums.expenseBca;
  if (account === 'cash') return period.rowSums.expenseCash;
  return period.rowSums.expenseCombined;
}

function sourceSheetNameForPeriod(analysis: CashReportHistoryAnalysis, period: string): string {
  const row = analysis.rows.find((entry) => entry.period === period);
  if (!row) throw new Error(`Periode ${period} tidak memiliki provenance sheet.`);
  return row.provenance.sheetName;
}

function publicProvenance(row: CashReportNormalizedRow): Record<string, unknown> {
  return {
    workbookSha256: row.provenance.workbookSha256,
    sheetName: row.provenance.sheetName,
    sheetIndex: row.provenance.sheetIndex,
    row: row.provenance.row,
    descriptionColumn: row.provenance.descriptionColumn,
    amountColumn: row.provenance.amountColumn
  };
}

function tableRows(sqlite: Database.Database, query: string): unknown[] {
  return sqlite.prepare(query).all() as unknown[];
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
  return `{${entries.join(',')}}`;
}

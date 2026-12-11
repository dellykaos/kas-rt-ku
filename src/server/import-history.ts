import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { validateHouseNumber } from '../shared/domain.js';
import { cashBookPeriod } from '../shared/cash-ledger.js';

export type ImportLexicalClass = 'positive_like' | 'unpaid_like' | 'vacant_like' | 'pre_occupancy' | 'ambiguous' | 'blank';
export type ImportSemanticStatus = 'paid_historical' | 'unpaid' | 'vacant_not_billed' | 'pre_occupancy_not_billed' | 'unknown';
export type ImportDisposition = 'candidate' | 'held' | 'rejected';
export type ImportHistoryStoredStatus = Exclude<ImportSemanticStatus, 'unknown'>;
export type ImportFlagSeverity = 'warning' | 'hold' | 'blocking';

export type ImportFlag = {
  code: string;
  severity: ImportFlagSeverity;
};

export type ParsedXlsxCell = {
  ref: string;
  row: number;
  column: number;
  type: string;
  value: string | null;
  formula: string | null;
  styleIndex: number | null;
  nonDefaultFill: boolean;
};

export type ParsedXlsxSheet = {
  index: number;
  name: string;
  cells: readonly ParsedXlsxCell[];
};

export type ParsedXlsxWorkbook = {
  path: string;
  sha256: string;
  sheets: readonly ParsedXlsxSheet[];
};

export type ImportTargetSnapshot = {
  settings: {
    billingOpenDay: number;
    bookCutoffDay: number;
  };
  cashOpening: {
    status: 'confirmed' | 'unconfigured';
    month: string | null;
    confirmedAt: string | null;
  };
  households: readonly {
    id: number;
    houseNumber: number;
    houseLetter: string;
    label: string;
    uniqueCode: number;
    billingStartMonth: string;
    openingArrearsMonths: number;
  }[];
  paymentAllocations: readonly {
    paymentId: number;
    householdId: number;
    billMonth: string;
    amountSen: number;
  }[];
  monthlyHistory: readonly {
    householdId: number;
    billMonth: string;
    semanticStatus: ImportHistoryStoredStatus;
    batchId: string;
  }[];
};

export type ImportHouseholdResult = {
  canonicalHouseKey: string;
  houseNumber: number;
  houseLetter: string;
  mapping: 'existing' | 'planned-create';
  householdId: number | null;
  proposedBillingStartMonth: string | null;
  flags: ImportFlag[];
  controls: {
    arrearsPeriodCount: number | null;
    totalControlAmount: number | null;
    excludingVacantAmount: number | null;
    excludingVacantAndHardshipAmount: number | null;
  } | null;
};

export type ImportHouseholdMonthRecord = {
  canonicalHouseKey: string;
  billMonth: string;
  coverage: 'in_coverage';
  lexicalClass: ImportLexicalClass;
  semanticStatus: ImportSemanticStatus;
  disposition: ImportDisposition;
  evidenceKind: 'literal' | 'formula_cache';
  evidenceDate: string | null;
  supportFlags: {
    dateLike: boolean;
    amountLike: boolean;
    secondaryAmountLike: boolean;
    notePresent: boolean;
    nonDefaultFill: boolean;
  };
  flags: ImportFlag[];
  target: {
    mapping: 'existing' | 'planned-create';
    householdId: number | null;
  };
  provenance: {
    workbookSha256: string;
    sheetIndex: number;
    sheetName: string;
    row: number | null;
    column: number | null;
    representation: 'year_sheet';
    rawTokenHash: string | null;
    privateEvidenceRef: string;
  };
};

export type ImportReconciliationResult = {
  canonicalHouseKey: string;
  coverageStartMonth: string;
  coverageEndMonth: string;
  openingArrearsMonths: number | null;
  unpaidMonthsInCoverage: number | null;
  comparison: 'match' | 'mismatch' | 'not_comparable';
  limitation: string;
};

export type ImportRejectedInput = {
  reason: string;
  sheetName: string;
  row: number;
  column: number;
  digest: string;
};

export type ImportHistoryDryRunResult = {
  inputFingerprint: string;
  targetFingerprint: string;
  snapshot: {
    fileCount: number;
    canonicalSnapshotCount: number;
    duplicateSnapshotCount: number;
    hasConflict: boolean;
  };
  counts: {
    canonicalCandidates: number;
    candidate: number;
    held: number;
    rejected: number;
    unknown: number;
    conflicts: number;
    duplicateIdentical: number;
    plannedCreate: number;
    existingHousehold: number;
    importableStatuses: Record<ImportHistoryStoredStatus, number>;
  };
  sourceControls: {
    householdCount: number;
    coverageMonthCount: number;
    identitiesConsistent: boolean;
    semanticCounts: Record<ImportSemanticStatus, number>;
    lexicalCounts: Record<ImportLexicalClass, number>;
    householdControlMismatchCount: number;
  };
  reconciliation: ImportReconciliationResult[];
  households: ImportHouseholdResult[];
  records: ImportHouseholdMonthRecord[];
  rejectedInputs: ImportRejectedInput[];
};

type IdentitySuccess = {
  ok: true;
  canonicalKey: string;
  houseNumber: number;
  houseLetter: string;
};

type IdentityFailure = {
  ok: false;
  reason: 'unknown_identity';
  digest: string;
};

const coverageStartMonth = '2022-11';
const coverageEndMonth = '2026-12';
const annualLayouts = [
  { sheetName: '2026', year: 2026, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  { sheetName: '2025', year: 2025, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  { sheetName: '2024', year: 2024, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  { sheetName: '2023', year: 2023, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  { sheetName: '2022', year: 2022, months: [11, 12] }
] as const;

export function coverageMonths(): string[] {
  const result: string[] = [];
  let [year, month] = coverageStartMonth.split('-').map(Number);
  while (true) {
    const current = `${year}-${String(month).padStart(2, '0')}`;
    result.push(current);
    if (current === coverageEndMonth) break;
    month += 1;
    if (month === 13) {
      year += 1;
      month = 1;
    }
  }
  return result;
}

export function normalizeHouseIdentityCell(cell: ParsedXlsxCell): IdentitySuccess | IdentityFailure {
  const rawValue = cell.value ?? '';
  const digest = sha256(String(rawValue));
  if (cell.type === 'n') {
    const numeric = Number(rawValue);
    if (Number.isFinite(numeric) && Number.isInteger(numeric) && numeric >= 1 && numeric <= 99) {
      return finishIdentity(numeric, '', digest);
    }
    return { ok: false, reason: 'unknown_identity', digest };
  }

  const normalized = String(rawValue).trim().toUpperCase();
  const match = /^(\d{1,2})([A-I]?)$/.exec(normalized);
  if (!match) {
    return { ok: false, reason: 'unknown_identity', digest };
  }
  return finishIdentity(Number(match[1]), match[2] ?? '', digest);
}

function finishIdentity(houseNumber: number, houseLetter: string, digest: string): IdentitySuccess | IdentityFailure {
  if (!validateHouseNumber(houseNumber, houseLetter).ok) {
    return { ok: false, reason: 'unknown_identity', digest };
  }
  return {
    ok: true,
    canonicalKey: `${houseNumber}${houseLetter}`,
    houseNumber,
    houseLetter
  };
}

export function analyzeImportHistory(input: {
  workbooks: readonly ParsedXlsxWorkbook[];
  tokenMapping: Readonly<Record<string, ImportSemanticStatus>>;
  correctionNotePatterns?: readonly string[];
  target: ImportTargetSnapshot;
}): ImportHistoryDryRunResult {
  if (input.workbooks.length === 0) {
    throw new Error('Minimal satu workbook diperlukan untuk dry-run.');
  }
  const correctionNotePatterns = input.correctionNotePatterns ?? ['koreksi', 'pembatalan', 'batal', 'revisi'];
  const correctionRegexes = compileCorrectionPatterns(correctionNotePatterns);
  const months = coverageMonths();
  const sortedWorkbooks = [...input.workbooks].sort((left, right) => left.sha256.localeCompare(right.sha256));
  const canonicalFingerprints = sortedWorkbooks.map((workbook) => canonicalWorkbookFingerprint(workbook));
  const uniqueCanonicalFingerprints = [...new Set(canonicalFingerprints)];
  const snapshotConflict = uniqueCanonicalFingerprints.length !== 1;
  const primaryWorkbook = sortedWorkbooks[0];
  const duplicateSnapshotCount = canonicalFingerprints.length - uniqueCanonicalFingerprints.length;

  const extraction = extractPrimaryWorkbook(primaryWorkbook, months);
  const rejectedInputs = [...extraction.rejectedInputs];
  const targetFingerprint = computeImportTargetFingerprint(input.target);
  const opening = openingWindow(input.target);
  const targetHouseholds = new Map<string, ImportTargetSnapshot['households'][number]>();
  for (const household of input.target.households) {
    targetHouseholds.set(`${household.houseNumber}${household.houseLetter}`, household);
  }
  const activeAllocations = activeAllocationSet(input.target.paymentAllocations);
  const existingHistory = new Set(input.target.monthlyHistory.map((row) => `${row.householdId}|${row.billMonth}`));

  const records: ImportHouseholdMonthRecord[] = [];
  const reconciliation: ImportReconciliationResult[] = [];
  const householdResults: ImportHouseholdResult[] = [];
  const lexicalCounts = emptyCounts<ImportLexicalClass>(['positive_like', 'unpaid_like', 'vacant_like', 'pre_occupancy', 'ambiguous', 'blank']);
  const semanticCounts = emptyCounts<ImportSemanticStatus>(['paid_historical', 'unpaid', 'vacant_not_billed', 'pre_occupancy_not_billed', 'unknown']);
  const householdControlMismatchCount = extraction.households.filter((household) => household.controlMismatch).length;

  for (const household of extraction.households) {
    const targetHousehold = targetHouseholds.get(household.canonicalKey) ?? null;
    const mapping = targetHousehold ? 'existing' as const : 'planned-create' as const;
    const householdFlags: ImportFlag[] = [];
    if (household.controlMismatch) {
      householdFlags.push({ code: 'hardship_exclusion_present', severity: 'warning' });
    }
    if (!extraction.identitiesConsistent) {
      householdFlags.push({ code: 'identity_set_mismatch', severity: 'blocking' });
    }
    if (household.identityCollision) {
      householdFlags.push({ code: 'identity_collision', severity: 'blocking' });
    }

    const semanticByMonth = new Map<string, ImportSemanticStatus>();
    for (const month of months) {
      semanticByMonth.set(month, classifyCell(household.cellsByMonth.get(month), input.tokenMapping).semanticStatus);
    }
    const prePrefixEnd = preOccupancyPrefixEnd(months, semanticByMonth);
    let proposedBillingStartMonth: string | null = null;
    if (prePrefixEnd !== null) {
      proposedBillingStartMonth = addMonth(prePrefixEnd, 1);
    }

    const monthlyRecords: ImportHouseholdMonthRecord[] = [];
    const allCoverageBlank = months.every((month) => normalizeToken(household.cellsByMonth.get(month)?.value) === '');
    for (const month of months) {
      const occurrence = household.cellsByMonth.get(month);
      const classification = classifyCell(occurrence, input.tokenMapping);
      lexicalCounts[classification.lexicalClass] += 1;
      semanticCounts[classification.semanticStatus] += 1;
      const flags: ImportFlag[] = [];
      const pushFlag = (code: string, severity: ImportFlagSeverity) => {
        if (!flags.some((flag) => flag.code === code)) flags.push({ code, severity });
      };

      if (snapshotConflict) pushFlag('workbook_snapshot_conflict', 'blocking');
      if (!extraction.identitiesConsistent) pushFlag('identity_set_mismatch', 'blocking');
      if (household.identityCollision) pushFlag('identity_collision', 'blocking');
      if (household.missingAnnualRowMonths.has(month)) pushFlag('missing_year_row', 'blocking');
      if (household.representationMismatchMonths.has(month)) pushFlag('representation_mismatch', 'blocking');
      if (allCoverageBlank) pushFlag('coverage_gap', 'blocking');

      const evidence = evidenceForCell(occurrence, correctionRegexes);
      if (classification.semanticStatus === 'paid_historical' && (!evidence.supportFlags.dateLike || !evidence.supportFlags.amountLike)) {
        pushFlag('positive_without_date_or_amount', 'warning');
      }
      if (evidence.dateOutlier) pushFlag('date_outlier', 'warning');
      if (evidence.correctionNote) pushFlag('correction_note', 'hold');
      if (classification.semanticStatus !== 'paid_historical' && classification.semanticStatus !== 'unknown') {
        if (evidence.supportFlags.amountLike) {
          pushFlag('nonbillable_with_support', 'hold');
        } else if (evidence.supportFlags.secondaryAmountLike) {
          pushFlag('nonbillable_with_support', 'warning');
        }
      }
      if (classification.semanticStatus === 'pre_occupancy_not_billed') {
        const isPrefix = prePrefixEnd !== null && month <= prePrefixEnd;
        if (!isPrefix) pushFlag('pre_occupancy_not_prefix', 'hold');
      }

      if (opening !== null) {
        if (month === opening.month) pushFlag('evidence_after_opening', 'hold');
        if (evidence.evidenceDate !== null && evidence.evidenceDate >= opening.startDate) {
          pushFlag('evidence_after_opening', 'hold');
        }
      } else {
        pushFlag('target_opening_unconfirmed', 'blocking');
      }

      if (targetHousehold && activeAllocations.has(`${targetHousehold.id}|${month}`) && historyStatusAffectsExistingAllocation(classification.semanticStatus)) {
        pushFlag('existing_allocation_conflict', 'blocking');
      }
      if (targetHousehold && existingHistory.has(`${targetHousehold.id}|${month}`)) {
        pushFlag('existing_history_conflict', 'blocking');
      }

      const hasHold = flags.some((flag) => flag.severity === 'hold' || flag.severity === 'blocking');
      const baseCandidate = classification.semanticStatus !== 'unknown';
      const disposition: ImportDisposition = hasHold ? 'held' : baseCandidate ? 'candidate' : 'held';
      monthlyRecords.push({
        canonicalHouseKey: household.canonicalKey,
        billMonth: month,
        coverage: 'in_coverage',
        lexicalClass: classification.lexicalClass,
        semanticStatus: classification.semanticStatus,
        disposition,
        evidenceKind: occurrence?.formula !== null && occurrence?.formula !== undefined ? 'formula_cache' : 'literal',
        evidenceDate: evidence.evidenceDate,
        supportFlags: evidence.supportFlags,
        flags,
        target: {
          mapping,
          householdId: targetHousehold?.id ?? null
        },
        provenance: {
          workbookSha256: primaryWorkbook.sha256,
          sheetIndex: occurrence?.sheetIndex ?? 0,
          sheetName: occurrence?.sheetName ?? '',
          row: occurrence?.row ?? null,
          column: occurrence?.column ?? null,
          representation: 'year_sheet',
          rawTokenHash: classification.normalizedToken === '' ? null : sha256(classification.normalizedToken),
          privateEvidenceRef: privateEvidenceRef(primaryWorkbook.sha256, household.canonicalKey, month)
        }
      });
    }
    records.push(...monthlyRecords);
    reconciliation.push(reconciliationForHousehold(household.canonicalKey, monthlyRecords, targetHousehold));
    householdResults.push({
      canonicalHouseKey: household.canonicalKey,
      houseNumber: household.houseNumber,
      houseLetter: household.houseLetter,
      mapping,
      householdId: targetHousehold?.id ?? null,
      proposedBillingStartMonth,
      flags: householdFlags,
      controls: household.controls
    });
  }

  const importableStatuses = emptyCounts<ImportHistoryStoredStatus>(['paid_historical', 'unpaid', 'vacant_not_billed', 'pre_occupancy_not_billed']);
  for (const record of records) {
    if (record.disposition === 'candidate' && record.semanticStatus !== 'unknown') importableStatuses[record.semanticStatus] += 1;
  }
  const conflictRecordCount = records.filter((record) => record.flags.some((flag) => flag.severity === 'blocking')).length;
  const inputFingerprint = computeInputFingerprint(sortedWorkbooks, canonicalFingerprints, input.tokenMapping, correctionNotePatterns);

  return {
    inputFingerprint,
    targetFingerprint,
    snapshot: {
      fileCount: input.workbooks.length,
      canonicalSnapshotCount: uniqueCanonicalFingerprints.length,
      duplicateSnapshotCount,
      hasConflict: snapshotConflict
    },
    counts: {
      canonicalCandidates: records.length,
      candidate: records.filter((record) => record.disposition === 'candidate').length,
      held: records.filter((record) => record.disposition === 'held').length,
      rejected: rejectedInputs.length,
      unknown: records.filter((record) => record.semanticStatus === 'unknown').length,
      conflicts: conflictRecordCount + (snapshotConflict ? 1 : 0),
      duplicateIdentical: duplicateSnapshotCount,
      plannedCreate: householdResults.filter((household) => household.mapping === 'planned-create').length,
      existingHousehold: householdResults.filter((household) => household.mapping === 'existing').length,
      importableStatuses
    },
    sourceControls: {
      householdCount: householdResults.length,
      coverageMonthCount: months.length,
      identitiesConsistent: extraction.identitiesConsistent,
      semanticCounts,
      lexicalCounts,
      householdControlMismatchCount
    },
    reconciliation,
    households: householdResults,
    records,
    rejectedInputs
  };
}

function compileCorrectionPatterns(patterns: readonly string[]): RegExp[] {
  return patterns.map((pattern) => {
    try {
      return new RegExp(pattern, 'i');
    } catch {
      throw new Error('Pola catatan koreksi pada mapping privat tidak valid.');
    }
  });
}

function emptyCounts<T extends string>(keys: readonly T[]): Record<T, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<T, number>;
}

function normalizeToken(value: string | null | undefined): string {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function classifyCell(
  occurrence: ExtractedMonthCell | undefined,
  tokenMapping: Readonly<Record<string, ImportSemanticStatus>>
): { lexicalClass: ImportLexicalClass; semanticStatus: ImportSemanticStatus; normalizedToken: string } {
  const normalizedToken = normalizeToken(occurrence?.value);
  if (normalizedToken === '') {
    return { lexicalClass: 'blank', semanticStatus: 'unknown', normalizedToken };
  }
  const semanticStatus = tokenMapping[normalizedToken];
  if (semanticStatus === undefined) {
    return { lexicalClass: 'ambiguous', semanticStatus: 'unknown', normalizedToken };
  }
  const lexicalClass = semanticStatus === 'paid_historical'
    ? 'positive_like'
    : semanticStatus === 'unpaid'
      ? 'unpaid_like'
      : semanticStatus === 'vacant_not_billed'
        ? 'vacant_like'
        : 'pre_occupancy';
  return { lexicalClass, semanticStatus, normalizedToken };
}

function historyStatusAffectsExistingAllocation(status: ImportSemanticStatus): boolean {
  return status === 'paid_historical' || status === 'vacant_not_billed' || status === 'pre_occupancy_not_billed';
}

function reconciliationForHousehold(
  canonicalHouseKey: string,
  monthlyRecords: readonly ImportHouseholdMonthRecord[],
  targetHousehold: ImportTargetSnapshot['households'][number] | null
): ImportReconciliationResult {
  const limitation = 'Perbandingan hanya jumlah bulan unpaid dalam coverage; periode sebelum coverage bukan nol tunggakan dan hasilnya bukan izin koreksi otomatis.';
  if (!targetHousehold) {
    return {
      canonicalHouseKey,
      coverageStartMonth: coverageStartMonth,
      coverageEndMonth: coverageEndMonth,
      openingArrearsMonths: null,
      unpaidMonthsInCoverage: null,
      comparison: 'not_comparable',
      limitation: `Baseline/mapping belum tersedia. ${limitation}`
    };
  }
  const coverageEnd = monthlyRecords
    .map((record) => record.billMonth)
    .filter((month) => month < targetHousehold.billingStartMonth)
    .sort()
    .at(-1) ?? coverageStartMonth;
  const unpaidMonthsInCoverage = monthlyRecords.filter((record) =>
    record.billMonth >= coverageStartMonth && record.billMonth <= coverageEnd && record.billMonth < targetHousehold.billingStartMonth && record.semanticStatus === 'unpaid'
  ).length;
  return {
    canonicalHouseKey,
    coverageStartMonth,
    coverageEndMonth: coverageEnd,
    openingArrearsMonths: targetHousehold.openingArrearsMonths,
    unpaidMonthsInCoverage,
    comparison: unpaidMonthsInCoverage === targetHousehold.openingArrearsMonths ? 'match' : 'mismatch',
    limitation
  };
}

function openingWindow(target: ImportTargetSnapshot): { month: string; startDate: string; endDate: string } | null {
  if (target.cashOpening.status !== 'confirmed' || target.cashOpening.month === null) return null;
  const period = cashBookPeriod(target.cashOpening.month, target.settings);
  return { month: target.cashOpening.month, ...period };
}

function activeAllocationSet(allocations: ImportTargetSnapshot['paymentAllocations']): Set<string> {
  const totals = new Map<string, number>();
  for (const allocation of allocations) {
    const key = `${allocation.householdId}|${allocation.billMonth}`;
    totals.set(key, (totals.get(key) ?? 0) + allocation.amountSen);
  }
  return new Set([...totals.entries()].filter(([, amount]) => amount > 0).map(([key]) => key));
}

function evidenceForCell(occurrence: ExtractedMonthCell | undefined, correctionRegexes: readonly RegExp[]): {
  evidenceDate: string | null;
  dateOutlier: boolean;
  correctionNote: boolean;
  supportFlags: ImportHouseholdMonthRecord['supportFlags'];
} {
  const dateValue = occurrence?.dateCell?.value ?? null;
  const noteValue = occurrence?.noteCell?.value ?? '';
  const serial = dateValue !== null && occurrence?.dateCell?.type === 'n' ? Number(dateValue) : null;
  let evidenceDate: string | null = null;
  let dateOutlier = false;
  if (serial !== null && Number.isFinite(serial)) {
    const converted = excelSerialToDate(serial);
    if (converted !== null) {
      if (converted < '2020-01-01') {
        dateOutlier = true;
      } else {
        evidenceDate = converted;
      }
    }
  }
  return {
    evidenceDate,
    dateOutlier,
    correctionNote: correctionRegexes.some((regex) => regex.test(noteValue)),
    supportFlags: {
      dateLike: meaningfulValue(dateValue),
      amountLike: meaningfulValue(occurrence?.amountCell?.value),
      secondaryAmountLike: meaningfulValue(occurrence?.secondaryAmountCell?.value),
      notePresent: meaningfulValue(noteValue),
      nonDefaultFill: Boolean(occurrence?.nonDefaultFill || occurrence?.dateCell?.nonDefaultFill || occurrence?.amountCell?.nonDefaultFill || occurrence?.secondaryAmountCell?.nonDefaultFill || occurrence?.noteCell?.nonDefaultFill)
    }
  };
}

function meaningfulValue(value: string | null | undefined): boolean {
  return String(value ?? '').trim() !== '';
}

function excelSerialToDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 200_000) return null;
  const milliseconds = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
  const date = new Date(milliseconds);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

type ExtractedMonthCell = {
  value: string | null;
  formula: string | null;
  row: number;
  column: number;
  sheetIndex: number;
  sheetName: string;
  nonDefaultFill: boolean;
  dateCell: ParsedXlsxCell | undefined;
  amountCell: ParsedXlsxCell | undefined;
  secondaryAmountCell: ParsedXlsxCell | undefined;
  noteCell: ParsedXlsxCell | undefined;
};

type ExtractedHousehold = {
  canonicalKey: string;
  houseNumber: number;
  houseLetter: string;
  cellsByMonth: Map<string, ExtractedMonthCell>;
  missingAnnualRowMonths: Set<string>;
  representationMismatchMonths: Set<string>;
  identityCollision: boolean;
  controlMismatch: boolean;
  controls: ImportHouseholdResult['controls'];
};

function extractPrimaryWorkbook(workbook: ParsedXlsxWorkbook, months: readonly string[]): {
  households: ExtractedHousehold[];
  rejectedInputs: ImportRejectedInput[];
  identitiesConsistent: boolean;
} {
  const sheetsByName = new Map(workbook.sheets.map((sheet) => [sheet.name, sheet]));
  const requiredSheets = ['Summary', 'Columnar Summary', 'Data Warga', ...annualLayouts.map((layout) => layout.sheetName)];
  for (const sheetName of requiredSheets) {
    if (!sheetsByName.has(sheetName)) throw new Error(`Workbook tidak memiliki sheet wajib ${sheetName}.`);
  }

  const rejectedInputs: ImportRejectedInput[] = [];
  const householdMap = new Map<string, ExtractedHousehold & { rowsBySheet: Map<string, number> }>();
  const collisions = new Set<string>();
  const identitySets: Record<string, Set<string>> = {
    master: new Set(),
    summary: new Set(),
    annual: new Set(),
    columnar: new Set()
  };

  const registerIdentity = (cellValue: ParsedXlsxCell, source: keyof typeof identitySets, row: number) => {
    const identity = normalizeHouseIdentityCell(cellValue);
    if (!identity.ok) {
      rejectedInputs.push({ reason: identity.reason, sheetName: sheetNameForCell(workbook, cellValue), row: cellValue.row, column: cellValue.column, digest: identity.digest });
      return null;
    }
    identitySets[source].add(identity.canonicalKey);
    let household = householdMap.get(identity.canonicalKey);
    if (!household) {
      household = {
        canonicalKey: identity.canonicalKey,
        houseNumber: identity.houseNumber,
        houseLetter: identity.houseLetter,
        cellsByMonth: new Map(),
        missingAnnualRowMonths: new Set(),
        representationMismatchMonths: new Set(),
        identityCollision: false,
        controlMismatch: false,
        controls: null,
        rowsBySheet: new Map()
      };
      householdMap.set(identity.canonicalKey, household);
    }
    const sheetKey = sheetNameForCell(workbook, cellValue);
    if (household.rowsBySheet.get(sheetKey) !== undefined && household.rowsBySheet.get(sheetKey) !== row) {
      collisions.add(identity.canonicalKey);
      household.identityCollision = true;
    }
    household.rowsBySheet.set(sheetKey, row);
    return household;
  };

  const master = sheetsByName.get('Data Warga')!;
  for (const keyCell of master.cells.filter((entry) => entry.column === 1 && entry.row >= 1 && entry.row <= 47)) {
    if (keyCell.formula !== null && keyCell.value === null) throw new Error('Formula tanpa cached value pada area identitas.');
    registerIdentity(keyCell, 'master', keyCell.row);
  }

  const summary = sheetsByName.get('Summary')!;
  const summaryRows = new Map<number, string>();
  const summaryCells = cellMap(summary.cells);
  for (const keyCell of summary.cells.filter((entry) => entry.column === 1 && entry.row >= 3 && entry.row <= 49)) {
    if (keyCell.formula !== null && keyCell.value === null) throw new Error('Formula tanpa cached value pada area identitas.');
    const household = registerIdentity(keyCell, 'summary', keyCell.row);
    if (household) summaryRows.set(keyCell.row, household.canonicalKey);
  }

  const columnar = sheetsByName.get('Columnar Summary')!;
  const columnarCells = cellMap(columnar.cells);
  const columnarHouseColumns = new Map<number, string>();
  for (const keyCell of columnar.cells.filter((entry) => entry.row === 1 && entry.column >= 3)) {
    const household = registerIdentity(keyCell, 'columnar', keyCell.column);
    if (household) columnarHouseColumns.set(keyCell.column, household.canonicalKey);
  }

  const annualRowsBySheet = new Map<string, Map<number, string>>();
  for (const layout of annualLayouts) {
    const sheet = sheetsByName.get(layout.sheetName)!;
    const rows = new Map<number, string>();
    const cells = cellMap(sheet.cells);
    for (const keyCell of sheet.cells.filter((entry) => entry.column === 1 && entry.row >= 4 && entry.row <= 50)) {
      if (keyCell.formula !== null && keyCell.value === null) throw new Error('Formula tanpa cached value pada area identitas.');
      const household = registerIdentity(keyCell, 'annual', keyCell.row);
      if (household) rows.set(keyCell.row, household.canonicalKey);
    }
    annualRowsBySheet.set(layout.sheetName, rows);

    for (const [row, canonicalKey] of rows) {
      const household = householdMap.get(canonicalKey)!;
      layout.months.forEach((monthNumber, groupIndex) => {
        const month = `${layout.year}-${String(monthNumber).padStart(2, '0')}`;
        const baseColumn = 3 + groupIndex * 5;
        const statusCell = cells.get(`${row}:${baseColumn}`);
        if (statusCell?.formula !== null && statusCell?.formula !== undefined && statusCell.value === null) {
          throw new Error('Formula tanpa cached value pada area status wajib.');
        }
        household.cellsByMonth.set(month, {
          value: statusCell?.value ?? null,
          formula: statusCell?.formula ?? null,
          row,
          column: baseColumn,
          sheetIndex: sheet.index,
          sheetName: sheet.name,
          nonDefaultFill: Boolean(statusCell?.nonDefaultFill),
          dateCell: cells.get(`${row}:${baseColumn + 1}`),
          amountCell: cells.get(`${row}:${baseColumn + 2}`),
          secondaryAmountCell: cells.get(`${row}:${baseColumn + 3}`),
          noteCell: cells.get(`${row}:${baseColumn + 4}`)
        });
      });
    }
  }

  for (const household of householdMap.values()) {
    for (const month of months) {
      if (!household.cellsByMonth.has(month)) {
        household.missingAnnualRowMonths.add(month);
      }
    }
  }

  for (const [row, canonicalKey] of summaryRows) {
    const household = householdMap.get(canonicalKey)!;
    months.forEach((month, monthIndex) => {
      const summaryCell = summaryCells.get(`${row}:${3 + monthIndex}`);
      if (summaryCell?.formula !== null && summaryCell?.formula !== undefined && summaryCell.value === null) {
        throw new Error('Formula tanpa cached value pada area kontrol summary.');
      }
      const annualToken = normalizeToken(household.cellsByMonth.get(month)?.value);
      const summaryToken = normalizeToken(summaryCell?.value);
      if (annualToken !== summaryToken) {
        household.representationMismatchMonths.add(month);
      }
    });

    const controls = {
      arrearsPeriodCount: numericCellValue(summaryCells.get(`${row}:53`)),
      totalControlAmount: numericCellValue(summaryCells.get(`${row}:54`)),
      excludingVacantAmount: numericCellValue(summaryCells.get(`${row}:55`)),
      excludingVacantAndHardshipAmount: numericCellValue(summaryCells.get(`${row}:56`))
    };
    if (Object.values(controls).some((value) => value !== null)) {
      household.controls = controls;
      const manualExclusionOverride = summaryCells.get(`${row}:55`)?.formula === null || summaryCells.get(`${row}:56`)?.formula === null;
      household.controlMismatch = controls.totalControlAmount !== controls.excludingVacantAmount
        || controls.excludingVacantAmount !== controls.excludingVacantAndHardshipAmount
        || manualExclusionOverride;
    }
  }

  const monthIndexLimit = months.indexOf('2024-12');
  for (let monthIndex = 0; monthIndex <= monthIndexLimit; monthIndex += 1) {
    const month = months[monthIndex];
    const row = 3 + monthIndex;
    for (const [column, canonicalKey] of columnarHouseColumns) {
      const household = householdMap.get(canonicalKey)!;
      const controlCell = columnarCells.get(`${row}:${column}`);
      if (controlCell?.formula !== null && controlCell?.formula !== undefined && controlCell.value === null) {
        throw new Error('Formula tanpa cached value pada area kontrol columnar.');
      }
      if (normalizeToken(controlCell?.value) !== normalizeToken(household.cellsByMonth.get(month)?.value)) {
        household.representationMismatchMonths.add(month);
      }
    }
  }

  for (const key of collisions) {
    const household = householdMap.get(key);
    if (household) household.identityCollision = true;
  }

  const canonicalSets = [...Object.values(identitySets)];
  const reference = canonicalSets[0];
  const identitiesConsistent = canonicalSets.every((set) => set.size === reference.size && [...set].every((key) => reference.has(key)));
  const households = [...householdMap.values()]
    .sort(compareHouseholdKeys)
    .map(({ rowsBySheet: _rowsBySheet, ...household }) => household);
  return { households, rejectedInputs, identitiesConsistent };
}

function cellMap(cells: readonly ParsedXlsxCell[]): Map<string, ParsedXlsxCell> {
  return new Map(cells.map((entry) => [`${entry.row}:${entry.column}`, entry]));
}

function numericCellValue(cell: ParsedXlsxCell | undefined): number | null {
  if (!cell || cell.value === null) return null;
  const numeric = Number(cell.value);
  return Number.isFinite(numeric) ? numeric : null;
}

function compareHouseholdKeys(left: ExtractedHousehold, right: ExtractedHousehold): number {
  if (left.houseNumber !== right.houseNumber) return left.houseNumber - right.houseNumber;
  return left.houseLetter.localeCompare(right.houseLetter);
}

function sheetNameForCell(workbook: ParsedXlsxWorkbook, cell: ParsedXlsxCell): string {
  return workbook.sheets.find((sheet) => sheet.cells.includes(cell))?.name ?? '';
}

function preOccupancyPrefixEnd(months: readonly string[], semanticByMonth: ReadonlyMap<string, ImportSemanticStatus>): string | null {
  let end: string | null = null;
  for (const month of months) {
    if (semanticByMonth.get(month) !== 'pre_occupancy_not_billed') break;
    end = month;
  }
  return end;
}

function addMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function privateEvidenceRef(workbookSha256: string, houseKey: string, month: string): string {
  return `evidence-${sha256(`${workbookSha256}|${houseKey}|${month}`).slice(0, 24)}`;
}

function canonicalWorkbookFingerprint(workbook: ParsedXlsxWorkbook): string {
  const entries = workbook.sheets
    .flatMap((sheet) => sheet.cells.map((cell) => ({ sheetName: sheet.name, cell })))
    .filter(({ cell }) => cell.value !== null || cell.formula !== null)
    .map(({ sheetName, cell }) => ({
      sheetName,
      row: cell.row,
      column: cell.column,
      type: cell.type,
      value: canonicalCellValue(cell),
      formula: cell.formula
    }))
    .sort((left, right) => stableStringify(left).localeCompare(stableStringify(right)));
  return sha256(stableStringify(entries));
}

function canonicalCellValue(cell: ParsedXlsxCell): string | number | null {
  if (cell.value === null) return null;
  if (cell.type === 'n') {
    const numeric = Number(cell.value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return cell.value;
}

export function computeInputFingerprint(
  workbooks: readonly ParsedXlsxWorkbook[],
  canonicalFingerprints: readonly string[],
  tokenMapping: Readonly<Record<string, ImportSemanticStatus>>,
  correctionPatterns: readonly string[]
): string {
  return sha256(stableStringify({
    workbookSha256: workbooks.map((workbook) => workbook.sha256).sort(),
    canonicalFingerprints: [...canonicalFingerprints].sort(),
    tokenMapping: Object.entries(tokenMapping).sort(([left], [right]) => left.localeCompare(right)),
    correctionPatterns: [...correctionPatterns].sort(),
    coverageStartMonth,
    coverageEndMonth
  }));
}

export function computeImportTargetFingerprint(target: ImportTargetSnapshot): string {
  const households = [...target.households]
    .map((household) => ({
      id: household.id,
      houseNumber: household.houseNumber,
      houseLetter: household.houseLetter,
      label: household.label,
      uniqueCode: household.uniqueCode,
      billingStartMonth: household.billingStartMonth,
      openingArrearsMonths: household.openingArrearsMonths
    }))
    .sort((left, right) => left.id - right.id);
  const allocations = [...target.paymentAllocations]
    .map((allocation) => ({ ...allocation }))
    .sort((left, right) => stableStringify(left).localeCompare(stableStringify(right)));
  return sha256(stableStringify({
    settings: target.settings,
    cashOpening: target.cashOpening,
    households,
    paymentAllocations: allocations,
    monthlyHistory: [...target.monthlyHistory]
      .map((row) => ({ ...row }))
      .sort((left, right) => stableStringify(left).localeCompare(stableStringify(right)))
  }));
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

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function readImportTargetSnapshot(sqlite: Database.Database): ImportTargetSnapshot {
  const settingsRows = sqlite.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const settingsByKey = new Map(settingsRows.map((row) => [row.key, row.value]));
  const openingRow = sqlite.prepare("SELECT cash_opening_month AS cashOpeningMonth, confirmed_at AS confirmedAt FROM cash_book_settings WHERE id = 'singleton'").get() as
    { cashOpeningMonth: string | null; confirmedAt: string | null } | undefined;
  const householdRows = sqlite.prepare(`
    SELECT id, house_number AS houseNumber, house_letter AS houseLetter, label, unique_code AS uniqueCode, billing_start_month AS billingStartMonth, opening_arrears_months AS openingArrearsMonths
    FROM households
    ORDER BY id
  `).all() as ImportTargetSnapshot['households'][number][];
  const allocationRows = sqlite.prepare(`
    SELECT pa.payment_id AS paymentId, p.household_id AS householdId, pa.bill_month AS billMonth, pa.amount_sen AS amountSen
    FROM payment_allocations pa
    JOIN payments p ON p.id = pa.payment_id
    ORDER BY pa.payment_id, pa.bill_month, pa.id
  `).all() as ImportTargetSnapshot['paymentAllocations'][number][];
  const historyRows = sqlite.prepare(`
    SELECT household_id AS householdId, bill_month AS billMonth, semantic_status AS semanticStatus, batch_id AS batchId
    FROM household_monthly_history
    ORDER BY household_id, bill_month
  `).all() as ImportTargetSnapshot['monthlyHistory'][number][];
  return {
    settings: {
      billingOpenDay: numericSetting(settingsByKey, 'billing_open_day', 25),
      bookCutoffDay: numericSetting(settingsByKey, 'book_cutoff_day', 24)
    },
    cashOpening: {
      status: openingRow?.confirmedAt ? 'confirmed' : 'unconfigured',
      month: openingRow?.confirmedAt ? openingRow.cashOpeningMonth : null,
      confirmedAt: openingRow?.confirmedAt ?? null
    },
    households: householdRows,
    paymentAllocations: allocationRows,
    monthlyHistory: historyRows
  };
}

function numericSetting(settings: ReadonlyMap<string, string>, key: string, fallback: number): number {
  const value = Number(settings.get(key) ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > 28) {
    throw new Error(`Pengaturan target ${key} tidak valid.`);
  }
  return value;
}

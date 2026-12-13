import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { isValidMonth, validateHouseholdInput } from '../shared/domain.js';
import { cashBookPeriod } from '../shared/cash-ledger.js';
import {
  computeImportTargetFingerprint,
  readImportTargetSnapshot,
  type ImportHistoryDryRunResult,
  type ImportHouseholdMonthRecord,
  type ImportSemanticStatus
} from './import-history.js';

export const importHistoryContractVersion = 2;

const storedStatuses = new Set<ImportSemanticStatus>([
  'paid_historical',
  'unpaid',
  'vacant_not_billed',
  'pre_occupancy_not_billed'
]);

export type ImportHistoryMapping = {
  canonicalHouseKey: string;
  action: 'existing';
  householdId: number;
} | {
  canonicalHouseKey: string;
  action: 'create';
  create: {
    houseNumber: number;
    houseLetter: string;
    headName: string;
    waPhone: string | null;
    billingStartMonth: string;
    openingArrearsMonths: number;
  };
};

export type ImportHistoryDecision = {
  canonicalHouseKey: string;
  billMonth: string;
  semanticStatus: ImportSemanticStatus;
  action: 'include' | 'exclude';
  reasonCode: string;
};

export type ImportHistoryManifest = {
  schemaVersion: number;
  contractVersion: number;
  kind: 'household_monthly_history_import';
  generatedAt: string;
  inputFingerprint: string;
  targetFingerprint: string;
  resultFingerprint: string;
  result: ImportHistoryDryRunResult;
  mappings: ImportHistoryMapping[];
  decisions: ImportHistoryDecision[];
  rejectedInputExclusions: Array<{ digest: string; reasonCode: string }>;
  approval: null | {
    batchId: string;
    operatorLabel: string;
    approvedAt: string;
  };
};

export type ApplyImportHistoryResult = {
  status: 'applied' | 'replayed';
  batchId: string;
  insertedCount: number;
  excludedCount: number;
};

export function importHistoryResultFingerprint(result: ImportHistoryDryRunResult): string {
  return sha256(stableStringify({
    inputFingerprint: result.inputFingerprint,
    sourceHouseholds: result.households.map((household) => ({
      canonicalHouseKey: household.canonicalHouseKey,
      houseNumber: household.houseNumber,
      houseLetter: household.houseLetter
    })),
    sourceRecords: result.records.map((record) => ({
      canonicalHouseKey: record.canonicalHouseKey,
      billMonth: record.billMonth,
      coverage: record.coverage,
      lexicalClass: record.lexicalClass,
      semanticStatus: record.semanticStatus,
      disposition: record.disposition,
      flags: record.flags,
      evidenceKind: record.evidenceKind,
      evidenceDate: record.evidenceDate,
      supportFlags: record.supportFlags,
      provenance: record.provenance
    })),
    rejectedInputs: result.rejectedInputs
  }));
}

export function createImportHistoryManifestDraft(result: ImportHistoryDryRunResult): ImportHistoryManifest {
  return {
    schemaVersion: importHistoryContractVersion,
    contractVersion: importHistoryContractVersion,
    kind: 'household_monthly_history_import',
    generatedAt: new Date().toISOString(),
    inputFingerprint: result.inputFingerprint,
    targetFingerprint: result.targetFingerprint,
    resultFingerprint: importHistoryResultFingerprint(result),
    result,
    mappings: result.households.map((household) => household.mapping === 'existing' && household.householdId !== null
      ? { canonicalHouseKey: household.canonicalHouseKey, action: 'existing', householdId: household.householdId }
      : {
        canonicalHouseKey: household.canonicalHouseKey,
        action: 'create',
        create: {
          houseNumber: household.houseNumber,
          houseLetter: household.houseLetter,
          headName: '',
          waPhone: null,
          billingStartMonth: household.proposedBillingStartMonth ?? '',
          openingArrearsMonths: 0
        }
      }),
    decisions: result.records.map((record) => ({
      canonicalHouseKey: record.canonicalHouseKey,
      billMonth: record.billMonth,
      semanticStatus: record.semanticStatus,
      action: record.disposition === 'candidate' ? 'include' : 'exclude',
      reasonCode: record.disposition === 'candidate' ? 'candidate_in_batch' : firstReasonCode(record)
    })),
    rejectedInputExclusions: result.rejectedInputs.map((input) => ({ digest: input.digest, reasonCode: input.reason })),
    approval: null
  };
}

export function applyImportHistory(input: {
  sqlite: Database.Database;
  manifest: unknown;
  inputFingerprint: string;
  resultFingerprint: string;
  now?: () => Date;
}): ApplyImportHistoryResult {
  const manifest = validateManifestShape(input.manifest);
  const now = input.now?.() ?? new Date();
  const createdAt = now.toISOString();
  const actualResultFingerprint = importHistoryResultFingerprint(manifest.result);
  if (actualResultFingerprint !== manifest.resultFingerprint) {
    throw new Error('Manifest berubah atau fingerprint hasil dry-run tidak cocok.');
  }
  if (manifest.inputFingerprint !== input.inputFingerprint) {
    throw new Error('Fingerprint sumber tidak cocok dengan manifest.');
  }
  const manifestSha256 = sha256(stableStringify(manifest));
  const payloadHash = sha256(stableStringify({ mappings: manifest.mappings, decisions: manifest.decisions, rejectedInputExclusions: manifest.rejectedInputExclusions }));
  const includeRows = rowsToInsert(manifest);

  let outcome: ApplyImportHistoryResult | null = null;
  const transaction = input.sqlite.transaction(() => {
    const existingBatch = input.sqlite.prepare(`
      SELECT id, contract_version AS contractVersion, input_fingerprint AS inputFingerprint,
        target_fingerprint AS targetFingerprint, result_fingerprint AS resultFingerprint,
        manifest_sha256 AS manifestSha256, payload_hash AS payloadHash, inserted_count AS insertedCount,
        excluded_count AS excludedCount
      FROM household_import_batches WHERE id = ?
    `).get(manifest.approval.batchId) as {
      contractVersion: number; inputFingerprint: string; targetFingerprint: string; resultFingerprint: string;
      manifestSha256: string; payloadHash: string; insertedCount: number; excludedCount: number;
    } | undefined;

    if (existingBatch) {
      const identical = existingBatch.contractVersion === importHistoryContractVersion
        && existingBatch.inputFingerprint === manifest.inputFingerprint
        && existingBatch.targetFingerprint === manifest.targetFingerprint
        && existingBatch.resultFingerprint === manifest.resultFingerprint
        && existingBatch.manifestSha256 === manifestSha256
        && existingBatch.payloadHash === payloadHash;
      if (!identical) throw new Error('Batch impor sudah ada dengan payload berbeda; overwrite ditolak.');
      outcome = {
        status: 'replayed',
        batchId: manifest.approval.batchId,
        insertedCount: 0,
        excludedCount: existingBatch.excludedCount
      };
      return;
    }

    if (actualResultFingerprint !== input.resultFingerprint) {
      throw new Error('Fingerprint hasil dry-run tidak cocok dengan analisis sumber saat ini.');
    }
    const target = readImportTargetSnapshot(input.sqlite);
    if (computeImportTargetFingerprint(target) !== manifest.targetFingerprint) {
      throw new Error('Fingerprint target tidak cocok; dry-run basi atau database berubah.');
    }
    validateAgainstTarget(manifest, target);

    const householdIds = materializeMappings(input.sqlite, manifest, target, createdAt);
    const conflictStatement = input.sqlite.prepare(`
      SELECT id FROM household_monthly_history
      WHERE household_id = ? AND bill_month = ?
      LIMIT 1
    `);
    for (const row of includeRows) {
      if (conflictStatement.get(householdIds.get(row.canonicalHouseKey), row.billMonth)) {
        throw new Error('Konflik history rumah-bulan yang sudah ada; overwrite ditolak.');
      }
    }

    input.sqlite.prepare(`
      INSERT INTO household_import_batches (
        id, contract_version, input_fingerprint, target_fingerprint, result_fingerprint,
        manifest_sha256, payload_hash, operator_label, inserted_count, excluded_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      manifest.approval.batchId,
      importHistoryContractVersion,
      manifest.inputFingerprint,
      manifest.targetFingerprint,
      manifest.resultFingerprint,
      manifestSha256,
      payloadHash,
      manifest.approval.operatorLabel,
      includeRows.length,
      manifest.decisions.length - includeRows.length,
      createdAt
    );

    const insertHistory = input.sqlite.prepare(`
      INSERT INTO household_monthly_history (household_id, bill_month, semantic_status, batch_id, provenance_ref, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const row of includeRows) {
      insertHistory.run(
        householdIds.get(row.canonicalHouseKey),
        row.billMonth,
        row.semanticStatus,
        manifest.approval.batchId,
        row.record.provenance.privateEvidenceRef,
        createdAt
      );
    }
    outcome = {
      status: 'applied',
      batchId: manifest.approval.batchId,
      insertedCount: includeRows.length,
      excludedCount: manifest.decisions.length - includeRows.length
    };
  });
  transaction.immediate();
  if (!outcome) throw new Error('Apply impor histori gagal tanpa hasil.');
  return outcome;
}

type ApprovedManifest = ImportHistoryManifest & {
  approval: NonNullable<ImportHistoryManifest['approval']>;
};

function validateManifestShape(value: unknown): ApprovedManifest {
  const manifest = value as Partial<ImportHistoryManifest>;
  if (!manifest || typeof manifest !== 'object') throw new Error('Manifest impor tidak valid.');
  if (manifest.schemaVersion !== importHistoryContractVersion || manifest.contractVersion !== importHistoryContractVersion || manifest.kind !== 'household_monthly_history_import') {
    throw new Error('Versi atau jenis manifest impor tidak didukung.');
  }
  for (const fingerprint of [manifest.inputFingerprint, manifest.targetFingerprint, manifest.resultFingerprint]) {
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Fingerprint manifest tidak valid.');
  }
  if (!manifest.result || !Array.isArray(manifest.result.records) || !Array.isArray(manifest.result.households) || !Array.isArray(manifest.result.rejectedInputs)) {
    throw new Error('Manifest tidak memuat hasil dry-run yang lengkap.');
  }
  if (!Array.isArray(manifest.mappings) || !Array.isArray(manifest.decisions) || !Array.isArray(manifest.rejectedInputExclusions)) {
    throw new Error('Manifest tidak memuat mapping dan keputusan record lengkap.');
  }
  if (!manifest.approval || typeof manifest.approval !== 'object') {
    throw new Error('Manifest belum memiliki approval operator.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/.test(manifest.approval.batchId)) throw new Error('Batch id approval tidak valid.');
  if (typeof manifest.approval.operatorLabel !== 'string' || manifest.approval.operatorLabel.trim().length < 2 || manifest.approval.operatorLabel.length > 80) {
    throw new Error('Identitas operator approval tidak valid.');
  }
  if (typeof manifest.approval.approvedAt !== 'string' || Number.isNaN(Date.parse(manifest.approval.approvedAt))) throw new Error('Waktu approval tidak valid.');
  const approved = manifest as ApprovedManifest;
  validateDecisionCoverage(approved);
  validateRejectedInputCoverage(approved);
  validateMappingsStatic(approved);
  return approved;
}

function validateDecisionCoverage(manifest: ApprovedManifest): void {
  if (manifest.decisions.length !== manifest.result.records.length) {
    throw new Error('Setiap record dry-run wajib memiliki tepat satu keputusan include/exclude.');
  }
  const seenRecords = new Set<string>();
  const seenDecisions = new Set<string>();
  for (const record of manifest.result.records) {
    const key = decisionKey(record.canonicalHouseKey, record.billMonth);
    if (seenRecords.has(key)) throw new Error('Record dry-run duplikat pada rumah-bulan yang sama.');
    seenRecords.add(key);
  }
  for (const decision of manifest.decisions) {
    validateDecisionShape(decision);
    const key = decisionKey(decision.canonicalHouseKey, decision.billMonth);
    if (seenDecisions.has(key) || !seenRecords.has(key)) throw new Error('Keputusan manifest tidak cocok satu-satu dengan record dry-run.');
    seenDecisions.add(key);
    const record = manifest.result.records.find((row) => row.canonicalHouseKey === decision.canonicalHouseKey && row.billMonth === decision.billMonth)!;
    if (decision.semanticStatus !== record.semanticStatus) throw new Error('Status pada keputusan manifest berubah dari hasil dry-run.');
    if (decision.action === 'include') {
      if (!storedStatuses.has(record.semanticStatus)) throw new Error('Record unknown tidak boleh diinclude sebagai riwayat.');
      if (record.disposition !== 'candidate') throw new Error('Record held/rejected tidak boleh diinclude lewat perubahan manifest.');
      if (record.flags.some((flag) => flag.severity === 'hold' || flag.severity === 'blocking')) {
        throw new Error('Record dengan exception hold/blocking tidak boleh diinclude.');
      }
    }
  }
  if (seenDecisions.size !== seenRecords.size) throw new Error('Ada record dry-run tanpa keputusan eksplisit.');
  const householdKeys = new Set(manifest.result.households.map((household) => household.canonicalHouseKey));
  for (const key of seenRecords) {
    if (!householdKeys.has(key.split('|')[0])) throw new Error('Record dry-run tidak memiliki household mapping yang sesuai.');
  }
}

function validateDecisionShape(decision: ImportHistoryDecision): void {
  if (typeof decision.canonicalHouseKey !== 'string' || !/^\d{1,2}[A-I]?$/.test(decision.canonicalHouseKey)) throw new Error('Mapping rumah pada keputusan tidak valid.');
  if (!isValidMonth(decision.billMonth)) throw new Error('Bulan pada keputusan manifest tidak valid.');
  if (decision.action !== 'include' && decision.action !== 'exclude') throw new Error('Aksi keputusan manifest tidak valid.');
  if (typeof decision.reasonCode !== 'string' || !/^[a-z0-9][a-z0-9_]{1,79}$/.test(decision.reasonCode)) throw new Error('Reason code keputusan wajib eksplisit.');
  if (!['paid_historical', 'unpaid', 'vacant_not_billed', 'pre_occupancy_not_billed', 'unknown'].includes(decision.semanticStatus)) {
    throw new Error('Status semantic pada keputusan tidak valid.');
  }
}

function validateRejectedInputCoverage(manifest: ApprovedManifest): void {
  if (manifest.rejectedInputExclusions.length !== manifest.result.rejectedInputs.length) {
    throw new Error('Input rejected wajib dikecualikan eksplisit.');
  }
  const expected = new Set(manifest.result.rejectedInputs.map((row) => row.digest));
  const actual = new Set<string>();
  for (const exclusion of manifest.rejectedInputExclusions) {
    if (!expected.has(exclusion.digest) || actual.has(exclusion.digest) || !/^[a-z0-9][a-z0-9_]{1,79}$/.test(exclusion.reasonCode)) {
      throw new Error('Exclusion input rejected tidak valid atau tidak lengkap.');
    }
    actual.add(exclusion.digest);
  }
}

function validateMappingsStatic(manifest: ApprovedManifest): void {
  const householdKeys = new Set(manifest.result.households.map((household) => household.canonicalHouseKey));
  const seen = new Set<string>();
  for (const mapping of manifest.mappings) {
    if (!householdKeys.has(mapping.canonicalHouseKey) || seen.has(mapping.canonicalHouseKey)) {
      throw new Error('Mapping household manifest harus lengkap dan unik.');
    }
    seen.add(mapping.canonicalHouseKey);
    if (mapping.action === 'existing') {
      if (!Number.isInteger(mapping.householdId) || mapping.householdId < 1) throw new Error('Mapping household existing tidak valid.');
    } else if (mapping.action === 'create') {
      const validation = validateHouseholdInput(mapping.create, []);
      if (!validation.ok) throw new Error(`Baseline household baru tidak valid: ${validation.error}`);
      if (`${validation.value.houseNumber}${validation.value.houseLetter}` !== mapping.canonicalHouseKey) {
        throw new Error('Baseline household baru tidak cocok dengan canonical key mapping.');
      }
    } else {
      throw new Error('Aksi mapping household tidak valid.');
    }
  }
  if (seen.size !== householdKeys.size) throw new Error('Ada household dry-run tanpa mapping eksplisit.');
}

function validateAgainstTarget(manifest: ApprovedManifest, target: ReturnType<typeof readImportTargetSnapshot>): void {
  const opening = target.cashOpening.status === 'confirmed' && target.cashOpening.month
    ? cashBookPeriod(target.cashOpening.month, target.settings)
    : null;
  for (const decision of manifest.decisions) {
    if (decision.action !== 'include') continue;
    const record = manifest.result.records.find((row) => row.canonicalHouseKey === decision.canonicalHouseKey && row.billMonth === decision.billMonth)!;
    if (opening && decision.billMonth === target.cashOpening.month) {
      throw new Error('Sel bulan buku pembuka tidak boleh lewat impor.');
    }
    if (opening && record.evidenceDate !== null && record.evidenceDate >= opening.startDate) {
      throw new Error('Evidence pada/setelah awal buku pembuka tidak boleh lewat impor.');
    }
  }
}

function materializeMappings(
  sqlite: Database.Database,
  manifest: ApprovedManifest,
  target: ReturnType<typeof readImportTargetSnapshot>,
  createdAt: string
): Map<string, number> {
  const targetById = new Map(target.households.map((household) => [household.id, household]));
  const targetKeys = new Map(target.households.map((household) => [`${household.houseNumber}${household.houseLetter}`, household]));
  const result = new Map<string, number>();
  const insert = sqlite.prepare(`
    INSERT INTO households (house_number, house_letter, label, unique_code, head_name, wa_phone, billing_start_month, opening_arrears_months, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const mapping of manifest.mappings) {
    if (mapping.action === 'existing') {
      const household = targetById.get(mapping.householdId);
      if (!household || `${household.houseNumber}${household.houseLetter}` !== mapping.canonicalHouseKey) {
        throw new Error('Mapping household existing tidak cocok dengan target.');
      }
      result.set(mapping.canonicalHouseKey, household.id);
      continue;
    }
    if (targetKeys.has(mapping.canonicalHouseKey)) throw new Error('Household yang direncanakan sudah ada di target.');
    const validation = validateHouseholdInput(mapping.create, [...targetKeys.keys()]);
    if (!validation.ok) throw new Error(`Baseline household baru tidak valid: ${validation.error}`);
    const inserted = insert.run(
      validation.value.houseNumber,
      validation.value.houseLetter,
      validation.value.label,
      validation.value.uniqueCode,
      validation.value.headName,
      validation.value.waPhone,
      validation.value.billingStartMonth,
      validation.value.openingArrearsMonths,
      createdAt
    );
    result.set(mapping.canonicalHouseKey, Number(inserted.lastInsertRowid));
  }
  return result;
}

function rowsToInsert(manifest: ApprovedManifest): Array<{ canonicalHouseKey: string; billMonth: string; semanticStatus: ImportSemanticStatus; record: ImportHouseholdMonthRecord }> {
  return manifest.decisions
    .filter((decision) => decision.action === 'include')
    .map((decision) => ({
      canonicalHouseKey: decision.canonicalHouseKey,
      billMonth: decision.billMonth,
      semanticStatus: decision.semanticStatus,
      record: manifest.result.records.find((row) => row.canonicalHouseKey === decision.canonicalHouseKey && row.billMonth === decision.billMonth)!
    }));
}

function firstReasonCode(record: ImportHouseholdMonthRecord): string {
  const flag = record.flags.find((entry) => entry.severity === 'blocking') ?? record.flags.find((entry) => entry.severity === 'hold');
  return flag?.code ?? (record.semanticStatus === 'unknown' ? 'unknown_not_imported' : 'not_candidate');
}

function decisionKey(canonicalHouseKey: string, billMonth: string): string {
  return `${canonicalHouseKey}|${billMonth}`;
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

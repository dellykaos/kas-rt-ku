import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createDatabase } from './db/index.js';
import { householdImportBatches, householdMonthlyHistory, households, paymentAllocations, payments, users, cashTransactions } from './db/schema.js';
import { coverageMonths, readImportTargetSnapshot, computeImportTargetFingerprint, type ImportHouseholdMonthRecord, type ImportHistoryDryRunResult, type ImportSemanticStatus } from './import-history.js';
import { applyImportHistory, createImportHistoryManifestDraft, importHistoryResultFingerprint, type ImportHistoryManifest } from './import-history-apply.js';
import { allocatePayment, arrearsFor } from '../shared/domain.js';

function seedTarget(openingArrearsMonths = 2, dbPath = ':memory:') {
  const database = createDatabase(dbPath);
  const now = '2026-12-10T00:00:00.000Z';
  const user = database.db.insert(users).values({ username: 'bendahara-sintetis', passphraseHash: 'hash', displayName: 'Bendahara Sintetis', role: 'bendahara', isActive: true, authVersion: 1, createdAt: now }).returning().get();
  const household = database.db.insert(households).values({
    houseNumber: 7,
    houseLetter: '',
    label: '7',
    uniqueCode: 70,
    headName: 'Kepala Fiktif',
    waPhone: null,
    billingStartMonth: '2026-12',
    openingArrearsMonths,
    createdAt: now
  }).returning().get();
  database.db.insert(users).values({ username: 'cadangan', passphraseHash: 'hash2', displayName: 'Cadangan', role: 'viewer', isActive: false, authVersion: 1, createdAt: now }).run();
  return { database, household, user };
}

function record(householdId: number, billMonth: string, semanticStatus: ImportSemanticStatus, options: Partial<ImportHouseholdMonthRecord> = {}): ImportHouseholdMonthRecord {
  return {
    canonicalHouseKey: '7',
    billMonth,
    coverage: 'in_coverage',
    lexicalClass: semanticStatus === 'paid_historical' ? 'positive_like' : semanticStatus === 'unpaid' ? 'unpaid_like' : semanticStatus === 'vacant_not_billed' ? 'vacant_like' : semanticStatus === 'pre_occupancy_not_billed' ? 'pre_occupancy' : 'ambiguous',
    semanticStatus,
    disposition: semanticStatus === 'unknown' ? 'held' : 'candidate',
    evidenceKind: 'literal',
    evidenceDate: null,
    supportFlags: { dateLike: false, amountLike: false, secondaryAmountLike: false, notePresent: false, nonDefaultFill: false },
    flags: [],
    target: { mapping: 'existing', householdId },
    provenance: {
      workbookSha256: 'a'.repeat(64),
      sheetIndex: 1,
      sheetName: '2026',
      row: 4,
      column: 3,
      representation: 'year_sheet',
      rawTokenHash: 'b'.repeat(64),
      privateEvidenceRef: `evidence-${billMonth}`
    },
    ...options
  };
}

function resultFor(targetFingerprint: string, records: ImportHouseholdMonthRecord[], reconciliation: ImportHistoryDryRunResult['reconciliation'] = []): ImportHistoryDryRunResult {
  const semanticCounts = { paid_historical: 0, unpaid: 0, vacant_not_billed: 0, pre_occupancy_not_billed: 0, unknown: 0 };
  const lexicalCounts = { positive_like: 0, unpaid_like: 0, vacant_like: 0, pre_occupancy: 0, ambiguous: 0, blank: 0 };
  for (const row of records) {
    semanticCounts[row.semanticStatus] += 1;
    lexicalCounts[row.lexicalClass] += 1;
  }
  return {
    inputFingerprint: 'c'.repeat(64),
    targetFingerprint,
    snapshot: { fileCount: 1, canonicalSnapshotCount: 1, duplicateSnapshotCount: 0, hasConflict: false },
    counts: {
      canonicalCandidates: records.length,
      candidate: records.filter((row) => row.disposition === 'candidate').length,
      held: records.filter((row) => row.disposition === 'held').length,
      rejected: 0,
      unknown: semanticCounts.unknown,
      conflicts: 0,
      duplicateIdentical: 0,
      plannedCreate: 0,
      existingHousehold: 1,
      importableStatuses: {
        paid_historical: semanticCounts.paid_historical,
        unpaid: semanticCounts.unpaid,
        vacant_not_billed: semanticCounts.vacant_not_billed,
        pre_occupancy_not_billed: semanticCounts.pre_occupancy_not_billed
      }
    },
    sourceControls: {
      householdCount: 1,
      coverageMonthCount: records.length,
      identitiesConsistent: true,
      semanticCounts,
      lexicalCounts,
      householdControlMismatchCount: 0
    },
    reconciliation,
    households: [{
      canonicalHouseKey: '7', houseNumber: 7, houseLetter: '', mapping: 'existing', householdId: records[0]?.target.householdId ?? null,
      proposedBillingStartMonth: null, flags: [], controls: null
    }],
    records,
    rejectedInputs: []
  };
}

function approvedManifest(result: ImportHistoryDryRunResult, batchId = 'batch-sintetis-0001'): ImportHistoryManifest {
  const draft = createImportHistoryManifestDraft(result);
  return {
    ...draft,
    approval: { batchId, operatorLabel: 'operator-sintetis', approvedAt: '2026-12-12T00:00:00.000Z' }
  };
}

function domainSnapshot(household: { billingStartMonth: string; openingArrearsMonths: number }) {
  const settings = { billingOpenDay: 25, bookCutoffDay: 24, dueDay: 5, monthlyFeeSen: 20_000_000 };
  return {
    arrears: arrearsFor({ household, statusChanges: [], asOfDate: '2026-12-10', existingAllocations: [], settings }),
    allocation: allocatePayment({ household, paidOn: '2026-12-10', monthsCount: 2, existingAllocations: [], settings })
  };
}

describe('apply impor histori', () => {
  it('menyimpan empat status sebagai riwayat non-kas, replay identik no-op, dan tidak mengubah domain keuangan', () => {
    const { database, household } = seedTarget(2);
    const beforeDomain = domainSnapshot(household);
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [
      record(household.id, '2026-08', 'paid_historical'),
      record(household.id, '2026-09', 'unpaid'),
      record(household.id, '2026-10', 'vacant_not_billed'),
      record(household.id, '2026-11', 'pre_occupancy_not_billed')
    ];
    const result = resultFor(targetFingerprint, rows);
    const manifest = approvedManifest(result);

    const applied = applyImportHistory({ sqlite: database.sqlite, manifest, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied).toMatchObject({ status: 'applied', insertedCount: 4, excludedCount: 0, batchId: 'batch-sintetis-0001' });
    expect(database.db.select().from(householdMonthlyHistory).all().map((row) => row.semanticStatus).sort()).toEqual([
      'paid_historical', 'pre_occupancy_not_billed', 'unpaid', 'vacant_not_billed'
    ]);
    expect(database.db.select().from(householdImportBatches).all()).toHaveLength(1);
    expect(database.db.select().from(payments).all()).toHaveLength(0);
    expect(database.db.select().from(paymentAllocations).all()).toHaveLength(0);
    expect(database.db.select().from(cashTransactions).all()).toHaveLength(0);
    expect(domainSnapshot(household)).toEqual(beforeDomain);

    const replay = applyImportHistory({ sqlite: database.sqlite, manifest, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(replay.status).toBe('replayed');
    const replayAfterTargetStateChanged = applyImportHistory({
      sqlite: database.sqlite,
      manifest,
      inputFingerprint: result.inputFingerprint,
      resultFingerprint: 'f'.repeat(64)
    });
    expect(replayAfterTargetStateChanged.status).toBe('replayed');
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(4);
    database.close();
  });



  it('kasus Pina X cocok: dua unpaid tersimpan sebagai riwayat, opening arrears tetap 2, dan kas identik', () => {
    const { database, household } = seedTarget(2);
    const beforeDomain = domainSnapshot(household);
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = coverageMonths()
      .filter((month) => month < household.billingStartMonth)
      .map((month) => record(household.id, month, ['2026-09', '2026-10'].includes(month) ? 'unpaid' : 'paid_historical'));
    const result = resultFor(targetFingerprint, rows, [{
      canonicalHouseKey: '7',
      coverageStartMonth: '2022-11',
      coverageEndMonth: '2026-11',
      openingArrearsMonths: 2,
      unpaidMonthsInCoverage: 2,
      comparison: 'match',
      limitation: 'Perbandingan hanya jumlah bulan unpaid dalam coverage; periode sebelum coverage bukan nol tunggakan dan hasilnya bukan izin koreksi otomatis.'
    }]);

    const applied = applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied.insertedCount).toBe(49);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(49);
    expect(database.db.select().from(households).all()[0]).toMatchObject({ billingStartMonth: '2026-12', openingArrearsMonths: 2 });
    expect(result.reconciliation[0]).toMatchObject({ comparison: 'match', openingArrearsMonths: 2, unpaidMonthsInCoverage: 2 });
    expect(domainSnapshot(household)).toEqual(beforeDomain);
    expect(database.db.select().from(payments).all()).toHaveLength(0);
    expect(database.db.select().from(cashTransactions).all()).toHaveLength(0);
    database.close();
  });

  it('kasus Pina X beda: tiga unpaid tetap riwayat, rekonsiliasi mismatch, dan tidak ada koreksi otomatis', () => {
    const { database, household } = seedTarget(2);
    const beforeDomain = domainSnapshot(household);
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const unpaidMonths = ['2026-08', '2026-09', '2026-10'];
    const rows = coverageMonths()
      .filter((month) => month < household.billingStartMonth)
      .map((month) => record(household.id, month, unpaidMonths.includes(month) ? 'unpaid' : 'paid_historical'));
    const result = resultFor(targetFingerprint, rows, [{
      canonicalHouseKey: '7',
      coverageStartMonth: '2022-11',
      coverageEndMonth: '2026-11',
      openingArrearsMonths: 2,
      unpaidMonthsInCoverage: 3,
      comparison: 'mismatch',
      limitation: 'Perbandingan hanya jumlah bulan unpaid dalam coverage; periode sebelum coverage bukan nol tunggakan dan hasilnya bukan izin koreksi otomatis.'
    }]);

    const applied = applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result, 'batch-pina-beda'), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied.insertedCount).toBe(49);
    expect(database.db.select().from(householdMonthlyHistory).all().filter((row) => row.semanticStatus === 'unpaid')).toHaveLength(3);
    expect(database.db.select().from(households).all()[0]).toMatchObject({ openingArrearsMonths: 2 });
    expect(result.reconciliation[0]).toMatchObject({ comparison: 'mismatch', openingArrearsMonths: 2, unpaidMonthsInCoverage: 3 });
    expect(domainSnapshot(household)).toEqual(beforeDomain);
    database.close();
  });

  it('kasus Pina Desember: paid 2026-12 tetap excluded dan tagihan Desember mengikuti alur biasa', () => {
    const { database, household } = seedTarget(2);
    const beforeDomain = domainSnapshot(household);
    expect(beforeDomain.arrears.arrears).toEqual([
      expect.objectContaining({ month: '2026-10', isOpeningArrears: true }),
      expect.objectContaining({ month: '2026-11', isOpeningArrears: true }),
      expect.objectContaining({ month: '2026-12', isOpeningArrears: false })
    ]);
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [record(household.id, '2026-12', 'paid_historical', {
      disposition: 'held',
      flags: [{ code: 'evidence_after_opening', severity: 'hold' }]
    })];
    const result = resultFor(targetFingerprint, rows);

    const applied = applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result, 'batch-pina-desember'), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied).toMatchObject({ insertedCount: 0, excludedCount: 1 });
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(0);
    expect(domainSnapshot(household)).toEqual(beforeDomain);
    expect(database.db.select().from(paymentAllocations).all()).toHaveLength(0);
    database.close();
  });

  it('menolak mapping existing yang tidak cocok dengan household target', () => {
    const { database, household } = seedTarget();
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const result = resultFor(targetFingerprint, [record(household.id, '2026-09', 'unpaid')]);
    const manifest = approvedManifest(result, 'batch-mapping-conflict');
    manifest.mappings = [{ canonicalHouseKey: '7', action: 'existing', householdId: household.id + 999 }];
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) })).toThrow(/mapping household existing/i);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(0);
    database.close();
  });

  it('dua apply konkuren batch identik tidak menggandakan record', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-apply-concurrent-'));
    try {
      const dbPath = join(directory, 'target.db');
      const { database, household } = seedTarget(2, dbPath);
      const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
      const rows = [record(household.id, '2026-09', 'unpaid')];
      const result = resultFor(targetFingerprint, rows);
      const manifest = approvedManifest(result);
      database.close();

      const payloadPath = join(directory, 'payload.json');
      writeFileSync(payloadPath, JSON.stringify({
        manifest,
        inputFingerprint: result.inputFingerprint,
        resultFingerprint: importHistoryResultFingerprint(result)
      }));
      const scriptPath = join(process.cwd(), `.tmp-apply-child-${process.pid}.mjs`);
      const moduleUrl = pathToFileURL(join(process.cwd(), 'src/server/import-history-apply.ts')).href;
      writeFileSync(scriptPath, `
        import Database from 'better-sqlite3';
        import { readFileSync } from 'node:fs';
        const { applyImportHistory } = await import(${JSON.stringify(moduleUrl)});
        const payload = JSON.parse(readFileSync(${JSON.stringify(payloadPath)}, 'utf8'));
        const sqlite = new Database(${JSON.stringify(dbPath)}, { fileMustExist: true });
        try {
          sqlite.pragma('foreign_keys = ON');
          sqlite.pragma('busy_timeout = 5000');
          const result = applyImportHistory({ sqlite, manifest: payload.manifest, inputFingerprint: payload.inputFingerprint, resultFingerprint: payload.resultFingerprint });
          console.log(JSON.stringify({ ok: true, result }));
        } catch (error) {
          console.log(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
        } finally {
          sqlite.close();
        }
      `);

      const execFileAsync = promisify(execFile);
      const runChild = () => execFileAsync(process.execPath, ['--import', 'tsx', scriptPath], { cwd: process.cwd(), timeout: 20_000 });
      const [first, second] = await Promise.all([runChild(), runChild()]);
      const outcomes = [first, second].map((child) => JSON.parse(child.stdout.trim().split('\n').at(-1) ?? '{}') as {
        ok: boolean;
        error?: string;
        result?: { status: string };
      });
      expect(outcomes.every((outcome) => outcome.ok), JSON.stringify(outcomes)).toBe(true);
      expect(outcomes.map((outcome) => outcome.result?.status).sort()).toEqual(['applied', 'replayed']);

      const verification = createDatabase(dbPath);
      expect(verification.db.select().from(householdMonthlyHistory).all()).toHaveLength(1);
      expect(verification.db.select().from(householdImportBatches).all()).toHaveLength(1);
      verification.close();
    } finally {
      rmSync(join(process.cwd(), `.tmp-apply-child-${process.pid}.mjs`), { force: true });
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('menolak batch lain yang mencoba menimpa rumah-bulan yang sama', () => {
    const { database, household } = seedTarget();
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [record(household.id, '2026-09', 'unpaid')];
    const result = resultFor(targetFingerprint, rows);
    applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });

    const competing = approvedManifest(result, 'batch-sintetis-0002');
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: competing, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) })).toThrow(/dry-run basi|fingerprint target/i);

    const refreshedFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    competing.targetFingerprint = refreshedFingerprint;
    competing.result = { ...competing.result, targetFingerprint: refreshedFingerprint };
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: competing, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) })).toThrow(/konflik|sudah ada/i);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(1);
    expect(database.db.select().from(householdImportBatches).all()).toHaveLength(1);
    database.close();
  });

  it('menolak manifest v1, status tampered, unknown include, dan sel bulan buku pembuka', () => {
    const { database, household } = seedTarget();
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [record(household.id, '2026-12', 'paid_historical'), record(household.id, '2026-09', 'unknown', { disposition: 'held' })];
    const result = resultFor(targetFingerprint, rows);
    const fingerprint = importHistoryResultFingerprint(result);

    const legacy = { ...approvedManifest(result), schemaVersion: 1 };
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: legacy, inputFingerprint: result.inputFingerprint, resultFingerprint: fingerprint })).toThrow(/versi|manifest/i);

    const forbidden = approvedManifest(result);
    forbidden.decisions = forbidden.decisions.map((decision) => ({ ...decision, action: 'include' }));
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: forbidden, inputFingerprint: result.inputFingerprint, resultFingerprint: fingerprint })).toThrow(/tidak boleh|unknown|buku pembuka|held/i);

    const laundered = approvedManifest(result);
    laundered.decisions = laundered.decisions.map((decision) => ({ ...decision, action: 'include', semanticStatus: 'paid_historical' }));
    laundered.result.records = laundered.result.records.map((row) => ({ ...row, semanticStatus: 'paid_historical', disposition: 'candidate', flags: [] }));
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: laundered, inputFingerprint: result.inputFingerprint, resultFingerprint: fingerprint })).toThrow(/fingerprint|tampered|berubah/i);

    const tampered = approvedManifest(result);
    tampered.result.records[0] = { ...tampered.result.records[0], semanticStatus: 'unpaid' };
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: tampered, inputFingerprint: result.inputFingerprint, resultFingerprint: fingerprint })).toThrow(/fingerprint|tampered|berubah/i);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(0);
    database.close();
  });

  it('rollback failure injection di tengah transaksi tanpa batch atau history parsial', () => {
    const { database, household } = seedTarget();
    database.sqlite.exec(`
      CREATE TRIGGER fail_second_history_insert
      AFTER INSERT ON household_monthly_history
      WHEN (SELECT count(*) FROM household_monthly_history) = 2
      BEGIN
        SELECT RAISE(ABORT, 'injected failure');
      END
    `);
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [record(household.id, '2026-09', 'unpaid'), record(household.id, '2026-10', 'paid_historical')];
    const result = resultFor(targetFingerprint, rows);
    expect(() => applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) })).toThrow(/injected failure/);
    expect(database.db.select().from(householdImportBatches).all()).toHaveLength(0);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(0);
    database.close();
  });

  it('mengizinkan unknown hanya sebagai exclusion eksplisit dan menyimpan exclusion count di batch', () => {
    const { database, household } = seedTarget();
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const rows = [record(household.id, '2026-09', 'unknown', { disposition: 'held' }), record(household.id, '2026-10', 'paid_historical')];
    const result = resultFor(targetFingerprint, rows);
    const applied = applyImportHistory({ sqlite: database.sqlite, manifest: approvedManifest(result), inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied).toMatchObject({ insertedCount: 1, excludedCount: 1 });
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(1);
    expect(database.db.select().from(householdMonthlyHistory).all()[0].semanticStatus).toBe('paid_historical');
    database.close();
  });
  it('membuat household baru hanya dari mapping eksplisit dan replay batch yang sama tetap no-op', () => {
    const { database } = seedTarget();
    const targetFingerprint = computeImportTargetFingerprint(readImportTargetSnapshot(database.sqlite));
    const newRecord = record(0, '2026-10', 'paid_historical', {
      canonicalHouseKey: '8A',
      target: { mapping: 'planned-create', householdId: null }
    });
    const result = resultFor(targetFingerprint, [newRecord]);
    result.households = [{
      canonicalHouseKey: '8A', houseNumber: 8, houseLetter: 'A', mapping: 'planned-create', householdId: null,
      proposedBillingStartMonth: null, flags: [], controls: null
    }];
    const manifest = approvedManifest(result, 'batch-create-0001');
    manifest.mappings = [{
      canonicalHouseKey: '8A',
      action: 'create',
      create: {
        houseNumber: 8,
        houseLetter: 'A',
        headName: 'Kepala Fiktif 8A',
        waPhone: null,
        billingStartMonth: '2027-01',
        openingArrearsMonths: 3
      }
    }];

    const applied = applyImportHistory({ sqlite: database.sqlite, manifest, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(applied.status).toBe('applied');
    const created = database.db.select().from(households).all().find((row) => row.label === '8A');
    expect(created).toMatchObject({ billingStartMonth: '2027-01', openingArrearsMonths: 3 });
    expect(database.db.select().from(householdMonthlyHistory).all()[0]).toMatchObject({ householdId: created?.id, semanticStatus: 'paid_historical' });

    const replay = applyImportHistory({ sqlite: database.sqlite, manifest, inputFingerprint: result.inputFingerprint, resultFingerprint: importHistoryResultFingerprint(result) });
    expect(replay.status).toBe('replayed');
    expect(database.db.select().from(households).all().filter((row) => row.label === '8A')).toHaveLength(1);
    database.close();
  });

});

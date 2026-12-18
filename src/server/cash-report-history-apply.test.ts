import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbookFile } from './import-history-parser.js';
import categoryManifestJson from './cash-report-category-mapping.json';
import { analyzeCashReportHistory, cashReportHistoryParserLimits, type CashReportCategoryManifest, type CashReportHistoryAnalysis } from './cash-report-history.js';
import {
  applyCashReportHistory,
  cashReportHistoryResultFingerprint,
  computeCashReportTargetFingerprint,
  createCashReportHistoryManifestDraft,
  type CashReportHistoryManifest
} from './cash-report-history-apply.js';
import { createDatabase } from './db/index.js';
import {
  cashReportDetailRows,
  cashReportImportBatches,
  cashReportPeriodAccounts,
  cashReportPeriods,
  cashReportRows,
  cashTransactions,
  householdMonthlyHistory,
  paymentAllocations,
  payments
} from './db/schema.js';

const categoryManifest = categoryManifestJson as CashReportCategoryManifest;

async function fixtureAnalysis(): Promise<CashReportHistoryAnalysis> {
  const fixturePath = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
  const workbook = await parseXlsxWorkbookFile(fixturePath, cashReportHistoryParserLimits);
  return analyzeCashReportHistory({
    workbooks: [{ workbook, year: 2026, sheetPeriods: { Mei: '2024-05' } }],
    categoryManifest
  });
}

function approvedManifest(analysis: CashReportHistoryAnalysis, sqlite: Database.Database, batchId = 'batch-historis-0001'): CashReportHistoryManifest {
  const manifest = createCashReportHistoryManifestDraft(analysis);
  manifest.approval = {
    batchId,
    operatorLabel: 'Operator Fiktif',
    approvedAt: '2026-12-15T12:00:00.000Z',
    targetFingerprint: computeCashReportTargetFingerprint(sqlite)
  };
  return manifest;
}

function applyFixture(sqlite: Database.Database, analysis: CashReportHistoryAnalysis, batchId?: string) {
  return applyCashReportHistory({
    sqlite,
    manifest: approvedManifest(analysis, sqlite, batchId),
    inputFingerprint: analysis.inputFingerprint,
    resultFingerprint: cashReportHistoryResultFingerprint(analysis),
    now: () => new Date('2026-12-15T13:00:00.000Z')
  });
}

describe('penyimpanan dan apply laporan kas historis', () => {
  it('membuat schema additive historis tanpa menyentuh tabel pembukuan berjalan', () => {
    const database = createDatabase(':memory:');
    const tables = database.sqlite.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN (
        'cash_report_import_batches', 'cash_report_periods', 'cash_report_period_accounts', 'cash_report_rows', 'cash_report_detail_rows'
      ) ORDER BY name
    `).all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual([
      'cash_report_detail_rows',
      'cash_report_import_batches',
      'cash_report_period_accounts',
      'cash_report_periods',
      'cash_report_rows'
    ]);
    expect(database.db.select().from(payments).all()).toHaveLength(0);
    expect(database.db.select().from(paymentAllocations).all()).toHaveLength(0);
    expect(database.db.select().from(cashTransactions).all()).toHaveLength(0);
    expect(database.db.select().from(householdMonthlyHistory).all()).toHaveLength(0);
    database.close();
  });

  it('apply sukses menyimpan periode, saldo akun, baris, detail, dan provenance persis hasil dry-run', async () => {
    const analysis = await fixtureAnalysis();
    const database = createDatabase(':memory:');
    const beforeProtected = {
      payments: database.sqlite.prepare('SELECT count(*) AS count FROM payments').get(),
      paymentAllocations: database.sqlite.prepare('SELECT count(*) AS count FROM payment_allocations').get(),
      cashTransactions: database.sqlite.prepare('SELECT count(*) AS count FROM cash_transactions').get(),
      householdMonthlyHistory: database.sqlite.prepare('SELECT count(*) AS count FROM household_monthly_history').get()
    };

    const result = applyFixture(database.sqlite, analysis);

    expect(result).toMatchObject({
      status: 'applied',
      batchId: 'batch-historis-0001',
      insertedPeriodCount: 2,
      insertedRowCount: analysis.rows.length,
      excludedRowCount: 0,
      insertedDetailRowCount: analysis.detailRows.length
    });
    expect(database.db.select().from(cashReportImportBatches).all()).toHaveLength(1);
    const periods = database.db.select().from(cashReportPeriods).all();
    expect(periods.map((row) => row.period).sort()).toEqual(['2024-05', '2026-01']);
    expect(periods.find((row) => row.period === '2024-05')).toMatchObject({ layout: 'legacy_combined', verdict: 'review' });
    const accounts = database.db.select().from(cashReportPeriodAccounts).all();
    expect(accounts).toHaveLength(3);
    expect(accounts.find((row) => row.accountKey === 'legacy_combined')).toMatchObject({
      openingBalanceSen: 80000000,
      closingBalanceSen: 90000000,
      reconciliationStatus: 'pass',
      reconciliationDifferenceSen: 0
    });
    const rows = database.db.select().from(cashReportRows).all();
    expect(rows).toHaveLength(analysis.rows.length);
    expect(rows.find((row) => row.description === 'Iuran warga fiktif 2 KK')).toMatchObject({
      accountKey: 'bca',
      direction: 'income',
      sourceCategoryKey: 'dues_aggregate',
      amountSen: 40000000,
      transferPairStatus: 'not_transfer'
    });
    const transferRows = rows.filter((row) => row.isInternalTransfer);
    expect(transferRows).toHaveLength(2);
    expect(new Set(transferRows.map((row) => row.transferPairId)).size).toBe(1);
    expect(rows.every((row) => row.batchId === 'batch-historis-0001' && row.provenanceJson.length > 20)).toBe(true);
    expect(database.db.select().from(cashReportDetailRows).all()).toHaveLength(analysis.detailRows.length);
    expect(database.sqlite.prepare('SELECT count(*) AS count FROM payments').get()).toEqual(beforeProtected.payments);
    expect(database.sqlite.prepare('SELECT count(*) AS count FROM payment_allocations').get()).toEqual(beforeProtected.paymentAllocations);
    expect(database.sqlite.prepare('SELECT count(*) AS count FROM cash_transactions').get()).toEqual(beforeProtected.cashTransactions);
    expect(database.sqlite.prepare('SELECT count(*) AS count FROM household_monthly_history').get()).toEqual(beforeProtected.householdMonthlyHistory);
    database.close();
  });

  it('replay batch identik no-op dan batch sama dengan payload berbeda menolak overwrite', async () => {
    const analysis = await fixtureAnalysis();
    const database = createDatabase(':memory:');
    const manifest = approvedManifest(analysis, database.sqlite);
    const input = {
      sqlite: database.sqlite,
      manifest,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    };
    expect(applyCashReportHistory(input).status).toBe('applied');
    const rowCount = database.db.select().from(cashReportRows).all().length;

    const replay = applyCashReportHistory(input);
    expect(replay).toMatchObject({ status: 'replayed', insertedPeriodCount: 0, insertedRowCount: 0 });
    expect(database.db.select().from(cashReportRows).all()).toHaveLength(rowCount);
    expect(database.db.select().from(cashReportImportBatches).all()).toHaveLength(1);

    const tampered = structuredClone(manifest);
    tampered.rowDecisions[0] = { ...tampered.rowDecisions[0], action: 'exclude', reasonCode: 'operator_excluded_for_test' };
    expect(() => applyCashReportHistory({ ...input, manifest: tampered })).toThrow(/payload berbeda|overwrite/i);
    expect(database.db.select().from(cashReportRows).all()).toHaveLength(rowCount);
    database.close();
  });

  it('fingerprint target berubah menolak apply batch baru dan konflik periode menolak overwrite', async () => {
    const analysis = await fixtureAnalysis();
    const database = createDatabase(':memory:');
    applyFixture(database.sqlite, analysis, 'batch-historis-0001');

    const stale = approvedManifest(analysis, database.sqlite, 'batch-historis-0002');
    stale.approval!.targetFingerprint = '0'.repeat(64);
    expect(() => applyCashReportHistory({
      sqlite: database.sqlite,
      manifest: stale,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    })).toThrow(/fingerprint target|dry-run basi|database berubah/i);

    const competing = approvedManifest(analysis, database.sqlite, 'batch-historis-0002');
    expect(() => applyCashReportHistory({
      sqlite: database.sqlite,
      manifest: competing,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    })).toThrow(/konflik|sudah ada|overwrite/i);
    expect(database.db.select().from(cashReportImportBatches).all()).toHaveLength(1);
    expect(database.db.select().from(cashReportPeriods).all()).toHaveLength(2);
    database.close();
  });

  it('keputusan exclude tersimpan sebagai payload, row rejected tidak dapat diinclude, dan manifest tanpa approval ditolak', async () => {
    const analysis = await fixtureAnalysis();
    const database = createDatabase(':memory:');
    const manifest = approvedManifest(analysis, database.sqlite);
    const otherIncome = analysis.rows.find((row) => row.sourceCategoryKey === 'other_income');
    expect(otherIncome).toBeDefined();
    manifest.rowDecisions = manifest.rowDecisions.map((decision) => decision.rowKey === otherIncome!.key
      ? { ...decision, action: 'exclude' as const, reasonCode: 'operator_excluded_other_income' }
      : decision);
    const applied = applyCashReportHistory({
      sqlite: database.sqlite,
      manifest,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    });
    expect(applied).toMatchObject({ insertedRowCount: analysis.rows.length - 1, excludedRowCount: 1 });
    expect(database.db.select().from(cashReportRows).all().some((row) => row.rowKey === otherIncome!.key)).toBe(false);
    database.close();

    const rejectedDatabase = createDatabase(':memory:');
    const rejectedManifest = approvedManifest(analysis, rejectedDatabase.sqlite, 'batch-historis-0003');
    const tamperedAnalysis = structuredClone(analysis);
    tamperedAnalysis.rows[0] = { ...tamperedAnalysis.rows[0], disposition: 'rejected', rejectionReason: 'missing_amount', amountSen: null };
    rejectedManifest.analysis = tamperedAnalysis;
    rejectedManifest.rowDecisions = rejectedManifest.rowDecisions.map((decision) => decision.rowKey === tamperedAnalysis.rows[0].key
      ? { ...decision, action: 'include' as const }
      : decision);
    rejectedManifest.resultFingerprint = cashReportHistoryResultFingerprint(tamperedAnalysis);
    expect(() => applyCashReportHistory({
      sqlite: rejectedDatabase.sqlite,
      manifest: rejectedManifest,
      inputFingerprint: tamperedAnalysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(tamperedAnalysis)
    })).toThrow(/rejected|tidak boleh/i);
    expect(rejectedDatabase.db.select().from(cashReportRows).all()).toHaveLength(0);
    rejectedDatabase.close();

    const unapprovedDatabase = createDatabase(':memory:');
    const unapproved = createCashReportHistoryManifestDraft(analysis);
    expect(() => applyCashReportHistory({
      sqlite: unapprovedDatabase.sqlite,
      manifest: unapproved,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    })).toThrow(/approval/i);
    unapprovedDatabase.close();
  });

  it('kegagalan di tengah batch rollback menjadi nol perubahan', async () => {
    const analysis = await fixtureAnalysis();
    const database = createDatabase(':memory:');
    database.sqlite.exec(`
      CREATE TRIGGER fail_second_cash_report_row_insert
      AFTER INSERT ON cash_report_rows
      WHEN (SELECT count(*) FROM cash_report_rows) = 2
      BEGIN
        SELECT RAISE(ABORT, 'injected history failure');
      END
    `);
    expect(() => applyFixture(database.sqlite, analysis)).toThrow(/injected history failure/);
    expect(database.db.select().from(cashReportImportBatches).all()).toHaveLength(0);
    expect(database.db.select().from(cashReportPeriods).all()).toHaveLength(0);
    expect(database.db.select().from(cashReportPeriodAccounts).all()).toHaveLength(0);
    expect(database.db.select().from(cashReportRows).all()).toHaveLength(0);
    expect(database.db.select().from(cashReportDetailRows).all()).toHaveLength(0);
    database.close();
  });

  it('dua apply konkuren batch identik tidak menggandakan record', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-history-apply-concurrent-'));
    try {
      const dbPath = join(directory, 'target.db');
      const firstDatabase = createDatabase(dbPath);
      const analysis = await fixtureAnalysis();
      const manifest = approvedManifest(analysis, firstDatabase.sqlite);
      firstDatabase.close();

      const payloadPath = join(directory, 'payload.json');
      writeFileSync(payloadPath, JSON.stringify({
        manifest,
        inputFingerprint: analysis.inputFingerprint,
        resultFingerprint: cashReportHistoryResultFingerprint(analysis)
      }));
      const scriptPath = join(process.cwd(), `.tmp-history-apply-child-${process.pid}.mjs`);
      const moduleUrl = pathToFileURL(join(process.cwd(), 'src/server/cash-report-history-apply.ts')).href;
      writeFileSync(scriptPath, `
        import Database from 'better-sqlite3';
        import { readFileSync } from 'node:fs';
        const { applyCashReportHistory } = await import(${JSON.stringify(moduleUrl)});
        const payload = JSON.parse(readFileSync(${JSON.stringify(payloadPath)}, 'utf8'));
        const sqlite = new Database(${JSON.stringify(dbPath)}, { fileMustExist: true });
        try {
          sqlite.pragma('foreign_keys = ON');
          sqlite.pragma('busy_timeout = 5000');
          const result = applyCashReportHistory({ sqlite, manifest: payload.manifest, inputFingerprint: payload.inputFingerprint, resultFingerprint: payload.resultFingerprint });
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
      expect(verification.db.select().from(cashReportImportBatches).all()).toHaveLength(1);
      expect(verification.db.select().from(cashReportRows).all()).toHaveLength(analysis.rows.length);
      verification.close();
      rmSync(scriptPath, { force: true });
    } finally {
      rmSync(join(process.cwd(), `.tmp-history-apply-child-${process.pid}.mjs`), { force: true });
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbookFile } from './import-history-parser.js';
import { analyzeCashReportHistory, cashReportHistoryParserLimits } from './cash-report-history.js';
import { computeCashReportTargetFingerprint } from './cash-report-history-apply.js';
import { createDatabase } from './db/index.js';
import { cashReportImportBatches, cashReportRows } from './db/schema.js';
import categoryManifestJson from './cash-report-category-mapping.json';
import type { CashReportCategoryManifest } from './cash-report-history.js';
import { parseCashReportHistoryCliArgs, runCashReportHistoryApply, runCashReportHistoryDryRun } from '../../scripts/import-cash-report-history.js';

const manifest = categoryManifestJson as CashReportCategoryManifest;

describe('CLI dry-run laporan kas historis', () => {
  it('memerlukan manifest privat dan minimal satu workbook, serta menolak opsi database/apply', () => {
    expect(() => parseCashReportHistoryCliArgs([])).toThrow(/manifest|workbook/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json'])).toThrow(/workbook/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json', '--db', '/private/db.sqlite', '/private/a.xlsx'])).toThrow(/apply/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json', '--apply', '/private/a.xlsx'])).toThrow(/db|operator/i);
  });

  it('mem-parse argumen dry-run no-write', () => {
    const parsed = parseCashReportHistoryCliArgs([
      '--manifest', '/private/manifest.json',
      '--year', '2026',
      '--allow-passive-external-hyperlinks',
      '/private/a.xlsx',
      '/private/b.xlsx'
    ]);
    expect(parsed).toMatchObject({
      manifestPath: '/private/manifest.json',
      fallbackYear: 2026,
      allowPassiveExternalHyperlinks: true,
      workbookPaths: ['/private/a.xlsx', '/private/b.xlsx']
    });
  });

  it('ringkasan publik tidak memuat deskripsi, nominal row, atau manifest row-level', async () => {
    const fixturePath = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
    const parsedWorkbook = await parseXlsxWorkbookFile(fixturePath, cashReportHistoryParserLimits);
    const analysis = analyzeCashReportHistory({
      workbooks: [{ workbook: parsedWorkbook, year: 2026, sheetPeriods: { Mei: '2024-05' } }],
      categoryManifest: manifest
    });
    const summary = (await import('./cash-report-history.js')).buildCashReportPublicSummary(analysis);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain('Gaji security');
    expect(serialized).not.toContain('Token listrik');
    expect(serialized).not.toContain('Iuran warga');
    expect(serialized).not.toContain('115000000');
    expect(serialized).not.toContain('rowKeys');
    expect(serialized).not.toContain('"description":');
    expect(serialized).not.toContain('normalizedDescription');
  });

  it('menjalankan dry-run dari input privat dan menulis manifest privat 600 tanpa database', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-cash-report-cli-'));
    try {
      chmodSync(directory, 0o700);
      const fixtureSource = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
      const workbookPath = join(directory, 'synthetic-cash-workbook-fixture.xlsx');
      copyFileSync(fixtureSource, workbookPath);
      chmodSync(workbookPath, 0o600);
      const manifestPath = join(directory, 'private-manifest.json');
      const result = await runCashReportHistoryDryRun({
        workbookPaths: [workbookPath],
        manifestPath,
        fallbackYear: 2026,
        allowPassiveExternalHyperlinks: false,
        dbPath: null,
        apply: false,
        operatorLabel: null
      });
      expect(result.summary).toMatchObject({ dryRun: true, apply: false, databaseWrites: 0 });
      expect(result.summary.counts).toMatchObject({ sourceRows: expect.any(Number), validPeriods: 2 });
      expect(existsSync(manifestPath)).toBe(true);
      expect(statSync(manifestPath).mode & 0o077).toBe(0);
      const privateManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { analysis?: unknown; databaseWrites?: number };
      expect(privateManifest.databaseWrites).toBe(0);
      expect(privateManifest.analysis).toBeDefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('manifest dry-run memakai kontrak apply draft berisi fingerprint dan keputusan baris', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-cash-report-cli-contract-'));
    try {
      chmodSync(directory, 0o700);
      const fixtureSource = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
      const workbookPath = join(directory, 'synthetic-cash-workbook-fixture.xlsx');
      copyFileSync(fixtureSource, workbookPath);
      chmodSync(workbookPath, 0o600);
      const manifestPath = join(directory, 'private-manifest.json');
      await runCashReportHistoryDryRun({
        workbookPaths: [workbookPath],
        manifestPath,
        fallbackYear: 2026,
        allowPassiveExternalHyperlinks: false,
        dbPath: null,
        apply: false,
        operatorLabel: null
      });
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        kind?: string;
        contractVersion?: number;
        resultFingerprint?: string;
        approval?: unknown;
        rowDecisions?: Array<{ rowKey: string; action: string; reasonCode: string }>;
        analysis?: { rows?: Array<{ key: string }> };
      };
      expect(manifest).toMatchObject({
        kind: 'cash_report_history_import',
        contractVersion: 1,
        databaseWrites: 0,
        approval: null
      });
      expect(manifest.resultFingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(manifest.rowDecisions).toHaveLength(manifest.analysis?.rows?.length ?? -1);
      expect(new Set(manifest.rowDecisions?.map((decision) => decision.rowKey))).toEqual(new Set(manifest.analysis?.rows?.map((row) => row.key)));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('apply CLI menulis database disposable, replay no-op, dan output publik tidak memuat deskripsi/nominal row', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-cash-report-cli-apply-'));
    try {
      chmodSync(directory, 0o700);
      const fixtureSource = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
      const workbookPath = join(directory, 'synthetic-cash-workbook-fixture.xlsx');
      copyFileSync(fixtureSource, workbookPath);
      chmodSync(workbookPath, 0o600);
      const dbPath = join(directory, 'disposable.db');
      const database = createDatabase(dbPath);
      const targetFingerprint = computeCashReportTargetFingerprint(database.sqlite);
      database.close();
      chmodSync(dbPath, 0o600);

      const manifestPath = join(directory, 'approved-manifest.json');
      const dryRun = await runCashReportHistoryDryRun({
        workbookPaths: [workbookPath],
        manifestPath,
        fallbackYear: 2026,
        allowPassiveExternalHyperlinks: false,
        dbPath: null,
        apply: false,
        operatorLabel: null
      });
      expect(dryRun.databaseWrites).toBe(0);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { approval?: unknown };
      manifest.approval = {
        batchId: 'batch-cli-0001',
        operatorLabel: 'Operator Fiktif',
        approvedAt: '2026-12-15T12:00:00.000Z',
        targetFingerprint
      };
      const { writeFileSync, chmodSync: chmodAgain } = await import('node:fs');
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      chmodAgain(manifestPath, 0o600);

      const args = {
        workbookPaths: [workbookPath],
        manifestPath,
        fallbackYear: 2026,
        allowPassiveExternalHyperlinks: false,
        dbPath,
        apply: true,
        operatorLabel: 'Operator Fiktif'
      };
      const applied = await runCashReportHistoryApply(args);
      expect(applied).toMatchObject({ status: 'applied', batchId: 'batch-cli-0001', insertedPeriodCount: 2, insertedRowCount: 9, insertedDetailRowCount: 2 });
      expect(JSON.stringify(applied)).not.toMatch(/Iuran warga fiktif|40000000|description/);
      const replay = await runCashReportHistoryApply(args);
      expect(replay).toMatchObject({ status: 'replayed', insertedRowCount: 0 });

      const verification = createDatabase(dbPath);
      expect(verification.db.select().from(cashReportImportBatches).all()).toHaveLength(1);
      expect(verification.db.select().from(cashReportRows).all()).toHaveLength(9);
      verification.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

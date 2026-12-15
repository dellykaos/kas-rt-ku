import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbookFile } from './import-history-parser.js';
import { analyzeCashReportHistory, cashReportHistoryParserLimits } from './cash-report-history.js';
import categoryManifestJson from './cash-report-category-mapping.json';
import type { CashReportCategoryManifest } from './cash-report-history.js';
import { parseCashReportHistoryCliArgs, runCashReportHistoryDryRun } from '../../scripts/import-cash-report-history.js';

const manifest = categoryManifestJson as CashReportCategoryManifest;

describe('CLI dry-run laporan kas historis', () => {
  it('memerlukan manifest privat dan minimal satu workbook, serta menolak opsi database/apply', () => {
    expect(() => parseCashReportHistoryCliArgs([])).toThrow(/manifest|workbook/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json'])).toThrow(/workbook/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json', '--db', '/private/db.sqlite', '/private/a.xlsx'])).toThrow(/tidak dikenal|db/i);
    expect(() => parseCashReportHistoryCliArgs(['--manifest', '/private/manifest.json', '--apply', '/private/a.xlsx'])).toThrow(/tidak dikenal|apply/i);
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
        allowPassiveExternalHyperlinks: false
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
});

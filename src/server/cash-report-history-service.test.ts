import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbookFile } from './import-history-parser.js';
import categoryManifestJson from './cash-report-category-mapping.json';
import { analyzeCashReportHistory, cashReportHistoryParserLimits, type CashReportCategoryManifest, type CashReportHistoryAnalysis } from './cash-report-history.js';
import { applyCashReportHistory, cashReportHistoryResultFingerprint, computeCashReportTargetFingerprint, createCashReportHistoryManifestDraft } from './cash-report-history-apply.js';
import { createDatabase } from './db/index.js';
import { getHistoricalCashReport, projectHistoricalCashReportForViewer } from './cash-report-history-service.js';
import { createApp } from './app.js';
import { users } from './db/schema.js';

const categoryManifest = categoryManifestJson as CashReportCategoryManifest;

async function applyFixture() {
  const database = createDatabase(':memory:');
  const fixturePath = new URL('./fixtures/synthetic-cash-workbook-fixture.xlsx', import.meta.url).pathname;
  const workbook = await parseXlsxWorkbookFile(fixturePath, cashReportHistoryParserLimits);
  const analysis: CashReportHistoryAnalysis = analyzeCashReportHistory({
    workbooks: [{ workbook, year: 2026, sheetPeriods: { Mei: '2024-05' } }],
    categoryManifest
  });
  const manifest = createCashReportHistoryManifestDraft(analysis);
  manifest.approval = {
    batchId: 'batch-service-001',
    operatorLabel: 'Operator Fiktif',
    approvedAt: '2026-12-15T12:00:00.000Z',
    targetFingerprint: computeCashReportTargetFingerprint(database.sqlite)
  };
  applyCashReportHistory({
    sqlite: database.sqlite,
    manifest,
    inputFingerprint: analysis.inputFingerprint,
    resultFingerprint: cashReportHistoryResultFingerprint(analysis)
  });
  return database;
}

describe('read model laporan kas historis', () => {
  it('membaca laporan canonical split dengan total akun, kategori, transfer, dan detail persis payload tersimpan', async () => {
    const database = await applyFixture();
    const report = getHistoricalCashReport(database.db, '2026-01');
    expect(report.status).toBe('ready');
    if (report.status !== 'ready') throw new Error('fixture report tidak ready');
    expect(report).toMatchObject({
      source: 'historical_workbook',
      readOnly: true,
      month: '2026-01',
      layout: 'canonical_split'
    });
    expect(report.notice).toMatch(/workbook/i);
    expect(report.notice).toMatch(/bukan pembukuan kas berjalan/i);
    expect(report.period).toEqual({ startDate: '2025-12-25', endDate: '2026-01-24' });
    expect(report.accounts).toEqual([
      expect.objectContaining({ accountKey: 'bca', openingBalanceSen: 100_000_000, closingBalanceSen: 115_000_000 }),
      expect.objectContaining({ accountKey: 'cash', openingBalanceSen: 50_000_000, closingBalanceSen: 55_000_000 })
    ]);
    const bca = report.accounts.find((account) => account.accountKey === 'bca');
    expect(bca).toMatchObject({ workbookIncomeSen: 45_000_000, workbookExpenseSen: 30_000_000, transferOutSen: 10_000_000, reconciliationStatus: 'pass' });
    expect(report.incomeRows).toHaveLength(2);
    expect(report.expenseRows).toHaveLength(2);
    expect(report.transferRows).toHaveLength(2);
    expect(report.expenseDetails).toHaveLength(2);
    expect(report.expenseDetails[0]).toMatchObject({ description: expect.any(String), amountSen: expect.any(Number) });
    expect(report.incomeRows.every((row) => !row.isInternalTransfer)).toBe(true);
    expect(report.expenseRows.every((row) => !row.isInternalTransfer)).toBe(true);
    database.close();
  });

  it('membaca Mei 2024 sebagai satu akun gabungan yang dilabeli eksplisit', async () => {
    const database = await applyFixture();
    const report = getHistoricalCashReport(database.db, '2024-05');
    expect(report.status).toBe('ready');
    if (report.status !== 'ready') throw new Error('fixture legacy tidak ready');
    expect(report.layout).toBe('legacy_combined');
    expect(report.accounts).toHaveLength(1);
    expect(report.accounts[0]).toMatchObject({ accountKey: 'legacy_combined', label: expect.stringMatching(/gabungan/i) });
    database.close();
  });

  it('menandai periode sebelum Mei 2024 atau belum diimpor sebagai data tidak tersedia tanpa membuat data', async () => {
    const database = await applyFixture();
    for (const month of ['2024-04', '2024-06']) {
      const report = getHistoricalCashReport(database.db, month);
      expect(report.status).toBe('unavailable');
      if (report.status === 'unavailable') expect(report.message).toMatch(/data tidak tersedia/i);
    }
    database.close();
  });

  it('proyeksi viewer tidak lebih luas dari deskripsi laporan bulanan existing', async () => {
    const database = await applyFixture();
    const report = getHistoricalCashReport(database.db, '2026-01');
    if (report.status !== 'ready') throw new Error('fixture report tidak ready');
    const originalDescriptions = [
      ...report.incomeRows.flatMap((row) => [row.description, row.normalizedLabel]),
      ...report.expenseRows.flatMap((row) => [row.description, row.normalizedLabel]),
      ...report.expenseDetails.map((row) => row.description)
    ];
    const viewer = projectHistoricalCashReportForViewer(report);
    const serialized = JSON.stringify(viewer);
    for (const description of originalDescriptions) {
      expect(serialized).not.toContain(description);
    }
    expect(serialized).toContain('Iuran warga');
    expect(serialized).toContain('Pengeluaran');
    database.close();
  });

  it('route read-only dapat diakses semua role terautentikasi, viewer diproyeksikan, dan tidak ada endpoint tulis', async () => {
    const database = await applyFixture();
    const app = createApp({ db: database.db, now: () => new Date('2026-12-15T10:00:00+07:00') });
    const setup = await app.request('/api/auth/setup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const bendaharaCookie = (setup.headers.get('set-cookie') ?? '').split(';')[0];
    const fullResponse = await app.request('/api/reports/historical?month=2026-01', { headers: { cookie: bendaharaCookie } });
    expect(fullResponse.status).toBe(200);
    expect(fullResponse.headers.get('cache-control')).toContain('no-store');
    const full = await fullResponse.json();
    expect(full.status).toBe('ready');

    const owner = database.db.select().from(users).get();
    if (!owner) throw new Error('user owner fixture tidak ada');
    database.db.insert(users).values({
      username: 'viewer-history',
      passphraseHash: owner.passphraseHash,
      displayName: 'Viewer Fiktif',
      role: 'viewer',
      isActive: true,
      authVersion: 1,
      createdAt: '2026-12-15T00:00:00.000Z'
    }).run();
    const login = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'viewer-history', passphrase: 'passphrase-rt-1' })
    });
    const viewerCookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const viewerResponse = await app.request('/api/reports/historical?month=2026-01', { headers: { cookie: viewerCookie } });
    expect(viewerResponse.status).toBe(200);
    const viewer = await viewerResponse.json();
    expect(viewer.projection).toBe('viewer');
    expect(JSON.stringify(viewer)).not.toContain(full.incomeRows[0].description);

    expect((await app.request('/api/reports/historical?month=2024-04', { headers: { cookie: bendaharaCookie } })).status).toBe(200);
    expect((await app.request('/api/reports/historical', { method: 'POST', headers: { cookie: bendaharaCookie } })).status).toBe(404);
    expect((await app.request('/api/reports/historical?month=2026-01')).status).toBe(401);
    database.close();
  });
});

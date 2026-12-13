import Database from 'better-sqlite3';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDatabase } from './db/index.js';
import { households } from './db/schema.js';
import { createConsistentSqliteSnapshot, parseImportHistoryCliArgs, publicDryRunSummary, resolvePrivateInputFile } from '../../scripts/import-history.js';
import type { ImportHistoryDryRunResult } from './import-history.js';

describe('CLI dry-run impor historis', () => {
  it('memerlukan mapping privat, manifest privat, database target, dan minimal satu workbook', () => {
    expect(() => parseImportHistoryCliArgs([])).toThrow(/token-mapping|workbook|manifest|db/i);
    expect(() => parseImportHistoryCliArgs([
      '--token-mapping', '/private/mapping.json',
      '--manifest', '/private/manifest.json',
      '--db', '/private/target.db'
    ])).toThrow(/workbook/i);
  });

  it('mem-parse argumen dry-run tanpa mode apply', () => {
    const parsed = parseImportHistoryCliArgs([
      '--token-mapping', '/private/mapping.json',
      '--manifest', '/private/manifest.json',
      '--db', '/private/target.db',
      '/private/a.xlsx',
      '/private/b.xlsx'
    ]);
    expect(parsed).toMatchObject({
      tokenMappingPath: '/private/mapping.json',
      manifestPath: '/private/manifest.json',
      dbPath: '/private/target.db',
      workbookPaths: ['/private/a.xlsx', '/private/b.xlsx']
    });
    expect(parsed).toMatchObject({ apply: false, operatorLabel: null, snapshotDbPath: null });
  });

  it('ringkasan publik hanya berisi agregat dan reason count terpisah dari distinct held', () => {
    const result = {
      inputFingerprint: 'input-fingerprint',
      targetFingerprint: 'target-fingerprint',
      snapshot: { fileCount: 4, canonicalSnapshotCount: 1, duplicateSnapshotCount: 3, hasConflict: false },
      counts: {
        canonicalCandidates: 4,
        candidate: 1,
        held: 2,
        rejected: 1,
        unknown: 1,
        conflicts: 0,
        duplicateIdentical: 3,
        plannedCreate: 2,
        existingHousehold: 0,
        importableStatuses: { paid_historical: 1, unpaid: 1, vacant_not_billed: 0, pre_occupancy_not_billed: 0 }
      },
      sourceControls: {
        householdCount: 2,
        coverageMonthCount: 2,
        identitiesConsistent: true,
        semanticCounts: { paid_historical: 1, unpaid: 1, vacant_not_billed: 0, pre_occupancy_not_billed: 0, unknown: 2 },
        lexicalCounts: { positive_like: 1, unpaid_like: 1, vacant_like: 0, pre_occupancy: 0, ambiguous: 1, blank: 1 },
        householdControlMismatchCount: 0
      },
      reconciliation: [],
      households: [{ canonicalHouseKey: '1' }],
      records: [
        { canonicalHouseKey: '1', billMonth: '2024-01', disposition: 'held', flags: [{ code: 'correction_note', severity: 'hold' }] },
        { canonicalHouseKey: '1', billMonth: '2024-02', disposition: 'held', flags: [{ code: 'correction_note', severity: 'hold' }, { code: 'date_outlier', severity: 'warning' }] }
      ],
      rejectedInputs: [{ digest: 'opaque' }]
    } as unknown as ImportHistoryDryRunResult;

    const summary = publicDryRunSummary(result);
    expect(summary).toMatchObject({
      dryRun: true,
      apply: false,
      inputFingerprint: 'input-fingerprint',
      targetFingerprint: 'target-fingerprint',
      distinctHeld: 2,
      flagCounts: { correction_note: 2, date_outlier: 1 }
    });
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain('canonicalHouseKey');
    expect(serialized).not.toContain('2024-01');
    expect(serialized).not.toContain('opaque');
    expect(serialized).not.toContain('households');
    expect(serialized).not.toContain('records');
  });

  it('mem-parse mode apply dengan operator dan menolak operator pada dry-run', () => {
    const parsed = parseImportHistoryCliArgs([
      '--apply',
      '--operator', 'operator-sintetis',
      '--token-mapping', '/private/mapping.json',
      '--manifest', '/private/manifest.json',
      '--db', '/private/target.db',
      '/private/a.xlsx'
    ]);
    expect(parsed).toMatchObject({ apply: true, operatorLabel: 'operator-sintetis' });
    expect(() => parseImportHistoryCliArgs([
      '--operator', 'operator-sintetis',
      '--token-mapping', '/private/mapping.json',
      '--manifest', '/private/manifest.json',
      '--db', '/private/target.db',
      '/private/a.xlsx'
    ])).toThrow(/hanya dipakai bersama --apply/);
  });

  it('snapshot SQLite konsisten menyerap WAL dan first-open readonly tidak mengubah file/sidecar', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-wal-snapshot-'));
    try {
      const sourcePath = join(directory, 'source.db');
      const source = createDatabase(sourcePath);
      source.db.insert(households).values({
        houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, headName: 'Fiktif', waPhone: null,
        billingStartMonth: '2026-12', openingArrearsMonths: 0, createdAt: '2026-12-01T00:00:00.000Z'
      }).run();
      expect(existsSync(`${sourcePath}-wal`)).toBe(true);
      chmodSync(sourcePath, 0o600);

      const snapshotPath = join(directory, 'snapshot.db');
      await createConsistentSqliteSnapshot(sourcePath, snapshotPath);
      expect(existsSync(`${snapshotPath}-wal`)).toBe(false);
      expect(existsSync(`${snapshotPath}-shm`)).toBe(false);
      const before = readFileSync(snapshotPath);
      const readonly = new Database(snapshotPath, { readonly: true, fileMustExist: true });
      expect((readonly.prepare('SELECT count(*) AS count FROM households').get() as { count: number }).count).toBe(1);
      readonly.close();
      expect(readFileSync(snapshotPath).equals(before)).toBe(true);
      expect(existsSync(`${snapshotPath}-wal`)).toBe(false);
      expect(existsSync(`${snapshotPath}-shm`)).toBe(false);
      source.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });


  it('menolak manifest input berupa symlink', () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-manifest-link-'));
    try {
      const targetPath = join(directory, 'manifest-asli.json');
      const linkPath = join(directory, 'manifest-link.json');
      writeFileSync(targetPath, '{}', { mode: 0o600 });
      symlinkSync(targetPath, linkPath);
      expect(() => resolvePrivateInputFile(linkPath, 'Manifest privat')).toThrow(/symlink/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('menolak path snapshot yang sudah ada sebagai symlink', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-snapshot-link-'));
    try {
      const sourcePath = join(directory, 'source.db');
      writeFileSync(sourcePath, 'bukan-db', { mode: 0o600 });
      chmodSync(sourcePath, 0o600);
      const targetPath = join(directory, 'target.db');
      symlinkSync(join(directory, 'lain.db'), targetPath);
      await expect(createConsistentSqliteSnapshot(sourcePath, targetPath)).rejects.toThrow(/symlink|sudah ada/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

});

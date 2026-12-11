import { describe, expect, it } from 'vitest';
import { parseImportHistoryCliArgs, publicDryRunSummary } from '../../scripts/import-history.js';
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
    expect('apply' in parsed).toBe(false);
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
        plannedCredits: { historical_paid: 1, historical_vacant_not_billed: 0, historical_preoccupancy_not_billed: 0 }
      },
      sourceControls: {
        householdCount: 2,
        coverageMonthCount: 2,
        identitiesConsistent: true,
        semanticCounts: { paid_historical: 1, unpaid: 1, vacant_not_billed: 0, pre_occupancy_not_billed: 0, unknown: 2 },
        lexicalCounts: { positive_like: 1, unpaid_like: 1, vacant_like: 0, pre_occupancy: 0, ambiguous: 1, blank: 1 },
        householdControlMismatchCount: 0
      },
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
});

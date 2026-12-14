import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDatabase } from './db/index.js';
import { households, paymentAllocations, payments, users } from './db/schema.js';
import {
  analyzeImportHistory,
  coverageMonths,
  normalizeHouseIdentityCell,
  readImportTargetSnapshot,
  type ImportTargetSnapshot,
  type ParsedXlsxCell,
  type ParsedXlsxWorkbook
} from './import-history.js';

const TOKEN_MAP = {
  PAIDTOKEN: 'paid_historical',
  UNPAIDTOKEN: 'unpaid',
  VACANTTOKEN: 'vacant_not_billed',
  PRETOKEN: 'pre_occupancy_not_billed'
} as const;

function columnLetters(column: number): string {
  let value = column;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function cell(row: number, column: number, value: string | number | null, options: Partial<ParsedXlsxCell> = {}): ParsedXlsxCell {
  return {
    ref: `${columnLetters(column)}${row}`,
    row,
    column,
    type: typeof value === 'number' ? 'n' : 's',
    value: value === null ? null : String(value),
    formula: null,
    styleIndex: null,
    nonDefaultFill: false,
    ...options
  };
}

function sha(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

type FixtureStatus = {
  token?: string;
  dateSerial?: number;
  amount?: number;
  secondaryAmount?: number;
  note?: string;
  formulaBacked?: boolean;
};

type FixtureOptions = {
  statuses?: Record<string, FixtureStatus>;
  omitAnnualRows?: readonly string[];
  omitSummaryRows?: readonly string[];
  summaryOverrides?: Record<string, string>;
  masterKeys?: readonly (string | number)[];
  controls?: Record<string, { ba: number; bb: number; bc: number; bd: number; formulaControls?: boolean }>;
  extraCanonicalCell?: ParsedXlsxCell;
};

const houseKeys = Array.from({ length: 47 }, (_, index) => String(index + 1));
const months = coverageMonths();

function annualSheetForYear(year: number): { name: string; months: readonly number[] } {
  if (year === 2022) return { name: '2022', months: [11, 12] };
  return { name: String(year), months: Array.from({ length: 12 }, (_, index) => index + 1) };
}

function keyForMonth(month: string, houseKey: string): string {
  return `${houseKey}|${month}`;
}

function makeWorkbook(label: string, options: FixtureOptions = {}): ParsedXlsxWorkbook {
  const sheets = [];
  const annualYears = [2026, 2025, 2024, 2023, 2022];
  for (const year of annualYears) {
    const layout = annualSheetForYear(year);
    const cells: ParsedXlsxCell[] = [];
    houseKeys.forEach((houseKey, houseIndex) => {
      const row = houseIndex + 4;
      if (!options.omitAnnualRows?.includes(houseKey)) {
        cells.push(cell(row, 1, houseKey));
      }
      layout.months.forEach((monthNumber, groupIndex) => {
        const month = `${year}-${String(monthNumber).padStart(2, '0')}`;
        const status = options.statuses?.[keyForMonth(month, houseKey)];
        if (!status) return;
        const baseColumn = 3 + groupIndex * 5;
        if (status.token !== undefined) {
          cells.push(cell(row, baseColumn, status.token, status.formulaBacked ? { formula: '' } : {}));
        }
        if (status.dateSerial !== undefined) cells.push(cell(row, baseColumn + 1, status.dateSerial));
        if (status.amount !== undefined) cells.push(cell(row, baseColumn + 2, status.amount));
        if (status.secondaryAmount !== undefined) cells.push(cell(row, baseColumn + 3, status.secondaryAmount));
        if (status.note !== undefined) cells.push(cell(row, baseColumn + 4, status.note));
      });
    });
    sheets.push({ index: annualYears.indexOf(year) + 1, name: layout.name, cells });
  }

  const summaryCells: ParsedXlsxCell[] = [];
  houseKeys.forEach((houseKey, houseIndex) => {
    const row = houseIndex + 3;
    if (!options.omitSummaryRows?.includes(houseKey)) {
      summaryCells.push(cell(row, 1, houseKey));
    }
    months.forEach((month, monthIndex) => {
      const override = options.summaryOverrides?.[keyForMonth(month, houseKey)];
      const status = options.statuses?.[keyForMonth(month, houseKey)];
      const token = override ?? status?.token;
      if (token !== undefined) summaryCells.push(cell(row, 3 + monthIndex, token));
    });
    const control = options.controls?.[houseKey];
    if (control) {
      const controlOptions = control.formulaControls ? { formula: 'SUM(A1:A2)' } : {};
      summaryCells.push(cell(row, 53, control.ba, controlOptions));
      summaryCells.push(cell(row, 54, control.bb, controlOptions));
      summaryCells.push(cell(row, 55, control.bc, controlOptions));
      summaryCells.push(cell(row, 56, control.bd, controlOptions));
    }
  });
  sheets.unshift({ index: 1, name: 'Summary', cells: summaryCells });

  const masterCells = (options.masterKeys ?? houseKeys).map((key, index) => cell(index + 1, 1, key));
  sheets.push({ index: 11, name: 'Data Warga', cells: masterCells });

  const columnarCells: ParsedXlsxCell[] = [];
  houseKeys.forEach((houseKey, houseIndex) => {
    columnarCells.push(cell(1, 3 + houseIndex, houseKey));
  });
  months.slice(0, 38).forEach((month, monthIndex) => {
    const row = 3 + monthIndex;
    houseKeys.forEach((houseKey, houseIndex) => {
      const status = options.statuses?.[keyForMonth(month, houseKey)];
      if (status?.token !== undefined) columnarCells.push(cell(row, 3 + houseIndex, status.token));
    });
  });
  sheets.splice(1, 0, { index: 2, name: 'Columnar Summary', cells: columnarCells });

  if (options.extraCanonicalCell) {
    sheets.push({ index: 99, name: 'Extra', cells: [options.extraCanonicalCell] });
  }

  return {
    path: `/private/${label}.xlsx`,
    sha256: sha(label),
    sheets: sheets.map((sheet, index) => ({ ...sheet, index: index + 1 }))
  };
}

function target(overrides: Partial<ImportTargetSnapshot> = {}): ImportTargetSnapshot {
  return {
    settings: { billingOpenDay: 25, bookCutoffDay: 24 },
    cashOpening: { status: 'confirmed', month: '2026-12', confirmedAt: '2026-11-20T00:00:00.000Z' },
    households: [],
    paymentAllocations: [],
    monthlyHistory: [],
    ...overrides
  };
}

function analyzeOne(workbook: ParsedXlsxWorkbook, targetSnapshot = target()) {
  return analyzeImportHistory({
    workbooks: [workbook],
    tokenMapping: TOKEN_MAP,
    correctionNotePatterns: ['koreksi', 'batal'],
    target: targetSnapshot
  });
}

function excelSerial(date: string): number {
  const epoch = Date.UTC(1899, 11, 30);
  return Math.floor((Date.parse(`${date}T00:00:00Z`) - epoch) / 86_400_000);
}

describe('normalisasi identitas impor historis', () => {
  it('menormalkan numerik integer dan teks ke canonical key tanpa padding', () => {
    expect(normalizeHouseIdentityCell(cell(1, 1, 7))).toMatchObject({ ok: true, canonicalKey: '7', houseNumber: 7, houseLetter: '' });
    expect(normalizeHouseIdentityCell(cell(1, 1, ' 06a '))).toMatchObject({ ok: true, canonicalKey: '6A', houseNumber: 6, houseLetter: 'A' });
  });

  it('menolak numerik non-integer dan teks serialisasi N.0 sebagai unknown_identity', () => {
    expect(normalizeHouseIdentityCell(cell(1, 1, 7.5))).toMatchObject({ ok: false, reason: 'unknown_identity' });
    expect(normalizeHouseIdentityCell(cell(1, 1, '7.0'))).toMatchObject({ ok: false, reason: 'unknown_identity' });
  });
});

describe('analisis dry-run impor historis', () => {
  it('menghitung 2.350 kandidat kanonikal dan memisahkan semanticStatus dari disposition', () => {
    const statuses: Record<string, FixtureStatus> = {
      [keyForMonth('2023-01', '1')]: { token: 'PAIDTOKEN' },
      [keyForMonth('2023-02', '1')]: { token: 'UNPAIDTOKEN' },
      [keyForMonth('2023-03', '1')]: { token: 'VACANTTOKEN' },
      [keyForMonth('2022-11', '1')]: { token: 'PRETOKEN' }
    };
    const result = analyzeOne(makeWorkbook('base', { statuses }));

    expect(result.counts.canonicalCandidates).toBe(2_350);
    expect(result.counts.candidate).toBe(4);
    expect(result.records.find((record) => record.canonicalHouseKey === '1' && record.billMonth === '2023-01')).toMatchObject({
      lexicalClass: 'positive_like',
      semanticStatus: 'paid_historical',
      disposition: 'candidate'
    });
    expect(result.records.find((record) => record.canonicalHouseKey === '1' && record.billMonth === '2023-02')).toMatchObject({
      lexicalClass: 'unpaid_like',
      semanticStatus: 'unpaid',
      disposition: 'candidate'
    });
    expect(result.records.find((record) => record.canonicalHouseKey === '1' && record.billMonth === '2023-03')).toMatchObject({
      lexicalClass: 'vacant_like',
      semanticStatus: 'vacant_not_billed',
      disposition: 'candidate'
    });
    expect(result.records.find((record) => record.canonicalHouseKey === '1' && record.billMonth === '2022-11')).toMatchObject({
      lexicalClass: 'pre_occupancy',
      semanticStatus: 'pre_occupancy_not_billed',
      disposition: 'candidate'
    });
    const blank = result.records.find((record) => record.canonicalHouseKey === '2' && record.billMonth === '2023-01');
    expect(blank).toMatchObject({ lexicalClass: 'blank', semanticStatus: 'unknown', disposition: 'held' });
    expect(result.counts.unknown).toBeGreaterThan(0);
  });

  it('tidak menghasilkan kandidat untuk Januari sampai Oktober 2022 atau Januari 2027', () => {
    const result = analyzeOne(makeWorkbook('coverage'));
    expect(result.records.some((record) => record.billMonth < '2022-11')).toBe(false);
    expect(result.records.filter((record) => record.billMonth === '2022-10')).toHaveLength(0);
    expect(coverageMonths()).toContain('2026-12');
    expect(coverageMonths()).not.toContain('2027-01');
    expect(result.records.some((record) => record.billMonth >= '2027-01')).toBe(false);
  });

  it('positive tanpa tanggal atau amount tetap candidate dengan warning, bukan hold', () => {
    const statuses = { [keyForMonth('2024-05', '1')]: { token: 'PAIDTOKEN' } };
    const result = analyzeOne(makeWorkbook('positive-warning', { statuses }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-05');
    expect(record).toMatchObject({ disposition: 'candidate', semanticStatus: 'paid_historical' });
    expect(record?.flags).toContainEqual({ code: 'positive_without_date_or_amount', severity: 'warning' });
  });

  it('memakai batas openingStartDate hasil hitung target: 2026-11-24 warning saja, 2026-11-25 held', () => {
    const statuses = {
      [keyForMonth('2026-10', '1')]: { token: 'PAIDTOKEN', dateSerial: excelSerial('2026-11-24'), amount: 200000 },
      [keyForMonth('2026-10', '2')]: { token: 'PAIDTOKEN', dateSerial: excelSerial('2026-11-25'), amount: 200000 }
    };
    const result = analyzeOne(makeWorkbook('opening-boundary', { statuses }));
    const before = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2026-10');
    const atStart = result.records.find((entry) => entry.canonicalHouseKey === '2' && entry.billMonth === '2026-10');
    expect(before?.disposition).toBe('candidate');
    expect(atStart?.disposition).toBe('held');
    expect(atStart?.flags).toContainEqual({ code: 'evidence_after_opening', severity: 'hold' });
  });

  it('menahan seluruh kandidat billMonth opening meskipun tanpa tanggal evidence', () => {
    const statuses = { [keyForMonth('2026-12', '1')]: { token: 'PAIDTOKEN' } };
    const result = analyzeOne(makeWorkbook('december-held', { statuses }));
    const records = result.records.filter((entry) => entry.billMonth === '2026-12');
    expect(records).toHaveLength(47);
    expect(records.every((entry) => entry.disposition === 'held')).toBe(true);
    expect(records.every((entry) => entry.flags.some((flag) => flag.code === 'evidence_after_opening'))).toBe(true);
  });

  it('menandai date_outlier pre-2020 sebagai warning dan mengabaikan tanggalnya', () => {
    const statuses = { [keyForMonth('2025-01', '1')]: { token: 'PAIDTOKEN', dateSerial: excelSerial('2019-01-05'), amount: 200000 } };
    const result = analyzeOne(makeWorkbook('date-outlier', { statuses }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2025-01');
    expect(record?.disposition).toBe('candidate');
    expect(record?.flags).toContainEqual({ code: 'date_outlier', severity: 'warning' });
    expect(record?.evidenceDate).toBeNull();
  });

  it('menahan catatan koreksi tanpa menafsirkan reversal', () => {
    const statuses = { [keyForMonth('2024-02', '1')]: { token: 'PAIDTOKEN', note: 'catatan koreksi sintetis', amount: 200000 } };
    const result = analyzeOne(makeWorkbook('correction-note', { statuses }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-02');
    expect(record?.disposition).toBe('held');
    expect(record?.flags).toContainEqual({ code: 'correction_note', severity: 'hold' });
  });

  it('menahan unpaid/vacant dengan amount primer tetapi amount kedua hanya warning', () => {
    const statuses = {
      [keyForMonth('2025-02', '1')]: { token: 'UNPAIDTOKEN', amount: 200000 },
      [keyForMonth('2025-02', '2')]: { token: 'VACANTTOKEN', amount: 200000 },
      [keyForMonth('2025-02', '3')]: { token: 'VACANTTOKEN', secondaryAmount: 200000 }
    };
    const result = analyzeOne(makeWorkbook('nonbillable-support', { statuses }));
    const unpaid = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2025-02');
    const vacant = result.records.find((entry) => entry.canonicalHouseKey === '2' && entry.billMonth === '2025-02');
    const secondaryOnly = result.records.find((entry) => entry.canonicalHouseKey === '3' && entry.billMonth === '2025-02');
    expect(unpaid?.disposition).toBe('held');
    expect(vacant?.disposition).toBe('held');
    expect(secondaryOnly?.disposition).toBe('candidate');
    expect(secondaryOnly?.flags).toContainEqual({ code: 'nonbillable_with_support', severity: 'warning' });
  });

  it('menghitung proposedBillingStartMonth dari prefix pre_occupancy dan menahan token non-prefix', () => {
    const statuses: Record<string, FixtureStatus> = {
      [keyForMonth('2022-11', '1')]: { token: 'PRETOKEN' },
      [keyForMonth('2022-12', '1')]: { token: 'PRETOKEN' },
      [keyForMonth('2023-01', '1')]: { token: 'PAIDTOKEN' },
      [keyForMonth('2024-06', '2')]: { token: 'PRETOKEN' }
    };
    const result = analyzeOne(makeWorkbook('pre-occupancy', { statuses }));
    expect(result.households.find((household) => household.canonicalHouseKey === '1')?.proposedBillingStartMonth).toBe('2023-01');
    const nonPrefix = result.records.find((entry) => entry.canonicalHouseKey === '2' && entry.billMonth === '2024-06');
    expect(nonPrefix?.disposition).toBe('held');
    expect(nonPrefix?.flags).toContainEqual({ code: 'pre_occupancy_not_prefix', severity: 'hold' });
  });

  it('snapshot workbook identik dihitung duplikat dan urutan input tidak mengubah fingerprint bisnis', () => {
    const first = makeWorkbook('same-a');
    const second = makeWorkbook('same-b');
    second.sha256 = sha('different-packaging');
    const forward = analyzeImportHistory({ workbooks: [first, second], tokenMapping: TOKEN_MAP, target: target() });
    const reverse = analyzeImportHistory({ workbooks: [second, first], tokenMapping: TOKEN_MAP, target: target() });
    expect(forward.snapshot.duplicateSnapshotCount).toBe(1);
    expect(forward.snapshot.hasConflict).toBe(false);
    expect(forward.inputFingerprint).toBe(reverse.inputFingerprint);
    expect(forward.records).toEqual(reverse.records);
  });

  it('menghitung duplikat identik per grup kanonikal saat ada lebih dari satu snapshot', () => {
    const a1 = makeWorkbook('group-a1');
    const a2 = makeWorkbook('group-a2');
    const b1 = makeWorkbook('group-b1', { extraCanonicalCell: cell(1, 1, 'x') });
    const b2 = makeWorkbook('group-b2', { extraCanonicalCell: cell(1, 1, 'x') });
    const result = analyzeImportHistory({ workbooks: [a1, b1, a2, b2], tokenMapping: TOKEN_MAP, target: target() });
    expect(result.snapshot.canonicalSnapshotCount).toBe(2);
    expect(result.snapshot.duplicateSnapshotCount).toBe(2);
  });

  it('perbedaan kanonikal antarworkbook menjadi konflik global dan menahan batch', () => {
    const clean = makeWorkbook('clean');
    const changed = makeWorkbook('changed', { extraCanonicalCell: cell(1, 1, 'x') });
    const result = analyzeImportHistory({ workbooks: [clean, changed], tokenMapping: TOKEN_MAP, target: target() });
    expect(result.snapshot.hasConflict).toBe(true);
    expect(result.counts.conflicts).toBeGreaterThan(0);
    expect(result.records.every((record) => record.disposition === 'held')).toBe(true);
    expect(result.records[0]?.flags).toContainEqual({ code: 'workbook_snapshot_conflict', severity: 'blocking' });
  });

  it('mismatch sheet tahunan vs summary menjadi konflik record, bukan duplikat identik', () => {
    const statuses = { [keyForMonth('2024-01', '1')]: { token: 'PAIDTOKEN' } };
    const result = analyzeOne(makeWorkbook('representation-mismatch', {
      statuses,
      summaryOverrides: { [keyForMonth('2024-01', '1')]: 'UNPAIDTOKEN' }
    }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-01');
    expect(record?.disposition).toBe('held');
    expect(record?.flags).toContainEqual({ code: 'representation_mismatch', severity: 'blocking' });
  });

  it('duplicate canonical identity pada sheet tahunan menjadi collision blocking', () => {
    const workbook = makeWorkbook('identity-collision');
    const sheet2026 = workbook.sheets.find((sheet) => sheet.name === '2026')!;
    const mutableCells = sheet2026.cells as ParsedXlsxCell[];
    const duplicate = mutableCells.find((entry) => entry.row === 5 && entry.column === 1)!;
    duplicate.value = '1';
    const result = analyzeOne(workbook);
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2026-01');
    expect(record?.disposition).toBe('held');
    expect(record?.flags).toContainEqual({ code: 'identity_collision', severity: 'blocking' });
  });

  it('identitas invalid masuk rejected input tanpa membuka nilai mentah', () => {
    const workbook = makeWorkbook('invalid-identity', { masterKeys: ['7.0', ...houseKeys.slice(1)] });
    const result = analyzeOne(workbook);
    expect(result.rejectedInputs).toHaveLength(1);
    expect(result.counts.rejected).toBe(1);
    expect(result.rejectedInputs[0]?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result.rejectedInputs)).not.toContain('7.0');
  });

  it('missing row tahunan tidak lolos sebagai deretan blank', () => {
    const result = analyzeOne(makeWorkbook('missing-row', { omitAnnualRows: ['1'] }));
    const rows = result.records.filter((entry) => entry.canonicalHouseKey === '1');
    expect(rows).toHaveLength(50);
    expect(rows.every((entry) => entry.disposition === 'held')).toBe(true);
    expect(rows[0]?.flags).toContainEqual({ code: 'missing_year_row', severity: 'blocking' });
  });

  it('memetakan household existing secara eksplisit dan menahan allocation aktif pada bulan yang sama', () => {
    const statuses = { [keyForMonth('2024-03', '1')]: { token: 'PAIDTOKEN', amount: 200000 } };
    const result = analyzeOne(makeWorkbook('existing-allocation', { statuses }), target({
      households: [{ id: 10, houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, billingStartMonth: '2023-01', openingArrearsMonths: 0 }],
      paymentAllocations: [{ paymentId: 99, householdId: 10, billMonth: '2024-03', amountSen: 20_000_000 }]
    }));
    expect(result.households.find((household) => household.canonicalHouseKey === '1')).toMatchObject({ mapping: 'existing', householdId: 10 });
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-03');
    expect(record?.disposition).toBe('held');
    expect(record?.flags).toContainEqual({ code: 'existing_allocation_conflict', severity: 'blocking' });
    expect(result.households.filter((household) => household.mapping === 'planned-create')).toHaveLength(46);
  });


  it('riwayat yang sudah tersimpan menjadi konflik blocking pada dry-run ulang', () => {
    const statuses = { [keyForMonth('2024-03', '1')]: { token: 'PAIDTOKEN', amount: 200000 } };
    const result = analyzeOne(makeWorkbook('existing-history', { statuses }), target({
      households: [{ id: 10, houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, billingStartMonth: '2023-01', openingArrearsMonths: 0 }],
      monthlyHistory: [{ householdId: 10, billMonth: '2024-03', semanticStatus: 'paid_historical', batchId: 'batch-lama' }]
    }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-03');
    expect(record?.disposition).toBe('held');
    expect(record?.flags).toContainEqual({ code: 'existing_history_conflict', severity: 'blocking' });
  });

  it('alokasi yang sudah net-zero oleh reversal tidak menjadi konflik', () => {
    const statuses = { [keyForMonth('2024-03', '1')]: { token: 'PAIDTOKEN', amount: 200000 } };
    const result = analyzeOne(makeWorkbook('reversed-allocation', { statuses }), target({
      households: [{ id: 10, houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, billingStartMonth: '2023-01', openingArrearsMonths: 0 }],
      paymentAllocations: [
        { paymentId: 99, householdId: 10, billMonth: '2024-03', amountSen: 20_000_000 },
        { paymentId: 100, householdId: 10, billMonth: '2024-03', amountSen: -20_000_000 }
      ]
    }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-03');
    expect(record?.disposition).toBe('candidate');
  });


  it('rekonsiliasi privat membandingkan unpaid dalam coverage sebelum billingStartMonth dengan opening arrears', () => {
    const statuses = {
      [keyForMonth('2026-09', '1')]: { token: 'UNPAIDTOKEN' },
      [keyForMonth('2026-10', '1')]: { token: 'UNPAIDTOKEN' }
    };
    const result = analyzeOne(makeWorkbook('reconciliation-match', { statuses }), target({
      households: [{ id: 10, houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, billingStartMonth: '2026-12', openingArrearsMonths: 2 }]
    }));
    const reconciliation = result.reconciliation.find((row) => row.canonicalHouseKey === '1');
    expect(reconciliation).toMatchObject({
      comparison: 'match',
      openingArrearsMonths: 2,
      unpaidMonthsInCoverage: 2,
      coverageStartMonth: '2022-11',
      coverageEndMonth: '2026-11'
    });
    expect(reconciliation?.limitation).toContain('Perbandingan hanya jumlah bulan');
    expect(reconciliation?.limitation).toContain('bukan izin koreksi otomatis');
  });

  it('rekonsiliasi menandai beda tanpa koreksi otomatis dan mapping hilang sebagai not_comparable', () => {
    const statuses = {
      [keyForMonth('2026-08', '1')]: { token: 'UNPAIDTOKEN' },
      [keyForMonth('2026-09', '1')]: { token: 'UNPAIDTOKEN' },
      [keyForMonth('2026-10', '1')]: { token: 'UNPAIDTOKEN' }
    };
    const result = analyzeOne(makeWorkbook('reconciliation-mismatch', { statuses }), target({
      households: [{ id: 10, houseNumber: 1, houseLetter: '', label: '1', uniqueCode: 10, billingStartMonth: '2026-12', openingArrearsMonths: 2 }]
    }));
    expect(result.reconciliation.find((row) => row.canonicalHouseKey === '1')).toMatchObject({ comparison: 'mismatch', unpaidMonthsInCoverage: 3, openingArrearsMonths: 2 });
    expect(result.reconciliation.find((row) => row.canonicalHouseKey === '2')).toMatchObject({ comparison: 'not_comparable', unpaidMonthsInCoverage: null, openingArrearsMonths: null });
  });

  it('menandai hardship tingkat rumah sebagai warning dari kontrol tanpa pemutihan otomatis', () => {
    const result = analyzeOne(makeWorkbook('hardship', {
      controls: { '1': { ba: 10, bb: 1_500_000, bc: 1_500_000, bd: 0 } }
    }));
    const household = result.households.find((entry) => entry.canonicalHouseKey === '1');
    expect(household?.flags).toContainEqual({ code: 'hardship_exclusion_present', severity: 'warning' });
    expect(result.records.filter((entry) => entry.canonicalHouseKey === '1').every((entry) => !entry.flags.some((flag) => flag.code === 'hardship_exclusion_present' && flag.severity === 'hold'))).toBe(true);
  });


  it('menandai hardship saat kontrol exclusion dioverride manual meskipun nilai akhir sama', () => {
    const result = analyzeOne(makeWorkbook('hardship-manual-control', {
      controls: {
        '1': { ba: 0, bb: 100, bc: 100, bd: 100 },
        '2': { ba: 0, bb: 100, bc: 100, bd: 100, formulaControls: true }
      }
    }));
    expect(result.households.find((entry) => entry.canonicalHouseKey === '1')?.flags).toContainEqual({ code: 'hardship_exclusion_present', severity: 'warning' });
    expect(result.households.find((entry) => entry.canonicalHouseKey === '2')?.flags).not.toContainEqual({ code: 'hardship_exclusion_present', severity: 'warning' });
    expect(result.sourceControls.householdControlMismatchCount).toBe(1);
  });

  it('formula-backed status memakai cached value dan provenance menandai formulaBacked', () => {
    const statuses = { [keyForMonth('2024-01', '1')]: { token: 'PAIDTOKEN', formulaBacked: true } };
    const result = analyzeOne(makeWorkbook('formula-cache', { statuses }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-01');
    expect(record?.semanticStatus).toBe('paid_historical');
    expect(record?.evidenceKind).toBe('formula_cache');
  });


  it('menolak formula tanpa cached value pada area status wajib', () => {
    const workbook = makeWorkbook('formula-without-cache', {
      statuses: { [keyForMonth('2024-01', '1')]: { token: 'PAIDTOKEN' } }
    });
    const sheet2024 = workbook.sheets.find((sheet) => sheet.name === '2024')!;
    const statusCell = sheet2024.cells.find((entry) => entry.row === 4 && entry.column === 3) as ParsedXlsxCell;
    statusCell.formula = '';
    statusCell.value = null;
    expect(() => analyzeOne(workbook)).toThrow(/Formula tanpa cached value/);
  });

  it('token yang tidak dikenal menjadi unknown/held, bukan unpaid implisit', () => {
    const statuses = { [keyForMonth('2024-01', '1')]: { token: 'TOKENASING' } };
    const result = analyzeOne(makeWorkbook('unknown-token', { statuses }));
    const record = result.records.find((entry) => entry.canonicalHouseKey === '1' && entry.billMonth === '2024-01');
    expect(record).toMatchObject({ lexicalClass: 'ambiguous', semanticStatus: 'unknown', disposition: 'held' });
  });
});

describe('snapshot target dan no-write', () => {
  it('membaca snapshot relevant tanpa PII dan tidak mengubah file database', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'import-history-no-write-'));
    try {
      const dbPath = join(tempRoot, 'target.db');
      const created = createDatabase(dbPath);
      const now = new Date().toISOString();
      const user = created.db.insert(users).values({ username: 'bendahara-sintetis', passphraseHash: 'hash', displayName: 'Bendahara Sintetis', role: 'bendahara', isActive: true, authVersion: 1, createdAt: now }).returning().get();
      const household = created.db.insert(households).values({
        houseNumber: 1,
        houseLetter: '',
        label: '1',
        uniqueCode: 10,
        headName: 'Nama Fiktif',
        waPhone: '081200000000',
        billingStartMonth: '2023-01',
        openingArrearsMonths: 0,
        createdAt: now
      }).returning().get();
      const payment = created.db.insert(payments).values({
        householdId: household.id,
        paidOn: '2024-03-05',
        monthsCount: 1,
        amountSen: 20_000_000,
        method: 'transfer',
        accountId: 'bca',
        entryKind: 'normal',
        recordedBy: user.id,
        createdAt: now
      }).returning().get();
      created.db.insert(paymentAllocations).values({ paymentId: payment.id, billMonth: '2024-03', amountSen: 20_000_000, isOpeningArrears: false }).run();
      created.close();

      const before = readFileSync(dbPath);
      const readonly = new Database(dbPath, { readonly: true, fileMustExist: true });
      const snapshot = readImportTargetSnapshot(readonly);
      readonly.close();
      const after = readFileSync(dbPath);

      expect(snapshot.households[0]).toMatchObject({ id: household.id, houseNumber: 1, houseLetter: '', uniqueCode: 10 });
      expect(JSON.stringify(snapshot)).not.toContain('Nama Fiktif');
      expect(JSON.stringify(snapshot)).not.toContain('081200000000');
      expect(snapshot.paymentAllocations).toEqual([{ paymentId: payment.id, householdId: household.id, billMonth: '2024-03', amountSen: 20_000_000 }]);
      expect(after.equals(before)).toBe(true);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

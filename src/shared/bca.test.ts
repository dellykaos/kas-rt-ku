import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBcaCsv, prepareBcaImport } from './bca.js';

const fixture = readFileSync(new URL('./fixture_mutasi_bca_dummy.csv', import.meta.url), 'utf8');

const households = [
  { id: 1, label: '1', uniqueCode: 10 },
  { id: 6, label: '6', uniqueCode: 60 },
  { id: 61, label: '6A', uniqueCode: 61 },
  { id: 10, label: '10', uniqueCode: 100 },
  { id: 101, label: '10A', uniqueCode: 101 }
];

const context = {
  households,
  senderAliases: [],
  monthlyFeeSen: 20_000_000,
  billingOpenDay: 25,
  bookCutoffDay: 24
};

describe('parseBcaCsv', () => {
  it('memvalidasi footer saldo dan memparse transaksi fixture BCA', () => {
    const result = parseBcaCsv(fixture);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.footer).toEqual({
      openingBalanceSen: 100_000_000,
      creditSen: 655_030_200,
      debitSen: 9_050_000,
      closingBalanceSen: 745_980_200
    });
    expect(result.value.transactions).toHaveLength(9);
    expect(result.value.pendingCount).toBe(1);
    expect(result.value.transactions[0]).toMatchObject({
      txDate: '2026-12-01',
      amountSen: 20_006_100,
      direction: 'CR',
      balanceSen: 120_006_100
    });
    expect(result.value.transactions[0].description).toContain('BUDI SANTOSO');
  });

  it('menolak file ketika saldo awal + kredit - debet tidak sama dengan saldo akhir', () => {
    const broken = fixture.replace('Saldo Akhir,=,7459802.00', 'Saldo Akhir,=,7459803.00');
    const result = parseBcaCsv(broken);

    expect(result).toEqual({ ok: false, error: 'File ditolak: saldo awal + kredit − debet tidak sama dengan saldo akhir.' });
  });

  it('menolak footer nominal rusak sebagai error validasi, bukan melempar exception', () => {
    const broken = fixture.replace('Saldo Awal,=,1000000.00', 'Saldo Awal,=,seribu');
    const result = parseBcaCsv(broken);

    expect(result).toEqual({ ok: false, error: 'File ditolak: footer Saldo Awal tidak valid.' });
  });
});

describe('prepareBcaImport', () => {
  it('mengklasifikasi fixture persis sesuai aturan privasi M2', async () => {
    const result = await prepareBcaImport(fixture, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary).toMatchObject({
      autoCount: 2,
      manualCount: 3,
      discardedCount: 3,
      pendingCount: 1
    });

    const byAmount = new Map(result.value.transactions.map((row) => [row.amountSen, row]));
    expect(byAmount.get(20_006_100)).toMatchObject({
      classification: 'auto',
      matchReason: 'unique-code',
      householdId: 61,
      householdLabel: '6A',
      monthsCount: 1,
      bookMonth: '2026-12'
    });
    expect(byAmount.get(60_010_000)).toMatchObject({
      classification: 'auto',
      matchReason: 'unique-code',
      householdId: 10,
      householdLabel: '10',
      monthsCount: 3,
      bookMonth: '2026-12'
    });
    expect(byAmount.get(20_000_000)).toMatchObject({
      classification: 'manual',
      matchReason: 'rounded-amount',
      householdId: null
    });
    expect(byAmount.get(15_006_100)).toMatchObject({
      classification: 'manual',
      matchReason: 'unique-code-remainder',
      householdId: 61,
      householdLabel: '6A'
    });
    expect(byAmount.get(500_000_000)).toMatchObject({ classification: 'discarded' });
    expect(byAmount.get(7_550_000)).toMatchObject({ classification: 'discarded', direction: 'DB' });
    expect(byAmount.get(1_500_000)).toMatchObject({ classification: 'discarded', direction: 'DB' });
    expect(byAmount.get(20_007_000)).toMatchObject({
      classification: 'manual',
      matchReason: 'rounded-amount',
      householdId: null
    });
    expect(byAmount.get(20_001_000)).toMatchObject({ classification: 'pending' });

    expect(result.value.payload.rows).toHaveLength(5);
    for (const row of result.value.payload.rows) {
      expect(row).not.toHaveProperty('description');
      expect(row).not.toHaveProperty('senderName');
      expect(row.dedupe_key).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('menentukan bulan buku dari tanggal cutoff 24', async () => {
    const csv = fixture
      .replace("'01/12/2026", "'24/12/2026")
      .replace("'02/12/2026,SWITCHING", "'25/12/2026,SWITCHING");
    const result = await prepareBcaImport(csv, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const first = result.value.transactions.find((row) => row.amountSen === 20_006_100);
    const joko = result.value.transactions.find((row) => row.amountSen === 20_000_000);
    expect(first?.bookMonth).toBe('2026-12');
    expect(joko?.bookMonth).toBe('2027-01');
  });

  it('memakai kode rumah pada berita transfer sebagai cadangan pencocokan', async () => {
    const csv = fixture.replace(
      '200000.00SWITCHING CR TRF TRANSFER JOKO SUSILO',
      '200000.00SWITCHING CR TRF TRANSFER IURAN 6A JOKO SUSILO'
    ).replace('200000.00,CR', '200000.00,CR');
    const withCommaAmount = csv.replace(
      "'02/12/2026,SWITCHING CR TRF TRANSFER JOKO SUSILO,'0998,200000.00,CR",
      "'02/12/2026,SWITCHING CR TRF TRANSFER IURAN 6A,JOKO SUSILO,'0998,200000.00,CR"
    );
    const result = await prepareBcaImport(withCommaAmount, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.transactions.find((transaction) => transaction.amountSen === 20_000_000);
    expect(row).toMatchObject({
      classification: 'auto',
      matchReason: 'transfer-note',
      householdId: 61,
      monthsCount: 1,
      senderName: 'JOKO SUSILO'
    });
    expect(row?.description).toContain('IURAN 6A,JOKO SUSILO');
  });

  it('membaca kode rumah pada berita TRSF walau berita menyambung setelah nominal', async () => {
    const csv = fixture.replace(
      "'02/12/2026,SWITCHING CR TRF TRANSFER JOKO SUSILO,'0998,200000.00,CR",
      "'02/12/2026,TRSF E-BANKING CR 0212/FTSCY/WS95036         200000.00IURAN 6A                  JOKO SUSILO,'0000,200000.00,CR"
    );
    const result = await prepareBcaImport(csv, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.transactions.find((transaction) => transaction.amountSen === 20_000_000);
    expect(row).toMatchObject({
      classification: 'auto',
      matchReason: 'transfer-note',
      householdId: 61,
      monthsCount: 1,
      senderName: 'JOKO SUSILO'
    });
  });

  it('tidak memakai alias pengirim untuk nominal di luar filter privasi', async () => {
    const result = await prepareBcaImport(fixture, {
      ...context,
      senderAliases: [{ senderName: 'PT CONTOH SEJAHTERA', householdId: 61 }]
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.transactions.find((transaction) => transaction.amountSen === 500_000_000);
    expect(row).toMatchObject({ classification: 'discarded', matchReason: 'other-credit' });
    expect(result.value.payload.rows.some((payloadRow) => payloadRow.amount_sen === 500_000_000)).toBe(false);
  });

  it('tidak memakai berita iuran untuk nominal di luar filter privasi', async () => {
    const csv = fixture.replace('TRF TRANSFER PT CONTOH SEJAHTERA', 'TRF TRANSFER IURAN 6A PT CONTOH SEJAHTERA');
    const result = await prepareBcaImport(csv, context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.transactions.find((transaction) => transaction.amountSen === 500_000_000);
    expect(row).toMatchObject({ classification: 'discarded', matchReason: 'other-credit' });
    expect(result.value.payload.rows.some((payloadRow) => payloadRow.amount_sen === 500_000_000)).toBe(false);
  });

  it('memakai alias pengirim yang sudah dikonfirmasi untuk pencocokan otomatis', async () => {
    const result = await prepareBcaImport(fixture, {
      ...context,
      senderAliases: [{ senderName: 'JOKO SUSILO', householdId: 61 }]
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.transactions.find((transaction) => transaction.amountSen === 20_000_000);
    expect(row).toMatchObject({
      classification: 'auto',
      matchReason: 'sender-alias',
      householdId: 61,
      monthsCount: 1
    });
  });
});

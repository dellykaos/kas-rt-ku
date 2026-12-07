import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { cashTransactions, households, payments } from './db/schema.js';

const NOW = new Date('2025-12-10T03:00:00.000Z');
const NOW_JANUARY = new Date('2026-01-15T03:00:00.000Z');

function makeApp(now: Date = NOW) {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db, now: () => now }), ...database };
}

function extractSessionCookie(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function makeAuthedApp(now: Date = NOW) {
  const fixture = makeApp(now);
  const setup = await fixture.app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
  });
  return { ...fixture, cookie: extractSessionCookie(setup) };
}

async function confirmOpening(app: ReturnType<typeof createApp>, cookie: string, month = '2025-12', bca = 1_000_000_000, cash = 5_000_000) {
  const response = await app.request('/api/cash-opening/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ month, balances: { bca, cash } })
  });
  expect(response.status).toBe(201);
}

function insertHousehold(db: ReturnType<typeof createDatabase>['db'], id: number) {
  db.insert(households).values({
    houseNumber: id,
    houseLetter: '',
    label: String(id),
    uniqueCode: id * 10,
    headName: `KK Fiktif ${id}`,
    waPhone: null,
    billingStartMonth: '2025-01',
    openingArrearsMonths: 0,
    createdAt: '2025-01-01T00:00:00.000Z'
  }).run();
}

function insertPayment(db: ReturnType<typeof createDatabase>['db'], overrides: Record<string, unknown>) {
  return db.insert(payments).values({
    householdId: 1,
    paidOn: '2025-11-26',
    monthsCount: 1,
    amountSen: 100_000_000,
    method: 'transfer',
    accountId: 'bca',
    entryKind: 'normal',
    reversesPaymentId: null,
    idempotencyKey: null,
    recordedBy: 1,
    createdAt: '2025-11-26T01:00:00.000Z',
    ...overrides
  }).returning().get();
}

function insertCashTransaction(db: ReturnType<typeof createDatabase>['db'], overrides: Record<string, unknown>) {
  return db.insert(cashTransactions).values({
    txDate: '2025-11-28',
    accountId: 'bca',
    kind: 'expense',
    categoryId: 1,
    description: 'transaksi fiktif',
    amountSen: 100_000_000,
    transferToAccountId: null,
    receiptImage: null,
    receiptMime: null,
    entryKind: 'normal',
    reversesTxId: null,
    idempotencyKey: null,
    recordedBy: 1,
    createdAt: '2025-11-28T01:00:00.000Z',
    ...overrides
  }).returning().get();
}

async function seedFixture(now: Date = NOW) {
  const fixture = await makeAuthedApp(now);
  const { app, db, cookie } = fixture;
  await confirmOpening(app, cookie);

  insertHousehold(db, 1);
  insertHousehold(db, 2);

  // Pemasukan Rp8.150.000 ke BCA: iuran Rp8.000.000 + pemasukan lain Rp150.000.
  insertPayment(db, { householdId: 1, paidOn: '2025-11-26', amountSen: 500_000_000, monthsCount: 25, createdAt: '2025-11-26T01:00:00.000Z' });
  insertPayment(db, { householdId: 2, paidOn: '2025-12-02', amountSen: 300_000_000, monthsCount: 15, createdAt: '2025-12-02T01:00:00.000Z' });
  insertCashTransaction(db, {
    kind: 'other_income', categoryId: null, txDate: '2025-12-03', amountSen: 15_000_000,
    description: 'pemasukan lain fiktif', createdAt: '2025-12-03T01:00:00.000Z'
  });

  // Pengeluaran: BCA Rp6.500.000 + Cash Rp400.000.
  insertCashTransaction(db, { txDate: '2025-11-28', amountSen: 400_000_000, categoryId: 1, createdAt: '2025-11-28T01:00:00.000Z' });
  insertCashTransaction(db, { txDate: '2025-12-05', amountSen: 250_000_000, categoryId: 2, createdAt: '2025-12-05T01:00:00.000Z' });
  insertCashTransaction(db, { txDate: '2025-12-06', accountId: 'cash', amountSen: 40_000_000, categoryId: 1, createdAt: '2025-12-06T01:00:00.000Z' });

  // Pindah dana Rp500.000 BCA -> Cash.
  insertCashTransaction(db, {
    kind: 'transfer', categoryId: null, txDate: '2025-12-07', amountSen: 50_000_000,
    transferToAccountId: 'cash', description: 'pindah dana fiktif', createdAt: '2025-12-07T01:00:00.000Z'
  });

  return fixture;
}

async function fetchSummary(app: ReturnType<typeof createApp>, cookie: string, query = '') {
  const response = await app.request(`/api/summary/cash${query}`, { headers: { cookie } });
  return response;
}

describe('GET /api/summary/cash', () => {
  it('memetakan fixture fiktif ke saldo gabungan dan per akun sesuai rekonsiliasi', async () => {
    const { app, close, cookie } = await seedFixture();

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json();

    expect(body.status).toBe('ready');
    expect(body.openingMonth).toBe('2025-12');
    expect(body.period).toEqual({ month: '2025-12', startDate: '2025-11-25', endDate: '2025-12-24' });
    expect(body.asOfDate).toBe('2025-12-10');
    expect(typeof body.generatedAt).toBe('string');

    expect(body.totals).toEqual({
      openingBalanceSen: 1_005_000_000,
      incomeSen: 815_000_000,
      expenseSen: 690_000_000,
      closingBalanceSen: 1_130_000_000
    });

    const bca = body.accounts.find((account: { accountId: string }) => account.accountId === 'bca');
    const cash = body.accounts.find((account: { accountId: string }) => account.accountId === 'cash');
    expect(bca).toMatchObject({
      label: 'Rekening BCA',
      closingBalanceSen: 1_115_000_000,
      transferNetSen: -50_000_000
    });
    expect(cash).toMatchObject({
      label: 'Cash',
      closingBalanceSen: 15_000_000,
      transferNetSen: 50_000_000
    });
    expect(bca.closingBalanceSen + cash.closingBalanceSen).toBe(body.totals.closingBalanceSen);
    expect(bca.transferNetSen + cash.transferNetSen).toBe(0);
    close();
  });

  it('grafik harian memakai null untuk not_yet, nol untuk observed tanpa mutasi, dan transfer tidak tampil sebagai batang', async () => {
    const { app, close, cookie } = await seedFixture();

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    const body = await response.json();

    expect(body.daily).toHaveLength(30);
    expect(body.daily[0]).toEqual({ date: '2025-11-25', state: 'observed', incomeSen: 0, expenseSen: 0 });
    const after = body.daily.find((bucket: { date: string }) => bucket.date === '2025-12-11');
    expect(after).toEqual({ date: '2025-12-11', state: 'not_yet', incomeSen: null, expenseSen: null });
    expect(body.daily[body.daily.length - 1].date).toBe('2025-12-24');
    expect(body.daily[body.daily.length - 1].state).toBe('not_yet');

    const transferDay = body.daily.find((bucket: { date: string }) => bucket.date === '2025-12-07');
    expect(transferDay).toEqual({ date: '2025-12-07', state: 'observed', incomeSen: 0, expenseSen: 0 });

    const sumIncome = body.daily.reduce((total: number, bucket: { incomeSen: number | null }) => total + (bucket.incomeSen ?? 0), 0);
    const sumExpense = body.daily.reduce((total: number, bucket: { expenseSen: number | null }) => total + (bucket.expenseSen ?? 0), 0);
    expect(sumIncome).toBe(body.totals.incomeSen);
    expect(sumExpense).toBe(body.totals.expenseSen);
    close();
  });

  it('rincian pengeluaran signed cocok dengan total expenseSen', async () => {
    const { app, close, cookie } = await seedFixture();

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    const body = await response.json();

    const sum = body.expensesByCategory.reduce((total: number, row: { amountSen: number }) => total + row.amountSen, 0);
    expect(sum).toBe(body.totals.expenseSen);
    const kebersihan = body.expensesByCategory.find((row: { label: string }) => row.label === 'Token listrik');
    expect(kebersihan?.amountSen).toBe(440_000_000);
    close();
  });

  it('transaksi terakhir memakai id namespace, label tetap, dan tidak membawa data warga', async () => {
    const { app, close, cookie } = await seedFixture();

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    const body = await response.json();

    expect(body.recentTransactions.length).toBeLessThanOrEqual(6);
    expect(body.recentTransactions.length).toBeGreaterThan(0);
    for (const entry of body.recentTransactions) {
      expect(entry.id).toMatch(/^(payment|cash):\d+$/);
      expect(['dues', 'other_income', 'expense', 'transfer', 'payment_reversal', 'cash_reversal']).toContain(entry.kind);
      expect(JSON.stringify(entry)).not.toContain('KK Fiktif');
    }
    const first = body.recentTransactions[0];
    expect(first.date).toBe('2025-12-07');
    expect(first.kind).toBe('transfer');
    expect(first.safeDescription).toBe('Pindah dana');
    expect(first.accountIds).toEqual(['bca', 'cash']);
    const dues = body.recentTransactions.find((entry: { kind: string }) => entry.kind === 'dues');
    expect(dues.safeDescription).toBe('Iuran');

    const sorted = [...body.recentTransactions].sort((left: { date: string }, right: { date: string }) => right.date.localeCompare(left.date));
    expect(body.recentTransactions.map((entry: { date: string }) => entry.date)).toEqual(sorted.map((entry: { date: string }) => entry.date));
    close();
  });

  it('membatasi transaksi terakhir maksimal enam baris', async () => {
    const { app, db, close, cookie } = await seedFixture();
    for (let index = 0; index < 5; index += 1) {
      insertCashTransaction(db, {
        kind: 'other_income', categoryId: null, txDate: '2025-12-09', amountSen: 1_000_000,
        description: `tambahan fiktif ${index}`, createdAt: `2025-12-09T0${index}:00:00.000Z`
      });
    }

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    const body = await response.json();
    expect(body.recentTransactions).toHaveLength(6);
    close();
  });

  it('posisi lampau memotong mutasi setelah tanggal posisi tanpa menampilkan nol palsu', async () => {
    const { app, close, cookie } = await seedFixture();

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-01');
    const body = await response.json();

    expect(body.asOfDate).toBe('2025-12-01');
    expect(body.totals.incomeSen).toBe(500_000_000);
    expect(body.totals.expenseSen).toBe(400_000_000);
    expect(body.totals.closingBalanceSen).toBe(1_005_000_000 + 500_000_000 - 400_000_000);
    const dec2 = body.daily.find((bucket: { date: string }) => bucket.date === '2025-12-02');
    expect(dec2.state).toBe('not_yet');
    expect(dec2.incomeSen).toBeNull();
    close();
  });

  it('mutasi periode sebelumnya masuk saldo awal periode berikutnya dan batas 24/25 ditegakkan', async () => {
    const { app, db, close, cookie } = await seedFixture(NOW_JANUARY);
    insertCashTransaction(db, {
      kind: 'other_income', categoryId: null, txDate: '2025-12-24', amountSen: 10_000_000,
      description: 'batas akhir fiktif', createdAt: '2025-12-24T01:00:00.000Z'
    });
    insertCashTransaction(db, {
      kind: 'other_income', categoryId: null, txDate: '2025-12-25', amountSen: 20_000_000,
      description: 'batas awal fiktif', createdAt: '2025-12-25T01:00:00.000Z'
    });

    const december = await (await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-24')).json();
    expect(december.totals.incomeSen).toBe(815_000_000 + 10_000_000);

    const january = await (await fetchSummary(app, cookie, '?month=2026-01&asOfDate=2026-01-10')).json();
    expect(january.period).toEqual({ month: '2026-01', startDate: '2025-12-25', endDate: '2026-01-24' });
    expect(january.totals.incomeSen).toBe(20_000_000);
    // Saldo awal Januari = saldo akhir Desember termasuk mutasi 24 Des.
    expect(january.totals.openingBalanceSen).toBe(1_130_000_000 + 10_000_000);
    close();
  });

  it('reversal pembayaran dan pengeluaran signed benar dan berdampak pada hari koreksi', async () => {
    const { app, db, close, cookie } = await seedFixture();
    const original = insertPayment(db, { householdId: 1, paidOn: '2025-12-08', amountSen: 20_006_100, monthsCount: 1, createdAt: '2025-12-08T01:00:00.000Z' });
    insertPayment(db, {
      householdId: 1, paidOn: '2025-12-09', amountSen: -20_006_100, monthsCount: 1,
      entryKind: 'reversal', reversesPaymentId: original.id, createdAt: '2025-12-09T01:00:00.000Z'
    });

    const response = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10');
    const body = await response.json();

    // Rp200.061 masuk utuh lalu dikoreksi penuh: total income kembali fixture awal.
    expect(body.totals.incomeSen).toBe(815_000_000);
    const dec8 = body.daily.find((bucket: { date: string }) => bucket.date === '2025-12-08');
    expect(dec8.incomeSen).toBe(20_006_100);
    const dec9 = body.daily.find((bucket: { date: string }) => bucket.date === '2025-12-09');
    expect(dec9.incomeSen).toBe(-20_006_100);

    const reversal = body.recentTransactions.find((entry: { kind: string }) => entry.kind === 'payment_reversal');
    expect(reversal).toBeDefined();
    expect(reversal.amountSen).toBe(-20_006_100);
    expect(reversal.entryKind).toBe('reversal');
    expect(reversal.reversesId).toBe(`payment:${original.id}`);
    expect(reversal.safeDescription).toBe('Koreksi pembayaran');
    close();
  });

  it('reversal lintas periode berdampak pada periode koreksi saja', async () => {
    const { app, db, close, cookie } = await seedFixture(NOW_JANUARY);
    const original = insertPayment(db, { householdId: 1, paidOn: '2025-12-08', amountSen: 20_000_000, monthsCount: 1, createdAt: '2025-12-08T01:00:00.000Z' });
    insertPayment(db, {
      householdId: 1, paidOn: '2026-01-05', amountSen: -20_000_000, monthsCount: 1,
      entryKind: 'reversal', reversesPaymentId: original.id, createdAt: '2026-01-05T01:00:00.000Z'
    });

    const december = await (await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-24')).json();
    expect(december.totals.incomeSen).toBe(815_000_000 + 20_000_000);

    const january = await (await fetchSummary(app, cookie, '?month=2026-01&asOfDate=2026-01-10')).json();
    expect(january.totals.incomeSen).toBe(-20_000_000);
    close();
  });

  it('unconfigured tidak membawa field nominal dan before_opening tidak menampilkan saldo Rp0 palsu', async () => {
    const { app, close, cookie } = await makeAuthedApp();

    const unconfigured = await fetchSummary(app, cookie, '?month=2025-12');
    expect(unconfigured.status).toBe(200);
    const unconfiguredBody = await unconfigured.json();
    expect(unconfiguredBody).toEqual({
      status: 'unconfigured',
      openingMonth: null,
      message: 'Tetapkan saldo awal di Pengaturan'
    });

    await confirmOpening(app, cookie, '2026-02');
    const before = await fetchSummary(app, cookie, '?month=2025-12');
    const beforeBody = await before.json();
    expect(beforeBody.status).toBe('before_opening');
    expect(beforeBody.openingMonth).toBe('2026-02');
    expect(beforeBody.message).toBe('Pembukuan kas dimulai Februari 2026');
    expect(beforeBody.totals).toBeUndefined();
    expect(beforeBody.daily).toBeUndefined();
    close();
  });

  it('menolak bulan masa depan dan tanggal posisi di luar interval dengan 422', async () => {
    const { app, close, cookie } = await seedFixture();

    const future = await fetchSummary(app, cookie, '?month=2026-01');
    expect(future.status).toBe(422);
    expect(await future.json()).toEqual({ error: 'FUTURE_PERIOD' });

    const outside = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-11-20');
    expect(outside.status).toBe(422);
    expect(await outside.json()).toEqual({ error: 'INVALID_AS_OF_DATE' });

    const futureDate = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-11');
    expect(futureDate.status).toBe(422);

    const malformed = await fetchSummary(app, cookie, '?month=2025-12&asOfDate=bukan-tanggal');
    expect(malformed.status).toBe(400);

    const badMonth = await fetchSummary(app, cookie, '?month=2025/12');
    expect(badMonth.status).toBe(400);
    close();
  });

  it('tanggal posisi default adalah min(hari ini, akhir periode)', async () => {
    const { app, close, cookie } = await seedFixture();

    const current = await (await fetchSummary(app, cookie, '?month=2025-12')).json();
    expect(current.asOfDate).toBe('2025-12-10');
    close();
  });

  it('membutuhkan sesi yang valid', async () => {
    const { app, close } = makeApp();
    const response = await app.request('/api/summary/cash?month=2025-12');
    expect(response.status).toBe(401);
    close();
  });

  it('payments sebelum titik awal kas diabaikan untuk kas', async () => {
    const { app, db, close, cookie } = await seedFixture();
    insertPayment(db, { householdId: 1, paidOn: '2025-11-20', amountSen: 50_000_000, monthsCount: 1, createdAt: '2025-11-20T01:00:00.000Z' });

    const body = await (await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10')).json();
    expect(body.totals.incomeSen).toBe(815_000_000);
    expect(body.totals.openingBalanceSen).toBe(1_005_000_000);
    close();
  });

  it('expenseCategories bawaan dipakai sebagai label dan reversal expense signed negatif', async () => {
    const { app, db, close, cookie } = await seedFixture();
    const original = insertCashTransaction(db, {
      txDate: '2025-12-08', amountSen: 30_000_000, categoryId: 1, createdAt: '2025-12-08T01:00:00.000Z'
    });
    insertCashTransaction(db, {
      txDate: '2025-12-09', amountSen: -30_000_000, categoryId: 1,
      entryKind: 'reversal', reversesTxId: original.id, createdAt: '2025-12-09T01:00:00.000Z'
    });

    const body = await (await fetchSummary(app, cookie, '?month=2025-12&asOfDate=2025-12-10')).json();
    const kebersihan = body.expensesByCategory.find((row: { label: string }) => row.label === 'Token listrik');
    expect(kebersihan.amountSen).toBe(440_000_000);
    const sum = body.expensesByCategory.reduce((total: number, row: { amountSen: number }) => total + row.amountSen, 0);
    expect(sum).toBe(body.totals.expenseSen);

    const reversal = body.recentTransactions.find((entry: { kind: string }) => entry.kind === 'cash_reversal');
    expect(reversal).toBeDefined();
    expect(reversal.amountSen).toBe(-30_000_000);
    expect(reversal.safeDescription).toBe('Koreksi kas');
    close();
  });
});



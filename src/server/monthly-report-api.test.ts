import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { cashTransactions, households, paymentAllocations, payments, users } from './db/schema.js';

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db, now: () => new Date('2026-01-24T10:00:00+07:00') }), ...database };
}

function extractSessionCookie(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function authedCookie(app: ReturnType<typeof createApp>): Promise<string> {
  const setup = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
  });
  return extractSessionCookie(setup);
}

async function confirmOpening(app: ReturnType<typeof createApp>, cookie: string, month = '2026-01') {
  const response = await app.request('/api/cash-opening/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ month, balances: { bca: 1_000_000_000, cash: 5_000_000 } })
  });
  expect(response.status).toBe(201);
}

async function seedSentinelReport(db: ReturnType<typeof createDatabase>['db']) {
  const user = db.select().from(users).get();
  if (!user) {
    throw new Error('user fixture belum ada');
  }
  const household = db.insert(households).values({
    houseNumber: 6,
    houseLetter: 'A',
    label: '6A',
    uniqueCode: 61,
    headName: 'SENTINEL_NAMA_KK_FIKTIF',
    waPhone: 'SENTINEL_WA_FIKTIF',
    billingStartMonth: '2026-01',
    openingArrearsMonths: 0,
    createdAt: '2026-01-01T00:00:00.000Z'
  }).returning().get();
  const payment = db.insert(payments).values({
    householdId: household.id,
    paidOn: '2026-01-05',
    monthsCount: 1,
    amountSen: 20_006_100,
    method: 'transfer',
    accountId: 'bca',
    entryKind: 'normal',
    reversesPaymentId: null,
    idempotencyKey: 'report-fixture-payment',
    recordedBy: user.id,
    createdAt: '2026-01-05T00:00:00.000Z'
  }).returning().get();
  db.insert(paymentAllocations).values({
    paymentId: payment.id,
    billMonth: '2026-01',
    amountSen: 20_000_000,
    isOpeningArrears: false
  }).run();
}

describe('monthly report API', () => {
  it('mengembalikan DTO T3 dengan no-store dan tanpa sentinel privasi', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        bca_account_no: 'SENTINEL_NO_REKENING_FIKTIF',
        bca_account_name: 'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF',
        treasurer_name: 'Bendahara Fiktif',
        deputy_name: 'Wakil Fiktif'
      })
    });
    await confirmOpening(app, cookie);
    await seedSentinelReport(db);

    const response = await app.request('/api/reports/monthly?month=2026-01&place=Kota%20Fiktif', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const report = await response.json();
    expect(report).toMatchObject({
      status: 'ready',
      month: '2026-01',
      signature: {
        place: 'Kota Fiktif',
        date: '2026-01-24',
        treasurerName: 'Bendahara Fiktif',
        deputyName: 'Wakil Fiktif'
      }
    });
    expect(report.bca.receipts.uniqueCodeSen).toBe(6_100);
    expect(report.householdStatuses[0]).toMatchObject({ label: '6A', status: 'Sudah' });
    const serialized = JSON.stringify(report);
    for (const sentinel of [
      'SENTINEL_NAMA_KK_FIKTIF',
      'SENTINEL_WA_FIKTIF',
      'SENTINEL_NO_REKENING_FIKTIF',
      'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF'
    ]) {
      expect(serialized).not.toContain(sentinel);
    }

    close();
  });

  it('memakai auth, menolak bulan invalid, dan menjaga state non-numerik', async () => {
    const { app, close } = makeApp();
    const unauthenticated = await app.request('/api/reports/monthly?month=2026-01');
    expect(unauthenticated.status).toBe(401);

    const cookie = await authedCookie(app);
    const invalid = await app.request('/api/reports/monthly?month=2026-13', { headers: { cookie } });
    expect(invalid.status).toBe(400);

    const unconfigured = await app.request('/api/reports/monthly?month=2026-01', { headers: { cookie } });
    expect(unconfigured.status).toBe(200);
    const unconfiguredBody = await unconfigured.json();
    expect(unconfiguredBody).toEqual({ status: 'unconfigured', month: '2026-01' });
    expect('openingBalances' in unconfiguredBody).toBe(false);

    await confirmOpening(app, cookie, '2026-02');
    const beforeOpening = await app.request('/api/reports/monthly?month=2026-01', { headers: { cookie } });
    expect(beforeOpening.status).toBe(200);
    expect(await beforeOpening.json()).toMatchObject({ status: 'before_opening', openingMonth: '2026-02' });

    close();
  });

  it('menghasilkan CSV aman formula dengan nominal signed tetap numerik dan header unduhan', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    await confirmOpening(app, cookie);
    const user = db.select().from(users).get();
    if (!user) {
      throw new Error('user fixture belum ada');
    }
    const base = {
      accountId: 'bca',
      transferToAccountId: null,
      receiptImage: null,
      receiptMime: null,
      idempotencyKey: null,
      recordedBy: user.id,
      createdAt: '2026-01-08T00:00:00.000Z'
    };
    db.insert(cashTransactions).values([
      {
        ...base,
        txDate: '2026-01-08',
        kind: 'expense',
        categoryId: 1,
        description: '=HYPERLINK("https://jahat.invalid","x")',
        amountSen: 100_000_000,
        entryKind: 'normal',
        reversesTxId: null
      },
      {
        ...base,
        txDate: '2026-01-09',
        kind: 'expense',
        categoryId: 1,
        description: '-Koreksi token fiktif',
        amountSen: -25_000_000,
        entryKind: 'reversal',
        reversesTxId: null
      },
      {
        ...base,
        txDate: '2026-01-10',
        kind: 'other_income',
        categoryId: null,
        description: '+Subsidi fiktif',
        amountSen: 15_000_000,
        entryKind: 'normal',
        reversesTxId: null
      },
      {
        ...base,
        txDate: '2026-01-11',
        kind: 'transfer',
        categoryId: null,
        description: '@Pindah dana fiktif',
        amountSen: 50_000_000,
        transferToAccountId: 'cash',
        entryKind: 'normal',
        reversesTxId: null
      }
    ]).run();

    const response = await app.request('/api/reports/monthly.csv?month=2026-01&place=Kota%20Fiktif', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect(response.headers.get('content-disposition')).toContain('attachment');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const csv = await response.text();
    expect(csv).toContain('\'=HYPERLINK');
    expect(csv).toContain('\'+Subsidi fiktif');
    expect(csv).toContain('\'-Koreksi token fiktif');
    expect(csv).toContain('\'@Pindah dana fiktif');
    expect(csv).toMatch(/,\s*-25000000(?:\r?\n|,)/);
    expect(csv).not.toContain(',\'-25000000');

    close();
  });

  it('tidak mengekspor CSV berisi angka palsu pada state unconfigured atau before_opening', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);

    const unconfigured = await app.request('/api/reports/monthly.csv?month=2026-01', { headers: { cookie } });
    expect(unconfigured.status).toBe(409);
    expect(await unconfigured.text()).not.toContain('1000000000');

    await confirmOpening(app, cookie, '2026-02');
    const beforeOpening = await app.request('/api/reports/monthly.csv?month=2026-01', { headers: { cookie } });
    expect(beforeOpening.status).toBe(409);
    expect(await beforeOpening.text()).not.toContain('1000000000');

    close();
  });

  it('memproyeksikan laporan Viewer sebagai allowlist tanpa description, identitas, atau tautan sensitif', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        bca_account_no: 'SENTINEL_NO_REKENING_FIKTIF',
        bca_account_name: 'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF',
        treasurer_name: 'SENTINEL_BENDAHARA_FIKTIF',
        deputy_name: 'SENTINEL_WAKIL_FIKTIF'
      })
    });
    await confirmOpening(app, cookie);
    await seedSentinelReport(db);
    const owner = db.select().from(users).get();
    if (!owner) throw new Error('user fixture belum ada');
    db.insert(cashTransactions).values({
      txDate: '2026-01-08',
      kind: 'expense',
      accountId: 'bca',
      transferToAccountId: null,
      categoryId: 1,
      description: 'SENTINEL_DESKRIPSI_BEBAS_FIKTIF',
      amountSen: 100_000_000,
      entryKind: 'normal',
      reversesTxId: null,
      receiptImage: null,
      receiptMime: null,
      idempotencyKey: null,
      recordedBy: owner.id,
      createdAt: '2026-01-08T00:00:00.000Z'
    }).run();
    db.insert(users).values({
      username: 'viewer1',
      passphraseHash: owner.passphraseHash,
      displayName: 'Viewer Fiktif',
      role: 'viewer',
      isActive: true,
      authVersion: 1,
      createdAt: '2026-01-01T00:00:00.000Z'
    }).run();
    const viewerLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'viewer1', passphrase: 'passphrase-rt-1' })
    });
    const viewerCookie = extractSessionCookie(viewerLogin);

    const response = await app.request('/api/reports/monthly?month=2026-01&place=Kota%20Fiktif', { headers: { cookie: viewerCookie } });
    expect(response.status).toBe(200);
    const report = await response.json();
    expect(report.projection).toBe('viewer');
    expect(report.signature).toEqual({ place: 'Kota Fiktif', date: '2026-01-24' });
    expect(report.householdStatuses[0]).toEqual({
      label: '6A',
      status: 'Sudah',
      remainingArrearsMonths: 0,
      totalActiveArrearsAmountSen: 0
    });
    const expenseItem = report.bca.expenses.byCategory.find((row: { categoryName: string }) => row.categoryName === 'Token listrik')?.items[0];
    expect(expenseItem).toEqual({ txDate: '2026-01-08', label: 'Pengeluaran', amountSen: 100_000_000 });
    const serialized = JSON.stringify(report);
    expect(serialized).toContain('Token listrik');
    for (const forbidden of [
      'SENTINEL_NAMA_KK_FIKTIF',
      'SENTINEL_WA_FIKTIF',
      'SENTINEL_NO_REKENING_FIKTIF',
      'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF',
      'SENTINEL_BENDAHARA_FIKTIF',
      'SENTINEL_WAKIL_FIKTIF',
      'SENTINEL_DESKRIPSI_BEBAS_FIKTIF',
      'description',
      'paymentId',
      'householdId',
      'treasurerName',
      'deputyName',
      'entryKind',
      'reverses'
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    const csvResponse = await app.request('/api/reports/monthly.csv?month=2026-01&place=Kota%20Fiktif', { headers: { cookie: viewerCookie } });
    expect(csvResponse.status).toBe(200);
    const csv = await csvResponse.text();
    expect(csv).toContain('Token listrik');
    expect(csv).not.toContain('SENTINEL_DESKRIPSI_BEBAS_FIKTIF');
    expect(csv).not.toContain('SENTINEL_BENDAHARA_FIKTIF');
    expect(csv).not.toContain('Bendahara,');

    close();
  });

  it('summary dues menyediakan book_month dari cutoff database untuk Viewer', async () => {
    const { app, db, close } = makeApp();
    await authedCookie(app);
    const owner = db.select().from(users).get();
    if (!owner) throw new Error('user fixture belum ada');
    db.insert(users).values({
      username: 'viewer1',
      passphraseHash: owner.passphraseHash,
      displayName: 'Viewer Fiktif',
      role: 'viewer',
      isActive: true,
      authVersion: 1,
      createdAt: '2026-01-01T00:00:00.000Z'
    }).run();
    const viewerLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'viewer1', passphrase: 'passphrase-rt-1' })
    });
    const viewerCookie = extractSessionCookie(viewerLogin);
    const summary = await app.request('/api/summary/dues?date=2026-01-10', { headers: { cookie: viewerCookie } });
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({ date: '2026-01-10', book_month: '2026-01' });

    for (const path of ['/api/households', '/api/settings', '/api/arrears', '/api/payments', '/api/cash-transactions']) {
      const forbidden = await app.request(path, { headers: { cookie: viewerCookie } });
      expect(forbidden.status, path).toBe(403);
    }
    close();
  });

});
